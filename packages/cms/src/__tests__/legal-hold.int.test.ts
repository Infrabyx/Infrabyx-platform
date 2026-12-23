// PR-OH-24 of 23 Dec, second part (R1-D-547): the 90-day purge skips content, redirects and media
// the product holds, and keeps the files of held media.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput } from "@infrabyx/contracts/kernel";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { storageKey } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { MemoryStorage, startPostgres, type TestDatabase } from "@infrabyx/testing";
import { CmsPurge } from "../purge.js";

let db: TestDatabase;
const storage = new MemoryStorage();
const PACK = newId("brd");
const entries: AuditEntryInput[] = [];
const fileKey = (id: string) => storageKey("tnt_platform", "cms", id.slice(4), "png");
const purge = (legalHoldCheck?: LegalHoldCheck) =>
  new CmsPurge({
    kernel: db.kernel,
    audit: {
      record: (tx, e) => {
        entries.push(e);
        return db.audit.record(tx, e);
      },
    },
    storage,
    ...(legalHoldCheck ? { legalHoldCheck } : {}),
  });
const item = async (days: number) => {
  const id = newId("cnt");
  await db.admin.query(
    `insert into cms.content_item (id, brand_pack_id, content_type, translation_group_id, title,
       current_revision_id, owner_user_id, created_by, updated_by, deleted_at, deleted_by)
     values ($1, $2, 'page', $1, 'Old page', $3, 'usr_m', 'usr_m', 'usr_m', now() - make_interval(days => $4), 'usr_m')`,
    [id, PACK, newId("rev"), days],
  );
  return id;
};
const redirect = async (days: number) => {
  const id = newId("rdr");
  await db.admin.query(
    `insert into cms.redirect (id, brand_pack_id, from_path, to_path, status_code, source, maker_id,
       deleted_at, deleted_by)
     values ($1, $2, '/' || $1, '/new', 301, 'manual', 'usr_m', now() - make_interval(days => $3), 'usr_m')`,
    [id, PACK, days],
  );
  return id;
};
const media = async (days: number) => {
  const id = newId("med");
  await storage.put(fileKey(id), Buffer.from("x"), { contentType: "image/png" } as never);
  await db.admin.query(
    `insert into cms.media (id, kind, storage_key, sha256, mime, bytes, uploaded_by, deleted_at, deleted_by)
     values ($1, 'image', $3, repeat('a', 64), 'image/png', 1, 'usr_m',
             now() - make_interval(days => $2), 'usr_m')`,
    [id, days, fileKey(id)],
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

describe("the 90-day purge asks the product what it holds (PR-OH-24 of 23 Dec)", () => {
  it("fails and deletes nothing without an answer; passes over the held and deletes the next", async () => {
    const held = { item: await item(200), redirect: await redirect(200), media: await media(200) };
    const free = { item: await item(100), redirect: await redirect(100), media: await media(100) };
    await expect(
      purge(async (q) => {
        // The last question fails: what went before in the transaction is undone with it.
        if (q.resourceType === "cms.media") throw new Error("register down");
        return [];
      }).sweep(),
    ).rejects.toThrow("register down");
    const count = await db.admin.query(
      `select (select count(*) from cms.content_item) + (select count(*) from cms.redirect)
            + (select count(*) from cms.media) as n`,
    );
    expect(Number(count.rows[0].n)).toBe(6);
    expect([await stored(held.media), await stored(free.media)]).toEqual([true, true]);

    const ids: string[] = Object.values(held);
    const check: LegalHoldCheck = async (q) => {
      expect(q.tenantId).toBe("tnt_platform");
      return q.records.map((x) => x.id).filter((id) => ids.includes(id));
    };
    entries.length = 0;
    expect(await purge(check).sweep({ batch: 1 })).toEqual({
      items: [free.item],
      revisions: 0,
      redirects: [free.redirect],
      media: [free.media],
    });
    expect([await stored(held.media), await stored(free.media)]).toEqual([true, false]);
    expect(entries.at(-1)!.after).toMatchObject({ held: 3 });

    // Only held records are left: the sweep ends well and writes nothing.
    entries.length = 0;
    expect(await purge(check).sweep()).toEqual({
      items: [],
      revisions: 0,
      redirects: [],
      media: [],
    });
    expect(entries).toEqual([]);
    expect((await purge().sweep()).items).toEqual([held.item]);
    expect(await stored(held.media)).toBe(false);
  });

  it("keeps the parent of a held page, due or not, and deletes the page behind it", async () => {
    const parent = await item(300);
    const child = await item(1);
    const other = await item(200);
    await db.admin.query("update cms.content_item set parent_id = $2 where id = $1", [
      child,
      parent,
    ]);
    const check: LegalHoldCheck = async (q) =>
      q.records.map((x) => x.id).filter((id) => id === child);
    // Without its parent the held page would lose its place: PostgreSQL clears `parent_id`.
    expect((await purge(check).sweep({ batch: 1 })).items).toEqual([other]);
    const r = await db.admin.query("select parent_id from cms.content_item where id = $1", [child]);
    expect(r.rows).toEqual([{ parent_id: parent }]);
    expect((await purge(async () => []).sweep()).items).toEqual([parent]);
  });
});
