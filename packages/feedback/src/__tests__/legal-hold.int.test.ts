// PR-OH-24 of 23 Dec, second part (R1-D-547): the purge skips an item the product holds.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink } from "@infrabyx/contracts/kernel";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { newId } from "@infrabyx/crypto";
import { legalHoldCheckContractCases, startPostgres, type TestDatabase } from "@infrabyx/testing";
import { FeedbackSweep } from "../index.js";

let db: TestDatabase;
const T = "tnt_01JB000000000000000000FH01";
const PERSON = "usr_01JB0000000000000000000FH1";
const VISITOR = "HeldVisitorHeldVisitor";
const entries: AuditEntryInput[] = [];
const audit = (): AuditSink => ({
  record: (tx, e) => {
    entries.push(e);
    return db.audit.record(tx, e);
  },
});
const sweep = (legalHoldCheck?: LegalHoldCheck) =>
  new FeedbackSweep({
    kernel: db.kernel,
    audit: audit(),
    product: "OH",
    service: {} as never,
    ...(legalHoldCheck ? { legalHoldCheck } : {}),
  });
/** The product's own register, in the same database, read through the job's transaction. */
const register: LegalHoldCheck = async (q, tx) =>
  (
    await tx.query<{ id: string }>(
      `select id from hold_test.register
        where tenant_id = $1 and resource_type = $2 and id = any($3::text[])`,
      [q.tenantId, q.resourceType, q.records.map((r) => r.id)],
    )
  ).rows.map((r) => r.id);

async function item(years: number, who: { user?: string; cid?: string }): Promise<string> {
  const id = newId("fbk");
  await db.admin.query(
    `insert into feedback.item (id, tenant_id, type, category, surface, summary, submitted_by_role,
                                user_id, cid, status, closed_at)
     values ($1, $2, 'idea', 'IDEA', 'WIDGET', 'An idea', 'ORG_MEMBER', $3, $4, 'DECLINED',
             now() - make_interval(years => $5))`,
    [id, T, who.user ?? null, who.cid ?? null, years],
  );
  return id;
}
const left = async (ids: string[]) =>
  (
    await db.admin.query<{ id: string }>("select id from feedback.item where id = any($1)", [ids])
  ).rows
    .map((r) => r.id)
    .sort();

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(`
    create schema hold_test;
    create table hold_test.register (tenant_id text, resource_type text, id text);
    grant usage on schema hold_test to app_rw;
    grant select on hold_test.register to app_rw;
  `);
});
afterAll(async () => {
  await db?.end();
});

describe("the purge asks the product which items it holds (PR-OH-24 of 23 Dec)", () => {
  it("deletes nothing and fails when the product cannot answer", async () => {
    const id = await item(9, { user: PERSON });
    const down = async () => {
      throw new Error("register down");
    };
    await expect(sweep(down).purge()).rejects.toThrow("register down");
    expect(await left([id])).toEqual([id]);
  });

  it("keeps held items, also when they fill the first batches, and deletes the ones behind", async () => {
    const held = [
      await item(8, { user: PERSON }),
      await item(7, { user: PERSON }),
      await item(6, { cid: VISITOR }),
    ];
    const free = [await item(5, { user: PERSON }), await item(4, { cid: VISITOR })];
    await db.admin.query(
      "insert into hold_test.register select $1, 'feedback.item', unnest($2::text[])",
      [T, held],
    );
    entries.length = 0;
    const asked = new Map<string, readonly string[]>();
    const r = await sweep(async (q, tx) => {
      for (const x of q.records) asked.set(x.id, x.subjectRefs);
      return register(q, tx);
    }).purge({ batch: 1 });
    // The two free items and the one the failing answer left in the test before.
    expect(r.deleted).toBe(3);
    expect(await left([...held, ...free])).toEqual([...held].sort());
    expect(asked.get(held[0]!)).toEqual([PERSON]);
    expect(asked.get(held[2]!)).toEqual([`cid:${VISITOR}`]);
    const purges = entries.filter((e) => e.action === "feedback.item.purge");
    expect(purges.map((e) => (e.after as { held: number }).held)).toEqual([0, 3, 0]);
  });

  it("deletes them once the hold is lifted, and without the function as before", async () => {
    await db.admin.query("delete from hold_test.register");
    expect(await sweep(register).purge({ batch: 2 })).toEqual({ deleted: 3 });
    await item(5, { user: PERSON });
    entries.length = 0;
    expect(await sweep().purge()).toEqual({ deleted: 1 });
    expect(entries.find((e) => e.action === "feedback.item.purge")!.after).not.toHaveProperty(
      "held",
    );
  });
});

describe("the shared cases on a register read through the kernel's transaction", () => {
  const held = newId("fbk");
  beforeAll(async () => {
    await db.admin.query("insert into hold_test.register values ($1, 'feedback.item', $2)", [
      T,
      held,
    ]);
  });
  for (const c of legalHoldCheckContractCases({
    tenantId: T,
    resourceType: "feedback.item",
    held: [{ id: held, subjectRefs: [] }],
    free: { id: newId("fbk"), subjectRefs: [] },
    inTransaction: (fn) =>
      db.kernel.read(
        { tenantId: T, principal: { id: "svc_feedback_sla", type: "service", roles: [] } },
        fn,
      ),
  }))
    it(c.name, () => c.run(register));
});
