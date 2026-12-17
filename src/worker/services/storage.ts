import { and, asc, eq, sql } from "drizzle-orm";
import { appSettings, files, storageTargets, uploadSessions, type StorageTarget, type User } from "../db/schema.ts";
import { readSecret, type AppConfig, type Db, type Deps, type Env } from "../env.ts";
import { decryptString, encryptString } from "../lib/crypto.ts";
import { badRequest, conflict, HttpError, notFound } from "../lib/errors.ts";
import { CREDENTIAL_REF_RE, isValidAccountId, isValidBucket, MissingCredentialsError, R2Bucket, type R2Keys } from "../storage/s3.ts";
import { log } from "../lib/log.ts";
import { auditInsert } from "./audit.ts";

export interface StorageCtx {
  db: Db;
  env: Env;
  config: AppConfig;
  deps: Deps;
}

export async function getTarget(db: Db, id: string): Promise<StorageTarget | undefined> {
  return db.select().from(storageTargets).where(eq(storageTargets.id, id)).get();
}

// ---- R2 keys entered in Admin (encrypted at rest) ----

// R2's own formats. Strict on purpose: the Access Key ID is visible in every presigned
// URL, so a secret or API token pasted into that field must never be accepted.
const ACCESS_KEY_ID_RE = /^[0-9a-f]{32}$/i;
const SECRET_ACCESS_KEY_RE = /^[0-9a-f]{64}$/i;
/** Placeholder for the NOT NULL credential_ref column while stored keys are used. */
const STORED_REF = "WEB";
const credentialsAad = (id: string) => `r2-credentials:${id}`;

class UnreadableCredentialsError extends Error {}

/** Both keys or neither (undefined). Errors never repeat the submitted value. */
function parseKeys(input: { accessKeyId?: unknown; secretAccessKey?: unknown }): R2Keys | undefined {
  if (input.accessKeyId === undefined && input.secretAccessKey === undefined) return undefined;
  const accessKeyId = typeof input.accessKeyId === "string" ? input.accessKeyId.trim() : "";
  const secretAccessKey = typeof input.secretAccessKey === "string" ? input.secretAccessKey.trim() : "";
  if (!ACCESS_KEY_ID_RE.test(accessKeyId) || !SECRET_ACCESS_KEY_RE.test(secretAccessKey)) {
    throw badRequest("invalid_credentials_format", "The Access Key ID must be 32 hex characters and the Secret Access Key 64. Check that they are not swapped.");
  }
  return { accessKeyId, secretAccessKey };
}

async function encryptKeys(env: Env, id: string, keys: R2Keys): Promise<string> {
  if (!env.APP_ENCRYPTION_KEY) throw new HttpError(500, "not_configured", "Set APP_ENCRYPTION_KEY before storing R2 keys here");
  return encryptString(env.APP_ENCRYPTION_KEY, JSON.stringify(keys), credentialsAad(id));
}

async function storedKeys(env: Env, t: StorageTarget): Promise<R2Keys | null> {
  if (t.credentialsEnc === null) return null;
  try {
    return JSON.parse(await decryptString(env.APP_ENCRYPTION_KEY ?? "", t.credentialsEnc, credentialsAad(t.id))) as R2Keys;
  } catch {
    throw new UnreadableCredentialsError(); // APP_ENCRYPTION_KEY missing or changed
  }
}

const openBucket = async (ctx: StorageCtx, t: StorageTarget) =>
  new R2Bucket(t, ctx.env, ctx.config, ctx.deps.s3Fetch, await storedKeys(ctx.env, t));

/** Build a client for a target. Throws a generic 502 if credentials are missing or unreadable. */
export async function bucketFor(ctx: StorageCtx, target: StorageTarget): Promise<R2Bucket> {
  try {
    return await openBucket(ctx, target);
  } catch (e) {
    if (e instanceof UnreadableCredentialsError) log.error("storage_credentials_unreadable", { storageId: target.id });
    throw new HttpError(502, "storage_unavailable", "Storage is unavailable");
  }
}

export async function bucketById(ctx: StorageCtx, storageId: string): Promise<R2Bucket> {
  const t = await getTarget(ctx.db, storageId);
  if (!t) throw new HttpError(502, "storage_unavailable", "Storage is unavailable");
  return bucketFor(ctx, t);
}

export const DEFAULT_TARGET_CAPACITY = 10 * 1024 ** 3; // R2 free tier per account

export interface TargetUsage {
  id: string;
  usedBytes: number;
  reservedBytes: number;
}

/** Lifetime of every presigned PUT (single or part). */
export const URL_TTL_S = 15 * 60;
/** A closed multipart session still reserves space until its part URLs are dead. */
export const RESERVATION_GRACE_MS = URL_TTL_S * 1000 + 60_000;

/**
 * Upload sessions that reserve quota/capacity (unqualified columns, for use inside
 * a one-table subquery on upload_sessions): open sessions, plus closed multipart
 * sessions whose part URLs may still be used.
 */
export const liveReservation = (now: number) =>
  sql`(state = 'finalizing' OR (state = 'pending' AND expires_at >= ${now}) OR (multipart_id IS NOT NULL AND closed_at > ${now - RESERVATION_GRACE_MS}))`;

async function usageByTarget(db: Db, now: number): Promise<Map<string, TargetUsage>> {
  const rows = await db.all<TargetUsage>(sql`
    SELECT t.id AS id,
      (SELECT coalesce(sum(f.size), 0) FROM files f WHERE f.storage_id = t.id) AS usedBytes,
      (SELECT coalesce(sum(s.declared_size), 0) FROM upload_sessions s WHERE s.storage_id = t.id AND ${liveReservation(now)}) AS reservedBytes
    FROM storage_targets t`);
  return new Map(rows.map((r) => [r.id, { id: r.id, usedBytes: Number(r.usedBytes), reservedBytes: Number(r.reservedBytes) }]));
}

/** Eligible for new files: accepting, not failing health checks. */
export const isEligible = (t: StorageTarget) => t.acceptingUploads && t.lastCheckOk !== false;

/** Summary used by admin pages: totals across targets (capacity null if any target is unlimited). */
export async function capacitySummary(db: Db, now: number) {
  const rows = await db.select().from(storageTargets).orderBy(asc(storageTargets.priority), asc(storageTargets.createdAt), asc(storageTargets.id));
  const usage = await usageByTarget(db, now);
  const eligible = rows.filter(isEligible);
  let capacity: number | null = 0;
  let free: number | null = 0;
  let largestFree: number | null = 0;
  for (const t of eligible) {
    const u = usage.get(t.id)!;
    if (t.capacityBytes === null) {
      capacity = null;
      free = null;
      largestFree = null;
      break;
    }
    const f = Math.max(0, t.capacityBytes - u.usedBytes - u.reservedBytes);
    capacity = (capacity ?? 0) + t.capacityBytes;
    free = (free ?? 0) + f;
    largestFree = Math.max(largestFree ?? 0, f);
  }
  const used = [...usage.values()].reduce((n, u) => n + u.usedBytes, 0);
  const next = eligible.find((t) => {
    const u = usage.get(t.id)!;
    return t.capacityBytes === null || t.capacityBytes - u.usedBytes - u.reservedBytes > 0;
  });
  return { capacityBytes: capacity, usedBytes: used, freeBytes: free, largestFreeBytes: largestFree, nextTargetId: next?.id ?? null, targets: rows.length, eligibleTargets: eligible.length };
}

/** Kept for compatibility: the target that would receive the next upload. */
export async function getDefaultStorageId(db: Db): Promise<string | null> {
  return (await capacitySummary(db, Date.now())).nextTargetId;
}

async function referenceCounts(db: Db, id: string) {
  const f = await db.select({ n: sql<number>`count(*)` }).from(files).where(eq(files.storageId, id)).get();
  const u = await db.select({ n: sql<number>`count(*)` }).from(uploadSessions).where(eq(uploadSessions.storageId, id)).get();
  return { files: f?.n ?? 0, uploadSessions: u?.n ?? 0 };
}

export async function listTargets(ctx: StorageCtx) {
  const now = ctx.deps.now();
  const rows = await ctx.db.select().from(storageTargets).orderBy(asc(storageTargets.priority), asc(storageTargets.createdAt), asc(storageTargets.id));
  const usage = await usageByTarget(ctx.db, now);
  const summary = await capacitySummary(ctx.db, now);
  return Promise.all(
    rows.map(async (t, i) => {
      const u = usage.get(t.id)!;
      return {
        ...targetDto(t, ctx.env),
        order: i + 1,
        isDefault: t.id === summary.nextTargetId, // "receives the next upload"
        usedBytes: u.usedBytes,
        reservedBytes: u.reservedBytes,
        freeBytes: t.capacityBytes === null ? null : Math.max(0, t.capacityBytes - u.usedBytes - u.reservedBytes),
        eligible: isEligible(t),
        references: await referenceCounts(ctx.db, t.id),
      };
    }),
  );
}

export function targetDto(t: StorageTarget, env: Env) {
  return {
    id: t.id,
    name: t.name,
    accountId: t.accountId,
    bucket: t.bucket,
    credentialRef: t.credentialRef,
    credentialSource: t.credentialsEnc !== null ? ("stored" as const) : ("secrets" as const),
    credentialsPresent:
      t.credentialsEnc !== null ||
      (!!readSecret(env, `R2_${t.credentialRef}_ACCESS_KEY_ID`) && !!readSecret(env, `R2_${t.credentialRef}_SECRET_ACCESS_KEY`)),
    acceptingUploads: t.acceptingUploads,
    capacityBytes: t.capacityBytes,
    priority: t.priority,
    lastCheckAt: t.lastCheckAt,
    lastCheckOk: t.lastCheckOk,
    lastCheckMessage: t.lastCheckMessage,
    createdAt: t.createdAt,
  };
}

function validateName(v: unknown): string {
  if (typeof v !== "string" || !v.trim() || v.trim().length > 64) throw badRequest("invalid_name", "Name is required (max 64)");
  return v.trim();
}

function parseCapacity(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw badRequest("invalid_capacity", "Capacity must be a non-negative integer (bytes) or null for unlimited");
  return v;
}

export async function createTarget(
  ctx: StorageCtx,
  actor: User,
  input: { name?: unknown; accountId?: unknown; bucket?: unknown; credentialRef?: unknown; accessKeyId?: unknown; secretAccessKey?: unknown; capacityBytes?: unknown },
) {
  const name = validateName(input.name);
  const keys = parseKeys(input);
  if (keys && input.credentialRef !== undefined) throw badRequest("invalid_credentials_source", "Use either R2 keys or a credential ref, not both");
  const accountId = typeof input.accountId === "string" ? input.accountId.trim().toLowerCase() : "";
  const bucket = typeof input.bucket === "string" ? input.bucket.trim() : "";
  const credentialRef = keys ? STORED_REF : typeof input.credentialRef === "string" ? input.credentialRef.trim().toUpperCase() : "";
  if (!isValidAccountId(accountId)) throw badRequest("invalid_account_id", "Account ID must be 32 hex characters");
  if (!isValidBucket(bucket)) throw badRequest("invalid_bucket", "Invalid R2 bucket name");
  if (!CREDENTIAL_REF_RE.test(credentialRef)) {
    throw badRequest("invalid_credential_ref", "Credential ref must be A-Z, 0-9, _ (max 32), e.g. MAIN");
  }
  const capacityBytes = input.capacityBytes === undefined ? DEFAULT_TARGET_CAPACITY : parseCapacity(input.capacityBytes);
  const now = ctx.deps.now();
  const dup = await ctx.db
    .select({ id: storageTargets.id })
    .from(storageTargets)
    .where(sql`${storageTargets.name} = ${name} OR (${storageTargets.accountId} = ${accountId} AND ${storageTargets.bucket} = ${bucket})`)
    .get();
  if (dup) throw conflict("storage_exists", "A storage target with this name or bucket already exists");
  const last = await ctx.db.select({ p: sql<number>`coalesce(max(priority), 0)` }).from(storageTargets).get();
  const id = crypto.randomUUID();
  const t: StorageTarget = {
    id,
    name,
    accountId,
    bucket,
    credentialRef,
    credentialsEnc: keys ? await encryptKeys(ctx.env, id, keys) : null,
    acceptingUploads: true,
    capacityBytes,
    priority: (last?.p ?? 0) + 1, // appended: filled after the existing targets
    lastCheckAt: null,
    lastCheckOk: null,
    lastCheckMessage: null,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.db.batch([
    ctx.db.insert(storageTargets).values(t),
    auditInsert(ctx.db, now, actor.id, "storage.create", "storage_target", t.id, { name, bucket, accountId, capacityBytes, credentialSource: keys ? "stored" : "secrets" }),
  ]);
  return targetDto(t, ctx.env);
}

/**
 * Update a target. Account/bucket can only change while nothing references it;
 * otherwise add a new target instead. Capacity may go below current usage:
 * the target then simply receives no new files.
 */
export async function updateTarget(
  ctx: StorageCtx,
  actor: User,
  id: string,
  patch: { name?: unknown; acceptingUploads?: unknown; credentialRef?: unknown; accountId?: unknown; bucket?: unknown; capacityBytes?: unknown; accessKeyId?: unknown; secretAccessKey?: unknown },
) {
  const t = await getTarget(ctx.db, id);
  if (!t) throw notFound();
  const next: Partial<StorageTarget> = {};
  if (patch.name !== undefined) next.name = validateName(patch.name);
  if (patch.acceptingUploads !== undefined) {
    if (typeof patch.acceptingUploads !== "boolean") throw badRequest("invalid_accepting_uploads");
    next.acceptingUploads = patch.acceptingUploads;
  }
  if (patch.capacityBytes !== undefined) next.capacityBytes = parseCapacity(patch.capacityBytes);
  const keys = parseKeys(patch);
  if (keys) {
    if (patch.credentialRef !== undefined) throw badRequest("invalid_credentials_source", "Use either R2 keys or a credential ref, not both");
    next.credentialsEnc = await encryptKeys(ctx.env, id, keys);
  }
  if (patch.credentialRef !== undefined) {
    const ref = typeof patch.credentialRef === "string" ? patch.credentialRef.trim().toUpperCase() : "";
    if (!CREDENTIAL_REF_RE.test(ref)) throw badRequest("invalid_credential_ref");
    next.credentialRef = ref; // rotation; same bucket
    next.credentialsEnc = null; // back to Worker Secrets
  }

  if (patch.accountId !== undefined || patch.bucket !== undefined) {
    const refs = await referenceCounts(ctx.db, id);
    if (refs.files > 0 || refs.uploadSessions > 0) {
      throw conflict("storage_in_use", "This target is in use. Add a new target instead.");
    }
    if (patch.accountId !== undefined) {
      const a = typeof patch.accountId === "string" ? patch.accountId.trim().toLowerCase() : "";
      if (!isValidAccountId(a)) throw badRequest("invalid_account_id");
      next.accountId = a;
    }
    if (patch.bucket !== undefined) {
      const b = typeof patch.bucket === "string" ? patch.bucket.trim() : "";
      if (!isValidBucket(b)) throw badRequest("invalid_bucket");
      next.bucket = b;
    }
  }
  if (next.credentialsEnc !== undefined || next.accountId !== undefined || next.bucket !== undefined) {
    // The last check was made with the previous keys or bucket.
    next.lastCheckAt = null;
    next.lastCheckOk = null;
    next.lastCheckMessage = null;
  }
  const now = ctx.deps.now();
  try {
    // Keep this in batch(): a failed single Drizzle query puts its parameters (the ciphertext) in the error message.
    await ctx.db.batch([
      ctx.db.update(storageTargets).set({ ...next, updatedAt: now }).where(eq(storageTargets.id, id)),
      auditInsert(ctx.db, now, actor.id, "storage.update", "storage_target", id, {
        name: next.name ?? null,
        acceptingUploads: next.acceptingUploads ?? null,
        credentialRef: next.credentialRef ?? null,
        ...(next.credentialsEnc !== undefined ? { credentialSource: next.credentialsEnc ? "stored" : "secrets" } : {}),
        bucket: next.bucket ?? null,
        accountId: next.accountId ?? null,
        ...(patch.capacityBytes !== undefined ? { previousCapacity: t.capacityBytes, newCapacity: next.capacityBytes ?? null } : {}),
      }),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) throw conflict("storage_exists");
    throw e;
  }
  return targetDto((await getTarget(ctx.db, id))!, ctx.env);
}

export async function deleteTarget(ctx: StorageCtx, actor: User, id: string) {
  const t = await getTarget(ctx.db, id);
  if (!t) throw notFound();
  const refs = await referenceCounts(ctx.db, id);
  if (refs.files > 0 || refs.uploadSessions > 0) throw conflict("storage_in_use", "Files or uploads still reference this target");
  const now = ctx.deps.now();
  await ctx.db.batch([
    // Legacy pointer (pre-0005 default) has ON DELETE RESTRICT: clear it first.
    ctx.db.update(appSettings).set({ defaultStorageId: null }).where(eq(appSettings.defaultStorageId, id)),
    ctx.db.delete(storageTargets).where(eq(storageTargets.id, id)),
    auditInsert(ctx.db, now, actor.id, "storage.delete", "storage_target", id, { name: t.name }),
  ]);
}

/** Set the placement order (first = filled first). Must list every target exactly once. */
export async function reorderTargets(ctx: StorageCtx, actor: User, ids: unknown) {
  const all = await ctx.db.select({ id: storageTargets.id }).from(storageTargets);
  if (!all.length) throw badRequest("invalid_order", "There are no storage targets to order");
  if (!Array.isArray(ids) || ids.length !== all.length || new Set(ids).size !== ids.length || !ids.every((x) => all.some((t) => t.id === x))) {
    throw badRequest("invalid_order", "List every storage target exactly once");
  }
  const now = ctx.deps.now();
  await ctx.db.batch([
    ...(ids as string[]).map((id, i) => ctx.db.update(storageTargets).set({ priority: i + 1, updatedAt: now }).where(eq(storageTargets.id, id))),
    auditInsert(ctx.db, now, actor.id, "storage.reorder", "storage_target", ids[0] as string, { order: (ids as string[]).join(",") }),
  ] as unknown as [ReturnType<typeof auditInsert>]);
  return { order: ids };
}

/** Compatibility: "make default" = move this target to the front of the order. */
export async function setDefaultTarget(ctx: StorageCtx, actor: User, id: unknown) {
  if (typeof id !== "string") throw badRequest("invalid_storage_id");
  const t = await getTarget(ctx.db, id);
  if (!t) throw notFound();
  if (!t.acceptingUploads) throw conflict("not_accepting", "Enable uploads on this target first");
  const rows = await ctx.db.select({ id: storageTargets.id }).from(storageTargets).orderBy(asc(storageTargets.priority), asc(storageTargets.createdAt), asc(storageTargets.id));
  await reorderTargets(ctx, actor, [id, ...rows.map((r) => r.id).filter((x) => x !== id)]);
  return { defaultStorageId: id };
}

/**
 * Health check: write, read and delete a probe object, then a CORS preflight
 * for browser uploads. Messages are generic so no host/secret leaks.
 */
export async function checkTarget(ctx: StorageCtx, id: string, origin: string) {
  const t = await getTarget(ctx.db, id);
  if (!t) throw notFound();
  const result = { ok: false, credentials: false, write: false, read: false, delete: false, cors: false, message: "" };
  let bucket: R2Bucket;
  try {
    bucket = await openBucket(ctx, t);
    result.credentials = true;
  } catch (e) {
    result.message =
      e instanceof MissingCredentialsError
        ? `Missing secrets R2_${t.credentialRef}_*`
        : e instanceof UnreadableCredentialsError
          ? "The stored R2 keys cannot be read. Enter them again."
          : "Invalid configuration";
    await saveCheck(ctx, t, result);
    return result;
  }
  const key = `.filenest/health-check-${crypto.randomUUID()}`;
  try {
    await bucket.put(key, "ok");
    result.write = true;
    const head = await bucket.head(key);
    result.read = !!head && head.size === 2;
    await bucket.delete(key);
    result.delete = true;
  } catch (e) {
    const status = (e as { status?: number }).status;
    result.message = `Object API check failed${status ? ` (HTTP ${status})` : ""}. Check the API token scope and bucket name.`;
  }
  result.cors = await bucket.corsPreflight(origin);
  if (!result.message && !result.cors) result.message = `CORS does not allow PUT from ${origin}`;
  result.ok = result.write && result.read && result.delete && result.cors;
  if (result.ok) result.message = "OK";
  await saveCheck(ctx, t, result);
  return result;
}

/** Records the result only if the target still has the keys and bucket that were tested. */
async function saveCheck(ctx: StorageCtx, t: StorageTarget, r: { ok: boolean; message: string }) {
  await ctx.db
    .update(storageTargets)
    .set({ lastCheckAt: ctx.deps.now(), lastCheckOk: r.ok, lastCheckMessage: r.message.slice(0, 300) })
    .where(
      and(
        eq(storageTargets.id, t.id),
        sql`${storageTargets.credentialsEnc} IS ${t.credentialsEnc}`,
        eq(storageTargets.credentialRef, t.credentialRef),
        eq(storageTargets.accountId, t.accountId),
        eq(storageTargets.bucket, t.bucket),
      ),
    );
}
