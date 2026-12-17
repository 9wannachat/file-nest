import { beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_A, ACCOUNT_B, login, makeTarget, makeUser, resetDb, setup, uploadFile, db, type Login } from "./helpers.ts";
import { auditEvents, objectDeletions, sessions, storageTargets, uploadSessions, files } from "../../src/worker/db/schema.ts";
import { runCleanup } from "../../src/worker/services/cleanup.ts";
import { LEASE_MS } from "../../src/worker/services/uploads.ts";
import { checkTarget } from "../../src/worker/services/storage.ts";
import { eq } from "drizzle-orm";

let t: ReturnType<typeof setup>;
let admin: Login;

beforeEach(async () => {
  await resetDb();
  t = setup();
  admin = await login(await makeUser({ role: "admin" }));
});

const post = (p: string, b: unknown, method = "POST") => t.call(p, { method, as: admin, body: t.json(b) });

describe("storage targets", () => {
  it("first target becomes default; health check passes against fake R2", async () => {
    const r = await post("/api/admin/storage", { name: "Main", accountId: ACCOUNT_A, bucket: "bucket-a", credentialRef: "a" });
    expect(r.status).toBe(201);
    const created = (await r.json()) as { id: string; credentialsPresent: boolean; credentialRef: string };
    expect(created.credentialRef).toBe("A");
    expect(created.credentialsPresent).toBe(true);
    const list = (await (await t.call("/api/admin/storage", { as: admin })).json()) as { defaultStorageId: string; targets: { isDefault: boolean }[] };
    expect(list.defaultStorageId).toBe(created.id);
    const check = (await (await post(`/api/admin/storage/${created.id}/check`, {})).json()) as { ok: boolean; cors: boolean };
    expect(check).toMatchObject({ ok: true, cors: true });
    // Secrets never appear in admin payloads.
    expect(JSON.stringify(list)).not.toMatch(/test-a-(key|secret)/);
  });

  it("rejects arbitrary endpoints / invalid config", async () => {
    for (const bad of [
      { name: "x", accountId: "evil.com/", bucket: "b-1", credentialRef: "A" },
      { name: "x", accountId: ACCOUNT_A, bucket: "Bad_Bucket", credentialRef: "A" },
      { name: "x", accountId: ACCOUNT_A, bucket: "ok-bucket", credentialRef: "a-b" },
    ]) {
      expect((await post("/api/admin/storage", bad)).status).toBe(400);
    }
  });

  it("missing credentials -> health check reports it without secrets", async () => {
    const id = (await (await post("/api/admin/storage", { name: "C", accountId: ACCOUNT_B, bucket: "bucket-c", credentialRef: "NOPE" })).json()) as { id: string };
    const check = (await (await post(`/api/admin/storage/${id.id}/check`, {})).json()) as { ok: boolean; message: string };
    expect(check.ok).toBe(false);
    expect(check.message).toContain("R2_NOPE_");
  });

  it("in-use target: bucket/account immutable, cannot delete; paused target still serves reads", async () => {
    const a = await makeTarget({ name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", ref: "A", isDefault: true });
    const b = await makeTarget({ name: "B", accountId: ACCOUNT_B, bucket: "bucket-b", ref: "B" });
    const m = await login(await makeUser());
    const { file } = await uploadFile(t, m, "x.txt", "data", { mime: "text/plain" });
    expect((await post(`/api/admin/storage/${a}`, { bucket: "other-bucket" }, "PATCH")).status).toBe(409);
    expect((await post("/api/admin/storage-default", { storageId: b }, "PUT")).status).toBe(200); // move B to the front
    expect((await post(`/api/admin/storage/${a}`, { acceptingUploads: false }, "PATCH")).status).toBe(200);
    expect((await t.call(`/api/admin/storage/${a}`, { method: "DELETE", as: admin })).status).toBe(409);
    expect(await (await t.call(`/api/files/${file.id}/download`, { as: m })).text()).toBe("data");
    expect((await post("/api/admin/storage-default", { storageId: a }, "PUT")).status).toBe(409); // not accepting
    const ev = await db().select().from(auditEvents).where(eq(auditEvents.action, "storage.reorder"));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.actorUserId).toBe(admin.user.id);
    expect(ev[0]!.resourceId).toBe(b);
    expect(JSON.parse(ev[0]!.metadata!).order).toBe(`${b},${a}`);
  });
});

describe("R2 keys entered in Admin", () => {
  const KEYS = { accessKeyId: "a1".repeat(16), secretAccessKey: "b2".repeat(32) };
  const create = (extra: Record<string, unknown> = {}) =>
    post("/api/admin/storage", { name: "Web", accountId: ACCOUNT_A, bucket: "bucket-a", ...KEYS, ...extra });
  const rowOf = async (id: string) => (await db().select().from(storageTargets).where(eq(storageTargets.id, id)).get())!;

  it("stores them encrypted, signs with them, and never returns or audits them", async () => {
    const r = await create();
    expect(r.status).toBe(201);
    const text = await r.text();
    const { id } = JSON.parse(text) as { id: string };
    expect(JSON.parse(text)).toMatchObject({ credentialSource: "stored", credentialsPresent: true });

    const row = await rowOf(id);
    expect(row.credentialsEnc).toBeTruthy();
    const list = await (await t.call("/api/admin/storage", { as: admin })).text();
    const audit = JSON.stringify(await db().select().from(auditEvents));
    for (const out of [text, list, audit, JSON.stringify(row)]) expect(out).not.toMatch(/a1a1a1|b2b2b2/);
    for (const out of [text, list, audit]) expect(out).not.toContain(row.credentialsEnc!);

    expect(await (await post(`/api/admin/storage/${id}/check`, {})).json()).toMatchObject({ ok: true });
    const m = await login(await makeUser());
    const up = await t.call("/api/uploads", { method: "POST", as: m, body: t.json({ name: "a.txt", size: 1, mime: "text/plain" }) });
    const { putUrl } = (await up.json()) as { putUrl: string };
    expect(new URL(putUrl).searchParams.get("X-Amz-Credential")).toMatch(/^(a1){16}\//);
  });

  it("replaces keys, resets the last check, and a credential ref switches back to Worker Secrets", async () => {
    const { id } = (await (await post("/api/admin/storage", { name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", credentialRef: "NOPE" })).json()) as { id: string };
    expect(await (await post(`/api/admin/storage/${id}/check`, {})).json()).toMatchObject({ ok: false });
    expect(await (await post(`/api/admin/storage/${id}`, KEYS, "PATCH")).json()).toMatchObject({ credentialSource: "stored", credentialsPresent: true, lastCheckOk: null });
    expect(await (await post(`/api/admin/storage/${id}/check`, {})).json()).toMatchObject({ ok: true });
    // Unrelated edits keep the keys.
    const before = (await rowOf(id)).credentialsEnc;
    await post(`/api/admin/storage/${id}`, { capacityBytes: null }, "PATCH");
    expect((await rowOf(id)).credentialsEnc).toBe(before);

    expect(await (await post(`/api/admin/storage/${id}`, { credentialRef: "A" }, "PATCH")).json()).toMatchObject({ credentialSource: "secrets", credentialRef: "A" });
    expect((await rowOf(id)).credentialsEnc).toBeNull();
  });

  it("rejects partial, malformed or ambiguous keys without echoing them", async () => {
    for (const bad of [{ secretAccessKey: undefined }, { accessKeyId: "" }, { secretAccessKey: `${KEYS.secretAccessKey.slice(2)}\n1` }, { secretAccessKey: 5 }, { credentialRef: "A" }]) {
      const r = await create(bad);
      expect(r.status).toBe(400);
      expect(await r.text()).not.toMatch(/a1a1a1|b2b2b2/);
    }
    expect(await db().select().from(storageTargets)).toHaveLength(0);

    // The Access Key ID is public in presigned URLs: a secret or API token must not get in there.
    const id = await makeTarget({ name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", ref: "A" });
    for (const bad of [
      { accessKeyId: KEYS.secretAccessKey, secretAccessKey: KEYS.accessKeyId },
      { accessKeyId: KEYS.secretAccessKey, secretAccessKey: KEYS.secretAccessKey },
      { accessKeyId: "t".repeat(40), secretAccessKey: KEYS.secretAccessKey },
    ]) {
      expect((await create({ name: "New", bucket: "bucket-n", ...bad })).status).toBe(400);
      expect((await post(`/api/admin/storage/${id}`, bad, "PATCH")).status).toBe(400);
    }
    expect((await rowOf(id)).credentialsEnc).toBeNull();
  });

  it("ciphertext is bound to its target, and unreadable keys never fall back to Worker Secrets", async () => {
    const { id } = (await (await create()).json()) as { id: string };
    const other = await makeTarget({ name: "B", accountId: ACCOUNT_B, bucket: "bucket-b", ref: "B" });
    await db().update(storageTargets).set({ credentialsEnc: (await rowOf(id)).credentialsEnc }).where(eq(storageTargets.id, other));
    const check = (await (await post(`/api/admin/storage/${other}/check`, {})).json()) as { ok: boolean; credentials: boolean; message: string };
    expect(check).toMatchObject({ ok: false, credentials: false, message: "The stored R2 keys cannot be read. Enter them again." });
    // Same on the real request path: 502, although valid R2_B_* secrets exist.
    await db().delete(storageTargets).where(eq(storageTargets.id, id));
    await db().update(storageTargets).set({ lastCheckOk: null });
    const m = await login(await makeUser());
    const up = await t.call("/api/uploads", { method: "POST", as: m, body: t.json({ name: "a.txt", size: 1, mime: "text/plain" }) });
    expect(up.status).toBe(502);
    expect(await up.text()).not.toContain("putUrl");
  });

  it("a check that started with the previous keys does not overwrite the new state", async () => {
    const { id } = (await (await create()).json()) as { id: string };
    const ctx = { ...t.ctx, deps: { ...t.ctx.deps, now: () => t.clock.t } };
    let replaced = false;
    const s3Fetch = (async (...a: Parameters<typeof fetch>) => {
      if (!replaced) {
        replaced = true;
        expect((await post(`/api/admin/storage/${id}`, { ...KEYS, secretAccessKey: "c3".repeat(32) }, "PATCH")).status).toBe(200);
      }
      return t.s3.fetch(...a);
    }) as typeof fetch;
    expect(await checkTarget({ ...ctx, deps: { ...ctx.deps, s3Fetch } }, id, "https://files.example.test")).toMatchObject({ write: true });
    expect(replaced).toBe(true);
    expect((await rowOf(id)).lastCheckOk).toBeNull();
  });

  it("needs an admin with a recent sign-in", async () => {
    const id = await makeTarget({ name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", ref: "A" });
    const m = await login(await makeUser());
    expect((await t.call(`/api/admin/storage/${id}`, { method: "PATCH", as: m, body: t.json(KEYS) })).status).toBeGreaterThanOrEqual(403);
    await db().update(sessions).set({ reauthAt: t.clock.t - 11 * 60_000 }).where(eq(sessions.userId, admin.user.id));
    const r = await post(`/api/admin/storage/${id}`, KEYS, "PATCH");
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("reauth_required");
    expect((await rowOf(id)).credentialsEnc).toBeNull();
  });
});

describe("members", () => {
  it("invite, cannot remove last admin, audit", async () => {
    const inv = await post("/api/admin/members", { email: "New@Example.test" });
    expect(inv.status).toBe(201);
    expect(((await inv.json()) as { email: string; status: string })).toMatchObject({ email: "new@example.test", status: "invited" });
    expect((await post("/api/admin/members", { email: "new@example.test" })).status).toBe(409);
    expect((await post(`/api/admin/members/${admin.user.id}`, { role: "member" }, "PATCH")).status).toBe(409);
    const actions = (await db().select().from(auditEvents)).map((e) => e.action);
    expect(actions).toContain("member.invite");
  });
});

describe("cleanup job", () => {
  it("expires stale sessions, deletes unreferenced objects, never deletes live ones", async () => {
    await makeTarget({ name: "A", accountId: ACCOUNT_A, bucket: "bucket-a", ref: "A", isDefault: true });
    const m = await login(await makeUser());
    const { file } = await uploadFile(t, m, "keep.txt", "keep", { mime: "text/plain" });
    const live = (await db().select().from(files).where(eq(files.id, file.id)).get())!;
    // Stale session with an uploaded staging object.
    const r = await t.call("/api/uploads", { method: "POST", as: m, body: t.json({ name: "stale.txt", size: 2, mime: "text/plain" }) });
    const c = (await r.json()) as { uploadId: string; putUrl: string; putHeaders: Record<string, string> };
    await t.s3.fetch(c.putUrl, { method: "PUT", headers: c.putHeaders, body: "zz" });
    // A malicious/buggy queue entry pointing at a live key.
    await db().insert(objectDeletions).values({ id: crypto.randomUUID(), storageId: live.storageId, objectKey: live.objectKey, reason: "test", notBefore: 0, attempts: 0, createdAt: 0 });

    t.clock.t += 3 * 3600_000;
    await runCleanup({ ...t.ctx, deps: { ...t.ctx.deps, now: () => t.clock.t } });
    t.clock.t += LEASE_MS + 2 * 60_000; // final-key deletes wait out any finalizer lease
    await runCleanup({ ...t.ctx, deps: { ...t.ctx.deps, now: () => t.clock.t } });

    const s = (await db().select().from(uploadSessions).where(eq(uploadSessions.id, c.uploadId)).get())!;
    expect(s.state).toBe("expired");
    const keys = await t.s3.store.keys();
    expect(keys.some((k) => k.endsWith(s.stagingKey))).toBe(false);
    expect(keys.some((k) => k.endsWith(live.objectKey))).toBe(true);
    expect(await (await t.call(`/api/files/${file.id}/download`, { as: await login(m.user, t.clock.t) })).text()).toBe("keep");
    expect(await db().select().from(objectDeletions)).toHaveLength(0);
  });
});
