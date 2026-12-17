-- 0009: R2 API keys entered on Admin -> Storage. JSON {accessKeyId, secretAccessKey}
-- encrypted with APP_ENCRYPTION_KEY (AES-256-GCM, bound to the row id); never
-- returned by the API. NULL = the keys are Worker Secrets named by credential_ref.
ALTER TABLE storage_targets ADD COLUMN credentials_enc TEXT;
