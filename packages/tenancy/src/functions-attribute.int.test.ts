// A declared attribute on a function assignment (Finbyx PR-FBX-82; R1-D-421; migration 0036): the
// ALCO's head (ALM Directions Chapter II para 8) as `attribute: "HEAD"` on `FN:ALCO_MEMBER`,
// unique per entity, readable by `holdersIn`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import { TenantFunctions } from "./functions.js";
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
const ANA = newId("usr");
const BEN = newId("usr");
const CAL = newId("usr");
const ALCO = "FN:ALCO_MEMBER";
const user = (id: string, roles: string[]): KernelContext => ({
  tenantId: "tnt_a",
  principal: { id, type: "user", roles },
});
const owner = () => user(OWNER, ["ORG_OWNER"]);
const admin = () => user(ADMIN, ["ORG_ADMIN"]);
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.message ?? e.code,
  );
const inExecutor = <T>(fn: (tx: Tx) => Promise<T>) =>
  kernel.mutate(owner(), fn, { action: "fbx.risk.alco.change" });
/** A product's read model, in a tenant's read transaction. */
const inRead = <T>(fn: (tx: Tx) => Promise<T>) => kernel.read(owner(), fn);
let ref = 0;
const approval = () => ({ requestRef: `fbx_apr_${++ref}`, makerId: OWNER, approvedBy: ADMIN });
const assign = (userId: string, entityRef: string, attribute?: string) =>
  inExecutor((tx) =>
    fns.assignIn(tx, {
      userId,
      function: ALCO,
      reason: "ALCO constituted by the board",
      entityRef,
      ...(attribute ? { attribute } : {}),
      approval: approval(),
    }),
  );

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A')",
  );
  for (const id of [OWNER, ADMIN, ANA, BEN, CAL]) {
    await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, entity_ids) values ('tnt_a', $1, $2)",
      [id, [OWNER, ADMIN].includes(id) ? [] : ["ent_1", "ent_2"]],
    );
  }
  engine = new ApprovalsEngine({ kernel, audit, product: "FBX" });
  fns = new TenantFunctions({
    kernel,
    audit,
    approvals: engine,
    functions: [ALCO],
    policies: {
      [ALCO]: { perEntity: true, attributes: { HEAD: { unique: true }, SECRETARY: {} } },
    },
  }).register();
});
afterAll(async () => {
  await db?.end();
});

describe("PR-FBX-82: a declared attribute on a function assignment (0036)", () => {
  it("adds the columns and the partial unique index", async () => {
    const cols = await db.admin.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'tenancy' and table_name = 'function_assignment'
          and column_name like 'attribute%' order by 1`,
    );
    expect(cols.rows.map((r) => r.column_name)).toEqual(["attribute", "attribute_unique"]);
    const idx = await db.admin.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'tenancy' and indexname = 'function_assignment_attribute_unique_idx'`,
    );
    expect(idx.rows[0]?.indexdef).toMatch(
      /UNIQUE.*WHERE \(\(revoked_at IS NULL\) AND attribute_unique\)/,
    );
  });

  it("refuses a policy attribute with a bad name and an attribute the policy does not declare", async () => {
    expect(
      () =>
        new TenantFunctions({
          kernel,
          audit,
          approvals: engine,
          functions: [ALCO],
          policies: { [ALCO]: { attributes: { head: {} } } },
        }),
    ).toThrow(/must match/);
    expect(await err(assign(ANA, "ent_1", "CHAIR"))).toMatch(
      /does not declare the attribute CHAIR/,
    );
    expect(await err(assign(ANA, "ent_1", "toString"))).toMatch(/does not declare/);
  });

  it("keeps one HEAD per entity, allows one in another entity, and many non-unique attributes", async () => {
    await assign(ANA, "ent_1", "HEAD");
    expect(await err(assign(BEN, "ent_1", "HEAD"))).toMatch(
      /FN:ALCO_MEMBER already has a HEAD for ent_1/,
    );
    await assign(BEN, "ent_2", "HEAD");
    await assign(BEN, "ent_1", "SECRETARY");
    await assign(CAL, "ent_1", "SECRETARY");
    await assign(CAL, "ent_2");
    const holders = await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_1"));
    expect(holders.map((h) => [h.userId, h.attribute])).toEqual([
      [ANA, "HEAD"],
      [BEN, "SECRETARY"],
      [CAL, "SECRETARY"],
    ]);
    const all = await inRead((tx) => fns.holdersIn(tx, ALCO));
    expect(all).toHaveLength(5);
    expect((await fns.assignments(owner())).filter((a) => a.attribute === "HEAD")).toHaveLength(2);
  });

  it("is backed by the index when the application check is bypassed", async () => {
    const row = await db.admin.query<{ request_id: string }>(
      "select request_id from tenancy.function_assignment where attribute = 'HEAD' limit 1",
    );
    expect(
      await err(
        db.admin.query(
          `insert into tenancy.function_assignment
             (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason,
              entity_ref, attribute, attribute_unique)
           values ($1, 'tnt_a', $2, $3, $4, $5, $6, 'a second head', 'ent_1', 'HEAD', true)`,
          [newId("fna"), CAL, ALCO, row.rows[0]!.request_id, OWNER, ADMIN],
        ),
      ),
    ).toMatch(/function_assignment_attribute_unique_idx|function_assignment_entity_active_idx/);
  });

  it("moves the head by revoking and assigning again, never by an update in place", async () => {
    const [head] = (await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_1"))).filter(
      (h) => h.attribute === "HEAD",
    );
    expect(
      await err(
        db.admin.query("update tenancy.function_assignment set attribute = null where id = $1", [
          head!.id,
        ]),
      ),
    ).toMatch(/only the revocation/);
    await inExecutor((tx) =>
      fns.revokeIn(tx, head!.id, {
        reason: "Head replaced by the board",
        approval: { requestRef: "fbx_apr_end", approvedBy: ADMIN },
      }),
    );
    const [ana] = (await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_1"))).filter(
      (h) => h.userId === ANA,
    );
    expect(ana).toBeUndefined();
    // The head goes back to Ana under a new assignment.
    await assign(ANA, "ent_1", "HEAD");
    const heads = (await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_1"))).filter(
      (h) => h.attribute === "HEAD",
    );
    expect(heads.map((h) => h.userId)).toEqual([ANA]);
  });

  it("carries the attribute through the request path and into the ledger", async () => {
    audit.entries.length = 0;
    const [head] = (await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_2"))).filter(
      (h) => h.attribute === "HEAD",
    );
    await inExecutor((tx) =>
      fns.revokeIn(tx, head!.id, {
        reason: "Head steps down",
        approval: { requestRef: "fbx_apr_end2", approvedBy: ADMIN },
      }),
    );
    const { requestId } = await fns.requestAssign(owner(), {
      userId: ANA,
      function: ALCO,
      reason: "Board resolution 9/2026",
      entityRef: "ent_2",
      attribute: "HEAD",
    });
    expect((await engine.decide(admin(), requestId, "approve")).state).toBe("executed");
    const heads = (await inRead((tx) => fns.holdersIn(tx, ALCO, "ent_2"))).filter(
      (h) => h.attribute === "HEAD",
    );
    expect(heads.map((h) => [h.userId, h.requestId])).toEqual([[ANA, requestId]]);
    const assigned = audit.entries.find(
      (e) => e.action === "tenancy.function.assign" && e.resourceId === heads[0]!.id,
    );
    expect(assigned?.after).toEqual(expect.objectContaining({ attribute: "HEAD" }));
    // A second head through the request path is refused when it is raised.
    expect(
      await err(
        fns.requestAssign(owner(), {
          userId: BEN,
          function: ALCO,
          reason: "Board resolution 10/2026",
          entityRef: "ent_2",
          attribute: "HEAD",
        }),
      ),
    ).toMatch(/already has a HEAD for ent_2/);
  });

  it("holdersIn runs only in a tenant's transaction and checks its arguments", async () => {
    expect(await err(inRead((tx) => fns.holdersIn(tx, "FN:NOBODY")))).toMatch(/unknown function/);
    expect(await err(inRead((tx) => fns.holdersIn(tx, ALCO, "bad ref")))).toMatch(
      /not a valid reference/,
    );
  });
});
