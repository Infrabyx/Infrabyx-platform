// PR-OH-24 of 23 Dec, second part (R1-D-547): the sweep keeps an expired archive the product holds.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { storageKey } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { MemoryStorage, startPostgres, type TestDatabase } from "@infrabyx/testing";
import { REF_EXPORT_MAP } from "../maps.js";
import { ExportService } from "../service.js";

let db: TestDatabase;
const T = "tnt_01JB0000000000000000000EH1";
const storage = new MemoryStorage();
const fileKey = (id: string) => storageKey(T, "export", id.slice(4), "zip");
const service = (legalHoldCheck?: LegalHoldCheck) =>
  new ExportService({
    kernel: db.kernel,
    audit: db.audit,
    storage,
    map: REF_EXPORT_MAP,
    signer: {} as never,
    ...(legalHoldCheck ? { legalHoldCheck } : {}),
  } as never);
const archive = async (days: number) => {
  const id = newId("arc");
  const job = newId("exj");
  await storage.put(fileKey(id), Buffer.from("zip"), { contentType: "application/zip" } as never);
  await db.admin.query(
    `insert into export.export_job (id, tenant_id, scope_type, map_version, requester_id,
       requester_role, state, created_at)
     values ($1, $2, 'FULL_TENANT', 'REF-EXPORT-1.0', 'usr_o', 'ORG_OWNER', 'completed',
             now() - make_interval(days => $3))`,
    [job, T, days],
  );
  await db.admin.query(
    `insert into export.archive (id, tenant_id, job_id, map_version, archive_standard_version,
       folder_profile, scope_type, storage_key, sha256, bytes, file_count, manifest_hash,
       pack_sha256, signing_kid, manifest_jws, as_of, created_at, expires_at)
     values ($1, $2, $3, 'REF-EXPORT-1.0', '1.0', 'STANDARD', 'FULL_TENANT', $5,
             repeat('a', 64), 3, 1, repeat('b', 64), repeat('c', 64), 'k1', 'x.y.z', now(),
             now() - make_interval(days => $4), now() - interval '1 day')`,
    [id, T, job, days, fileKey(id)],
  );
  return id;
};
const stored = (id: string) =>
  storage.get(fileKey(id)).then(
    () => true,
    () => false,
  );

beforeAll(async () => {
  db = await startPostgres();
});
afterAll(async () => {
  await db?.end();
});

describe("the sweep asks the product which expired archives it holds (PR-OH-24 of 23 Dec)", () => {
  it("fails and deletes nothing without an answer; passes over the held and deletes the next", async () => {
    const held = [await archive(90), await archive(80)];
    const free = [await archive(70), await archive(60)];
    await expect(
      service(async () => {
        throw new Error("register down");
      }).sweep(),
    ).rejects.toThrow("register down");
    for (const id of [...held, ...free]) expect(await stored(id)).toBe(true);

    const check: LegalHoldCheck = async (q) => {
      expect(q).toMatchObject({ tenantId: T, resourceType: "export.archive" });
      return q.records.map((x) => x.id).filter((id) => held.includes(id));
    };
    // The limit counts what is deleted: two held archives in front do not use it up.
    expect((await service(check).sweep({ limit: 1 })).deleted).toBe(1);
    expect(await stored(free[0]!)).toBe(false);
    expect((await service(check).sweep()).deleted).toBe(1);
    expect(await stored(free[1]!)).toBe(false);
    for (const id of held) expect(await stored(id)).toBe(true);
    const marked = await db.admin.query("select 1 from export.archive_deletion");
    expect(marked.rowCount).toBe(2);

    expect((await service().sweep()).deleted).toBe(2);
  });
});
