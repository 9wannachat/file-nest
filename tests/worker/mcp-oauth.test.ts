import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditEvents, files, folders, oauthClients, oauthGrants, oauthRequests, oauthTokens, objectDeletions, sessions, uploadSessions, users } from "../../src/worker/db/schema.ts";
import { sha256B64url } from "../../src/worker/lib/crypto.ts";
import { redact } from "../../src/worker/lib/log.ts";
import { runCleanup } from "../../src/worker/services/cleanup.ts";
import { ipv6Prefix } from "../../src/worker/routes/oauth.ts";
import { ACCESS_TTL_MS, CODE_TTL_MS, decideRequest, MAX_PENDING_PER_CLIENT, MAX_UNAPPROVED_CLIENTS, redirectAllowed, REFRESH_TTL_MS, registerClient, REQUEST_TTL_MS } from "../../src/worker/services/oauth.ts";
import { createPasswordReset } from "../../src/worker/services/authn.ts";
import { ACCOUNT_A, db, login, makeTarget, makeUser, ORIGIN, resetDb, setup, testEnv, uploadFile, type Login } from "./helpers.ts";

const CALLBACK = "https://claude.example/api/mcp/auth_callback";
const VERIFIER = "v".repeat(64);

let t: ReturnType<typeof setup>;
let alice: Login;
let bob: Login;

beforeEach(async () => {
  await resetDb();
  t = setup();
  await makeTarget({ name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", ref: "A", isDefault: true });
  alice = await login(await makeUser());
  bob = await login(await makeUser());
});

const register = (body: unknown = { client_name: "Claude", redirect_uris: [CALLBACK] }) => t.call("/auth/oauth/register", { method: "POST", body: t.json(body) });
async function client(redirect = CALLBACK) {
  const r = await register({ client_name: "Claude", redirect_uris: [redirect] });
  expect(r.status).toBe(201);
  return ((await r.json()) as { client_id: string }).client_id;
}
async function authorize(clientId: string, over: Record<string, string | null> = {}) {
  const q = new URLSearchParams();
  const p = { response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: await sha256B64url(VERIFIER), code_challenge_method: "S256", state: "st", resource: `${ORIGIN}/mcp`, ...over };
  for (const [k, v] of Object.entries(p)) if (v !== null) q.set(k, v);
  const r = await t.call(`/auth/oauth/authorize?${q}`, { redirect: "manual" });
  expect(r.status).toBe(302);
  return r.headers.get("Location")!;
}
const requestOf = (loc: string) => {
  expect(loc).toMatch(/^\/connect\?request=[\w-]{43}$/);
  return loc.split("=")[1]!;
};
const decide = (as: Login, id: string, body: unknown) => t.call(`/api/oauth/requests/${id}`, { method: "POST", as, body: t.json(body) });
async function approve(as: Login, clientId: string, write = true) {
  const r = await decide(as, requestOf(await authorize(clientId)), { approve: true, write });
  expect(r.status).toBe(200);
  const u = new URL(((await r.json()) as { redirectTo: string }).redirectTo);
  return u.searchParams.get("code")!;
}
const token = (p: Record<string, string>) =>
  t.call("/auth/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(p).toString() });
const exchange = (clientId: string, code: string, over: Record<string, string> = {}) =>
  token({ grant_type: "authorization_code", client_id: clientId, code, redirect_uri: CALLBACK, code_verifier: VERIFIER, ...over });
const refresh = (clientId: string, refresh_token: string) => token({ grant_type: "refresh_token", client_id: clientId, refresh_token });
interface Tokens { access_token: string; refresh_token: string; scope: string }
async function connect(as: Login, write = true) {
  const clientId = await client();
  const r = await exchange(clientId, await approve(as, clientId, write));
  expect(r.status).toBe(200);
  return { clientId, ...((await r.json()) as Tokens) };
}
const rpc = (access: string | null, method: string, params: unknown = {}, headers: Record<string, string> = {}) =>
  t.call("/mcp", {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", ...(access ? { Authorization: `Bearer ${access}` } : {}), ...headers },
    body: t.json({ jsonrpc: "2.0", id: 1, method, params }),
  });
interface ToolResult { isError?: boolean; content: { type: string; text: string; data?: string; mimeType?: string }[] }
async function tool(access: string, name: string, args: unknown = {}) {
  const r = await rpc(access, "tools/call", { name, arguments: args });
  expect(r.status).toBe(200);
  return ((await r.json()) as { result: ToolResult }).result;
}

describe("discovery and registration", () => {
  it("401 points at the metadata, which points at the endpoints", async () => {
    const r = await rpc(null, "initialize");
    expect(r.status).toBe(401);
    const url = /resource_metadata="([^"]+)"/.exec(r.headers.get("WWW-Authenticate")!)![1]!;
    const prm = (await (await t.call(url.slice(ORIGIN.length))).json()) as { resource: string; authorization_servers: string[] };
    expect(prm).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    const as = (await (await t.call("/.well-known/oauth-authorization-server")).json()) as Record<string, unknown>;
    expect(as).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ["S256"], token_endpoint: `${ORIGIN}/auth/oauth/token` });
  });

  it("accepts https and loopback redirects only, and cleans the name", async () => {
    for (const u of ["http://evil.test/cb", "javascript:alert(1)", "https://a.test/cb#x", "https://u:p@a.test/cb", "app://cb", 5]) {
      expect((await register({ redirect_uris: [u] })).status).toBe(400);
    }
    expect((await register({})).status).toBe(400);
    expect((await register({ redirect_uris: ["http://127.0.0.1:5000/cb"] })).status).toBe(201);
    const r = await register({ client_name: "Cla‮ude\n​", redirect_uris: [CALLBACK], token_endpoint_auth_method: "client_secret_post" });
    expect(await r.json()).toMatchObject({ client_name: "Claude", token_endpoint_auth_method: "none" });
  });

  it("limits registrations per client IP", async () => {
    let last = 201;
    for (let i = 0; i < 21; i++) last = (await register()).status;
    expect(last).toBe(429);
  });

  it("a flood of registrations drops the oldest unapproved apps, never connected ones", async () => {
    const c = await connect(alice);
    const first = await client();
    for (let i = 0; i < MAX_UNAPPROVED_CLIENTS; i++) await registerClient(db(), { redirect_uris: [CALLBACK] }, t.clock.t + i + 1);
    const ids = (await db().select().from(oauthClients)).map((x) => x.id);
    expect(ids).toHaveLength(MAX_UNAPPROVED_CLIENTS + 1);
    expect(ids).toContain(c.clientId);
    expect(ids).not.toContain(first);
  });

  it("matches redirects exactly, except the port on loopback", () => {
    expect(redirectAllowed([CALLBACK], CALLBACK)).toBe(true);
    expect(redirectAllowed([CALLBACK], `${CALLBACK}/x`)).toBe(false);
    expect(redirectAllowed([CALLBACK], CALLBACK.replace("claude.example", "claude.example:444"))).toBe(false);
    expect(redirectAllowed(["http://localhost:1/cb"], "http://localhost:2/cb")).toBe(true);
    expect(redirectAllowed(["http://localhost:1/cb"], "http://localhost:2/other")).toBe(false);
    expect(redirectAllowed(["http://localhost:1/cb"], "http://localhost.evil.test:1/cb")).toBe(false);
  });
});

describe("authorize and consent", () => {
  it("never redirects to an unregistered URI", async () => {
    const c = await client();
    expect(await authorize(c, { redirect_uri: "https://evil.test/cb" })).toBe("/connect?error=invalid_client");
    expect(await authorize("nope")).toBe("/connect?error=invalid_client");
  });

  it("other errors stay on our page: a self-registered client is no open redirector", async () => {
    const c = await client();
    for (const [over, error] of [
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge: null }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ resource: "https://other.test/mcp" }, "invalid_target"],
      [{ scope: "admin" }, "invalid_scope"],
    ] as const) {
      expect(await authorize(c, over)).toBe(`/connect?error=${error}`);
    }
  });

  it("caps pending requests per app, also under concurrency", async () => {
    const id = await client();
    const now = t.clock.t;
    await db().insert(oauthRequests).values(
      Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, clientId: id, redirectUri: CALLBACK, scopes: "files:read", codeChallenge: "x", createdAt: now, expiresAt: now + 1000 })),
    );
    for (let i = 7; i < MAX_PENDING_PER_CLIENT - 2; i++) {
      await db().insert(oauthRequests).values({ id: `r${i}`, clientId: id, redirectUri: CALLBACK, scopes: "files:read", codeChallenge: "x", createdAt: now, expiresAt: now + 1000 });
    }
    const locs = await Promise.all(Array.from({ length: 6 }, () => authorize(id)));
    expect(locs.filter((l) => l.startsWith("/connect?request=")).length).toBe(2);
  });

  it("limits authorizations per network; IPv6 counts per /64", async () => {
    expect(ipv6Prefix("2001:db8::1")).toBe(ipv6Prefix("2001:0db8:0:0:ffff::2"));
    expect(ipv6Prefix("2001:db8:0:1::1")).not.toBe(ipv6Prefix("2001:db8::1"));
    let last = "";
    for (let i = 0; i < 61; i++) last = (await t.call("/auth/oauth/authorize", { redirect: "manual", headers: { "CF-Connecting-IP": `2001:db8::${i + 1}` } })).headers.get("Location")!;
    expect(last).toBe("/connect?error=temporarily_unavailable");
    t.clock.t += 3600_000;
    expect(await authorize(await client())).toContain("request=");
  });

  it("a session ended meanwhile (password reset) cannot approve", async () => {
    const id = requestOf(await authorize(await client()));
    const s = (await db().select().from(sessions).where(eq(sessions.userId, alice.user.id)).get())!;
    await db().delete(sessions).where(eq(sessions.id, s.id));
    await expect(decideRequest(db(), alice.user, s.id, id, { approve: true }, ORIGIN, t.clock.t)).rejects.toMatchObject({ status: 401 });
    expect(await db().select().from(oauthGrants)).toEqual([]);
    expect((await db().select().from(oauthRequests).get())!.codeHash).toBeNull();
  });

  it("consent needs a session and CSRF, and shows who is asking", async () => {
    const id = requestOf(await authorize(await client()));
    expect((await t.call(`/api/oauth/requests/${id}`)).status).toBe(401);
    expect(await (await t.call(`/api/oauth/requests/${id}`, { as: alice })).json()).toEqual({
      clientName: "Claude", redirectHost: "claude.example", loopback: false, scopes: ["files:read", "files:write"],
    });
    const noCsrf = await t.call(`/api/oauth/requests/${id}`, { method: "POST", headers: { Cookie: alice.cookie, Origin: ORIGIN }, body: t.json({ approve: true }) });
    expect(noCsrf.status).toBe(403);
    const cross = await t.call(`/api/oauth/requests/${id}`, { method: "POST", as: alice, headers: { Origin: "https://evil.test" }, body: t.json({ approve: true }) });
    expect(cross.status).toBe(403);
    expect(await db().select().from(oauthGrants)).toEqual([]);
  });

  it("a PAT cannot approve or manage connections", async () => {
    const pat = ((await (await t.call("/api/tokens", { method: "POST", as: alice, body: t.json({ name: "x" }) })).json()) as { token: string }).token;
    const id = requestOf(await authorize(await client()));
    for (const [m, p] of [["GET", `/api/oauth/requests/${id}`], ["POST", `/api/oauth/requests/${id}`], ["GET", "/api/oauth/connections"]] as const) {
      const r = await t.call(p, { method: m, headers: { Authorization: `Bearer ${pat}` }, body: m === "POST" ? t.json({ approve: true }) : undefined });
      expect(r.status).toBe(403);
    }
  });

  it("answers once; denying issues nothing; requests expire", async () => {
    const c = await client();
    const id = requestOf(await authorize(c));
    const r = await decide(alice, id, { approve: false });
    expect(new URL(((await r.json()) as { redirectTo: string }).redirectTo).searchParams.get("error")).toBe("access_denied");
    expect((await decide(alice, id, { approve: true })).status).toBe(410);
    expect(await db().select().from(oauthGrants)).toEqual([]);
    const late = requestOf(await authorize(c));
    t.clock.t += REQUEST_TTL_MS + 1;
    expect((await decide(alice, late, { approve: true })).status).toBe(410);
  });
});

describe("tokens", () => {
  it("stores hashes only and audits without secrets", async () => {
    const c = await connect(alice);
    const dump = JSON.stringify([await db().select().from(oauthTokens), await db().select().from(oauthRequests), await db().select().from(auditEvents)]);
    expect(dump).not.toContain(c.access_token);
    expect(dump).not.toContain(c.refresh_token);
    expect(dump).toContain("oauth.connect");
    expect(redact(`x ${c.access_token} ${c.refresh_token}`)).toBe("x [token] [token]");
  });

  it("code needs the right verifier, client and redirect, and expires", async () => {
    const c = await client();
    const other = await client();
    const code = await approve(alice, c);
    expect((await exchange(c, code, { code_verifier: "w".repeat(64) })).status).toBe(400);
    expect((await exchange(other, code)).status).toBe(400);
    expect((await exchange(c, code, { redirect_uri: "https://claude.example/other" })).status).toBe(400);
    expect((await exchange(c, code, { resource: "https://other.test" })).status).toBe(400);
    t.clock.t += CODE_TTL_MS + 1;
    expect(await (await exchange(c, code)).json()).toMatchObject({ error: "invalid_grant" });
  });

  it("replaying a code revokes the connection", async () => {
    const c = await client();
    const code = await approve(alice, c);
    const tok = (await (await exchange(c, code)).json()) as Tokens;
    expect((await rpc(tok.access_token, "tools/list")).status).toBe(200);
    expect((await exchange(c, code)).status).toBe(400);
    expect((await rpc(tok.access_token, "tools/list")).status).toBe(401);
  });

  it("concurrent exchanges of one code never leave a working connection twice", async () => {
    const c = await client();
    const code = await approve(alice, c);
    const rs = await Promise.all([exchange(c, code), exchange(c, code), exchange(c, code)]);
    expect(rs.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
  });

  it("refresh rotates; replaying the old one revokes everything", async () => {
    const c = await connect(alice);
    t.clock.t += ACCESS_TTL_MS + 1;
    expect((await rpc(c.access_token, "tools/list")).status).toBe(401);
    const next = (await (await refresh(c.clientId, c.refresh_token)).json()) as Tokens;
    expect((await rpc(next.access_token, "tools/list")).status).toBe(200);
    expect((await refresh(await client(), next.refresh_token)).status).toBe(400); // another client
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(400);
    expect((await rpc(next.access_token, "tools/list")).status).toBe(401);
    expect((await refresh(c.clientId, next.refresh_token)).status).toBe(400);
  });

  it("refresh tokens expire after 30 idle days", async () => {
    const c = await connect(alice);
    t.clock.t += REFRESH_TTL_MS + 1;
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(400);
  });

  it("access tokens, refresh tokens and PATs are not interchangeable", async () => {
    const c = await connect(alice);
    const pat = ((await (await t.call("/api/tokens", { method: "POST", as: alice, body: t.json({ name: "x" }) })).json()) as { token: string }).token;
    expect((await t.call("/api/folders/root", { headers: { Authorization: `Bearer ${c.access_token}` } })).status).toBe(401);
    expect((await rpc(pat, "tools/list")).status).toBe(401);
    expect((await rpc(c.refresh_token, "tools/list")).status).toBe(401);
  });
});

describe("ending a connection", () => {
  const works = async (c: Tokens) => (await rpc(c.access_token, "tools/list")).status;

  it("from Settings, by its owner only", async () => {
    const c = await connect(alice);
    const list = (await (await t.call("/api/oauth/connections", { as: alice })).json()) as { connections: { id: string; name: string }[] };
    expect(list.connections).toMatchObject([{ name: "Claude", redirectHost: "claude.example" }]);
    const path = `/api/oauth/connections/${list.connections[0]!.id}`;
    expect((await t.call(path, { method: "DELETE", as: bob })).status).toBe(404);
    expect(await works(c)).toBe(200);
    expect((await t.call(path, { method: "DELETE", as: alice })).status).toBe(200);
    expect(await works(c)).toBe(401);
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(400);
  });

  it("by the app (RFC 7009)", async () => {
    const c = await connect(alice);
    const r = await t.call("/auth/oauth/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `token=${c.refresh_token}` });
    expect(r.status).toBe(200);
    expect(await works(c)).toBe(401);
  });

  it("by an admin (revoke tokens, ban) and by a password reset, including unused codes", async () => {
    const admin = await login(await makeUser({ role: "admin" }));
    const post = (p: string, body: unknown = {}) => t.call(`/api/admin/members/${alice.user.id}/${p}`, { method: "POST", as: admin, body: t.json(body) });
    let c = await connect(alice);
    expect((await post("revoke-tokens")).status).toBe(200);
    expect(await works(c)).toBe(401);

    c = await connect(alice);
    const pendingClient = await client();
    const pendingCode = await approve(alice, pendingClient);
    const link = await createPasswordReset(db(), alice.user, admin.user.id, ORIGIN, t.clock.t);
    const raw = /[A-Za-z0-9_-]{43}/.exec(JSON.stringify(link))![0];
    const r = await t.call(`/auth/password-reset/${raw}`, { method: "POST", headers: { Origin: ORIGIN }, body: t.json({ password: "a-long-new-passphrase" }) });
    expect(r.status).toBe(200);
    expect(await works(c)).toBe(401);
    expect((await exchange(pendingClient, pendingCode)).status).toBe(400);

    alice = await login(alice.user);
    c = await connect(alice);
    expect((await post("ban", { reason: "test" })).status).toBe(200);
    expect(await works(c)).toBe(401);
    await db().update(users).set({ status: "active" }).where(eq(users.id, alice.user.id));
    expect(await works(c)).toBe(401); // unbanning does not bring it back
  });

  it("by the member changing their own password; other members keep theirs", async () => {
    const c = await connect(alice);
    const other = await connect(bob);
    await db().update(sessions).set({ reauthAt: t.clock.t }).where(eq(sessions.userId, alice.user.id));
    const change = (newPassword: string) => t.call("/api/account/password", { method: "PUT", as: alice, body: t.json({ newPassword }) });
    expect((await change("short")).status).toBe(400);
    expect(await works(c)).toBe(200); // a refused change disconnects nothing
    expect((await change("a-long-new-passphrase")).status).toBe(200);
    expect(await works(c)).toBe(401);
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(400);
    expect(await works(other)).toBe(200);
    expect(await works(await connect(alice))).toBe(200); // can connect again
  });

  it("by disabling the member; enabling again does not revive it", async () => {
    const admin = await login(await makeUser({ role: "admin" }));
    const c = await connect(alice);
    const patch = (status: string) => t.call(`/api/admin/members/${alice.user.id}`, { method: "PATCH", as: admin, body: t.json({ status }) });
    expect((await patch("disabled")).status).toBe(200);
    expect((await patch("active")).status).toBe(200);
    expect(await works(c)).toBe(401);
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(400);
  });

  it("cleanup removes leftovers but keeps live connections", async () => {
    const c = await connect(alice);
    await client();
    await authorize(c.clientId);
    t.clock.t += 2 * 24 * 3600_000;
    await runCleanup({ ...t.ctx, env: testEnv });
    expect((await db().select().from(oauthClients)).map((x) => x.id)).toEqual([c.clientId]);
    expect(await db().select().from(oauthRequests)).toEqual([]);
    expect((await refresh(c.clientId, c.refresh_token)).status).toBe(200);
  });
});

describe("/mcp", () => {
  it("initializes and lists tools; nothing destructive exists", async () => {
    const c = await connect(alice);
    const init = await rpc(c.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(await init.json()).toMatchObject({ result: { serverInfo: { name: "filenest" } } });
    const names = ((await (await rpc(c.access_token, "tools/list")).json()) as { result: { tools: { name: string }[] } }).result.tools.map((x) => x.name);
    expect(names.sort()).toEqual(["create_folder", "get_file_info", "list_folder", "list_shared", "read_file_content", "search_files", "upload_file"]);
    expect((await t.call("/mcp", { headers: { Authorization: `Bearer ${c.access_token}` } })).status).toBe(405);
  });

  it("refuses batches and malformed JSON", async () => {
    const c = await connect(alice);
    const post = (body: string) => t.call("/mcp", { method: "POST", headers: { Accept: "application/json, text/event-stream", Authorization: `Bearer ${c.access_token}` }, body });
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_folder", arguments: { name: "x" } } };
    expect((await post(t.json([call, { ...call, id: 2 }]))).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    expect(await db().select().from(folders)).toEqual([]);
  });

  it("refuses foreign origins and cookie + bearer", async () => {
    const c = await connect(alice);
    expect((await rpc(c.access_token, "tools/list", {}, { Origin: "https://evil.test" })).status).toBe(403);
    expect((await rpc(c.access_token, "tools/list", {}, { Cookie: alice.cookie })).status).toBe(400);
    expect((await t.call("/mcp", { method: "POST", as: alice, body: "{}" })).status).toBe(401);
  });

  it("a read-only connection has no write tools", async () => {
    const c = await connect(alice, false);
    expect(c.scope).toBe("files:read");
    for (const name of ["upload_file", "create_folder"]) {
      const r = (await (await rpc(c.access_token, "tools/call", { name, arguments: { name: "x", content: "x" } })).json()) as { error?: unknown; result?: ToolResult };
      expect(r.error ?? r.result?.isError).toBeTruthy();
    }
    expect(await db().select().from(files)).toEqual([]);
  });

  it("uploads, reads back, searches; never leaks storage details", async () => {
    const c = await connect(alice);
    const folder = JSON.parse((await tool(c.access_token, "create_folder", { name: "AI" })).content[0]!.text) as { id: string };
    const up = await tool(c.access_token, "upload_file", { name: "สรุป.txt", content: "สวัสดี hello", folderId: folder.id });
    expect(up.isError).toBeFalsy();
    const fileId = (JSON.parse(up.content[0]!.text) as { uploaded: { id: string } }).uploaded.id;
    expect((await tool(c.access_token, "read_file_content", { fileId })).content[0]!.text).toBe("สวัสดี hello");
    expect((await tool(c.access_token, "search_files", { query: "สรุป" })).content[0]!.text).toContain(fileId);
    expect((await tool(c.access_token, "list_folder", { folderId: folder.id })).content[0]!.text).toContain(fileId);
    expect(JSON.stringify(up)).not.toMatch(/cloudflarestorage|X-Amz|staging/);
  });

  it("returns images, and refuses other binary types", async () => {
    const c = await connect(alice);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);
    const f = await uploadFile(t, alice, "p.png", png, { mime: "image/png" });
    const r = await tool(c.access_token, "read_file_content", { fileId: f.file.id });
    expect(r.content[0]).toEqual({ type: "image", mimeType: "image/png", data: btoa(String.fromCharCode(...png)) });
    const bin = await uploadFile(t, alice, "x.bin", "abc");
    expect((await tool(c.access_token, "read_file_content", { fileId: bin.file.id })).content[0]!.text).toContain("not_inline");
  });

  it("other members' files and folders are 404 unless shared", async () => {
    const f = await uploadFile(t, bob, "secret.txt", "bob only", { mime: "text/plain" });
    const c = await connect(alice);
    for (const name of ["get_file_info", "read_file_content"]) {
      const r = await tool(c.access_token, name, { fileId: f.file.id });
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toContain("404");
    }
    const bf = (await (await t.call("/api/folders", { method: "POST", as: bob, body: t.json({ name: "b" }) })).json()) as { id: string };
    expect((await tool(c.access_token, "list_folder", { folderId: bf.id })).isError).toBe(true);
    expect((await tool(c.access_token, "upload_file", { name: "x.txt", content: "x", folderId: bf.id })).isError).toBe(true);
    expect((await tool(c.access_token, "search_files", { query: "secret" })).content[0]!.text).not.toContain(f.file.id);
    await t.call(`/api/files/${f.file.id}/sharing/members`, { method: "PUT", as: bob, body: t.json({ userIds: [alice.user.id] }) });
    expect((await tool(c.access_token, "read_file_content", { fileId: f.file.id })).content[0]!.text).toBe("bob only");
  });

  it("enforces size and quota, and frees the reservation when storage fails", async () => {
    const c = await connect(alice);
    expect((await tool(c.access_token, "upload_file", { name: "a.txt", content: "x".repeat(1024 * 1024 + 1) })).content[0]!.text).toContain("413");
    expect((await tool(c.access_token, "upload_file", { name: "a.txt" })).isError).toBe(true);
    expect((await tool(c.access_token, "upload_file", { name: "a.bin", contentBase64: "%%%" })).isError).toBe(true);
    await db().update(users).set({ quotaBytes: 2 }).where(eq(users.id, alice.user.id));
    expect((await tool(c.access_token, "upload_file", { name: "a.txt", content: "xyz" })).content[0]!.text).toContain("quota_exceeded");
    await db().update(users).set({ quotaBytes: 1000 }).where(eq(users.id, alice.user.id));
    const broken = setup({ beforeS3: async () => { throw new Error("host https://secret.r2.cloudflarestorage.com down"); } });
    broken.clock.t = t.clock.t;
    const prev = t;
    t = broken;
    const r = await tool(c.access_token, "upload_file", { name: "a.txt", content: "xyz" });
    t = prev;
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).not.toContain("cloudflarestorage");
    expect((await db().select().from(uploadSessions)).map((s) => s.state)).toEqual(["aborted"]);
  });

  it("an upload that fails after the copy leaves nothing behind in storage", async () => {
    const c = await connect(alice);
    const prev = t;
    let copied = false;
    let down = true;
    t = setup({
      beforeS3: async (r) => {
        if (down && copied) throw new Error("down"); // storage goes away right after CopyObject
        if (r.method === "PUT" && r.headers.has("x-amz-copy-source")) copied = true;
      },
    });
    t.clock.t = prev.clock.t;
    expect((await tool(c.access_token, "upload_file", { name: "a.txt", content: "xyz" })).isError).toBe(true);
    expect(copied).toBe(true);
    down = false;
    t.clock.t += 3600_000;
    await runCleanup({ ...t.ctx, env: testEnv });
    const left = await t.s3.store.keys();
    t = prev;
    expect(left).toEqual([]);
    expect(await db().select().from(objectDeletions)).toEqual([]);
  });

  it("failed queries are logged without their values", () => {
    expect(redact("Failed query: select ?\nparams: secret.txt,abc\nmore")).toBe("Failed query: select ?\nparams: [redacted]");
  });

  it("account policy applies: temporary password blocks the connection", async () => {
    const c = await connect(alice);
    await db().update(users).set({ mustChangePassword: true }).where(eq(users.id, alice.user.id));
    expect((await rpc(c.access_token, "tools/list")).status).toBe(403);
  });
});
