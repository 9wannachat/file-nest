// SQL for creating / recovering the root account. Shared by scripts/root-setup.mjs
// (runs it through `wrangler d1 execute`) and the Worker tests (run it on the test
// D1), so both exercise exactly the same statements. WebCrypto only: no Node APIs.
//
// `wrangler d1 execute` cannot bind parameters, so every value is either generated
// here (UUID, base64url hash/salt, integers) or validated against a strict pattern
// (email) before it is quoted.

export const TEMP_PASSWORD_TTL_MS = 24 * 3600_000;
const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const ROOT_ID = "(SELECT id FROM users WHERE is_root = 1)";

/** Root signs in with its password, so password sign-in must be on (also if it was turned off before root existed). */
const passwordSignInOn = (now) =>
  `INSERT INTO system_settings (key, value, updated_at, updated_by)
   SELECT 'passwordEnabled', 'true', ${int(now)}, NULL FROM users WHERE is_root = 1
   ON CONFLICT (key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at, updated_by = NULL;`;

/** Same as src/worker/services/authn.ts#attemptKey for a single part. */
async function attemptKey(part) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(part)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function base64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Same format as src/worker/lib/crypto.ts#hashPassword. */
async function hashPassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64url(salt), iterations }, key, 256);
  return `pbkdf2_sha256$${iterations}$${base64url(new Uint8Array(bits))}`;
}

/** 24 characters, 144 bits; shown once to whoever runs root-setup. */
export function generateTempPassword() {
  return base64url(crypto.getRandomValues(new Uint8Array(18)));
}

export function normalizeRootEmail(email) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error("--email must be a plain email address");
  return e;
}

const lit = (s) => {
  // Only ever called with validated or generated values; the escape is defense in depth.
  if (typeof s !== "string") throw new Error("internal: literal must be a string");
  return `'${s.replace(/'/g, "''")}'`;
};
const int = (n) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("internal: integer expected");
  return String(n);
};

async function credentialColumns(password, iterations, now) {
  if (!Number.isSafeInteger(iterations) || iterations < 10_000 || iterations > 100_000) {
    throw new Error("PBKDF2 iterations must be 10000–100000");
  }
  const salt = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(password, salt, iterations);
  if (!B64URL_RE.test(salt) || !/^pbkdf2_sha256\$\d+\$[A-Za-z0-9_-]+$/.test(hash)) throw new Error("internal: bad hash");
  return { salt, hash, expiresAt: now + TEMP_PASSWORD_TTL_MS };
}

/**
 * Create root (only if there is no root and the email is not taken), with a
 * temporary password that must be changed at first sign-in.
 */
export async function rootInitSql({ email, password, now, iterations = 100_000, quotaBytes = 10 * 1024 ** 3 }) {
  const e = normalizeRootEmail(email);
  const id = crypto.randomUUID();
  const { salt, hash, expiresAt } = await credentialColumns(password, iterations, now);
  return {
    id,
    expiresAt,
    statements: [
      `INSERT INTO users (id, email, name, role, status, quota_bytes, quota_unlimited, created_at, updated_at,
         password_hash, password_salt, password_updated_at, is_root, must_change_password, temp_password_expires_at)
       SELECT ${lit(id)}, ${lit(e)}, 'root', 'admin', 'active', ${int(quotaBytes)}, 0, ${int(now)}, ${int(now)},
         ${lit(hash)}, ${lit(salt)}, ${int(now)}, 1, 1, ${int(expiresAt)}
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_root = 1)
         AND NOT EXISTS (SELECT 1 FROM users WHERE email = ${lit(e)});`,
      `INSERT INTO audit_events (id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
       SELECT ${lit(crypto.randomUUID())}, NULL, 'member.root_setup', 'user', ${lit(id)}, NULL, ${int(now)}
       WHERE EXISTS (SELECT 1 FROM users WHERE id = ${lit(id)});`,
      passwordSignInOn(now),
    ],
  };
}

/**
 * Recover root: new temporary password, 2FA removed (re-enrolled after the
 * password change), unbanned, sign-in lockouts lifted, and every session,
 * challenge, recovery code, reset link, API token and linked provider of root
 * invalidated.
 */
export async function rootRecoverSql({ email, password, now, iterations = 100_000 }) {
  const e = normalizeRootEmail(email);
  const { salt, hash, expiresAt } = await credentialColumns(password, iterations, now);
  const accountKey = await attemptKey(e);
  return {
    expiresAt,
    statements: [
      `UPDATE users SET password_hash = ${lit(hash)}, password_salt = ${lit(salt)}, password_updated_at = ${int(now)},
         must_change_password = 1, temp_password_expires_at = ${int(expiresAt)},
         totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
         role = 'admin', status = 'active', banned_reason = NULL, banned_until = NULL, banned_by = NULL, updated_at = ${int(now)}
       WHERE is_root = 1;`,
      `DELETE FROM sessions WHERE user_id = ${ROOT_ID};`,
      `DELETE FROM mfa_challenges WHERE user_id = ${ROOT_ID};`,
      `DELETE FROM recovery_codes WHERE user_id = ${ROOT_ID};`,
      `UPDATE password_resets SET used_at = ${int(now)} WHERE user_id = ${ROOT_ID} AND used_at IS NULL;`,
      `UPDATE api_tokens SET revoked_at = ${int(now)} WHERE user_id = ${ROOT_ID} AND revoked_at IS NULL;`,
      `UPDATE oauth_grants SET revoked_at = ${int(now)} WHERE user_id = ${ROOT_ID} AND revoked_at IS NULL;`,
      // A provider account linked earlier (possibly by an attacker) must not survive recovery.
      `DELETE FROM user_identities WHERE user_id = ${ROOT_ID};`,
      `DELETE FROM oauth_states WHERE link_user_id = ${ROOT_ID};`,
      `DELETE FROM auth_attempts WHERE (key = ${ROOT_ID} AND scope IN ('password-change', 'mfa', 'mfa-enroll', 'reauth'))
         OR (scope = 'login-account' AND key = ${lit(accountKey)});`,
      passwordSignInOn(now),
      `INSERT INTO audit_events (id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
       SELECT ${lit(crypto.randomUUID())}, NULL, 'member.root_recover', 'user', id, NULL, ${int(now)} FROM users WHERE is_root = 1;`,
    ],
  };
}
