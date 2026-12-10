// Officer functions for Finbyx batch 35 (R1-D-413): the whole-time director and the MD or CEO as
// platform functions (PR-FBX-77); assignment and revocation inside a product's own approved
// executor (PR-FBX-78); one active assignment per person, function and entity (PR-FBX-79, 0035).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import { OFFICER_POLICY, TenantFunctions } from "./functions.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: AuditEntryInput[] = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push(e);
    tx.markAudited();
    return { id: "led_x" };
  }
}

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
let fns: TenantFunctions;
const audit = new RecordingAudit();
const OWNER = newId("usr");
const ADMIN = newId("usr");
const ANA = newId("usr"); // member of ent_1 and ent_2
const BEN = newId("usr");
const user = (id: string, roles: string[], entityId?: string): KernelContext => ({
  tenantId: "tnt_a",
  ...(entityId ? { entityId } : {}),
  principal: { id, type: "user", roles },
});
const owner = () => user(OWNER, ["ORG_OWNER"]);
const admin = () => user(ADMIN, ["ORG_ADMIN"]);
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.message ?? e.code,
  );
/** A product executor's transaction (here, the owner's context). */
const inExecutor = <T>(fn: (tx: Tx) => Promise<T>) =>
  kernel.mutate(owner(), fn, { action: "fbx.org.officer.change" });
const approval = { requestRef: "fbx_apr_1", makerId: OWNER, approvedBy: ADMIN };

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A')",
  );
  const members: Array<[string, string[]]> = [
    [OWNER, []],
    [ADMIN, []],
    [ANA, ["ent_1", "ent_2"]],
    [BEN, ["ent_1", "ent_2"]],
  ];
  for (const [id, entities] of members) {
    await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, entity_ids) values ('tnt_a', $1, $2)",
      [id, entities],
    );
  }
  engine = new ApprovalsEngine({ kernel, audit, product: "FBX" });
  fns = new TenantFunctions({
    kernel,
    audit,
    approvals: engine,
    // The CRO per entity, several holders allowed; the CCO under the officer policy.
    policies: { "FN:CRO": { perEntity: true }, "FN:CCO": OFFICER_POLICY },
  }).register();
});
afterAll(async () => {
  await db?.end();
});

describe("PR-FBX-77: the whole-time director and the MD or CEO", () => {
  it("are platform functions under the officer policy unless the product says otherwise", () => {
    expect(fns.list()).toEqual(expect.arrayContaining(["FN:WHOLE_TIME_DIRECTOR", "FN:MD_CEO"]));
    expect(fns.policyOf("FN:WHOLE_TIME_DIRECTOR")).toEqual(OFFICER_POLICY);
    expect(fns.policyOf("FN:MD_CEO")).toEqual(OFFICER_POLICY);
    expect(fns.policyOf("FN:CRO")).toEqual({ perEntity: true });
    const own = new TenantFunctions({
      kernel,
      audit,
      approvals: engine,
      policies: { "FN:WHOLE_TIME_DIRECTOR": { perEntity: true } },
    });
    expect(own.policyOf("FN:WHOLE_TIME_DIRECTOR")).toEqual({ perEntity: true });
    expect(new TenantFunctions({ kernel, audit, approvals: engine }).policyOf("FN:CCO")).toEqual(
      {},
    );
  });
});

describe("PR-FBX-79: one active assignment per person, function and entity (0035)", () => {
  it("replaces 0011's index with one that counts the entity", async () => {
    const r = await db.admin.query<{ indexname: string }>(
      `select indexname from pg_indexes where schemaname = 'tenancy'
        and tablename = 'function_assignment' and indexname like '%active%' order by 1`,
    );
    expect(r.rows.map((x) => x.indexname)).toEqual(["function_assignment_entity_active_idx"]);
  });

  it("lets one person hold the CRO for two entities, once each", async () => {
    for (const entityRef of ["ent_1", "ent_2"]) {
      const { requestId } = await fns.requestAssign(owner(), {
        userId: ANA,
        function: "FN:CRO",
        reason: "Board resolution 3/2026",
        entityRef,
      });
      expect((await engine.decide(admin(), requestId, "approve")).state).toBe("executed");
    }
    expect(await fns.authzAttributes(user(ANA, ["ORG_CHECKER"]))).toEqual({
      functions: { "FN:CRO": ["ent_1", "ent_2"] },
    });
    expect(
      await err(
        fns.requestAssign(owner(), {
          userId: ANA,
          function: "FN:CRO",
          reason: "Board resolution 3/2026",
          entityRef: "ent_1",
        }),
      ),
    ).toMatch(/already holds this function for ent_1/);
    // And at the database, whatever the code checks.
    const row = await db.admin.query<{ request_id: string }>(
      "select request_id from tenancy.function_assignment where user_id = $1 and entity_ref = 'ent_1'",
      [ANA],
    );
    expect(
      await err(
        db.admin.query(
          `insert into tenancy.function_assignment
             (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason, entity_ref)
           values ($1, 'tnt_a', $2, 'FN:CRO', $3, $4, $5, 'a duplicate', 'ent_1')`,
          [newId("fna"), ANA, row.rows[0]!.request_id, OWNER, ADMIN],
        ),
      ),
    ).toMatch(/function_assignment_entity_active_idx/);
  });

  it("keeps a tenant-wide function to one active assignment per person", async () => {
    const insert = () =>
      db.admin.query(
        `insert into tenancy.function_assignment
           (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason)
         values ($1, 'tnt_a', $2, 'FN:COMPLIANCE_OFFICER', 'r1', $3, $4, 'tenant wide')`,
        [newId("fna"), BEN, OWNER, ADMIN],
      );
    await insert();
    expect(await err(insert())).toMatch(/function_assignment_entity_active_idx/);
  });
});

describe("PR-FBX-78: assignIn and revokeIn inside a product's approved executor", () => {
  it("assigns in the caller's transaction, with the same ledger entry, marked as the product's", async () => {
    audit.entries.length = 0;
    const { assignmentId } = await inExecutor((tx) =>
      fns.assignIn(tx, {
        userId: BEN,
        function: "FN:WHOLE_TIME_DIRECTOR",
        reason: "Board resolution 7/2026",
        entityRef: "ent_1",
        registerRef: "org.entity_officer/eo_9",
        approval,
      }),
    );
    const a = (await fns.assignments(owner())).find((x) => x.id === assignmentId)!;
    expect(a).toEqual(
      expect.objectContaining({
        userId: BEN,
        function: "FN:WHOLE_TIME_DIRECTOR",
        entityRef: "ent_1",
        requestId: "fbx_apr_1",
        makerId: OWNER,
        approvedBy: ADMIN,
        singleHolder: true,
      }),
    );
    expect(audit.entries.map((e) => [e.action, (e.after as { via?: string }).via])).toEqual([
      ["tenancy.function.assign", "product"],
    ]);
    // A single holder per entity, as for an approved request.
    expect(
      await err(
        inExecutor((tx) =>
          fns.assignIn(tx, {
            userId: ANA,
            function: "FN:WHOLE_TIME_DIRECTOR",
            reason: "Board resolution 8/2026",
            entityRef: "ent_1",
            registerRef: "org.entity_officer/eo_10",
            approval,
          }),
        ),
      ),
    ).toMatch(/already has a holder for ent_1/);
    await inExecutor((tx) =>
      fns.revokeIn(tx, assignmentId, {
        reason: "Resigned 9/2026",
        approval: { requestRef: "fbx_apr_2", approvedBy: ADMIN },
      }),
    );
    expect((await fns.assignments(owner())).some((x) => x.id === assignmentId)).toBe(false);
    expect(audit.entries.at(-1)).toMatchObject({
      action: "tenancy.function.revoke",
      after: { revoked: true, request_id: "fbx_apr_2", via: "product" },
    });
  });

  it("refuses the maker or the assignee as approver, a bad reference and a future date", async () => {
    const base = {
      userId: ANA,
      function: "FN:MD_CEO",
      reason: "Board resolution 9/2026",
      entityRef: "ent_2",
      registerRef: "org.entity_officer/eo_11",
    };
    const tryWith = (over: object) =>
      err(inExecutor((tx) => fns.assignIn(tx, { ...base, ...over } as never)));
    expect(await tryWith({ approval: { ...approval, approvedBy: OWNER } })).toMatch(
      /neither the maker/,
    );
    expect(await tryWith({ approval: { ...approval, approvedBy: ANA } })).toMatch(
      /neither the maker/,
    );
    expect(await tryWith({ approval: { ...approval, requestRef: "bad ref" } })).toMatch(
      /requestRef/,
    );
    expect(await tryWith({ approval, assignedAt: new Date(Date.now() + 86_400_000) })).toMatch(
      /in the future/,
    );
    expect(await tryWith({ approval, function: "FN:UNKNOWN" })).toMatch(/unknown function/);
  });

  it("writes nothing when the product's transaction rolls back", async () => {
    const before = (await fns.assignments(owner(), { all: true })).length;
    expect(
      await err(
        inExecutor(async (tx) => {
          await fns.assignIn(tx, {
            userId: ANA,
            function: "FN:MD_CEO",
            reason: "Board resolution 10/2026",
            entityRef: "ent_2",
            registerRef: "org.entity_officer/eo_12",
            approval,
          });
          throw new Error("the product's executor failed");
        }),
      ),
    ).toMatch(/executor failed/);
    expect((await fns.assignments(owner(), { all: true })).length).toBe(before);
  });

  it("backfills a history in its own periods", async () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`);
    const named = { userId: ANA, function: "FN:CCO", entityRef: "ent_2", approval };
    const first = await inExecutor((tx) =>
      fns.assignIn(tx, {
        ...named,
        reason: "Named 1/2026",
        registerRef: "org.entity_officer/eo_20",
        assignedAt: at("2026-01-05"),
      }),
    );
    expect(
      await err(
        inExecutor((tx) =>
          fns.revokeIn(tx, first.assignmentId, {
            reason: "Ended 2/2026",
            approval: { requestRef: "fbx_apr_3", approvedBy: ADMIN },
            revokedAt: at("2025-12-31"),
          }),
        ),
      ),
    ).toMatch(/before the assignment began/);
    await inExecutor((tx) =>
      fns.revokeIn(tx, first.assignmentId, {
        reason: "Ended 2/2026",
        approval: { requestRef: "fbx_apr_3", approvedBy: ADMIN },
        revokedAt: at("2026-03-01"),
      }),
    );
    await inExecutor((tx) =>
      fns.assignIn(tx, {
        ...named,
        reason: "Named again 3/2026",
        registerRef: "org.entity_officer/eo_21",
        assignedAt: at("2026-04-01"),
      }),
    );
    const r = await db.admin.query<{ assigned_at: Date; revoked_at: Date | null }>(
      `select assigned_at, revoked_at from tenancy.function_assignment
        where user_id = $1 and function = 'FN:CCO' order by assigned_at`,
      [ANA],
    );
    expect(
      r.rows.map((x) => [x.assigned_at.toISOString(), x.revoked_at?.toISOString() ?? null]),
    ).toEqual([
      ["2026-01-05T00:00:00.000Z", "2026-03-01T00:00:00.000Z"],
      ["2026-04-01T00:00:00.000Z", null],
    ]);
  });
});
