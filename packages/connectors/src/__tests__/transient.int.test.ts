// TransientFiles on PostgreSQL 18 (Udofin PR-UDF-169; R1-D-717; threat model §3.395): off without the
// owner's decision; the reason and the last day noted before the file is written; nothing goes without the
// question for a legal hold; a held file is copied first; the ledger holds hash, purpose and dates only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LegalHoldCheckQuery } from "@infrabyx/contracts/legal-hold";
import { newId, sha256Hex, ulid } from "@infrabyx/crypto";
import {
  agentContext,
  MemoryStorage,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  TransientFiles,
  transientHeld,
  type TransientFilesOptions,
} from "../storage/transient/index.js";

let db: TestDatabase;
const [A, B] = [newId("tnt"), newId("tnt")];
const user = withTenant(A, ["ORG_ADMIN"]);
const other = withTenant(B, ["ORG_ADMIN"]);
const REF = "lender:a";
const SECRET = "Asha Invented, account 000111";
const body = (s = SECRET) => new TextEncoder().encode(s);

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'UDF', 'A'), ($2, 'UDF', 'B')",
    [A, B],
  );
}, 120_000);
afterAll(async () => db?.end());

function setup(over: Partial<TransientFilesOptions> = {}) {
  const clock = { ahead: 0 };
  const state = {
    decisions: ["udofin:R1-D-900"],
    held: new Set<string>(),
    down: false,
    asked: [] as LegalHoldCheckQuery[],
  };
  const legalHolds = async (q: LegalHoldCheckQuery) => {
    if (state.down) throw new Error("the register is down");
    state.asked.push(q);
    return q.records
      .filter((r) => state.held.has(r.id) || r.subjectRefs.some((s) => state.held.has(s)))
      .map((r) => r.id);
  };
  const storage = new MemoryStorage(() => new Date(Date.now() + clock.ahead * 86_400_000), {
    erasure: true,
    keyRefs: () => [REF],
    transient: { decision: "R1-D-900", held: transientHeld({ kernel: db.kernel, legalHolds }) },
  });
  const options: TransientFilesOptions = {
    kernel: db.kernel,
    audit: db.audit,
    product: "udofin",
    enabled: "R1-D-900",
    settings: { get: (async () => state.decisions) as never },
    storage,
    purposes: {
      to_sign: { basis: "kept_elsewhere", reason: "The signed file is kept in the vault" },
      to_scan: { days: 1, basis: "no_duty", reason: "A second copy, for the virus scan only" },
    },
    legalHolds,
    keepYears: 8,
    ...over,
  };
  const files = new TransientFiles(options);
  const put = (purpose = "to_sign", more = {}) =>
    files.put(user, {
      purpose,
      body: body(),
      keyRef: REF,
      contentType: "application/pdf",
      ...more,
    });
  /** `days` later, for the store and for the rows of this tenant. */
  const pass = async (days: number) => {
    clock.ahead += days;
    await db.admin.query(
      "alter table connectors.transient_file disable trigger transient_file_rules",
    );
    await db.admin.query(
      `update connectors.transient_file set last_day = last_day - $2::int, added_at = added_at - make_interval(days => $2)
        where tenant_id = $1 and state <> 'gone'`,
      [A, days],
    );
    await db.admin.query(
      "alter table connectors.transient_file enable trigger transient_file_rules",
    );
  };
  return { files, storage, state, options, put, pass };
}
const keys = (s: MemoryStorage) => [...s.objects.keys()];
const rowOf = async (id: string) =>
  (await db.admin.query("select * from connectors.transient_file where id = $1", [id])).rows[0] as {
    storage_key: string;
    reason: string;
    basis: string;
    subject_refs: string[];
    state: string;
    kept_key: string | null;
    kept_at: Date | null;
  };
/** Files of an earlier test are no matter of the next one. */
const settled = async () => {
  await db.admin.query(
    "alter table connectors.transient_file disable trigger transient_file_rules",
  );
  await db.admin.query(
    "update connectors.transient_file set state = 'gone', gone_at = now() where state <> 'gone'",
  );
  await db.admin.query("alter table connectors.transient_file enable trigger transient_file_rules");
};

describe("PR-UDF-169: files that live for days", () => {
  it("is off until both switches name the owner's decision", async () => {
    const b = setup();
    b.state.decisions = [];
    await expect(b.put()).rejects.toThrow("switched off");
    b.state.decisions = ["finbyx:R1-D-900"];
    await expect(b.put()).rejects.toThrow("switched off");
    const { enabled: _off, ...rest } = b.options;
    b.state.decisions = ["udofin:R1-D-900"];
    await expect(
      new TransientFiles(rest).put(user, { purpose: "to_sign", body: body() }),
    ).rejects.toThrow("switched off");
    expect(keys(b.storage)).toEqual([]);
  });

  it("refuses a purpose with no reason, with no basis, or with more than 30 days", () => {
    const { options } = setup();
    const good = { basis: "no_duty", reason: "Nothing asks for this file" } as const;
    for (const [purposes, says] of [
      [{ x: { ...good, days: 31 } }, "from 1 to 30"],
      [{ x: { ...good, days: 0 } }, "from 1 to 30"],
      [{ x: { ...good, days: 1.5 } }, "from 1 to 30"],
      [{ x: { ...good, reason: "none" } }, "reason has"],
      [{ x: { reason: good.reason } as never }, "basis is"],
      [{ "A b": good }, "not the name"],
    ] as const)
      expect(() => new TransientFiles({ ...options, purposes })).toThrow(says);
    expect(() => new TransientFiles({ ...options, keepYears: 0 })).toThrow("keepYears");
    expect(() => new TransientFiles({ ...options, storage: {} as never })).toThrow("no files");
    const off = new MemoryStorage(undefined, { erasure: true });
    expect(() => new TransientFiles({ ...options, storage: off })).toThrow("no files");
  });

  it("notes the reason and the last day with the file, and lives 7 days without a word", async () => {
    const b = setup();
    const f = await b.put("to_sign", { subjectRefs: ["cus_1", "cus_1"] });
    const in7 = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    expect(f).toMatchObject({ purpose: "to_sign", lastDay: in7, state: "there", keptKey: null });
    const row = await rowOf(f.id);
    expect(row).toMatchObject({
      basis: "kept_elsewhere",
      reason: "The signed file is kept in the vault",
      subject_refs: ["cus_1"],
    });
    expect(b.storage.objects.get(row.storage_key)!.meta).toMatchObject({
      bucketClass: "TRANSIENT",
      keyRef: REF,
      transient: { purpose: "to_sign", lastDay: in7 },
    });
    const read = await b.files.read(user, f.id);
    expect(new TextDecoder().decode(read.body)).toBe(SECRET);
    expect(read.contentType).toBe("application/pdf");
    await expect(b.files.read(other, f.id)).rejects.toThrow();
    await expect(b.put("not_named")).rejects.toThrow();
    await expect(b.put("toString")).rejects.toThrow();
    await settled();
  });

  it("goes at once when its work is done, and the row says that it went", async () => {
    const b = setup();
    const f = await b.put("to_sign", { subjectRefs: ["cus_1"] });
    await expect(b.files.erase(agentContext(A), f.id)).rejects.toThrow("agent");
    const gone = await b.files.erase(user, f.id);
    expect(gone).toMatchObject({ state: "gone", keptKey: null });
    expect(keys(b.storage)).toEqual([]);
    expect(await rowOf(f.id)).toMatchObject({ state: "gone", subject_refs: [] });
    await expect(b.files.read(user, f.id)).rejects.toThrow();
    // Again: nothing more to do.
    expect((await b.files.erase(user, f.id)).goneAt).toBe(gone.goneAt);
  });

  it("the job removes only what is over", async () => {
    const b = setup();
    const [short, long] = [await b.put("to_scan"), await b.put("to_sign")];
    expect(await b.files.tidy(user)).toEqual({ erased: 0, kept: 0, failed: [] });
    await b.pass(1);
    expect((await b.files.read(user, short.id)).id).toBe(short.id);
    expect((await b.files.tidy(user)).erased).toBe(0);
    await b.pass(1);
    await expect(b.files.read(user, short.id)).rejects.toThrow();
    expect(await b.files.tidy(user)).toEqual({ erased: 1, kept: 0, failed: [] });
    expect((await b.files.info(user, short.id)).state).toBe("gone");
    expect((await b.files.info(user, long.id)).state).toBe("there");
    // It goes on when the class is switched off.
    b.state.decisions = [];
    await b.pass(7);
    expect((await b.files.tidy(user)).erased).toBe(1);
    expect(keys(b.storage)).toEqual([]);
  });

  it("copies a held file into REGULATED before its last day, and only then lets it go", async () => {
    const b = setup();
    const f = await b.put("to_sign", { subjectRefs: ["cus_9"] });
    b.state.held.add("cus_9");
    expect(await b.files.tidy(user)).toEqual({ erased: 0, kept: 1, failed: [] });
    const { keptKey } = await b.files.info(user, f.id);
    const copy = b.storage.objects.get(keptKey!)!;
    expect(copy.meta).toMatchObject({ bucketClass: "REGULATED", keyRef: REF });
    expect(new TextDecoder().decode(copy.body)).toBe(SECRET);
    expect(copy.retainUntil!.getUTCFullYear()).toBe(new Date().getUTCFullYear() + 8);
    // Once is enough.
    expect((await b.files.tidy(user)).kept).toBe(0);
    await b.pass(8);
    expect(await b.files.tidy(user)).toEqual({ erased: 1, kept: 0, failed: [] });
    expect(keys(b.storage)).toEqual([keptKey]);
    expect((await b.files.info(user, f.id)).keptKey).toBe(keptKey);
  });

  it("copies first when the product erases a held file, also after its last day", async () => {
    const b = setup();
    const [now, late] = [await b.put(), await b.put()];
    b.state.held.add(now.id).add(late.id);
    const a = await b.files.erase(user, now.id);
    expect(a).toMatchObject({ state: "gone" });
    await b.pass(9);
    expect(await b.files.tidy(user)).toEqual({ erased: 1, kept: 1, failed: [] });
    expect(keys(b.storage).sort()).toEqual(
      [a.keptKey, (await b.files.info(user, late.id)).keptKey].sort(),
    );
  });

  it("removes nothing when nobody can say what is held, or when the copy fails", async () => {
    const b = setup();
    const [f, free] = [await b.put("to_scan"), await b.put("to_scan")];
    await b.pass(2);
    b.state.down = true;
    await expect(b.files.tidy(user)).rejects.toThrow("the register is down");
    await expect(b.files.erase(user, f.id)).rejects.toThrow("the register is down");
    b.state.down = false;
    b.state.held.add(f.id);
    const keep = b.storage.keepTransient.bind(b.storage);
    const failing = new TransientFiles({
      ...b.options,
      storage: Object.assign(Object.create(b.storage) as MemoryStorage, {
        keepTransient: async () => {
          throw Object.assign(new Error("no"), { code: "IPB-STOR-002" });
        },
      }),
    });
    // The other one does not wait for it.
    expect(await failing.tidy(user)).toMatchObject({
      erased: 1,
      kept: 0,
      failed: [{ id: f.id, code: "IPB-STOR-002" }],
    });
    expect((await b.files.info(user, free.id)).state).toBe("gone");
    const { kept_key, kept_at, storage_key } = await rowOf(f.id);
    expect(kept_at).toBeNull();
    expect((await b.files.info(user, f.id)).keptKey).toBeNull();
    expect(b.storage.objects.has(storage_key)).toBe(true);
    // The store refuses too, when somebody goes around this class.
    await expect(b.storage.eraseObject(storage_key)).rejects.toMatchObject({
      code: "IPB-STOR-003",
      meta: { reason: "legal_hold" },
    });
    // The next run ends it, in the same place.
    expect(keep).toBeTypeOf("function");
    expect(await b.files.tidy(user)).toEqual({ erased: 1, kept: 1, failed: [] });
    expect(keys(b.storage)).toEqual([kept_key]);
  });

  it("a hold that comes between the question and the removal is still in time", async () => {
    const b = setup();
    const f = await b.put();
    const erase = b.storage.eraseObject.bind(b.storage);
    const files = new TransientFiles({
      ...b.options,
      storage: Object.assign(Object.create(b.storage) as MemoryStorage, {
        eraseObject: async (key: string) => {
          b.state.held.add(f.id);
          return erase(key);
        },
      }),
    });
    await expect(files.erase(user, f.id)).rejects.toMatchObject({ code: "IPB-STOR-003" });
    expect((await b.files.read(user, f.id)).id).toBe(f.id);
    await settled();
  });

  it("a file that was never written is given up after a day, held or not", async () => {
    const b = setup();
    const failing = new TransientFiles({
      ...b.options,
      storage: Object.assign(Object.create(b.storage) as MemoryStorage, {
        put: async () => {
          throw new Error("the store is down");
        },
      }),
    });
    await expect(
      failing.put(user, { purpose: "to_sign", body: body(), subjectRefs: ["cus_5"] }),
    ).rejects.toThrow("the store is down");
    const { rows } = await db.admin.query<{ id: string }>(
      "select id from connectors.transient_file where state = 'taking'",
    );
    expect(rows).toHaveLength(1);
    await expect(b.files.erase(user, rows[0]!.id)).rejects.toThrow("not written yet");
    b.state.held.add("cus_5");
    expect(await b.files.tidy(user)).toEqual({ erased: 0, kept: 0, failed: [] });
    await b.pass(2);
    expect(await b.files.tidy(user)).toEqual({ erased: 1, kept: 0, failed: [] });
    expect(keys(b.storage)).toEqual([]);
  });

  it("a write that comes after the file was given up leaves nothing behind", async () => {
    const b = setup();
    const write = b.storage.put.bind(b.storage);
    const slow = new TransientFiles({
      ...b.options,
      storage: Object.assign(Object.create(b.storage) as MemoryStorage, {
        put: async (...x: Parameters<typeof write>) => {
          await db.admin.query(
            "alter table connectors.transient_file disable trigger transient_file_rules",
          );
          await db.admin.query(
            "update connectors.transient_file set added_at = now() - interval '25 hours' where state = 'taking'",
          );
          await db.admin.query(
            "alter table connectors.transient_file enable trigger transient_file_rules",
          );
          expect((await b.files.tidy(user)).erased).toBe(1);
          await write(...x);
        },
      }),
    });
    await expect(slow.put(user, { purpose: "to_sign", body: body(), keyRef: REF })).rejects.toThrow(
      "given up",
    );
    expect(keys(b.storage)).toEqual([]);
  });

  it("the store never lets a file go that the table does not know", async () => {
    const b = setup();
    const key = `tenant/${A}/transient/${ulid()}`;
    const lastDay = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await b.storage.put(key, body(), {
      bucketClass: "TRANSIENT",
      keyRef: REF,
      transient: { purpose: "aside", lastDay },
    });
    await expect(b.storage.eraseObject(key)).rejects.toMatchObject({ code: "IPB-STOR-003" });
  });

  it("the ledger holds the hash, the purpose and the dates, and nothing else of a file", async () => {
    const b = setup();
    const f = await b.put("to_sign", { subjectRefs: ["cus_7"] });
    b.state.held.add("cus_7");
    await b.files.tidy(user);
    await b.files.erase(user, f.id);
    const { rows } = await db.admin.query<{ action: string; entry: string }>(
      `select action, to_jsonb(l)::text as entry from audit.ledger l
        where resource_id = $1 order by seq`,
      [f.id],
    );
    expect(rows.map((r) => r.action.replace("connectors.transient.", ""))).toEqual([
      "take",
      "put",
      "keep_begin",
      "keep",
      "erase",
    ]);
    for (const r of rows) {
      expect(r.entry).toContain(sha256Hex(body()));
      expect(r.entry).toContain("purpose:to_sign");
      expect(r.entry).toContain(`last_day:${f.lastDay}`);
      for (const never of [SECRET, "Asha", "cus_7", "kept in the vault"])
        expect(r.entry).not.toContain(never);
    }
  });

  it("the database refuses a longer life, a late note and a second life", async () => {
    const b = setup();
    const f = await b.put();
    const as = (sql: string) =>
      db.kernel.mutate(user, async (tx) => {
        await tx.query(sql, [f.id]);
        await db.audit.record(tx, {
          action: "test.transient",
          resourceType: "connectors.transient_file",
          resourceId: f.id,
        });
      });
    const t = "connectors.transient_file";
    for (const sql of [
      `update ${t} set last_day = last_day + 1 where id = $1`,
      `update ${t} set reason = 'another reason for it' where id = $1`,
      `update ${t} set subject_refs = '{x}' where id = $1`,
      `update ${t} set state = 'taking' where id = $1`,
      `update ${t} set kept_key = 'k', kept_until = now(), kept_at = now() where id = $1`,
      `delete from ${t} where id = $1`,
    ])
      await expect(as(sql), sql).rejects.toThrow();
    await b.files.erase(user, f.id);
    await expect(
      as(`update ${t} set state = 'there', gone_at = null where id = $1`),
    ).rejects.toThrow();
    for (const [life, day, key] of [
      [7, 30, `tenant/${A}/transient/x`],
      [31, 31, `tenant/${A}/transient/x`],
      [7, 7, `tenant/${B}/transient/x`],
    ] as const)
      await expect(
        as(
          `insert into ${t} (id, tenant_id, storage_key, sha256, size_bytes, purpose, basis, reason, life_days,
             last_day, decision, added_by)
           select '${newId("slf")}', '${A}', '${key}', repeat('a', 64), 1, 'x', 'no_duty', 'long enough', ${life},
             (now() at time zone 'UTC')::date + ${day}, 'd', $1`,
        ),
      ).rejects.toThrow();
  });
});
