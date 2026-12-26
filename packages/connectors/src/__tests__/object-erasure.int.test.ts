// PR-LD-24 (R1-D-673; docs/phases/R1-deletion-plan.md; @IPB-02-AT-12 @IPB-02-AT-13): stored files,
// erased by `Erasures` on PostgreSQL with the storage of the fakes. S3 itself is in the contract tests.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ErasureHandler } from "@infrabyx/contracts";
import { storageKey } from "@infrabyx/contracts/ports";
import { ulid, sha256Hex } from "@infrabyx/crypto";
import { MemoryStorage, withTenant } from "@infrabyx/testing";
import { objectErasure } from "../storage/object-erasure.js";
import { erasureBench } from "./erasures.js";

let b: Awaited<ReturnType<typeof erasureBench>>;
let storage: MemoryStorage;
let shown: Map<string, boolean>;
let troubles: Map<string, "copy_pending" | "refused_by_store">;

/** What a product keeps about its files: here a map of the ones that are shown. */
const own: ErasureHandler = {
  plan: async (_tx, w) => [
    { place: "docs.file", does: "erase", count: w.targets.filter((k) => shown.has(k)).length },
  ],
  close: async (_tx, w) => w.targets.forEach((k) => shown.set(k, false)),
  reopen: async (_tx, w) => w.targets.forEach((k) => shown.set(k, true)),
  eraseBatch: async (_tx, w) => ({
    erased: w.targets.filter((k) => shown.delete(k)).length,
    finished: true,
  }),
  remaining: async (tx, w) => own.plan(tx, w),
};
const handler = () => objectErasure(storage, { own });
const add = async (tenant = b.A) => {
  const key = storageKey(tenant, "docs", ulid());
  await storage.put(key, new Uint8Array([1]), { bucketClass: "GENERAL" });
  await storage.put(key, new Uint8Array([2]), { bucketClass: "GENERAL" });
  shown.set(key, true);
  return key;
};
const many = (n: number) => Promise.all(Array.from({ length: n }, () => add()));

const anHourLater = () =>
  b.db.admin.query(
    `alter table connectors.object_erasure disable trigger object_erasure_rules;
     update connectors.object_erasure set tried_at = tried_at - interval '1 hour';
     alter table connectors.object_erasure enable trigger object_erasure_rules`,
  );

beforeAll(async () => {
  b = await erasureBench();
});
afterAll(() => b?.db.end());
beforeEach(() => {
  shown = new Map();
  troubles = new Map();
  storage = new MemoryStorage(undefined, {
    erasure: true,
    eraseError: (key) => troubles.get(key),
  });
  b.use({ objects: handler() });
});

describe("stored files", () => {
  it("are hidden at the closing and gone 30 days later, more than one batch of them, and no other", async () => {
    const keys = await many(45);
    const [other, theirs] = [await add(), await add(b.B)];
    await storage.delete(keys[0]!);
    const x = await b.closed("objects", keys);
    expect(keys.every((k) => shown.get(k) === false && storage.objects.has(k))).toBe(true);
    await b.started(x);
    await b.run();
    const e = await b.state(x);
    expect(e.state).toBe("done");
    expect(b.places(e.report)).toEqual({
      "storage:files": [45, 0],
      "docs.file": [45, 0],
      "tenancy.erasure": [0, null],
      "tenancy.erasure_register": [0, null],
    });
    expect([...storage.objects.keys()].sort()).toEqual([other, theirs].sort());
    expect([...shown.keys()].sort()).toEqual([other, theirs].sort());
    expect(JSON.stringify(e.report)).not.toContain(keys[0]);
  });

  it("are shown again after a cancellation", async () => {
    const [key] = await many(1);
    const x = await b.closed("objects", [key!]);
    await b.cancel(x);
    expect(shown.get(key!)).toBe(true);
    expect(storage.objects.has(key!)).toBe(true);
  });

  it("nothing is asked for a file that is missing, locked, on hold or of another tenant", async () => {
    const [good, held] = await many(2);
    storage.objects.get(held!)!.legalHold = true;
    const kept = storageKey(b.A, "docs", ulid());
    await storage.putWithRetention(kept, new Uint8Array([1]), new Date(Date.now() + 1e9), {
      bucketClass: "REGULATED",
    });
    const missing = storageKey(b.A, "docs", ulid());
    await expect(b.request("objects", [good!, held!, kept, missing])).rejects.toThrow(
      /1 legal_hold, 1 retention, 1 missing|not every file/,
    );
    for (const key of [await add(b.B), `tenant/${b.A}x/docs/${ulid()}`, "docs/1"])
      await expect(b.request("objects", [good!, key])).rejects.toThrow("not one of this tenant");
    const off = new MemoryStorage();
    b.use({ objects: objectErasure(off, { own }) });
    await expect(b.request("objects", [good!])).rejects.toMatchObject({ code: "IPB-PORT-001" });
  });

  it("one that is locked in the meantime keeps back nothing but itself, and goes later", async () => {
    const keys = await many(30);
    const x = await b.started(await b.closed("objects", keys));
    storage.objects.get(keys[3]!)!.legalHold = true;
    troubles.set(keys[7]!, "copy_pending");
    // Its content was written after the closing: it is not the file that was meant.
    const meant = storage.objects.get(keys[9]!)!;
    await storage.put(keys[9]!, new Uint8Array([3]), { bucketClass: "GENERAL" });
    const why = /cannot be erased yet: (?=.*1 legal_hold)(?=.*1 copy_pending)(?=.*1 newer)/;
    await expect(b.run()).rejects.toThrow(why);
    expect(await b.state(x)).toMatchObject({ state: "held", heldWhy: "unknown", report: null });
    expect([...storage.objects.keys()].sort()).toEqual([keys[3], keys[7], keys[9]].sort());
    // Its rows wait for the last file.
    expect(shown.size).toBe(30);
    storage.objects.get(keys[3]!)!.legalHold = false;
    storage.objects.set(keys[9]!, meant);
    troubles.clear();
    await expect(b.run()).rejects.toThrow(why);
    await anHourLater();
    await b.run();
    const e = await b.state(x);
    expect(e.state).toBe("done");
    expect(b.places(e.report)["storage:files"]).toEqual([30, 0]);
  });

  it("is not started while a file is locked, or holds what nobody approved", async () => {
    const [one, two] = await many(2);
    const x = await b.closed("objects", [one!, two!]);
    const [lock, meant] = [storage.objects.get(one!)!, storage.objects.get(two!)!];
    lock.legalHold = true;
    await storage.put(two!, new Uint8Array([9]), { bucketClass: "GENERAL" });
    await expect(b.started(x)).rejects.toThrow(/now: (?=.*1 legal_hold)(?=.*1 newer)/);
    expect((await b.state(x)).state).toBe("closed");
    expect(storage.objects.size).toBe(2);
    // It is not lost: a person clears it up and starts it again.
    lock.legalHold = false;
    storage.objects.set(two!, meant);
    await b.start(x);
    await b.run();
    expect((await b.state(x)).state).toBe("done");
  });

  it("the product's rows stay while a file is there again", async () => {
    const [one, two] = await many(2);
    const x = await b.started(await b.closed("objects", [one!, two!]));
    storage.objects.get(two!)!.legalHold = true;
    await expect(b.run()).rejects.toThrow("1 legal_hold");
    await storage.put(one!, new Uint8Array([9]), { bucketClass: "GENERAL" });
    storage.objects.get(two!)!.legalHold = false;
    await anHourLater();
    await expect(b.run()).rejects.toThrow("cannot be erased yet: 1 newer");
    expect(shown.size).toBe(2);
    const { rows } = await b.db.admin.query(
      "select file_hash, reason from connectors.object_erasure where erasure_id = $1 and back_at is not null",
      [x.id],
    );
    expect(rows).toEqual([{ file_hash: sha256Hex(one!), reason: "newer" }]);
    storage.objects.delete(one!);
    await anHourLater();
    await b.run();
    expect(b.places((await b.state(x)).report)).toMatchObject({
      "storage:files": [2, 0],
      "docs.file": [2, 0],
    });
  });

  it("the same file is there again, and goes again", async () => {
    const [one, two] = await many(2);
    const x = await b.started(await b.closed("objects", [one!, two!]));
    const meant = storage.objects.get(one!)!;
    storage.objects.get(two!)!.legalHold = true;
    await expect(b.run()).rejects.toThrow("1 legal_hold");
    expect(storage.objects.has(one!)).toBe(false);
    storage.objects.set(one!, meant);
    storage.objects.get(two!)!.legalHold = false;
    await anHourLater();
    await b.run();
    expect(b.places((await b.state(x)).report)["storage:files"]).toEqual([2, 0]);
    expect(storage.objects.size).toBe(0);
  });

  it("is not closed when the store finds nothing: it may be asked in the wrong place", async () => {
    const [key] = await many(1);
    const x = { id: (await b.request("objects", [key!])).id, tenantId: b.A };
    await b.approve(x);
    await b.run();
    await b.age(x.id, 72);
    const meant = storage.objects.get(key!)!;
    storage.objects.delete(key!);
    await expect(b.close(x)).rejects.toThrow("1 missing");
    storage.objects.set(key!, meant);
    await b.close(x);
    await b.cancel(x);
  });

  it("a repetition after a restore: a file that is locked then goes later", async () => {
    const [key] = await many(1);
    const x = await b.started(await b.closed("objects", [key!]));
    const meant = storage.objects.get(key!)!;
    meant.legalHold = true;
    await expect(b.run()).rejects.toThrow("1 legal_hold");
    expect(await b.restored(x)).toMatchObject({ repeated: [x.id], failed: [] });
    await expect(b.run()).rejects.toThrow("1 legal_hold");
    meant.legalHold = false;
    await anHourLater();
    await b.run();
    expect((await b.state(x)).state).toBe("done");
    expect(storage.objects.size).toBe(0);
    expect(await b.settled()).toBe(true);
  });

  it("a repetition after a restore leaves what was written after the first start", async () => {
    const [key] = await many(1);
    const x = await b.started(await b.closed("objects", [key!]));
    await b.run();
    expect((await b.state(x)).state).toBe("done");
    await storage.put(key!, new Uint8Array([9]), { bucketClass: "GENERAL" });
    expect(await b.restored(x)).toMatchObject({ repeated: [x.id], failed: [] });
    await expect(b.run()).rejects.toThrow("1 newer");
    expect(storage.objects.has(key!)).toBe(true);
    storage.objects.delete(key!);
    await anHourLater();
    await b.run();
    expect((await b.state(x)).state).toBe("done");
    expect(await b.settled()).toBe(true);
  });

  it("no number is signed that the store did not give", async () => {
    const keys = await many(2);
    const x = await b.started(await b.closed("objects", keys));
    const real = own.eraseBatch;
    own.eraseBatch = async (tx, w) => {
      keys.forEach((k) => troubles.set(k, "refused_by_store"));
      return real(tx, w);
    };
    try {
      await expect(b.run()).rejects.toThrow("no clear answer: refused_by_store");
    } finally {
      own.eraseBatch = real;
    }
    expect(await b.state(x)).toMatchObject({ state: "held", report: null });
    troubles.clear();
    await b.run();
    expect((await b.state(x)).state).toBe("done");
  });

  it("a storage that does not answer stops it, and it goes on afterwards", async () => {
    const keys = await many(3);
    const x = await b.started(await b.closed("objects", keys));
    const real = storage.eraseObject.bind(storage);
    let calls = 0;
    storage.eraseObject = async (k, o) => {
      if (++calls === 2) throw new Error("connect ECONNREFUSED");
      return real(k, o);
    };
    b.use({ objects: handler() });
    await expect(b.run()).rejects.toThrow("ECONNREFUSED");
    // The first is gone, and its note with the failed transaction: it counts once, later.
    expect(storage.objects.size).toBe(2);
    await b.run();
    expect(b.places((await b.state(x)).report)["storage:files"]).toEqual([3, 0]);
  });

  it("nobody but an erasure writes a note, and the database gives the time", async () => {
    const [key, more] = await many(2);
    const x = await b.closed("objects", [key!]);
    for (const action of ["test.probe.write", "tenancy.erasure.batch", "tenancy.erasure.close"])
      await expect(
        b.db.kernel.mutate(
          withTenant(b.A),
          (tx) =>
            tx.query(
              "insert into connectors.object_erasure (tenant_id, erasure_id, file_hash, erased_at) values ($1, $2, $3, now())",
              [b.A, x.id, sha256Hex(key!)],
            ),
          { action },
        ),
      ).rejects.toMatchObject({ code: "42501" });
    const write = (sql: string, v: unknown[]) =>
      b.db.kernel.mutate(
        withTenant(b.A),
        async (tx) => {
          await tx.query(sql, v);
          await b.db.audit.record(tx, { action: "x.y", resourceType: "x", resourceId: "x" });
        },
        { action: "tenancy.erasure.close" },
      );
    // A file that the erasure does not name.
    await expect(
      write(
        "insert into connectors.object_erasure (tenant_id, erasure_id, file_hash, held) values ($1, $2, $3, '{}')",
        [b.A, x.id, sha256Hex(more!)],
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // What the closing noted cannot be changed.
    await expect(
      write("update connectors.object_erasure set held = '{}' where erasure_id = $1", [x.id]),
    ).rejects.toMatchObject({ code: "42501" });
    const { rows } = await b.db.admin.query(
      "select held, tried_at, erased_at from connectors.object_erasure where erasure_id = $1",
      [x.id],
    );
    expect(rows).toEqual([{ held: ["memory/1", "memory/1-1"], tried_at: null, erased_at: null }]);
    await b.cancel(x);
  });

  it("needs the product's own part, and an adapter that can", () => {
    expect(() => objectErasure(storage, {} as never)).toThrow("own");
    expect(() => objectErasure({} as never, { own })).toThrow("cannot erase");
  });
});
