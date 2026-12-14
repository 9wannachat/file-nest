-- 0008: a permanent root account (email + password + mandatory TOTP), created
-- and recovered only with scripts/root-setup.mjs (Cloudflare account access),
-- never through the web app. Root starts with a temporary password that must be
-- changed at first sign-in.
ALTER TABLE users ADD COLUMN is_root INTEGER NOT NULL DEFAULT 0 CHECK (is_root IN (0, 1));
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1));
-- When a temporary password stops working (NULL = not a temporary password).
ALTER TABLE users ADD COLUMN temp_password_expires_at INTEGER;
-- At most one root.
CREATE UNIQUE INDEX users_root_uq ON users (is_root) WHERE is_root = 1;
