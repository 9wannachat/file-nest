-- 0010: OAuth 2.1 sign-in for the remote MCP endpoint (/mcp).
-- Clients register themselves (RFC 7591, public clients + PKCE); a member approves
-- each one in the browser. Codes and tokens are stored as SHA-256 only.

CREATE TABLE oauth_clients (
  id            TEXT PRIMARY KEY NOT NULL,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  redirect_uris TEXT NOT NULL, -- JSON array
  created_at    INTEGER NOT NULL
);
CREATE INDEX oauth_clients_created_idx ON oauth_clients (created_at);

-- One approved connection: a member + an app. Revoking it stops every token under it.
CREATE TABLE oauth_grants (
  id            TEXT PRIMARY KEY NOT NULL,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  client_id     TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  redirect_host TEXT NOT NULL,
  scopes        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  -- Follows the newest refresh token (the code's expiry until the first exchange).
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  -- fixed one-minute request window, as in api_tokens
  window_start  INTEGER,
  window_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX oauth_grants_user_idx ON oauth_grants (user_id, revoked_at);
CREATE INDEX oauth_grants_client_idx ON oauth_grants (client_id);

-- A validated /authorize request waiting for consent, then its single-use code.
CREATE TABLE oauth_requests (
  id              TEXT PRIMARY KEY NOT NULL,
  client_id       TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  redirect_uri    TEXT NOT NULL,
  scopes          TEXT NOT NULL,
  state           TEXT,
  code_challenge  TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  decided_at      INTEGER,
  grant_id        TEXT REFERENCES oauth_grants (id) ON DELETE CASCADE,
  code_hash       TEXT,
  code_expires_at INTEGER,
  code_used_at    INTEGER
);
CREATE UNIQUE INDEX oauth_requests_code_uq ON oauth_requests (code_hash) WHERE code_hash IS NOT NULL;
CREATE INDEX oauth_requests_client_idx ON oauth_requests (client_id, expires_at);
CREATE INDEX oauth_requests_expires_idx ON oauth_requests (expires_at);

CREATE TABLE oauth_tokens (
  token_hash  TEXT PRIMARY KEY NOT NULL,
  grant_id    TEXT NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  -- Refresh tokens rotate: hash of the token that replaced this one.
  replaced_by TEXT
);
CREATE INDEX oauth_tokens_grant_idx ON oauth_tokens (grant_id);
CREATE INDEX oauth_tokens_expires_idx ON oauth_tokens (expires_at);
