// Writes wrangler.jsonc from wrangler.example.jsonc + environment variables, for
// CI / Cloudflare Workers Builds where the git-ignored wrangler.jsonc does not
// exist and the template's placeholder D1 id would otherwise be deployed.
//
//   node scripts/write-wrangler-config.mjs [--out <file.jsonc>] [--force]
//
// --out writes elsewhere (e.g. .wrangler/deploy.jsonc) so remote commands can
// use `-c <file>` without touching the local-dev wrangler.jsonc, whose D1 id
// also keys the local database state.
//
// Required: D1_DATABASE_ID, APP_ORIGIN
// Optional: WORKER_NAME, CUSTOM_DOMAIN, BOOTSTRAP_ADMIN_EMAIL, GOOGLE_CLIENT_ID,
//   MICROSOFT_CLIENT_ID, MICROSOFT_TENANT_ID, GITHUB_CLIENT_ID and the numeric
//   limits listed in NUMERIC_VARS. Secrets never go here: use `wrangler secret put`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const TEMPLATE = "wrangler.example.jsonc";
const OUT = outPath(process.argv.slice(2));
const NUMERIC_VARS = [
  "MAX_UPLOAD_BYTES",
  "MULTIPART_THRESHOLD_BYTES",
  "MULTIPART_PART_BYTES",
  "DEFAULT_QUOTA_BYTES",
  "UPLOAD_RATE_PER_HOUR",
  "TRASH_RETENTION_DAYS",
  "PASSWORD_PBKDF2_ITERATIONS",
];

const errors = [];
const env = (name) => process.env[name]?.trim() || undefined;
const fail = (msg) => errors.push(msg);

/** Strips // and /* *\/ comments and trailing commas, leaving string contents (e.g. URLs) intact. */
function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
      if (i === 0) throw new Error("unterminated block comment");
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

if (existsSync(OUT) && !process.argv.includes("--force")) {
  console.error(`${OUT} already exists; pass --force to overwrite it.`);
  process.exit(1);
}

const config = parseJsonc(readFileSync(TEMPLATE, "utf8"));
const vars = config.vars;
// Wrangler resolves these relative to the config file, not the working directory.
const outDir = dirname(resolve(OUT));
const rebase = (p) => relative(outDir, resolve(p)).split("\\").join("/") || ".";
config.main = rebase(config.main);
config.$schema = rebase(config.$schema);
for (const db of config.d1_databases) db.migrations_dir = rebase(db.migrations_dir);

const dbId = env("D1_DATABASE_ID");
if (!dbId) fail("D1_DATABASE_ID is required (from `wrangler d1 create filenest` or `wrangler d1 list`).");
else if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dbId) || /^[0-]+$/.test(dbId))
  fail("D1_DATABASE_ID must be a real D1 database UUID.");
else config.d1_databases[0].database_id = dbId;

const origin = env("APP_ORIGIN");
let parsedOrigin;
try {
  parsedOrigin = origin && new URL(origin);
} catch {
  // reported below
}
if (!origin) fail("APP_ORIGIN is required, e.g. https://files.example.com.");
else if (!parsedOrigin || parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== origin)
  fail("APP_ORIGIN must be an https origin with no path or trailing slash.");
else vars.APP_ORIGIN = origin;

const name = env("WORKER_NAME");
if (name) {
  // Workers Builds rejects a deploy whose name differs from the connected Worker.
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) fail("WORKER_NAME must be a valid Worker name.");
  else config.name = name;
}

const domain = env("CUSTOM_DOMAIN");
if (domain) {
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain))
    fail("CUSTOM_DOMAIN must be a hostname, e.g. files.example.com.");
  else config.routes = [{ pattern: domain, custom_domain: true }];
}

const email = env("BOOTSTRAP_ADMIN_EMAIL");
if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("BOOTSTRAP_ADMIN_EMAIL is not an email address.");
// An unset optional value drops the template placeholder instead of deploying it.
setOrDrop("BOOTSTRAP_ADMIN_EMAIL", email);
for (const key of ["GOOGLE_CLIENT_ID", "MICROSOFT_CLIENT_ID", "MICROSOFT_TENANT_ID", "GITHUB_CLIENT_ID"])
  setOrDrop(key, env(key));

for (const key of NUMERIC_VARS) {
  const value = env(key);
  if (value === undefined) continue;
  if (!/^\d+$/.test(value)) fail(`${key} must be a whole number.`);
  else vars[key] = value;
}

if (errors.length) {
  console.error(`Cannot write ${OUT}:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}

const providers = ["GOOGLE_CLIENT_ID", "MICROSOFT_CLIENT_ID", "GITHUB_CLIENT_ID"].filter((k) => vars[k]);
if (!providers.length) console.warn("warning: no OAuth client ID set; Google, Microsoft and GitHub sign-in will be off.");

mkdirSync(outDir, { recursive: true });
writeFileSync(OUT, `${JSON.stringify(config, null, 2)}\n`);
// Print which keys were set, not their values.
console.log(`wrote ${OUT} (worker "${config.name}", vars: ${Object.keys(vars).sort().join(", ")})`);

function setOrDrop(key, value) {
  if (value) vars[key] = value;
  else delete vars[key];
}

function outPath(args) {
  const i = args.findIndex((a) => a === "--out" || a.startsWith("--out="));
  if (i === -1) return "wrangler.jsonc";
  const value = args[i].startsWith("--out=") ? args[i].slice(6) : args[i + 1];
  if (!value || !/\.jsonc?$/.test(value)) {
    console.error("--out needs a .json or .jsonc file path.");
    process.exit(1);
  }
  return value;
}
