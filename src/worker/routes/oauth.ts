/**
 * OAuth endpoints for MCP clients. They live under /auth so the service worker
 * (already installed ones too) and the asset router never answer for them.
 * None of them reads the session cookie: consent goes through /api/oauth, which
 * has the usual session + CSRF + 2FA checks.
 */
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { appOrigin, sessionOf } from "../auth/middleware.ts";
import type { AppEnv } from "../env.ts";
import { notFound } from "../lib/errors.ts";
import { attemptKey, reserveAttempt } from "../services/authn.ts";
import * as oauth from "../services/oauth.ts";
import { SCOPES } from "../services/tokens.ts";
import { idParam, jsonBody, now } from "./util.ts";

const REGISTRATIONS_PER_HOUR = 20;
const AUTHORIZATIONS_PER_HOUR = 60;

export const oauthRoutes = new Hono<AppEnv>();

oauthRoutes.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");
});
oauthRoutes.use("*", bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: "invalid_request", error_description: "Request too large" }, 413) }));
oauthRoutes.onError((e, c) => {
  if (e instanceof oauth.OAuthError) return c.json({ error: e.code, error_description: e.message }, e.status);
  throw e;
});

/** Per-network hourly budget. IPv6 counts per /64: one customer holds at least that many addresses. */
async function budget(c: Context<AppEnv>, scope: string, perHour: number) {
  const ip = c.req.header("CF-Connecting-IP") ?? "";
  const t = now(c);
  return reserveAttempt(c.get("db"), scope, await attemptKey(ip.includes(":") ? ipv6Prefix(ip) : ip, String(Math.floor(t / 3600_000))), t, perHour);
}

export function ipv6Prefix(ip: string): string {
  const [head = "", tail] = ip.toLowerCase().split("::");
  const h = head.split(":").filter(Boolean);
  const rest = tail === undefined ? [] : tail.split(":").filter(Boolean);
  const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - rest.length)).fill("0"), ...rest];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

oauthRoutes.post("/register", async (c) => {
  const b = await budget(c, "oauth-register", REGISTRATIONS_PER_HOUR);
  if (!b.ok) {
    c.header("Retry-After", String(Math.ceil(b.retryAfterMs / 1000)));
    throw new oauth.OAuthError("temporarily_unavailable", "Too many registrations; try again later", 429);
  }
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new oauth.OAuthError("invalid_client_metadata", "Expected a JSON object");
  return c.json(await oauth.registerClient(c.get("db"), body as Record<string, unknown>, now(c)), 201);
});

oauthRoutes.get("/authorize", async (c) => {
  if (!(await budget(c, "oauth-authorize", AUTHORIZATIONS_PER_HOUR)).ok) return c.redirect("/connect?error=temporarily_unavailable", 302);
  const r = await oauth.startAuthorization(c.get("db"), new URL(c.req.url).searchParams, appOrigin(c), now(c));
  return c.redirect(r.ok ? `/connect?request=${r.requestId}` : `/connect?error=${r.error}`, 302);
});

async function form(c: Context<AppEnv>) {
  if (!(c.req.header("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new oauth.OAuthError("invalid_request", "Expected application/x-www-form-urlencoded");
  }
  return new URLSearchParams(new TextDecoder().decode(await c.req.arrayBuffer()));
}

oauthRoutes.post("/token", async (c) => c.json(await oauth.exchangeToken(c.get("db"), await form(c), appOrigin(c), now(c))));
oauthRoutes.post("/revoke", async (c) => {
  await oauth.revokeByToken(c.get("db"), (await form(c)).get("token") ?? "", now(c));
  return c.body(null, 200);
});

// ---------- discovery (RFC 8414, RFC 9728) ----------

export const wellKnown = new Hono<AppEnv>();

const protectedResource = (c: Context<AppEnv>) => {
  const origin = appOrigin(c);
  return c.json({
    resource: `${origin}/mcp`,
    resource_name: "FileNest",
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
  });
};
wellKnown.get("/oauth-protected-resource", protectedResource);
wellKnown.get("/oauth-protected-resource/mcp", protectedResource);
wellKnown.get("/oauth-authorization-server", (c) => {
  const origin = appOrigin(c);
  return c.json({
    issuer: origin,
    authorization_endpoint: `${origin}/auth/oauth/authorize`,
    token_endpoint: `${origin}/auth/oauth/token`,
    registration_endpoint: `${origin}/auth/oauth/register`,
    revocation_endpoint: `${origin}/auth/oauth/revoke`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
});

// ---------- consent + connected apps (browser session only, mounted under /api) ----------

export const oauthConsent = new Hono<AppEnv>();

function requestId(c: Context<AppEnv>) {
  const v = c.req.param("id") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(v)) throw notFound();
  return v;
}
oauthConsent.get("/requests/:id", async (c) => {
  sessionOf(c);
  return c.json(await oauth.describeRequest(c.get("db"), requestId(c), now(c)));
});
oauthConsent.post("/requests/:id", async (c) => {
  const { user, session } = sessionOf(c);
  return c.json(await oauth.decideRequest(c.get("db"), user, session!.id, requestId(c), await jsonBody(c), appOrigin(c), now(c)));
});
oauthConsent.get("/connections", async (c) => c.json({ connections: await oauth.listGrants(c.get("db"), sessionOf(c).user.id, now(c)) }));
oauthConsent.delete("/connections/:id", async (c) => {
  await oauth.revokeGrant(c.get("db"), sessionOf(c).user, idParam(c), now(c));
  return c.json({ ok: true });
});
