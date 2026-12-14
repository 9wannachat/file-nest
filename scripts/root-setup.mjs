// Create or recover the FileNest root account. Root can only be created here
// (Cloudflare account access), never through the web app.
//
//   node scripts/root-setup.mjs --email you@example.com --remote -c .wrangler/deploy.jsonc
//   node scripts/root-setup.mjs --email you@example.com --local
//   node scripts/root-setup.mjs --recover --remote -c .wrangler/deploy.jsonc
//
// Prints a temporary password ONCE (valid 24 h). The first sign-in must replace it
// and then enroll an authenticator app (TOTP). Run it yourself in a terminal so the
// temporary password is only ever seen by you.
//
// Requires APP_ENCRYPTION_KEY to be set on the Worker (2FA secrets are encrypted with it).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateTempPassword, normalizeRootEmail, rootInitSql, rootRecoverSql } from "./root-sql.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (i === -1) return undefined;
  return args[i].includes("=") ? args[i].slice(name.length + 1) : args[i + 1];
};
const die = (msg) => {
  console.error(msg);
  process.exit(1);
};

const recover = flag("--recover");
const where = flag("--remote") ? "--remote" : flag("--local") ? "--local" : null;
if (!where || (flag("--remote") && flag("--local"))) die("Pass exactly one of --remote or --local.");
const config = option("-c") ?? option("--config") ?? "wrangler.jsonc";
const iterations = Number(process.env.PASSWORD_PBKDF2_ITERATIONS ?? 100_000);
const quotaBytes = Number(process.env.DEFAULT_QUOTA_BYTES ?? 10 * 1024 ** 3);

// --persist-to: local state directory (e.g. an isolated copy for testing).
const persist = where === "--local" && option("--persist-to") ? ["--persist-to", option("--persist-to")] : [];

function wrangler(extra) {
  return execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", where, "-c", config, ...persist, ...extra], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function query(sql) {
  const out = wrangler(["--json", "--command", sql]);
  const json = JSON.parse(out.slice(out.indexOf("[")));
  return json[0]?.results ?? [];
}

function run(statements) {
  // Generated SQL holds a password hash, never the password; keep it private and short-lived anyway.
  const dir = mkdtempSync(join(tmpdir(), "filenest-root-"));
  const file = join(dir, "root.sql");
  try {
    writeFileSync(file, statements.join("\n"), { mode: 0o600 });
    wrangler(["--file", file, "--yes"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const now = Date.now();
const password = generateTempPassword();
let email;
let expiresAt;
try {
  const [root] = query("SELECT email FROM users WHERE is_root = 1");
  if (recover) {
    if (!root) die("There is no root account yet. Create it first with --email.");
    const r = await rootRecoverSql({ email: root.email, password, now, iterations });
    expiresAt = r.expiresAt;
    run(r.statements);
    email = root.email;
  } else {
    email = normalizeRootEmail(option("--email"));
    if (root) die(`A root account already exists (${root.email}). Use --recover to reset its sign-in.`);
    const [taken] = query(`SELECT 1 AS x FROM users WHERE email = '${email.replace(/'/g, "''")}'`);
    if (taken) die("That email already belongs to a member. Use a different address for root.");
    const r = await rootInitSql({ email, password, now, iterations, quotaBytes });
    expiresAt = r.expiresAt;
    run(r.statements);
  }
  const [check] = query("SELECT email, must_change_password AS m, temp_password_expires_at AS e FROM users WHERE is_root = 1");
  if (!check || check.email !== email || check.m !== 1 || check.e !== expiresAt) die("Root was not written as expected; nothing to show. Check the database and retry.");
} catch (err) {
  // wrangler's stderr can be long; the first lines carry the reason.
  // Never echo a password hash or salt that wrangler may quote from the SQL.
  const detail = String(err?.stderr || err?.message || err)
    .replace(/pbkdf2_sha256\$[^'\s]+/g, "pbkdf2_sha256$<redacted>")
    .replace(/'[A-Za-z0-9_-]{22}'/g, "'<redacted>'")
    .split("\n")
    .slice(0, 8)
    .join("\n");
  die(`root-setup failed:\n${detail}`);
}

console.log(`\nRoot account ${recover ? "recovered" : "created"} (${where.slice(2)}).`);
console.log(`  Email:              ${email}`);
console.log(`  Temporary password: ${password}`);
console.log(`  Expires:            ${new Date(expiresAt).toISOString()}`);
console.log("\nSign in, replace the temporary password, then set up your authenticator app.");
console.log("This password is not stored anywhere and will not be shown again.\n");
