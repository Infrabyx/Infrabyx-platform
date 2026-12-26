// IntakeStore on PostgreSQL 18 (PR-FBX-104, steps 2 to 4; R1-D-675; threat model §3.374): a file is
// checked in memory, scanned, sealed and read back; its clear copy goes for good; a dry run changes
// nothing; the log comes before the row; a closed batch stays for its days and goes only when a second
// person approved. The database refuses the same things to a caller that goes around the code.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IntakeTemplate } from "@infrabyx/contracts/intake";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { LocalKms, localBlindIndexRoot, localTenantKeyId, newId } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import {
  agentContext,
  EICAR,
  FakeFileScan,
  MemoryStorage,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { INTAKE_DELETE_ACTION, IntakeStore, type IntakeStoreOptions } from "../intake/index.js";

let db: TestDatabase;
const kms = new LocalKms();
const [A, B] = [newId("tnt"), newId("tnt")];
const [MAKER, CHECKER] = [newId("usr"), newId("usr")];
const maker = withTenant(A, ["ORG_ADMIN"], { principal: { id: MAKER } });
const checker = withTenant(A, ["ORG_CHECKER"], { principal: { id: CHECKER } });
const job: KernelContext = {
  tenantId: A,
  principal: { id: "svc_job", type: "service", roles: [] },
};
const WHY = "Answering a question of the auditor";

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'FBX', 'A'), ($2, 'FBX', 'B')",
    [A, B],
  );
  for (const [id, role] of [
    [MAKER, "ORG_ADMIN"],
    [CHECKER, "ORG_CHECKER"],
  ]) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $1)', [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, array[$3])",
      [A, id, role],
    );
  }
}, 120_000);
afterAll(async () => db?.end());

const templates: IntakeTemplate[] = [
  {
    key: "customer",
    version: "1.0",
    id: "old_id",
    columns: [
      { name: "old_id", type: { kind: "text", max: 20 }, required: true },
      { name: "name", type: { kind: "text", max: 80 }, required: true },
    ],
  },
  {
    key: "loan",
    version: "1.0",
    id: "loan_no",
    columns: [
      { name: "loan_no", type: { kind: "text", max: 20 }, required: true },
      { name: "customer", type: { kind: "text", max: 20 }, required: true, ref: "customer" },
      { name: "amount", type: { kind: "amount" }, required: true },
    ],
  },
];
const csv = (...rows: string[]) => new TextEncoder().encode(`${rows.join("\r\n")}\r\n`);
const CUSTOMERS = csv("old_id,name", "C1,Asha Invented", "C2,Ravi Invented");
const LOANS = csv("loan_no,customer,amount", "L1,C1,100.00", "L2,C9,200.00", "L2,C2,x");

function setup(over: Partial<IntakeStoreOptions> = {}) {
  const storage = new MemoryStorage(undefined, { erasure: true });
  const scan = new FakeFileScan(storage);
  const state = { decisions: ["finbyx:R1-D-900"] as string[], held: new Set<string>() };
  const approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "FBX" });
  approvals.register(INTAKE_DELETE_ACTION, { checkerRoles: ["ORG_CHECKER"] });
  const store = new IntakeStore({
    kernel: db.kernel,
    audit: db.audit,
    product: "finbyx",
    enabled: "R1-D-900",
    settings: { get: (async () => state.decisions) as never },
    appEnv: "test",
    templates,
    storage,
    scan,
    fieldCrypto: new FieldCrypto({ kms, keyIdFor: localTenantKeyId }),
    index: { current: localBlindIndexRoot() },
    approvals,
    legalHolds: async (q) => q.records.map((r) => r.id).filter((id) => state.held.has(id)),
    ...over,
  });
  return { store, storage, scan, state, approvals };
}
type Bench = ReturnType<typeof setup>;
const count = async (table: string, where = "true", params: unknown[] = []) =>
  Number(
    (
      await db.admin.query<{ n: string }>(
        `select count(*) as n from connectors.${table} where ${where}`,
        params,
      )
    ).rows[0]!.n,
  );
/** Two hours, or a day, later. */
const aged = async (batchId: string, hours: number) => {
  await db.admin.query("alter table connectors.intake_file disable trigger intake_file_rules");
  await db.admin.query(
    "update connectors.intake_file set added_at = added_at - make_interval(hours => $2) where batch_id = $1",
    [batchId, hours],
  );
  await db.admin.query("alter table connectors.intake_file enable trigger intake_file_rules");
};
/** The same store, with something of its options replaced. */
const but = (b: Bench, over: Partial<IntakeStoreOptions>) =>
  new IntakeStore({ ...(b.store as unknown as { o: IntakeStoreOptions }).o, ...over });
const storageBut = (b: Bench, over: Partial<MemoryStorage>) =>
  Object.assign(Object.create(b.storage) as MemoryStorage, over);
const approved = async (b: Bench, batchId: string) => {
  await b.store.close(maker, batchId);
  await older(batchId, 31);
  const { approvalId } = await b.store.askDeletion(maker, batchId);
  await b.approvals.decide(checker, approvalId, "approve");
  await db.admin.query(
    "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
    [approvalId],
  );
  return approvalId;
};
const filled = async (b: Bench) => {
  const { id } = await b.store.open(maker, { rehearsal: true });
  const customers = await b.store.add(maker, {
    batchId: id,
    template: "customer",
    bytes: CUSTOMERS,
  });
  const loans = await b.store.add(maker, { batchId: id, template: "loan", bytes: LOANS });
  return { id, customers, loans };
};
const older = async (id: string, days: number) => {
  await db.admin.query("alter table connectors.intake_batch disable trigger intake_batch_rules");
  await db.admin.query(
    "update connectors.intake_batch set closed_at = closed_at - make_interval(days => $2) where id = $1",
    [id, days],
  );
  await db.admin.query("alter table connectors.intake_batch enable trigger intake_batch_rules");
};
/** A write of the application's own role that goes around the code. */
const direct = (sql: string, params: unknown[] = []) =>
  db.kernel.mutate(
    maker,
    async (tx) => {
      await tx.query(sql, params);
      await db.audit.record(tx, { action: "test.direct", resourceType: "t", resourceId: "t" });
    },
    { action: "test.direct" },
  );

describe("a file comes in", () => {
  it("is sealed, and its clear copy goes for good", async () => {
    const b = setup();
    const { id, customers } = await filled(b);
    expect(customers).toMatchObject({ template: "customer", state: "ready", rows: 2 });
    expect(b.storage.objects.size).toBe(0);
    expect((await b.store.batch(maker, id)).state).toBe("staged");
    // No value of the file is anywhere in the tables, the ledger or the hash.
    const dump = await db.admin.query<{ t: string }>(
      `select concat(
         (select string_agg(encode(sealed, 'escape'), '') from connectors.intake_row),
         (select string_agg(encode(sealed, 'escape'), '') from connectors.intake_part),
         (select string_agg(f::text, '') from connectors.intake_file f),
         (select string_agg(l::text, '') from audit.ledger l)) as t`,
    );
    for (const word of ["Asha", "Ravi", "C1,", "L1,"]) expect(dump.rows[0]!.t).not.toContain(word);
  });

  it("is refused whole for a wrong header, an Aadhaar number and a virus, and nothing stays", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    const add = (bytes: Uint8Array) =>
      b.store.add(maker, { batchId: id, template: "customer", bytes });
    await expect(add(csv("id,name", "C1,x"))).rejects.toMatchObject({ reason: "header" });
    await expect(add(csv("old_id,name", "C1,2341 2341 2346"))).rejects.toMatchObject({
      reason: "aadhaar",
      rowNo: 1,
    });
    expect(await count("intake_file", "batch_id = $1", [id])).toBe(0);
    await expect(
      add(csv("old_id,name", `C1,"${new TextDecoder().decode(EICAR).replaceAll('"', '""')}"`)),
    ).rejects.toMatchObject({ reason: "infected" });
    b.scan.scan = async (f) => ({
      verdict: "ERROR",
      file: f,
      threat: null,
      reason: "unavailable",
      engine: null,
      signaturesAt: null,
      scannedAt: new Date().toISOString(),
      adapter: "x",
    });
    await expect(add(CUSTOMERS)).rejects.toMatchObject({ reason: "not_scanned" });
    expect(b.storage.objects.size).toBe(0);
    const files = (await b.store.batch(maker, id)).files;
    expect(files.map((f) => f.refusedFor)).toEqual(["infected", "not_scanned"]);
    expect(await count("intake_row", "file_id = any($1)", [files.map((f) => f.id)])).toBe(0);
  });

  it("is refused when the sealed form does not open to the same bytes", async () => {
    const crypto = new FieldCrypto({ kms, keyIdFor: localTenantKeyId });
    const b = setup({
      fieldCrypto: {
        encryptField: (t, c, v, at) =>
          crypto.encryptField(t, c, at.table.endsWith("part") ? "other" : v, at),
        decryptField: crypto.decryptField.bind(crypto),
      },
    });
    const { id } = await b.store.open(maker, { rehearsal: true });
    await expect(
      b.store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS }),
    ).rejects.toMatchObject({ reason: "not_verified" });
    expect(b.storage.objects.size).toBe(0);
    expect(
      await count(
        "intake_part",
        "tenant_id = $1 and file_id in (select id from connectors.intake_file where batch_id = $2)",
        [A, id],
      ),
    ).toBe(0);
  });

  it("holds the batch open while a clear copy cannot go, and `tidy` settles it", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    const erase = b.storage.eraseObject.bind(b.storage);
    let down = true;
    const store = but(b, {
      storage: storageBut(b, {
        eraseObject: async (k: string) => {
          if (down && b.storage.objects.size) throw new Error("the store is down");
          return erase(k);
        },
      }),
    });
    await expect(
      store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS }),
    ).rejects.toThrow("the store is down");
    expect(b.storage.objects.size).toBe(1);
    await expect(store.close(maker, id)).rejects.toThrow("not finished");
    await expect(store.check(maker, id)).rejects.toThrow("not finished");
    await expect(
      direct("update connectors.intake_batch set state = 'closed', closed_by = 'x' where id = $1", [
        id,
      ]),
    ).rejects.toThrow("not finished");
    expect(await store.tidy(job)).toEqual({ files: 0, deletions: 0, held: [] });
    await aged(id, 2);
    await expect(store.tidy(job)).rejects.toThrow("the store is down");
    down = false;
    expect(await store.tidy(job)).toEqual({ files: 0, deletions: 0, held: [] });
    expect(b.storage.objects.size).toBe(0);
    expect((await store.batch(maker, id)).files[0]).toMatchObject({
      state: "refused",
      refusedFor: "not_finished",
    });
    // Its place is forgotten a day later.
    await aged(id, 24);
    expect(await store.tidy(job)).toEqual({ files: 1, deletions: 0, held: [] });
    expect(await store.tidy(job)).toEqual({ files: 0, deletions: 0, held: [] });
    await store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS });
  });

  it("leaves no clear copy that nobody knows of: not in a transaction around it, nor when it is written late", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    const req = { batchId: id, template: "customer", bytes: CUSTOMERS };
    await expect(db.kernel.ambient(maker, () => b.store.add(maker, req))).rejects.toThrow(
      "outside of any other mutation",
    );
    // The process sleeps for two hours before it writes.
    const late = but(b, {
      storage: storageBut(b, {
        put: async (...a) => {
          await aged(id, 2);
          await b.store.tidy(job);
          return b.storage.put(...a);
        },
      }),
    });
    await expect(late.add(maker, req)).rejects.toThrow("with its file only");
    expect(b.storage.objects.size).toBe(1);
    await b.store.tidy(job);
    expect(b.storage.objects.size).toBe(0);
    await b.store.close(maker, id);
    await aged(id, 24);
    expect((await b.store.tidy(job)).files).toBe(1);
  });

  it("is not begun where the store cannot erase for good", async () => {
    const storage = new MemoryStorage();
    const b = setup({ storage, scan: new FakeFileScan(storage) });
    const { id } = await b.store.open(maker, { rehearsal: true });
    await expect(
      b.store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001" });
    expect([storage.objects.size, (await b.store.batch(maker, id)).files]).toEqual([0, []]);
  });

  it("a refused file is refused once, and no deletion ends while its clear copy is there", async () => {
    const b = setup();
    let down = true;
    const store = but(b, {
      storage: storageBut(b, {
        eraseObject: async (key) => {
          if (down && b.storage.objects.has(key)) throw new Error("the store is down");
          return b.storage.eraseObject(key);
        },
      }),
    });
    const { id } = await store.open(maker, { rehearsal: true });
    const bytes = csv(
      "old_id,name",
      `C1,"${new TextDecoder().decode(EICAR).replaceAll('"', '""')}"`,
    );
    await expect(store.add(maker, { batchId: id, template: "customer", bytes })).rejects.toThrow(
      "the store is down",
    );
    await store.close(maker, id);
    await older(id, 31);
    await expect(store.askDeletion(maker, id)).rejects.toThrow("clear copy");
    await expect(store.tidy(job)).rejects.toThrow("the store is down");
    down = false;
    expect((await store.tidy(job)).files).toBe(1);
    expect((await store.tidy(job)).files).toBe(0);
    expect(b.storage.objects.size).toBe(0);
    const refusals = await db.admin.query(
      "select 1 from audit.ledger where resource_id = $1 and action = 'connectors.intake.refuse'",
      [id],
    );
    expect(refusals.rowCount).toBe(1);
    await store.askDeletion(maker, id);
  });

  it("a write around the code cannot hide a clear copy", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    b.scan.scan = async () => {
      throw new Error("the scanner stopped");
    };
    await expect(
      b.store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS }),
    ).rejects.toThrow("the scanner stopped");
    await expect(
      direct(
        "update connectors.intake_file set state = 'refused', refused_for = 'x', clear_key = null where batch_id = $1",
        [id],
      ),
    ).rejects.toThrow("in order");
    await aged(id, 25);
    expect((await b.store.tidy(job)).files).toBe(1);
    expect(b.storage.objects.size).toBe(0);
  });

  it("one that cannot be settled does not keep the next one waiting", async () => {
    const b = setup();
    const stuck: string[] = [];
    let down = true;
    const store = but(b, {
      storage: storageBut(b, {
        put: async (key, ...a) => {
          stuck.push(key);
          return b.storage.put(key, ...a);
        },
        eraseObject: async (key) => {
          if (b.storage.objects.has(key) && (down || key === stuck[0]))
            throw new Error("no answer");
          return b.storage.eraseObject(key);
        },
      }),
    });
    for (let i = 0; i < 2; i++) {
      const { id } = await store.open(maker, { rehearsal: true });
      await store
        .add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS })
        .catch(() => 0);
      await aged(id, 2);
    }
    down = false;
    await expect(store.tidy(job)).rejects.toThrow("1 files or deletions");
    expect([...b.storage.objects.keys()]).toEqual([stuck[0]]);
    stuck[0] = "";
    await store.tidy(job);
    expect(b.storage.objects.size).toBe(0);
  });

  it("comes once for a template, into an open batch, from a person, and only while both switches are on", async () => {
    const b = setup();
    const { id } = await filled(b);
    const again = { batchId: id, template: "customer", bytes: CUSTOMERS };
    await expect(b.store.add(maker, again)).rejects.toThrow("already");
    await expect(b.store.add(agentContext(A), again)).rejects.toThrow("a person");
    await expect(b.store.add(job, again)).rejects.toThrow("a person");
    await b.store.close(maker, id);
    await expect(b.store.add(maker, { ...again, template: "loan", bytes: LOANS })).rejects.toThrow(
      "closed",
    );
    await expect(
      setup({ appEnv: "staging" }).store.open(maker, { rehearsal: false }),
    ).rejects.toThrow("rehearsal");
    const real = await setup({ appEnv: "prod" }).store.open(maker, { rehearsal: false });
    await expect(
      setup({ appEnv: "staging" }).store.add(maker, { ...again, batchId: real.id }),
    ).rejects.toThrow("rehearsal");
    await expect(setup({ product: "equator" }).store.batch(maker, id)).rejects.toThrow("renamed");
    for (const off of [setup({ enabled: "R1-D-901" }), setup({ enabled: " " })])
      await expect(off.store.open(maker, { rehearsal: true })).rejects.toThrow("switched off");
    b.state.decisions = [];
    await expect(b.store.open(maker, { rehearsal: true })).rejects.toThrow("switched off");
  });
});

describe("the dry run", () => {
  it("lists the platform's findings and the product's, and never a value", async () => {
    const parts: number[] = [];
    const b = setup({
      rules: (_, p) => {
        parts.push(p.rows.length);
        return p.template === "loan" ? [{ rowNo: 1, column: "amount", code: "too_small" }] : [];
      },
    });
    const { id } = await filled(b);
    const done = await b.store.check(maker, id);
    expect(done).toMatchObject({
      state: "checked",
      counts: { loan: { no_such_record: 1, double: 1, type: 1, "own.too_small": 1 } },
    });
    expect(parts).toEqual([2, 3]);
    const found = await b.store.findings(maker, id);
    expect(found.map((f) => [f.template, f.rowNo, f.column, f.code, f.own])).toEqual([
      ["loan", 3, "loan_no", "double", false],
      ["loan", 3, "amount", "type", false],
      ["loan", 2, "customer", "no_such_record", false],
      ["loan", 1, "amount", "too_small", true],
    ]);
    // Again, and after a new file: the older findings are not taken for the new ones.
    expect((await b.store.check(maker, id)).counts).toEqual(done.counts);
    expect(await count("intake_finding", "tenant_id = $1", [A])).toBe(4);
  });

  it("an older one is not taken for one of the files that came after it", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    await b.store.add(maker, {
      batchId: id,
      template: "customer",
      bytes: csv("old_id,name", "C1,"),
    });
    expect((await b.store.check(maker, id)).counts).toEqual({ customer: { required: 1 } });
    await b.store.add(maker, { batchId: id, template: "loan", bytes: LOANS });
    expect(await b.store.findings(maker, id)).toEqual([]);
    expect(await b.store.close(maker, id)).toMatchObject({ checkedAt: null, counts: null });
  });

  it("refuses the product's finding that holds something else than a place and a code", async () => {
    for (const x of [
      { rowNo: 9, code: "a" },
      { rowNo: 1, code: "Asha Invented" },
      { rowNo: 1, column: "phone", code: "a" },
    ]) {
      const b = setup({ rules: () => [x] });
      const { id } = await filled(b);
      await expect(b.store.check(maker, id)).rejects.toThrow("a finding of `rules`");
    }
  });

  it("is not stored when a file came in meanwhile", async () => {
    let late: (() => Promise<unknown>) | undefined;
    const b = setup({
      rules: async () => {
        await late?.();
        late = undefined;
        return [];
      },
    });
    const { id } = await b.store.open(maker, { rehearsal: true });
    await b.store.add(maker, { batchId: id, template: "customer", bytes: CUSTOMERS });
    late = () => b.store.add(maker, { batchId: id, template: "loan", bytes: LOANS });
    await expect(b.store.check(maker, id)).rejects.toThrow("has changed");
    expect((await b.store.batch(maker, id)).state).toBe("staged");
  });
});

describe("rows are opened", () => {
  it("for a purpose, with an entry first, by number and by the record's own id", async () => {
    const b = setup();
    const { id, loans } = await filled(b);
    const of = { batchId: id, template: "loan", purpose: WHY };
    expect(await b.store.read(maker, { ...of, from: 2, count: 50 })).toEqual([
      { rowNo: 2, values: { loan_no: "L2", customer: "C9", amount: "200.00" } },
      { rowNo: 3, values: { loan_no: "L2", customer: "C2", amount: "x" } },
    ]);
    expect((await b.store.find(maker, { ...of, id: "L2" })).map((r) => r.rowNo)).toEqual([2, 3]);
    expect(await b.store.find(maker, { ...of, id: "l2" })).toEqual([]);
    const log = await db.admin.query(
      `select act, from_row, to_row, purpose, opened_by from connectors.intake_access
        where file_id = $1 order by opened_at`,
      [loans.id],
    );
    expect(log.rows.map((r) => Object.values(r))).toEqual([
      ["read", 2, 3, WHY, MAKER],
      ["find", 2, 2, WHY, MAKER],
      ["find", 3, 3, WHY, MAKER],
      ["find", null, null, WHY, MAKER],
    ]);
    await expect(b.store.read(maker, { ...of, purpose: "because", from: 1 })).rejects.toThrow(
      "purpose",
    );
    await expect(b.store.read(agentContext(A), { ...of, from: 1 })).rejects.toThrow("agent");
    // A transaction around it could take the entry back after the row was seen.
    await expect(
      db.kernel.ambient(maker, () => b.store.read(maker, { ...of, from: 1 })),
    ).rejects.toThrow("outside of any other mutation");
    await expect(b.store.read(withTenant(B, ["ORG_ADMIN"]), { ...of, from: 1 })).rejects.toThrow(
      "not found",
    );
  });

  it("not at all when the entry cannot be written", async () => {
    const b = setup();
    const { id } = await filled(b);
    await db.admin.query(
      "alter table connectors.intake_access add constraint no_more check (purpose <> 'No entry is possible')",
    );
    const crypto = (b.store as unknown as { o: IntakeStoreOptions }).o.fieldCrypto;
    let opened = 0;
    const was = crypto.decryptField.bind(crypto);
    crypto.decryptField = (...a) => (opened++, was(...a));
    await expect(
      b.store.read(maker, {
        batchId: id,
        template: "loan",
        purpose: "No entry is possible",
        from: 1,
      }),
    ).rejects.toThrow();
    expect(opened).toBe(0);
    await db.admin.query("alter table connectors.intake_access drop constraint no_more");
  });

  it("only at their own place: a row that was moved does not open", async () => {
    const b = setup();
    const { id, customers } = await filled(b);
    await db.admin.query("alter table connectors.intake_row disable trigger intake_row_rules");
    await db.admin.query(
      `update connectors.intake_row r set sealed = o.sealed from connectors.intake_row o
        where r.file_id = $1 and r.row_no = 1 and o.file_id = $1 and o.row_no = 2`,
      [customers.id],
    );
    await db.admin.query("alter table connectors.intake_row enable trigger intake_row_rules");
    await expect(
      b.store.read(maker, { batchId: id, template: "customer", purpose: WHY, from: 1 }),
    ).rejects.toThrow();
  });

  it("equal ids in two batches do not match", async () => {
    const b = setup();
    const [one, two] = [await filled(b), await filled(b)];
    const of = async (file: string) =>
      (
        await db.admin.query<{ id_index: string }>(
          "select id_index from connectors.intake_row where file_id = $1 order by row_no",
          [file],
        )
      ).rows.map((r) => r.id_index);
    const [x, y] = [await of(one.customers.id), await of(two.customers.id)];
    expect(x).toHaveLength(2);
    expect(x.filter((v) => y.includes(v))).toEqual([]);
  });
});

describe("the deletion", () => {
  it("waits for the days, a second person and the end of a hold; then only the evidence stays", async () => {
    const b = setup();
    const { id, loans } = await filled(b);
    await b.store.check(maker, id);
    await expect(b.store.askDeletion(maker, id)).rejects.toThrow("not closed");
    await b.store.close(maker, id);
    await older(id, 29);
    await expect(b.store.askDeletion(maker, id)).rejects.toThrow("must stay");
    await expect(
      direct(
        "insert into connectors.intake_deletion (batch_id, tenant_id, approval_id, asked_by, started_by) values ($1, $2, $3, 'a', 'b')",
        [id, A, newId("apr")],
      ),
    ).rejects.toThrow("must stay");
    await expect(
      direct("delete from connectors.intake_row where file_id = $1", [loans.id]),
    ).rejects.toThrow("approved deletion");
    await older(id, 2);
    await expect(
      direct(
        "insert into connectors.intake_deletion (batch_id, tenant_id, approval_id, asked_by, started_by) values ($1, $2, $3, 'a', 'b')",
        [id, A, newId("apr")],
      ),
    ).rejects.toThrow("nobody approved");
    b.state.held.add(id);
    await expect(b.store.askDeletion(maker, id)).rejects.toThrow("legal hold");
    b.state.held.clear();
    const { approvalId } = await b.store.askDeletion(maker, id);
    const run = () => b.store.runDeletion(maker, { batchId: id, approvalId });
    await expect(run()).rejects.toThrow("pending");
    await expect(b.approvals.decide(maker, approvalId, "approve")).rejects.toThrow();
    await b.approvals.decide(checker, approvalId, "approve");
    await expect(run()).rejects.toMatchObject({ code: "IPB-SEC-008" });
    await db.admin.query(
      "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
      [approvalId],
    );
    await expect(b.store.runDeletion(agentContext(A), { batchId: id, approvalId })).rejects.toThrow(
      "a person",
    );
    b.state.held.add(id);
    await expect(run()).rejects.toThrow("legal hold");
    b.state.held.clear();
    await run();
    const after = await b.store.batch(maker, id);
    expect(after).toMatchObject({ deleted: "done", counts: { loan: { type: 1 } } });
    expect(await count("intake_row", "file_id = any($1)", [after.files.map((f) => f.id)])).toBe(0);
    expect(await count("intake_part", "file_id = any($1)", [after.files.map((f) => f.id)])).toBe(0);
    expect(await count("intake_access", "file_id = $1", [loans.id])).toBe(1);
    expect(await b.store.findings(maker, id)).toHaveLength(3);
    const is = (bytes: Uint8Array) =>
      b.store.isFile(maker, { batchId: id, template: "loan", bytes });
    expect([await is(LOANS), await is(CUSTOMERS)]).toEqual([true, false]);
    await expect(
      b.store.isFile(agentContext(A), { batchId: id, template: "loan", bytes: LOANS }),
    ).rejects.toThrow("a person");
    await expect(
      b.store.read(maker, { batchId: id, template: "loan", purpose: WHY, from: 1 }),
    ).rejects.toThrow("deleted");
    await expect(run()).rejects.toThrow("started already");
  });

  it("goes on after a stop in the middle, and not for another batch's approval", async () => {
    const b = setup();
    const [one, two] = [await filled(b), await filled(b)];
    const approvalId = await approved(b, one.id);
    await b.store.close(maker, two.id);
    await older(two.id, 31);
    await expect(b.store.runDeletion(maker, { batchId: two.id, approvalId })).rejects.toThrow(
      "another batch",
    );
    // The hold comes between the start and the rows.
    let asked = 0;
    const late = setup({
      legalHolds: async (q) => (asked++ === 1 ? q.records.map((r) => r.id) : []),
    });
    await expect(late.store.runDeletion(maker, { batchId: one.id, approvalId })).rejects.toThrow(
      "legal hold",
    );
    expect((await b.store.batch(maker, one.id)).deleted).toBe("running");
    // What is held can still be read, and does not stop the deletion of another one.
    b.state.held.add(one.id);
    expect(await b.store.tidy(job)).toEqual({ files: 0, deletions: 0, held: [one.id] });
    expect(
      await b.store.read(maker, { batchId: one.id, template: "loan", purpose: WHY, from: 1 }),
    ).toHaveLength(1);
    b.state.held.clear();
    expect(await b.store.tidy(job)).toEqual({ files: 0, deletions: 1, held: [] });
    expect((await b.store.batch(maker, one.id)).deleted).toBe("done");
    expect(await count("intake_row", "file_id = $1", [two.loans.id])).toBe(3);
  });
});

describe("the database on its own", () => {
  it("keeps the order, and what is settled", async () => {
    const b = setup();
    const { id, loans } = await filled(b);
    for (const [sql, params, why] of [
      ["update connectors.intake_batch set state = 'draft' where id = $1", [id], "no draft"],
      ["update connectors.intake_batch set state = 'checked' where id = $1", [id], "a check needs"],
      [
        "update connectors.intake_file set state = 'refused', refused_for = 'x' where id = $1",
        [loans.id],
        "settled",
      ],
      [
        "update connectors.intake_row set row_no = 9 where file_id = $1",
        [loans.id],
        "permission denied",
      ],
      [
        "update connectors.intake_batch set retain_days = 30 where id = $1",
        [id],
        "permission denied",
      ],
      ["delete from connectors.intake_access where file_id = $1", [loans.id], "permission denied"],
      ["delete from connectors.intake_batch where id = $1", [id], "permission denied"],
      [
        "insert into connectors.intake_row (tenant_id, file_id, row_no, sealed, key_id) values ($2, $1, 9, 'x', 'k')",
        [loans.id, A],
        "with its file",
      ],
      [
        "insert into connectors.intake_file (id, tenant_id, batch_id, template, version, state, file_hash, index_version, size_bytes, row_count, added_by) values ($2, $3, $1, 'other', '1', 'sealed', repeat('a', 64), '1', 1, 1, 'x')",
        [id, newId("itf"), A],
        "open batch",
      ],
    ] as const)
      await expect(direct(sql, [...params]), sql).rejects.toThrow(why);
    await direct(
      `update connectors.intake_batch set state = 'closed', closed_by = 'x', counts = '{"a": {"b": 1}}',
         checked_at = now() where id = $1`,
      [id],
    );
    expect(await b.store.batch(maker, id)).toMatchObject({ checkedAt: null, counts: null });
    await expect(
      direct("update connectors.intake_batch set state = 'staged' where id = $1", [id]),
    ).rejects.toThrow("closed");
    await expect(
      direct(
        "insert into connectors.intake_finding (tenant_id, file_id, no, row_no, code, own) values ($2, $1, 1, 1, 'x', true)",
        [loans.id, A],
      ),
    ).rejects.toThrow("closed");
  });
});

describe("a large file", () => {
  it("of 60,000 rows is sealed and checked", async () => {
    const b = setup();
    const { id } = await b.store.open(maker, { rehearsal: true });
    const rows = Array.from({ length: 60_000 }, (_, i) => `C${i},Invented person number ${i}`);
    const at = Date.now();
    await b.store.add(maker, {
      batchId: id,
      template: "customer",
      bytes: csv("old_id,name", ...rows),
    });
    const added = Date.now() - at;
    expect((await b.store.check(maker, id)).counts).toEqual({});
    expect(added).toBeLessThan(60_000);
  }, 180_000);
});
