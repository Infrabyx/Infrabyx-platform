// Checklists and obligations scoped by legal entity, and the idempotent checklist start (Finbyx
// PR-FBX-91; batch 63 decisions 1 to 3, R1-D-436), on PostgreSQL with every platform migration.
// Synthetic definitions and rows only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { PgOutbox } from "@infrabyx/tenancy";
import { MemoryStorage, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { ChecklistDefinition, ChecklistService } from "../checklist.js";
import { ObligationLibrary } from "../obligation.js";
import { createWorkflow } from "../setup.js";

let db: TestDatabase;
let checklists: ChecklistService;
let lib: ObligationLibrary;
const clock = new Date("2026-12-12T08:00:00Z");
const ctx = (entityId?: string, id = "usr_cco"): KernelContext => ({
  ...withTenant("tnt_e", ["ORG_MAKER", "ORG_ADMIN"], { principal: { id } }),
  ...(entityId ? { entityId } : {}),
});
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );

const def = (code: string, perEntity?: boolean): ChecklistDefinition =>
  ChecklistDefinition.parse({
    code,
    title: `Synthetic ${code}`,
    version: "1.0.0",
    items: [
      { id: "c1", text: "First check", evidenceRequired: false },
      { id: "c2", text: "Second check", evidenceRequired: false },
    ],
    ...(perEntity === undefined ? {} : { perEntity }),
  });

const list = () => ({
  rows: [
    {
      "Sr.": 1,
      "Policy / document": "Board charter",
      "Action / evidence": "Quarterly board meeting minutes",
      "Frequency / timeline": "Quarterly",
      Responsible: "CS",
      Status: "Open",
    },
  ],
  frequencies: { Quarterly: { kind: "period" as const, period: "quarterly" as const } },
  responsible: { CS: "ORG_ADMIN" },
});

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_e', 'FBX', 'E') on conflict do nothing",
  );
  const { inbox } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "FBX",
    outbox: new PgOutbox(),
  });
  checklists = new ChecklistService({
    kernel: db.kernel,
    audit: db.audit,
    inbox,
    storage: new MemoryStorage(),
    now: () => clock,
  })
    .define(def("CMP-RUN", true))
    .define(def("CMP-ANY"));
  lib = new ObligationLibrary({
    kernel: db.kernel,
    audit: db.audit,
    inbox,
    storage: new MemoryStorage(),
    now: () => clock,
  });
});
afterAll(async () => db?.end());

describe("PR-FBX-91: a legal entity scope on checklists (RLS, tenancy.entity_allowed)", () => {
  it("a run of ent_1 is seen in ent_1 only: not in ent_2, not in a context without an entity", async () => {
    const run = await checklists.start(ctx("ent_1"), "CMP-RUN", { subjectRef: "ctl_1" });
    expect(run.legalEntityId).toBe("ent_1");
    expect((await checklists.get(ctx("ent_1"), run.id)).items).toHaveLength(2);
    expect(await refusal(checklists.get(ctx("ent_2"), run.id))).toBe("NotFoundError");
    expect(await refusal(checklists.get(ctx(), run.id))).toBe("NotFoundError");
    const items = await db.kernel.read(ctx("ent_1"), (tx) =>
      tx.query<{ legal_entity_id: string }>(
        "select legal_entity_id from workflow.checklist_item where run_id = $1",
        [run.id],
      ),
    );
    expect(items.rows.map((r) => r.legal_entity_id)).toEqual(["ent_1", "ent_1"]);
  });

  it("a per-entity definition needs an entity; a named entity must be the context's", async () => {
    expect(await refusal(checklists.start(ctx(), "CMP-RUN"))).toBe("entity_required");
    expect(
      await refusal(checklists.start(ctx("ent_1"), "CMP-ANY", { legalEntityId: "ent_2" })),
    ).toBe("entity_mismatch");
  });

  it("the policy refuses a row written for another entity than the context's", async () => {
    const run = await checklists.start(ctx("ent_1"), "CMP-ANY", { legalEntityId: "ent_1" });
    const write = db.kernel.mutate(
      ctx("ent_2"),
      (tx) =>
        tx.query(
          `insert into workflow.checklist_run
             (id, tenant_id, checklist_code, checklist_version, definition_sha256, state, created_by,
              legal_entity_id)
           values ('clr_01JTEST0000000000000000ZZ', 'tnt_e', 'CMP-ANY', '1.0.0', $1, 'open', 'x', 'ent_1')`,
          ["0".repeat(64)],
        ),
      { action: "workflow.checklist.start" },
    );
    await expect(write).rejects.toMatchObject({ code: "42501" });
    // Nor can the entity of a row be changed once written.
    await expect(
      db.kernel.mutate(
        ctx("ent_1"),
        (tx) =>
          tx.query("update workflow.checklist_run set legal_entity_id = null where id = $1", [
            run.id,
          ]),
        { action: "workflow.checklist.start" },
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a run without an entity behaves as before: seen in every context of the tenant", async () => {
    const run = await checklists.start(ctx(), "CMP-ANY", { subjectRef: "ctl_any" });
    expect(run.legalEntityId).toBeNull();
    for (const c of [ctx(), ctx("ent_1"), ctx("ent_2")])
      expect((await checklists.get(c, run.id)).id).toBe(run.id);
  });

  it("an idempotent start gives one run per key; the key with another subject is IPB-PORT-004", async () => {
    const o = { subjectRef: "ctl_7", idempotencyKey: "ctl_7:2026-Q3" };
    const [a, b] = await Promise.all([
      checklists.start(ctx("ent_1"), "CMP-RUN", o),
      checklists.start(ctx("ent_1"), "CMP-RUN", o),
    ]);
    expect(b.id).toBe(a.id);
    expect((await checklists.start(ctx("ent_1"), "CMP-RUN", o)).id).toBe(a.id);
    expect(
      await refusal(checklists.start(ctx("ent_1"), "CMP-RUN", { ...o, subjectRef: "ctl_8" })),
    ).toBe("IPB-PORT-004");
    // The same key in another entity is another run.
    const other = await checklists.start(ctx("ent_2"), "CMP-RUN", o);
    expect(other.id).not.toBe(a.id);
    const n = await db.admin.query(
      "select count(*)::int as n from workflow.checklist_run where idempotency_key = 'ctl_7:2026-Q3'",
    );
    expect(n.rows[0].n).toBe(2);
  });
});

describe("PR-FBX-91: obligation lists of one legal entity", () => {
  it("a list of ent_1 and its tasks are seen and scheduled in ent_1 only", async () => {
    await lib.import(ctx("ent_1"), "OBL-E1", list(), { legalEntityId: "ent_1" });
    const [obl] = await lib.obligations(ctx("ent_1"), "OBL-E1");
    expect(obl!.legalEntityId).toBe("ent_1");
    expect(await lib.obligations(ctx("ent_2"), "OBL-E1")).toEqual([]);
    expect(await lib.obligations(ctx(), "OBL-E1")).toEqual([]);
    // Scheduling in another context makes nothing for ent_1's list.
    await lib.schedule(ctx("ent_2"));
    expect(await lib.tasks(ctx("ent_1"), obl!.id)).toEqual([]);
    await lib.schedule(ctx("ent_1"));
    const tasks = await db.kernel.read(ctx("ent_1"), (tx) =>
      tx.query<{ legal_entity_id: string }>(
        "select legal_entity_id from workflow.obligation_task where obligation_id = $1",
        [obl!.id],
      ),
    );
    expect(tasks.rows.map((r) => r.legal_entity_id)).toEqual(["ent_1"]);
  });

  it("a list code stays one list per tenant: re-importing it in another entity is refused", async () => {
    await lib.import(ctx(), "OBL-ALL", list());
    expect(
      await refusal(lib.import(ctx("ent_1"), "OBL-ALL", list(), { legalEntityId: "ent_1" })),
    ).toBe("entity_mismatch");
    expect(
      await refusal(lib.import(ctx("ent_2"), "OBL-E1", list(), { legalEntityId: "ent_2" })),
    ).toBe("entity_mismatch");
    expect(
      await refusal(lib.import(ctx("ent_1"), "OBL-E2", list(), { legalEntityId: "ent_2" })),
    ).toBe("entity_mismatch");
    // Re-importing in its own entity updates it.
    expect(await lib.import(ctx("ent_1"), "OBL-E1", list(), { legalEntityId: "ent_1" })).toEqual({
      imported: 0,
      updated: 1,
    });
  });
});
