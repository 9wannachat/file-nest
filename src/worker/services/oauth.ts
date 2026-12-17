/**
 * OAuth 2.1 authorization server for the remote MCP endpoint (/mcp).
 *
 *  register  -> public client (no secret) with fixed redirect URIs
 *  authorize -> validated request stored in D1; the SPA page /connect asks for consent
 *  decide    -> signed-in member approves: grant + single-use code (60 s)
 *  token     -> code + PKCE verifier => access (1 h) + refresh (30 days, rotating)
 *
 * Tokens work on /mcp only: their prefixes never match the PAT format /api accepts.
 * Replaying a code or a rotated refresh token revokes the whole connection.
 */
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { oauthClients, oauthGrants, oauthRequests, oauthTokens, users, type OauthGrant, type User } from "../db/schema.ts";
import type { Db } from "../env.ts";
import { randomToken, sha256B64url, sha256Hex, timingSafeEqual } from "../lib/crypto.ts";
import { conflict, HttpError, notFound } from "../lib/errors.ts";
import { auditInsert } from "./audit.ts";
import { SCOPES, TOKEN_RATE_PER_MINUTE, type Scope } from "./tokens.ts";

export const ACCESS_PREFIX = "fnmcp_";
export const REFRESH_PREFIX = "fnmcpr_";
const ACCESS_RE = /^fnmcp_[A-Za-z0-9_-]{43}$/;
const REFRESH_RE = /^fnmcpr_[A-Za-z0-9_-]{43}$/;
const PKCE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

export const REQUEST_TTL_MS = 10 * 60_000;
export const CODE_TTL_MS = 60_000;
export const ACCESS_TTL_MS = 3600_000;
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;
export const MAX_GRANTS_PER_USER = 50;
export const MAX_UNAPPROVED_CLIENTS = 200;
export const MAX_PENDING_PER_CLIENT = 100;
const MAX_PENDING = 5000;
const UNUSED_CLIENT_TTL_MS = 24 * 3600_000;
const ENDED_GRANT_KEEP_MS = 90 * 24 * 3600_000;

/** Error in the RFC 6749 shape. */
export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 429 = 400,
  ) {
    super(message);
  }
}

const isLoopback = (u: URL) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

function parseRedirect(v: unknown): URL | null {
  if (typeof v !== "string" || v.length > 500 || v.includes("#")) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  return u.protocol === "https:" || isLoopback(u) ? u : null;
}

/** Exact match; only the port of a loopback URI may differ (RFC 8252 §7.3, native apps). */
export function redirectAllowed(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  const want = parseRedirect(requested);
  if (!want || !isLoopback(want)) return false;
  return registered.some((r) => {
    const have = parseRedirect(r);
    return !!have && isLoopback(have) && have.hostname === want.hostname && have.pathname === want.pathname && have.search === want.search;
  });
}

// ---------- clients ----------

export async function registerClient(db: Db, input: Record<string, unknown>, now: number) {
  const uris = input.redirect_uris;
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 10 || !uris.every((u) => parseRedirect(u))) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https URLs, or http on localhost");
  }
  // The name is shown on the consent page: no control, bidi or other invisible characters.
  const raw = typeof input.client_name === "string" ? input.client_name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim() : "";
  const name = [...raw].slice(0, 40).join("") || "MCP client";
  const row = { id: crypto.randomUUID(), name, redirectUris: JSON.stringify([...new Set(uris as string[])]), createdAt: now };
  await db.insert(oauthClients).values(row);
  // Registration is open, so clients nobody approved are bounded by dropping the oldest;
  // refusing new ones instead would let a flood lock everybody out.
  await db.$client
    .prepare(
      `DELETE FROM oauth_clients WHERE id IN (
         SELECT c.id FROM oauth_clients c WHERE NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = c.id)
         ORDER BY c.created_at DESC, c.rowid DESC LIMIT -1 OFFSET ?1)`,
    )
    .bind(MAX_UNAPPROVED_CLIENTS)
    .run();
  return {
    client_id: row.id,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: JSON.parse(row.redirectUris) as string[],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

// ---------- authorization requests ----------

export type AuthorizeResult = { ok: true; requestId: string } | { ok: false; error: string };

function backToClient(redirectUri: string, issuer: string, params: Record<string, string | null | undefined>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  u.searchParams.set("iss", issuer); // RFC 9207: lets the client detect mix-ups
  return u.toString();
}

export const isResource = (v: string, origin: string) => v === `${origin}/mcp` || v === `${origin}/mcp/` || v === origin || v === `${origin}/`;

export async function startAuthorization(db: Db, q: URLSearchParams, origin: string, now: number): Promise<AuthorizeResult> {
  const clientId = q.get("client_id") ?? "";
  const redirectUri = q.get("redirect_uri") ?? "";
  const client = await db.select().from(oauthClients).where(eq(oauthClients.id, clientId)).get();
  if (!client || !redirectAllowed(JSON.parse(client.redirectUris) as string[], redirectUri)) return { ok: false, error: "invalid_client" };

  // Errors stay on our own page. Anyone can register a client, so bouncing straight back
  // to its redirect URI would make this an open redirector (RFC 9700 §4.11.2).
  const fail = (error: string): AuthorizeResult => ({ ok: false, error });
  const state = q.get("state");
  if (state && state.length > 2000) return fail("invalid_request");
  if (q.get("response_type") !== "code") return fail("unsupported_response_type");
  const challenge = q.get("code_challenge") ?? "";
  if (q.get("code_challenge_method") !== "S256" || !PKCE_RE.test(challenge)) return fail("invalid_request");
  if (!q.getAll("resource").every((r) => isResource(r, origin))) return fail("invalid_target");
  const asked = (q.get("scope") ?? "").split(" ").filter(Boolean);
  const known = SCOPES.filter((x) => asked.includes(x));
  if (asked.length && !known.length) return fail("invalid_scope");
  // Reading is always part of a connection; writing is the member's choice on the consent page.
  const scopes: Scope[] = !asked.length || known.includes("files:write") ? [...SCOPES] : ["files:read"];

  const requestId = randomToken(32);
  // Caps are checked in the same statement, so parallel requests cannot pass them.
  const stored = await db.$client
    .prepare(
      `INSERT INTO oauth_requests (id, client_id, redirect_uri, scopes, state, code_challenge, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
       WHERE (SELECT count(*) FROM oauth_requests WHERE client_id = ?2 AND expires_at > ?7 AND decided_at IS NULL) < ?9
         AND (SELECT count(*) FROM oauth_requests WHERE expires_at > ?7 AND decided_at IS NULL) < ?10`,
    )
    .bind(requestId, client.id, redirectUri, scopes.join(" "), state, challenge, now, now + REQUEST_TTL_MS, MAX_PENDING_PER_CLIENT, MAX_PENDING)
    .run();
  return stored.meta.changes === 1 ? { ok: true, requestId } : fail("temporarily_unavailable");
}

async function pendingRequest(db: Db, id: string, now: number) {
  const row = await db
    .select({ r: oauthRequests, name: oauthClients.name })
    .from(oauthRequests)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthRequests.clientId))
    .where(and(eq(oauthRequests.id, id), isNull(oauthRequests.decidedAt), gt(oauthRequests.expiresAt, now)))
    .get();
  if (!row) throw new HttpError(410, "connect_expired", "This connection request has expired. Start again from your app.");
  return row;
}

export async function describeRequest(db: Db, id: string, now: number) {
  const { r, name } = await pendingRequest(db, id, now);
  const u = new URL(r.redirectUri);
  return { clientName: name, redirectHost: u.host, loopback: isLoopback(u), scopes: r.scopes.split(" ") };
}

/** The member's answer. Returns the URL that takes the browser back to the app. */
export async function decideRequest(db: Db, user: User, sessionId: string, id: string, input: { approve?: unknown; write?: unknown }, issuer: string, now: number) {
  const { r } = await pendingRequest(db, id, now);
  const approve = input.approve === true;
  if (approve) {
    const active = await db
      .select({ n: sql<number>`count(*)` })
      .from(oauthGrants)
      .where(and(eq(oauthGrants.userId, user.id), isNull(oauthGrants.revokedAt), gt(oauthGrants.expiresAt, now)))
      .get();
    if ((active?.n ?? 0) >= MAX_GRANTS_PER_USER) throw conflict("too_many_connections", "Disconnect an app in Settings first");
  }
  // Claim first: one answer per request, also under concurrency.
  const claimed = await db
    .update(oauthRequests)
    .set({ decidedAt: now })
    .where(and(eq(oauthRequests.id, id), isNull(oauthRequests.decidedAt)))
    .returning({ id: oauthRequests.id })
    .get();
  if (!claimed) throw new HttpError(410, "connect_expired", "This connection request has expired. Start again from your app.");
  if (!approve) return { redirectTo: backToClient(r.redirectUri, issuer, { error: "access_denied", state: r.state }) };

  const scopes = r.scopes.split(" ").filter((s) => s !== "files:write" || input.write === true).join(" ");
  const code = randomToken(32);
  const grantId = crypto.randomUUID();
  const granted = "EXISTS (SELECT 1 FROM oauth_grants WHERE id = ?1)";
  const d1 = db.$client;
  const [inserted] = await d1.batch([
    // Created now, so a ban or password reset before the exchange also revokes it. Conditional on
    // the session, so one that a concurrent reset just ended cannot leave a connection behind.
    d1
      .prepare(
        `INSERT INTO oauth_grants (id, user_id, client_id, redirect_host, scopes, created_at, expires_at, window_count)
         SELECT ?1, u.id, ?3, ?4, ?5, ?6, ?7, 0 FROM users u JOIN sessions s ON s.user_id = u.id
         WHERE u.id = ?2 AND u.status = 'active' AND s.id = ?8`,
      )
      .bind(grantId, user.id, r.clientId, new URL(r.redirectUri).host, scopes, now, now + CODE_TTL_MS, sessionId),
    d1.prepare(`UPDATE oauth_requests SET grant_id = ?1, code_hash = ?2, code_expires_at = ?3 WHERE id = ?4 AND ${granted}`).bind(grantId, await sha256Hex(code), now + CODE_TTL_MS, id),
    d1
      .prepare(
        `INSERT INTO audit_events (id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
         SELECT ?2, ?3, 'oauth.connect', 'oauth_grant', ?1, ?4, ?5 WHERE ${granted}`,
      )
      .bind(grantId, crypto.randomUUID(), user.id, JSON.stringify({ scopes }), now),
  ]);
  if (inserted!.meta.changes !== 1) throw new HttpError(401, "unauthenticated", "Sign in required");
  return { redirectTo: backToClient(r.redirectUri, issuer, { code, state: r.state }) };
}

// ---------- tokens ----------

async function newPair() {
  const access = ACCESS_PREFIX + randomToken(32);
  const refresh = REFRESH_PREFIX + randomToken(32);
  return { access, refresh, accessHash: await sha256Hex(access), refreshHash: await sha256Hex(refresh) };
}

const tokenResponse = (p: { access: string; refresh: string }, scope: string) => ({
  access_token: p.access,
  token_type: "Bearer",
  expires_in: ACCESS_TTL_MS / 1000,
  refresh_token: p.refresh,
  scope,
});

const invalidGrant = () => new OAuthError("invalid_grant", "The code or refresh token is invalid, expired or revoked");

async function revokeReplayed(db: Db, g: { id: string; userId: string }, now: number) {
  const r = await db.update(oauthGrants).set({ revokedAt: now }).where(and(eq(oauthGrants.id, g.id), isNull(oauthGrants.revokedAt))).returning({ id: oauthGrants.id }).get();
  if (r) await auditInsert(db, now, g.userId, "oauth.disconnect", "oauth_grant", g.id, { reason: "replay" });
}

export async function exchangeToken(db: Db, form: URLSearchParams, origin: string, now: number) {
  const clientId = form.get("client_id") ?? "";
  if (!clientId) throw new OAuthError("invalid_client", "client_id is required", 401);
  const client = await db.select({ id: oauthClients.id }).from(oauthClients).where(eq(oauthClients.id, clientId)).get();
  if (!client) throw new OAuthError("invalid_client", "Unknown client", 401);
  if (!form.getAll("resource").every((r) => isResource(r, origin))) throw new OAuthError("invalid_target", "Unknown resource");
  switch (form.get("grant_type")) {
    case "authorization_code":
      return exchangeCode(db, clientId, form, now);
    case "refresh_token":
      return refresh(db, clientId, form.get("refresh_token") ?? "", now);
    default:
      throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token");
  }
}

async function exchangeCode(db: Db, clientId: string, form: URLSearchParams, now: number) {
  const verifier = form.get("code_verifier") ?? "";
  const row = await db
    .select({ r: oauthRequests, g: oauthGrants, status: users.status })
    .from(oauthRequests)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthRequests.grantId))
    .innerJoin(users, eq(users.id, oauthGrants.userId))
    .where(eq(oauthRequests.codeHash, await sha256Hex(form.get("code") ?? "")))
    .get();
  if (!row || row.r.clientId !== clientId || form.get("redirect_uri") !== row.r.redirectUri) throw invalidGrant();
  if (!VERIFIER_RE.test(verifier) || !timingSafeEqual(await sha256B64url(verifier), row.r.codeChallenge)) throw invalidGrant();
  if (row.r.codeUsedAt) {
    await revokeReplayed(db, row.g, now);
    throw invalidGrant();
  }
  if ((row.r.codeExpiresAt ?? 0) <= now || row.g.revokedAt || row.status !== "active") throw invalidGrant();
  const claimed = await db
    .update(oauthRequests)
    .set({ codeUsedAt: now })
    .where(and(eq(oauthRequests.id, row.r.id), isNull(oauthRequests.codeUsedAt)))
    .returning({ id: oauthRequests.id })
    .get();
  if (!claimed) {
    await revokeReplayed(db, row.g, now);
    throw invalidGrant();
  }
  const p = await newPair();
  await db.batch([
    db.insert(oauthTokens).values({ tokenHash: p.accessHash, grantId: row.g.id, kind: "access", createdAt: now, expiresAt: now + ACCESS_TTL_MS }),
    db.insert(oauthTokens).values({ tokenHash: p.refreshHash, grantId: row.g.id, kind: "refresh", createdAt: now, expiresAt: now + REFRESH_TTL_MS }),
    db.update(oauthGrants).set({ expiresAt: now + REFRESH_TTL_MS }).where(eq(oauthGrants.id, row.g.id)),
  ]);
  return tokenResponse(p, row.g.scopes);
}

async function refresh(db: Db, clientId: string, raw: string, now: number) {
  if (!REFRESH_RE.test(raw)) throw invalidGrant();
  const hash = await sha256Hex(raw);
  const row = await db
    .select({ t: oauthTokens, g: oauthGrants, status: users.status })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
    .innerJoin(users, eq(users.id, oauthGrants.userId))
    .where(and(eq(oauthTokens.tokenHash, hash), eq(oauthTokens.kind, "refresh")))
    .get();
  if (!row || row.g.clientId !== clientId) throw invalidGrant();
  if (row.t.replacedBy) {
    await revokeReplayed(db, row.g, now);
    throw invalidGrant();
  }
  if (row.t.expiresAt <= now || row.g.revokedAt || row.status !== "active") throw invalidGrant();
  const p = await newPair();
  const d1 = db.$client;
  // One transaction: a failure must not burn the old token without issuing the new pair.
  // The inserts only happen for the caller that won the rotation.
  const won = "SELECT 1 FROM oauth_tokens WHERE token_hash = ?1 AND replaced_by = ?2";
  const insert = `INSERT INTO oauth_tokens (token_hash, grant_id, kind, created_at, expires_at) SELECT ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (${won})`;
  const [rotated] = await d1.batch([
    d1.prepare("UPDATE oauth_tokens SET replaced_by = ?2 WHERE token_hash = ?1 AND replaced_by IS NULL").bind(hash, p.refreshHash),
    d1.prepare(insert).bind(hash, p.refreshHash, p.accessHash, row.g.id, "access", now, now + ACCESS_TTL_MS),
    d1.prepare(insert).bind(hash, p.refreshHash, p.refreshHash, row.g.id, "refresh", now, now + REFRESH_TTL_MS),
    d1.prepare(`UPDATE oauth_grants SET expires_at = ?3 WHERE id = ?4 AND EXISTS (${won})`).bind(hash, p.refreshHash, now + REFRESH_TTL_MS, row.g.id),
  ]);
  if (rotated!.meta.changes !== 1) {
    await revokeReplayed(db, row.g, now);
    throw invalidGrant();
  }
  return tokenResponse(p, row.g.scopes);
}

/** RFC 7009. Revoking either token ends the connection; unknown tokens are not an error. */
export async function revokeByToken(db: Db, raw: string, now: number) {
  if (!ACCESS_RE.test(raw) && !REFRESH_RE.test(raw)) return;
  const row = await db
    .select({ id: oauthGrants.id, userId: oauthGrants.userId })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
    .where(and(eq(oauthTokens.tokenHash, await sha256Hex(raw)), isNull(oauthGrants.revokedAt)))
    .get();
  if (!row) return;
  await db.batch([
    db.update(oauthGrants).set({ revokedAt: now }).where(eq(oauthGrants.id, row.id)),
    auditInsert(db, now, row.userId, "oauth.disconnect", "oauth_grant", row.id),
  ]);
}

export type AccessResult = { ok: true; user: User; grant: OauthGrant } | { ok: false; status: 401 | 429 };

export async function authenticateAccess(db: Db, raw: string, now: number): Promise<AccessResult> {
  if (!ACCESS_RE.test(raw)) return { ok: false, status: 401 };
  const row = await db
    .select({ t: oauthTokens, g: oauthGrants, u: users })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
    .innerJoin(users, eq(users.id, oauthGrants.userId))
    .where(and(eq(oauthTokens.tokenHash, await sha256Hex(raw)), eq(oauthTokens.kind, "access")))
    .get();
  if (!row || row.t.expiresAt <= now || row.g.revokedAt || row.u.status !== "active") return { ok: false, status: 401 };
  const counted = await db.$client
    .prepare(
      `UPDATE oauth_grants SET
         window_count = CASE WHEN window_start IS NOT NULL AND window_start > ?1 THEN window_count + 1 ELSE 1 END,
         window_start = CASE WHEN window_start IS NOT NULL AND window_start > ?1 THEN window_start ELSE ?2 END,
         last_used_at = ?2
       WHERE id = ?3
       RETURNING window_count`,
    )
    .bind(now - 60_000, now, row.g.id)
    .first<{ window_count: number }>();
  if ((counted?.window_count ?? 0) > TOKEN_RATE_PER_MINUTE) return { ok: false, status: 429 };
  return { ok: true, user: row.u, grant: row.g };
}

// ---------- connected apps ----------

export async function listGrants(db: Db, userId: string, now: number) {
  const rows = await db
    .select({ g: oauthGrants, name: oauthClients.name })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
    .where(and(eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt), gt(oauthGrants.expiresAt, now)))
    .orderBy(desc(oauthGrants.createdAt));
  return rows.map(({ g, name }) => ({
    id: g.id,
    name,
    redirectHost: g.redirectHost,
    scopes: g.scopes.split(" "),
    createdAt: g.createdAt,
    lastUsedAt: g.lastUsedAt,
    expiresAt: g.expiresAt,
  }));
}

export async function revokeGrant(db: Db, user: User, id: string, now: number) {
  const g = await db.select().from(oauthGrants).where(and(eq(oauthGrants.id, id), eq(oauthGrants.userId, user.id))).get();
  if (!g) throw notFound();
  if (g.revokedAt) return;
  await db.batch([
    db.update(oauthGrants).set({ revokedAt: now }).where(eq(oauthGrants.id, id)),
    auditInsert(db, now, user.id, "oauth.disconnect", "oauth_grant", id),
  ]);
}

/** Statement for batches that cut a member off (ban, password reset, admin revoke). */
export const revokeAllGrants = (db: Db, userId: string, now: number) =>
  db.update(oauthGrants).set({ revokedAt: now }).where(and(eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt)));

export async function purgeOauth(db: Db, now: number) {
  const d1 = db.$client;
  await d1.batch([
    d1.prepare("DELETE FROM oauth_tokens WHERE expires_at < ?1").bind(now),
    // Used codes are kept a day so a replay still revokes the connection.
    d1.prepare("DELETE FROM oauth_requests WHERE expires_at < ?1").bind(now - 24 * 3600_000),
    d1.prepare("DELETE FROM oauth_requests WHERE expires_at < ?1 AND grant_id IS NULL").bind(now),
    d1.prepare("DELETE FROM oauth_grants WHERE expires_at < ?1 OR revoked_at < ?1").bind(now - ENDED_GRANT_KEEP_MS),
    d1
      .prepare(
        `DELETE FROM oauth_clients WHERE created_at < ?1
           AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = oauth_clients.id)`,
      )
      .bind(now - UNUSED_CLIENT_TTL_MS),
  ]);
}
