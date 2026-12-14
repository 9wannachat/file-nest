import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { apiTokens, auditEvents, sessions, userIdentities, users } from "../../src/worker/db/schema.ts";
import { resolveLogin } from "../../src/worker/services/members.ts";
import { getSettings } from "../../src/worker/services/settings.ts";
import { attemptKey, reserveAttempt } from "../../src/worker/services/authn.ts";
import { base32Decode, hotp, stepAt } from "../../src/worker/lib/totp.ts";
import { generateTempPassword, rootInitSql, rootRecoverSql, TEMP_PASSWORD_TTL_MS } from "../../scripts/root-sql.mjs";
import { db, login, makeUser, ORIGIN, resetDb, setup, testEnv, type Login } from "./helpers.ts";

let t: ReturnType<typeof setup>;
const ROOT_EMAIL = "root@example.test";
const NEW_PW = "a-Strong-passphrase-42";
// Tests run with 20,000 PBKDF2 rounds (see vitest env); the scripts default to 100,000.
const ITER = 20_000;

beforeEach(async () => {
  await resetDb();
  t = setup();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  t.call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "198.51.100.7", ...headers } });
const sessionCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith("__Host-fn_session="))?.split(";")[0];

async function exec(statements: string[]) {
  for (const s of statements) await testEnv.DB.prepare(s).run();
}

async function initRoot(email = ROOT_EMAIL) {
  const password = generateTempPassword();
  const r = await rootInitSql({ email, password, now: t.clock.t, iterations: ITER });
  await exec(r.statements);
  return { password, id: r.id };
}

const rootRow = async () => db().select().from(users).where(eq(users.isRoot, true)).get();

/** Password sign-in; returns a session usable with t.call({ as }). */
async function signIn(email: string, password: string): Promise<Login> {
  const r = await post("/auth/password/login", { email, password });
  expect(r.status).toBe(200);
  const cookie = sessionCookie(r)!;
  const me = (await (await t.call("/api/me", { headers: { Cookie: cookie } })).json()) as { csrfToken: string; user: { id: string } };
  const user = (await db().select().from(users).where(eq(users.id, me.user.id)).get())!;
  return { user, cookie, csrf: me.csrfToken };
}

/** Replaces the temporary password; on success `s` switches to the new session the server issued. */
async function changePassword(s: Login, currentPassword: string, newPassword = NEW_PW) {
  const r = await t.call("/api/account/password", { method: "PUT", as: s, body: t.json({ currentPassword, newPassword }) });
  const next = sessionCookie(r);
  if (r.status === 200 && next) {
    const me = (await (await t.call("/api/me", { headers: { Cookie: next } })).json()) as { csrfToken: string };
    Object.assign(s, { cookie: next, csrf: me.csrfToken, previousCookie: s.cookie });
  }
  return r;
}

async function enrollTotp(s: Login) {
  const setupRes = await t.call("/api/account/2fa/setup", { method: "POST", as: s, body: "{}" });
  expect(setupRes.status).toBe(200);
  const { secret } = (await setupRes.json()) as { secret: string };
  const code = await hotp(base32Decode(secret), stepAt(t.clock.t));
  const en = await t.call("/api/account/2fa/enable", { method: "POST", as: s, body: t.json({ code }) });
  expect(en.status).toBe(200);
  return secret;
}

describe("root-setup SQL", () => {
  it("creates exactly one root with a temporary password and an audit entry", async () => {
    const { id } = await initRoot("Root@Example.test");
    const u = (await rootRow())!;
    expect(u).toMatchObject({ id, email: ROOT_EMAIL, role: "admin", status: "active", isRoot: true, mustChangePassword: true });
    expect(u.tempPasswordExpiresAt).toBe(t.clock.t + TEMP_PASSWORD_TTL_MS);
    expect(u.passwordHash).toMatch(/^pbkdf2_sha256\$20000\$/);
    const audit = await db().select().from(auditEvents).where(eq(auditEvents.resourceId, id)).all();
    expect(audit.map((a) => a.action)).toEqual(["member.root_setup"]);
  });

  it("never creates a second root or takes an existing member's email", async () => {
    await makeUser({ email: "taken@example.test" });
    await initRoot("taken@example.test");
    expect(await rootRow()).toBeUndefined();
    await initRoot();
    await initRoot("second@example.test");
    const roots = await db().select().from(users).where(eq(users.isRoot, true)).all();
    expect(roots.map((r) => r.email)).toEqual([ROOT_EMAIL]);
    // The unique index also refuses a second root written by hand.
    await expect(makeUser({ isRoot: true })).rejects.toThrow();
  });

  it("rejects anything but a plain email", async () => {
    await expect(rootInitSql({ email: "x' OR 1=1 --@a.b", password: "p", now: 1, iterations: ITER })).rejects.toThrow(/email/);
  });
});

describe("root first sign-in", () => {
  it("forces a password change, then 2FA enrollment, then allows normal use", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);

    const me = (await (await t.call("/api/me", { as: s })).json()) as { passwordChangeRequired: boolean; user: { isRoot: boolean } };
    expect(me).toMatchObject({ passwordChangeRequired: true, user: { isRoot: true } });
    for (const [path, method] of [["/api/folders/root", "GET"], ["/api/account/2fa/setup", "POST"], ["/api/admin/members", "GET"], ["/api/tokens", "GET"]] as const) {
      const r = await t.call(path, { method, as: s, body: method === "POST" ? "{}" : undefined });
      expect(r.status, path).toBe(403);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe("password_change_required");
    }

    expect((await changePassword(s, "wrong-temporary-pw")).status).toBe(401);
    expect((await changePassword(s, password, password)).status).toBe(400); // same as the temporary one
    expect((await changePassword(s, password, "short")).status).toBe(400);
    expect((await changePassword(s, password)).status).toBe(200);
    const after = (await rootRow())!;
    expect(after).toMatchObject({ mustChangePassword: false, tempPasswordExpiresAt: null });

    // Root always needs 2FA, even with the policy set to optional.
    await t.call("/api/admin/settings", { method: "PUT", as: await login(await makeUser({ role: "admin" }), t.clock.t), body: t.json({ mfaPolicy: "optional" }) });
    const gated = await t.call("/api/folders/root", { as: s });
    expect(gated.status).toBe(403);
    expect(((await gated.json()) as { error: { code: string } }).error.code).toBe("mfa_setup_required");

    await enrollTotp(s);
    expect((await t.call("/api/folders/root", { as: s })).status).toBe(200);
    expect((await t.call("/api/admin/members", { as: s })).status).toBe(200);

    // The temporary password no longer works; the new one leads to the TOTP challenge.
    expect((await post("/auth/password/login", { email: ROOT_EMAIL, password })).status).toBe(401);
    const r = await post("/auth/password/login", { email: ROOT_EMAIL, password: NEW_PW });
    expect(((await r.json()) as { status: string }).status).toBe("mfa_required");
  });

  it("refuses an expired temporary password with the generic error", async () => {
    const { password } = await initRoot();
    t.clock.t += TEMP_PASSWORD_TTL_MS + 1;
    const r = await post("/auth/password/login", { email: ROOT_EMAIL, password });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("invalid_credentials");
  });

  it("keeps API tokens away from a member who must change the password", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    expect((await changePassword(s, password)).status).toBe(200);
    await enrollTotp(s);
    const created = await t.call("/api/tokens", { method: "POST", as: s, body: t.json({ name: "cli", scopes: ["files:read"], expiresInDays: 30 }) });
    expect(created.status).toBe(201);
    const { token } = (await created.json()) as { token: string };
    await db().update(users).set({ mustChangePassword: true }).where(eq(users.isRoot, true));
    const r = await t.call("/api/me", { headers: { Authorization: `Bearer ${token}` } });
    expect(r.status).toBe(403);
  });
});

describe("root is protected", () => {
  async function readyRoot() {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    expect((await changePassword(s, password)).status).toBe(200);
    await enrollTotp(s);
    return { root: (await rootRow())!, session: s };
  }

  it("other admins cannot demote, disable, ban, sign out, reset or revoke root", async () => {
    const { root } = await readyRoot();
    const admin = await login(await makeUser({ role: "admin" }), t.clock.t);
    const id = root.id;
    const attempts: [string, string, unknown][] = [
      [`/api/admin/members/${id}`, "PATCH", { role: "member" }],
      [`/api/admin/members/${id}`, "PATCH", { status: "disabled" }],
      [`/api/admin/members/${id}/ban`, "POST", { reason: "x" }],
      [`/api/admin/members/${id}/revoke-sessions`, "POST", {}],
      [`/api/admin/members/${id}/revoke-tokens`, "POST", {}],
      [`/api/admin/members/${id}/reset-2fa`, "POST", {}],
      [`/api/admin/members/${id}/password-reset`, "POST", {}],
    ];
    for (const [path, method, body] of attempts) {
      const r = await t.call(path, { method, as: admin, body: t.json(body) });
      expect(r.status, `${method} ${path} ${JSON.stringify(body)}`).toBe(403);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe("root_protected");
    }
    expect((await rootRow())!).toMatchObject({ role: "admin", status: "active", isRoot: true });
    expect((await rootRow())!.totpEnabledAt).not.toBeNull();
    // Quota is ordinary member data and stays editable.
    expect((await t.call(`/api/admin/members/${id}`, { method: "PATCH", as: admin, body: t.json({ quotaBytes: 1024 }) })).status).toBe(200);
    const list = (await (await t.call("/api/admin/members", { as: admin })).json()) as { members: { id: string; isRoot: boolean }[] };
    expect(list.members.find((m) => m.id === id)?.isRoot).toBe(true);
  });

  it("root cannot turn off its own 2FA, and password sign-in cannot be disabled", async () => {
    const { session } = await readyRoot();
    await db().update(sessions).set({ reauthAt: t.clock.t }).where(eq(sessions.userId, session.user.id));
    const r = await t.call("/api/account/2fa/disable", { method: "POST", as: session, body: "{}" });
    expect(r.status).toBe(409);
    const s = await t.call("/api/admin/settings", { method: "PUT", as: session, body: t.json({ passwordEnabled: false }) });
    expect(s.status).toBe(400);
  });
});

describe("root recovery", () => {
  it("issues a new temporary password and clears 2FA, sessions and tokens", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    expect((await changePassword(s, password)).status).toBe(200);
    await enrollTotp(s);
    expect((await t.call("/api/tokens", { method: "POST", as: s, body: t.json({ name: "cli", scopes: ["files:read"], expiresInDays: 30 }) })).status).toBe(201);
    await db().update(users).set({ status: "disabled", bannedReason: "oops" }).where(eq(users.isRoot, true));

    const temp = generateTempPassword();
    await exec((await rootRecoverSql({ email: ROOT_EMAIL, password: temp, now: t.clock.t, iterations: ITER })).statements);

    const u = (await rootRow())!;
    expect(u).toMatchObject({ status: "active", bannedReason: null, mustChangePassword: true, totpEnabledAt: null, totpSecretEnc: null });
    expect(await db().select().from(sessions).where(eq(sessions.userId, u.id)).all()).toHaveLength(0);
    expect((await db().select().from(apiTokens).where(eq(apiTokens.userId, u.id)).all()).every((k) => k.revokedAt !== null)).toBe(true);
    expect((await t.call("/api/me", { as: s })).status).toBe(401);
    expect((await post("/auth/password/login", { email: ROOT_EMAIL, password: NEW_PW })).status).toBe(401);

    const again = await signIn(ROOT_EMAIL, temp);
    expect(((await (await t.call("/api/me", { as: again })).json()) as { passwordChangeRequired: boolean }).passwordChangeRequired).toBe(true);
  });
});

describe("security audit regressions", () => {
  async function readyRoot() {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    expect((await changePassword(s, password)).status).toBe(200);
    return { password };
  }

  it("root never signs in or links through a provider, and recovery removes linked providers", async () => {
    await initRoot();
    const root = (await rootRow())!;
    await db().insert(userIdentities).values({ provider: "google", subject: "g-attacker", userId: root.id, email: "x@example.test", createdAt: t.clock.t });
    const cfg = t.ctx.config;
    expect(await resolveLogin(db(), { provider: "google", subject: "g-attacker", email: "x@example.test", emailVerified: true, name: "x" }, cfg, undefined, t.clock.t)).toMatchObject({ ok: false });
    expect(await resolveLogin(db(), { provider: "google", subject: "g-new", email: ROOT_EMAIL, emailVerified: true, name: "x" }, cfg, undefined, t.clock.t)).toMatchObject({ ok: false });

    await exec((await rootRecoverSql({ email: ROOT_EMAIL, password: generateTempPassword(), now: t.clock.t, iterations: ITER })).statements);
    expect(await db().select().from(userIdentities).where(eq(userIdentities.userId, root.id)).all()).toHaveLength(0);
  });

  it("root cannot connect a provider from Settings", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    expect((await changePassword(s, password)).status).toBe(200);
    await enrollTotp(s);
    const r = await t.call("/api/account/identities/google", { method: "POST", as: s, body: "{}" });
    expect(r.status).toBe(403);
  });

  it("root-setup turns password sign-in back on", async () => {
    await testEnv.DB.prepare("INSERT INTO system_settings (key, value, updated_at) VALUES ('passwordEnabled', 'false', 1)").run();
    expect((await getSettings(db(), t.ctx.config)).passwordEnabled).toBe(false);
    const { password } = await initRoot();
    expect((await getSettings(db(), t.ctx.config)).passwordEnabled).toBe(true);
    expect((await post("/auth/password/login", { email: ROOT_EMAIL, password })).status).toBe(200);
  });

  it("an expired temporary password also ends the session it opened", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    t.clock.t += TEMP_PASSWORD_TTL_MS + 1;
    expect((await t.call("/api/me", { as: s })).status).toBe(401);
    expect((await changePassword(s, password)).status).toBe(401);
  });

  it("replacing the temporary password issues a new session", async () => {
    const { password } = await initRoot();
    const s = await signIn(ROOT_EMAIL, password);
    const old = s.cookie;
    expect((await changePassword(s, password)).status).toBe(200);
    const next = s.cookie;
    expect(next).not.toBe(old);
    expect((await t.call("/api/me", { headers: { Cookie: old } })).status).toBe(401);
    const me = await t.call("/api/me", { headers: { Cookie: next } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { passwordChangeRequired: boolean; mfa: { setupRequired: boolean } })).toMatchObject({ passwordChangeRequired: false, mfa: { setupRequired: true } });
  });

  it("recovery lifts root's account-wide sign-in lockout", async () => {
    await readyRoot();
    const key = await attemptKey(ROOT_EMAIL);
    for (let i = 0; i < 40; i++) await reserveAttempt(db(), "login-account", key, t.clock.t, 30);
    expect((await reserveAttempt(db(), "login-account", key, t.clock.t, 30)).ok).toBe(false);
    const temp = generateTempPassword();
    await exec((await rootRecoverSql({ email: ROOT_EMAIL, password: temp, now: t.clock.t, iterations: ITER })).statements);
    expect((await post("/auth/password/login", { email: ROOT_EMAIL, password: temp })).status).toBe(200);
  });
});
