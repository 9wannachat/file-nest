# FileNest

Self-hosted file manager for you and your team, running entirely on **your own Cloudflare account** (Workers, D1, R2) with **your own Google OAuth** client.

> **Status: in development (v0.1.0-dev).** All features below are implemented and covered by local tests (Worker in workerd, local D1, fake R2, Playwright).
> They have **not yet been verified against real Cloudflare R2, real Google sign-in, or real iOS devices.** See [Acceptance status](#acceptance-status).

## Features

- Sign in with Google (OpenID Connect + PKCE) or email and password, with optional or enforced two-factor authentication (authenticator app + recovery codes)
- Invitation links, Admin and Member roles, and an Admin Console for members, bans, invitations, public links, settings, storage and audit
- Drive: folders, breadcrumb, name search, drag-and-drop upload with per-file progress and retry, rename, move, trash, restore
- **Large files**: files of 64 MiB or more upload in parts (4 at a time) straight to R2, can be paused and resumed, survive dropped connections, and continue after a reload or browser restart by choosing the same file again (up to ≈5 TB per file)
- Preview images, video, audio, PDF and text **streamed through the Worker** (Range/seek supported). R2 is never exposed to browsers for reads.
- Private by default. Share a file with specific members (view and download), or create a revocable public link (`/s/<token>`), optionally protected by a password.
- **AI assistants via MCP**: add `https://<your-domain>/mcp` to Claude or another MCP app and allow it in the browser (OAuth, no token to copy). For large files, a local MCP server lets Claude Code, Claude Desktop and other MCP clients download files into a working folder, process them with local tools (e.g. ffmpeg), and upload results back.
- Several R2 buckets, even in **different Cloudflare accounts**. The Admin chooses which one receives new uploads, without redeploying.
- Installable PWA. Only the app shell is cached; files and data are never stored offline.
- English or Thai interface (switch in the account menu, Settings or the sign-in page; shared-file pages follow it); Light, Dark or System theme; shadcn/ui interface with a collapsible sidebar, ⌘K search, list/grid views, sorting, type filter, details panel, drag-to-move and multi-select. Phones get a bottom navigation and bottom sheets.

## Architecture

```
Browser ── same origin ──► Cloudflare Worker (Hono)
   React SPA (static assets)      /auth/*  Google OIDC, sessions in D1
                                  /api/*   Drive, uploads, sharing, admin
                                  /mcp     AI assistants (OAuth tokens only)
                                  /s/*     public share links
Worker ── S3 API ──► R2 bucket(s)          D1: users, sessions, folders, files,
Browser ── presigned PUT (staging key only) ─► R2     shares, upload sessions, storage targets, audit
```

Upload flow: the Worker creates an upload session and pins its bucket and keys. The browser PUTs the file to a short-lived presigned URL for a random *staging* key. On finalize, the Worker checks the size, copies staging to a *final* key guarded by the source ETag (`x-amz-copy-source-if-match`), sniffs the content, and only then shows the file in the Drive. Finalize is idempotent and safe to retry.

Large files (≥ `MULTIPART_THRESHOLD_BYTES`, default 64 MiB) use R2 multipart instead: the Worker starts a multipart upload at the final key and hands out per-part presigned PUTs (exact length signed, 15 min) in batches. To resume, the client must present the same file fingerprint (SHA-256 of the first and last MiB plus the size); nothing about the upload is stored in the browser. On finalize the Worker lists the parts from R2 itself, checks every part's size, and completes with exactly those ETags. Unfinished multipart sessions stay resumable for 24 h after the last activity (7 days at most) and are then aborted, freeing the stored parts. A cancelled or expired large upload keeps its space reserved until its part URLs have expired (≈16 min), so parts sent after a cancel can never exceed a quota or capacity. Recommended safety net: an R2 lifecycle rule on each bucket that aborts incomplete multipart uploads after 7 days (R2 → bucket → Settings → Object lifecycle rules).

## Requirements

- Node.js ≥ 22 (24 recommended), pnpm ≥ 10
- A Cloudflare account (Workers, D1, R2)
- A Google Cloud project for OAuth

## Local development

```bash
pnpm install
```

```bash
pnpm setup:local
```

```bash
pnpm dev
```

- `setup:local` creates `wrangler.jsonc` and `.dev.vars` (both git-ignored; a fresh `APP_ENCRYPTION_KEY` is generated), applies D1 migrations locally, and adds a local storage target.
- `pnpm dev` starts a **fake R2** on `http://localhost:9000` (files in `.dev-data/`) and the app on `http://localhost:8788`.
- Open `http://localhost:8788/auth/dev-login` to sign in as `BOOTSTRAP_ADMIN_EMAIL` without Google. Dev login only works when `ENVIRONMENT=development`, `DEV_AUTH=1` **and** the host is localhost.
- To use real Google locally, put your client ID/secret in `.dev.vars` and add `http://localhost:8788/auth/callback` as an authorized redirect URI (Microsoft/GitHub: `/auth/callback/microsoft`, `/auth/callback/github`).

## Deploy to Cloudflare (first R2 account)

All commands run from the repo. Replace placeholders. Nothing here runs automatically.

### 1. Worker config

```bash
cp wrangler.example.jsonc wrangler.jsonc
```

Edit `wrangler.jsonc`:
- `vars.APP_ORIGIN`: your public origin, e.g. `https://files.example.com` (no trailing slash)
- `vars.GOOGLE_CLIENT_ID`: from step 3
- `vars.BOOTSTRAP_ADMIN_EMAIL`: the Google email of the first Admin
- Optional: `MAX_UPLOAD_BYTES` (default 512 MiB; max ≈ 5 TB; above 5 GiB only clients with multipart support — the web app and MCP server — can upload), `MULTIPART_THRESHOLD_BYTES` (64 MiB), `MULTIPART_PART_BYTES` (16 MiB, at least 5 MiB), `DEFAULT_QUOTA_BYTES` (10 GiB), `UPLOAD_RATE_PER_HOUR` (100), `TRASH_RETENTION_DAYS` (30)
- Custom domain (recommended): add `"routes": [{ "pattern": "files.example.com", "custom_domain": true }]`

### 2. D1

```bash
pnpm exec wrangler d1 create filenest
```

Put the returned `database_id` into `wrangler.jsonc`, then:

```bash
pnpm db:migrate:remote
```

If the same checkout also runs `pnpm dev`, keep `wrangler.jsonc` on the template's placeholder id instead: the local database is keyed by that id, so changing it starts local dev on an empty database. Write a separate deploy config (`.wrangler/` is git-ignored) and point remote commands at it:

```bash
D1_DATABASE_ID=<database_id> APP_ORIGIN=https://files.example.com node scripts/write-wrangler-config.mjs --out .wrangler/deploy.jsonc
```

```bash
pnpm exec wrangler d1 migrations apply DB --remote -c .wrangler/deploy.jsonc
```

### 3. Google OAuth

1. Google Cloud Console → APIs & Services → OAuth consent screen: configure (External or Internal), scopes `openid`, `email`, `profile`.
2. Credentials → Create OAuth client ID → **Web application**.
3. Authorized redirect URI: `https://files.example.com/auth/callback` (exactly `APP_ORIGIN + /auth/callback`).
4. Copy the client ID into `wrangler.jsonc`, and store the secret:

```bash
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
```

### 3b. Optional: Microsoft and GitHub sign-in

Each provider appears on the sign-in page only when its client ID **and** secret are set; Admins can still switch each one off in *Admin Console → Settings*.

- **Microsoft (Entra ID)**: Azure portal → App registrations → New registration. Supported account types: *any organizational directory and personal Microsoft accounts* (or your tenant only). Redirect URI (Web): `APP_ORIGIN + /auth/callback/microsoft`. Create a client secret. Set `vars.MICROSOFT_CLIENT_ID`, optionally `vars.MICROSOFT_TENANT_ID` (GUID, restricts sign-in to that tenant), then `pnpm exec wrangler secret put MICROSOFT_CLIENT_SECRET`.
  Microsoft does not guarantee that the email in its token is verified, so a Microsoft account never attaches to an existing member by email. New members join with an invitation link **bound to their email**; existing members connect Microsoft from *Settings → Connected sign-in methods*.
- **GitHub**: Settings → Developer settings → OAuth Apps → New. Callback URL: `APP_ORIGIN + /auth/callback/github`. Set `vars.GITHUB_CLIENT_ID`, then `pnpm exec wrangler secret put GITHUB_CLIENT_SECRET`. FileNest uses the account's **primary, verified** email.

### 4. Encryption key (share links, 2FA and stored R2 keys)

Set it once and keep it. Changing it makes everyone set up 2FA again, stops old share links from being re-copied, and cuts access to every storage target whose R2 keys were entered in Admin until you enter them again. Anyone who has both the database and this key can read those R2 keys.

```bash
openssl rand -base64 32 | pnpm exec wrangler secret put APP_ENCRYPTION_KEY
```

### 5. R2 bucket, token and CORS

```bash
pnpm exec wrangler r2 bucket create filenest-files
```

- Dashboard → R2 → *Manage API tokens* → create a token with **Object Read & Write** limited to **this bucket only**. Note the Access Key ID and Secret Access Key.
- Enter the keys later in **Admin → Storage** (step 7). They are encrypted with `APP_ENCRYPTION_KEY` (AES-256-GCM) before they reach D1 and are never shown again; changing `APP_ENCRYPTION_KEY` means entering them again.
- Or keep them out of the database: pick a short credential ref, e.g. `MAIN`, store the keys as Worker Secrets, and turn on *Use Worker Secrets instead of entering keys* in the form:

```bash
pnpm exec wrangler secret put R2_MAIN_ACCESS_KEY_ID
```

```bash
pnpm exec wrangler secret put R2_MAIN_SECRET_ACCESS_KEY
```

- CORS (browsers upload directly to R2): edit `docs/r2-cors.json` so `origins` is your `APP_ORIGIN`, then:

```bash
pnpm exec wrangler r2 bucket cors set filenest-files --file docs/r2-cors.json
```

  Only `PUT` with header `content-type` is needed, and `ETag` must be exposed. Reads never go to R2 from the browser.

### 6. Build and deploy

```bash
pnpm build
```

```bash
pnpm exec wrangler deploy
```

#### Deploying from Git (Cloudflare Workers Builds)

`wrangler.jsonc` is git-ignored, so a Git-connected build would otherwise fall back to the template and its placeholder D1 id. Generate the config from build variables instead (Worker → Settings → Build):

- Build command: `node scripts/write-wrangler-config.mjs && pnpm build`
- Deploy command: `npx wrangler deploy`
- Build variables: `D1_DATABASE_ID` and `APP_ORIGIN` (required); `WORKER_NAME` (must match the connected Worker's name), `CUSTOM_DOMAIN`, `BOOTSTRAP_ADMIN_EMAIL`, `GOOGLE_CLIENT_ID`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID`, `GITHUB_CLIENT_ID` and the numeric limits from step 1 (optional).

The script refuses placeholder or malformed values and fails the build. Only put the public values listed above there; secrets still go in `wrangler secret put` (or the Worker's *Variables and Secrets*). Apply remote migrations yourself (step 2) after a release adds them.

### 7. First sign-in

Open `APP_ORIGIN`, sign in with `BOOTSTRAP_ADMIN_EMAIL`. That account becomes Admin **only if no Admin exists yet**. Then:
- **Admin → Storage → Add R2 storage target**: name, Cloudflare **account ID** (32 hex), bucket, Access Key ID and Secret Access Key (or credential ref `MAIN`) and **capacity** (default 10 GB, R2's free storage per account; can be Unlimited).
- FileNest checks a new target right away; click **Check** to repeat it. It writes, reads and deletes a probe object, then runs a CORS preflight. Fix anything it reports.
- **Admin → Members → Invite** teammates by their Google email.

## Adding more R2 accounts (capacity adds up)

Each R2 target has its own **capacity**; FileNest's total storage is the **sum** of the targets that accept uploads. Example: A = 10 GB, B = 10 GB → 20 GB.

1. In the **other** Cloudflare account, create a bucket, a bucket-scoped Object Read & Write token, and the same CORS rule.
2. Optional: to use Worker Secrets instead of entering the keys, add them with a new ref, e.g. `B`: `R2_B_ACCESS_KEY_ID`, `R2_B_SECRET_ACCESS_KEY`.
3. Admin → Storage → Add target with the **other** account ID, the bucket, its keys (or ref `B`) and its capacity. New targets are added at the end of the order.
4. **Placement is automatic:** each upload goes to the first target in the order (↑/↓ on the Storage page) that accepts uploads, passed its last health check, and has room for that file. When A is full, files go to B. A file is never split across buckets, so a file larger than any single target's free space is rejected ("no storage location has room") even if the total free space would be enough; the Storage page shows the largest file that fits.
5. Files stay in the bucket they were uploaded to; uploads in progress keep the bucket they were given. Lowering a capacity below what is stored is allowed: that target just receives no new files. Turn off **Accept uploads** to pause a target; its files stay readable. A target that still has files or upload sessions cannot be deleted, and its bucket/account cannot be edited.
6. Capacity is FileNest's own accounting of stored bytes (R2 has no "free space" API). R2's free tier also limits operations per month; watch those in the Cloudflare dashboard.

## Accounts, 2FA and the Admin Console

- **Root account:** a permanent Admin that signs in with email + password + authenticator app only (never Google/Microsoft/GitHub). Other Admins cannot demote, disable, ban, sign out or reset it, and password sign-in stays on while it exists. It is created and recovered only from a terminal with Cloudflare access (`APP_ENCRYPTION_KEY` must be set first):

  ```bash
  node scripts/root-setup.mjs --email you@example.com --remote -c .wrangler/deploy.jsonc
  ```

  The script prints a temporary password once (valid 24 h). The first sign-in must replace it, then set up 2FA. If root loses both password and authenticator, `--recover` (instead of `--email`) issues a new temporary password and clears root's 2FA, sessions, API tokens, linked providers and lockouts.
- **Bootstrap:** the first person to sign in with Google as `BOOTSTRAP_ADMIN_EMAIL` becomes Admin, only while no Admin (including root) exists.
- **Invite people:** Admin Console → Invitations → *Create link*. Set role, number of uses and expiry, and optionally one email address. **Email-bound** links can be used with Google or with a password for that address. **Open** links (no email) accept Google sign-in only, so nobody can claim someone else's address with a password. Links are shown only after the Admin confirms it's them.
- **Passwords:** 10–128 characters, PBKDF2-SHA256 with 100,000 rounds (`PASSWORD_PBKDF2_ITERATIONS`, 10,000–100,000; Workers' WebCrypto is reported to reject more in production). Expect ~30–60 ms CPU per sign-in: use the Workers **Paid** plan. Guessing is limited per account+client (5), per account (30) and per client (30); a stranger cannot lock out the real user, and the same error is returned for unknown, wrong or disabled accounts.
- **Forgot password:** FileNest does not send email. An Admin opens the member and clicks *Password reset link* (single use, 30 minutes), then sends it through a trusted channel. Resetting signs the member out everywhere and revokes their API tokens. Reset links are refused for Google-only members and for members with 2FA (they can still sign in with their authenticator).
- **Two-factor authentication:** Settings → Security → *Set up authenticator app*. Ten one-time recovery codes are shown once. The Admin Console can require 2FA for Admins (default) or everyone; affected members must enroll at their next sign-in. An Admin can reset a member's 2FA after verifying who they are.
- **Admin Console** (`/admin`): Overview, Members (search, role, quota, ban with reason and duration, sign out everywhere, revoke API tokens, reset 2FA, reset link), Invitations, Public links (review and revoke), Settings (registration, sign-in methods, 2FA policy, default quota, max file size, session length, trash retention, public link policy), Storage and Audit log (filter, CSV export).
- Sensitive actions (ban, role changes, 2FA reset, reset links, settings, storage) ask the Admin to confirm with their authenticator code or password if they signed in more than 10 minutes ago.
- Admins see usage totals and member metadata, and the names of files that already have **public** links. They never see the names or contents of other members' private files.
- **Trust note:** because FileNest sends no email, an Admin who resets a member's 2FA *and then* issues a reset link could set that member's password. Both steps need re-authentication, are recorded in the audit log and the member's activity, and sign the member out (so they notice). Only give the Admin role to people you trust with that.
- Turning on the 2FA requirement applies immediately: members who must use 2FA but haven't set it up can only reach the enrollment screen, and their API tokens stop working until they enroll.

## Storage limits

- **Per member quota:** set in Admin Console → Members (or in bulk on **Usage**), including **Unlimited**. New members get the default quota from Settings; an invitation can set its own.
- **What counts:** every stored file, **including the trash**, plus uploads that are in progress. Members see a meter in the sidebar, a warning at 80% and a red banner at 95%/full, and files that would not fit are rejected before uploading. **Empty trash** (Trash page) frees space immediately.
- **Lowering a quota below current usage** keeps all files; the member just cannot upload until they are under the limit again.
- **Total capacity:** the sum of the R2 targets' capacities (see *Adding more R2 accounts*). When no target has room for a file, uploads are refused with "no storage location has room".
- Limits count stored files and in-progress uploads. Briefly after an upload is cancelled, R2 may still hold its staging bytes until cleanup (≈15 min), so real R2 usage can exceed a target's capacity by at most a few uploads' worth.
- Granting **Unlimited** and bulk quota changes need a recent sign-in, and every quota change is recorded in the audit log with the previous and new value. Repeated uploads that are rejected for space are throttled.

## AI assistants (MCP)

There are two ways to connect an assistant. Most people only need the first.

### Connect with a link (remote MCP)

Every FileNest serves an MCP endpoint at `https://<your-domain>/mcp`. There is nothing to install and no token to copy.

1. Copy the address from **Settings → Connect an AI assistant (MCP)**.
2. Add it to your app: in Claude, add a custom connector with that URL; in Claude Code:

```bash
claude mcp add --transport http filenest https://files.example.com/mcp
```

3. Your browser opens FileNest. Sign in as usual (including 2FA), check who is asking, choose whether it may upload, and press **Allow**.

Tools: `list_folder`, `search_files`, `list_shared`, `get_file_info`, `read_file_content` (first 1 MiB of text, images up to 5 MB); plus `create_folder` and `upload_file` (up to 1 MiB) if you allowed uploads. It cannot touch files on your computer; use the local server below for video and other large files.

- Connections act as you but **cannot** share, delete, trash, rename/move or use admin features. Disconnect an app any time in Settings. Changing your password, a ban, a password reset link or **Revoke API tokens** by an Admin ends them too.
- Sign-in uses OAuth 2.1: self-registered public clients, PKCE (S256), single-use codes (60 s), access tokens for 1 hour and refresh tokens for 30 days that change on every use. Reusing an old code or refresh token ends the connection. Only SHA-256 hashes are stored, and the tokens work on `/mcp` only.
- Redirect addresses must be `https`, or `http` on localhost. Apps that use their own URL scheme cannot connect.
- claude.ai connects from Anthropic's servers, so the domain must be reachable from the internet (Cloudflare Access in front of `/mcp`, `/auth/oauth/*` or `/.well-known/*` blocks it).
- Registration is open by design, with hourly limits per network. For public deployments, also add a Cloudflare rate limiting rule for `/auth/oauth/*`.
- Upgrading: run the remote migration (`0010`) and regenerate `wrangler.jsonc` or add `"/mcp"` and `"/.well-known/*"` to `run_worker_first`.

### Local server for large files

`packages/mcp` is a **local** MCP server (stdio). It runs on your computer, talks to FileNest with a personal access token, and reads/writes only inside one working folder.

1. In FileNest: account menu → **API tokens** → create a token (choose whether it may upload). Copy it once.
2. Store it so only you can read it:

```bash
mkdir -p ~/.config/filenest && pbpaste > ~/.config/filenest/token && chmod 600 ~/.config/filenest/token
```

3. Build the server:

```bash
pnpm mcp:build
```

4. Add it to your MCP client (Claude Desktop `claude_desktop_config.json`, or `.mcp.json` for Claude Code):

```json
{
  "mcpServers": {
    "filenest": {
      "command": "node",
      "args": ["/absolute/path/to/file-nest/packages/mcp/dist/index.js"],
      "env": {
        "FILENEST_URL": "https://files.example.com",
        "FILENEST_TOKEN_FILE": "~/.config/filenest/token",
        "FILENEST_WORKDIR": "~/FileNest-work"
      }
    }
  }
}
```

Tools: `list_folder`, `search_files`, `list_shared`, `get_file_info`, `read_file_content` (small text/images inline), `download_file` (resumable, into the working folder), `upload_file` (from the working folder), `create_folder`.
Example prompt: *“Find interview.mp4 in FileNest, cut 0:10–0:30 with ffmpeg, and upload it as interview-clip.mp4.”*

Safety:
- Tokens act as you but **cannot** share, delete, trash, rename/move, use admin features or create other tokens. They expire (default 90 days), can be revoked any time, and are rate-limited (600 requests/min).
- The MCP server refuses paths outside `FILENEST_WORKDIR` (including `..` and symlinks) and never overwrites a local file unless asked. This limits what a prompt-injected instruction can touch on your machine.
- `FILENEST_URL` must be https (http only for localhost).

## Password-protected links

In the Share dialog, after creating a public link, choose **Add password** (8–128 characters). Viewers then see a password form; the file name, preview and download stay locked until the password is entered. Unlocking lasts 12 hours in that browser. Changing or removing the password, or revoking the link, invalidates earlier unlocks immediately. After 5 wrong attempts from the same client (IP), that client is locked out for 1 minute, doubling up to 15 minutes; other viewers are not affected, and counters reset after a quiet day. Attempts are counted before the password is checked, so parallel requests cannot exceed the limit. Raw IPs are not stored. For public deployments, also add a Cloudflare rate limiting rule for `POST /s/*/unlock`. Send the password through a different channel than the link.

## PWA

- Served from the app origin (`/manifest.webmanifest`, `/sw.js`). HTTPS is required in production.
- An **Install app** button appears when the browser offers an install prompt. On iPhone, iPad, Android and Safari on Mac without a prompt it shows the steps instead. It is hidden when FileNest is already running standalone.
- Only the app shell (JS/CSS/HTML/icons) is cached. `/api`, `/auth`, `/s`, previews and downloads are always network-only.
- Offline: the app shows that an internet connection is needed. A failed upload shows **Retry**.
- When an update is available, an **Update** banner appears. If uploads are running, the reload waits until they finish.
- Replace the placeholder logo: overwrite `public/icons/favicon.svg` and `public/icons/maskable.svg`, then run `pnpm icons`.

## Tests

```bash
pnpm typecheck
```

```bash
pnpm test
```

```bash
pnpm build
```

```bash
pnpm e2e
```

- `pnpm test` runs Worker integration tests inside workerd with a real local D1 and an in-memory fake R2 (S3 API), plus web unit tests.
- `pnpm e2e` runs Playwright against an **isolated local stack**: built bundle and service worker, fresh local D1, fake R2 on `:9001`, app on `:8789`, dev login. It does not use Google or Cloudflare.

## Limits and known constraints (v0.1)

- **Single-part uploads**: one presigned PUT per file. Default max is 512 MiB (configurable, ≈5 GiB hard limit). No resume; a failed upload restarts that file.
- The presigned PUT signs `Content-Type` and `Content-Length`, so R2 should reject a body that differs from the declared size (to be confirmed against real R2).
- What is checked **before** the upload URL is issued: sign-in, folder ownership, declared size ≤ max, quota (including in-flight uploads), hourly rate limit, name. What is checked **after** upload, at finalize: actual size, content type by magic bytes, and an ETag-guarded copy. A presigned PUT cannot enforce size in advance, so oversized or short uploads are rejected at finalize and cleaned up.
- Sharing is per **file** (folders cannot be shared yet).
- Inline preview allowlist: PNG, JPEG, GIF, WebP, AVIF, MP4/MOV, WebM, Ogg, MP3, WAV, M4A, PDF, plain text. Everything else, including HTML and SVG, downloads as an attachment.
- Search is a case-insensitive name match (no full-text search).
- Folder listings show up to 2,000 items.
- R2 jurisdictions (EU/FedRAMP endpoints) are not supported yet.
- The UI is English-only.

## Security notes

- Sessions: a random 256-bit token in an `HttpOnly; Secure; SameSite=Lax` cookie. Only its SHA-256 is stored. Sessions rotate on login and are revoked on logout or when a member is disabled.
- All state-changing API calls require a per-session CSRF header and a same-origin `Origin`.
- Authorization is checked in the Worker on every request. Files you cannot access return 404. The Admin role does **not** grant access to other people's private files.
- Public link tokens are 256-bit, stored as a hash (plus an AES-GCM copy so the owner can copy the link again), and checked on every request. Revoking takes effect immediately.
- Content responses use `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and a sandboxing CSP. Share routes add `Referrer-Policy: no-referrer`.
- Workers **invocation logs are off** in `wrangler.example.jsonc` (`observability.logs.invocation_logs: false`, `redact_query_string: true`), because request URLs contain share tokens (`/s/<token>`) and OAuth `code`/`state`. If you turn them on, anyone who can read Workers Logs in your account can collect live share links.
- Share passwords are hashed with PBKDF2-SHA256 (100,000 iterations). On the Workers **Free** plan (10 ms CPU per request) unlock attempts may exceed the CPU limit; measure on your plan before relying on it.
- API tokens (`fnpat_…`) are stored as SHA-256 only; `pnpm scan:secrets` flags any token committed by mistake.
- `GET /auth/login` writes a short-lived row per request (cleaned every 15 min). On a public deployment, add a Cloudflare **rate limiting rule** for `/auth/login` (e.g. 20 requests/min per IP).
- The app CSP allows `connect-src https://*.r2.cloudflarestorage.com` so the Admin can add R2 targets in other accounts **without redeploying**. If you use fixed accounts, tighten it in `public/_headers` to `https://<account-id>.r2.cloudflarestorage.com`.
- **Before publishing your fork**, run `pnpm scan:secrets`. It scans tracked files and the full git history. Keep `.dev.vars`, `.env*`, `wrangler.jsonc` and D1 exports out of the repo (they are git-ignored). If a secret was ever committed, **revoke/rotate it first**, then rewrite history.

## Acceptance status

| Criterion | Status |
|---|---|
| Allowlisted member signs in; others cannot reach Drive; members cannot switch R2 | ✅ local (mocked Google ID tokens) · 🟡 real Google |
| Member A cannot read/modify B's private file by ID (incl. HEAD, Range, search, mutations); non-owner cannot finalize | ✅ local |
| Upload on A → switch to B → upload; both in one Drive, served from the right bucket; mid-session switch keeps the original bucket | ✅ local (fake R2, per-host/credential assertions) · 🟡 real R2 |
| Incomplete upload cannot finalize; concurrent/repeat finalize creates one file; re-writing staging after finalize does not change the published file | ✅ local |
| Public share works signed-out; every new request (incl. Range/download) fails after revoke | ✅ local + E2E |
| Preview contacts only the app origin; Range/206/416; uploaded HTML/SVG not executed on the app origin | ✅ local + E2E · 🟡 video seek / PDF viewer in real browsers on production |
| Rename/move keeps the original object key | ✅ local |
| PWA install and standalone on Chromium; iOS Safari steps; Google Sign-In on devices | 🟡 manifest/SW verified locally; install and devices not yet tested |
| Offline shows status, no cached file list; no file reads via cache after logout; PWA update waits for uploads | ✅ E2E (offline, cache contents) · update deferral implemented, not E2E-tested |
| API tokens + MCP: list, inline image, download, path-escape refusal, upload | ✅ local (stdio MCP → Worker → local D1 → fake R2) · 🟡 real Claude Desktop/Code client |
| Remote MCP: discovery, registration, sign-in and consent, PKCE, refresh rotation and replay, read/upload tools, disconnect | ✅ local + E2E (MCP SDK client) · 🟡 real claude.ai / Claude Desktop / mobile connector on a deployed domain |
| Password links: locked page, unlock in a real browser, cookie invalidation, lockout | ✅ local + E2E · 🟡 PBKDF2 CPU time on real Workers |
| Password sign-up via invitation, TOTP 2FA (enroll, sign in, recovery codes, replay protection), admin ban/reset/settings | ✅ local + E2E · 🟡 real authenticator apps on phones, PBKDF2 limits/CPU on deployed Workers |
| Storage limits: member quota/unlimited, trash counted, Empty trash, per-R2 capacity summed with automatic placement, warnings, pre-check, usage page | ✅ local + E2E · 🟡 real multi-account R2 |
| Fresh install from this README with one R2 account | 🟡 not yet run against real Cloudflare |

## License

MIT. See [LICENSE](LICENSE).
