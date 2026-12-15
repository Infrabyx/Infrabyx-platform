// A legal entity's ecosystem id (Finbyx PR-FBX-920; R1-D-459; tenancy/0039): set only through an
// approved R3 request, re_ or lnd_ with its lender type, superseded and never deleted, read by any
// principal of its tenant and by no other tenant.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import {
  ENTITY_REID_SET_ACTION,
  EntityEcosystemIds,
  lenderTypeOf,
} from "./entity-ecosystem-ids.js";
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
let ids: EntityEcosystemIds;
const audit = new RecordingAudit();
const OWNER = newId("usr");
const ADMIN = newId("usr");
const MEMBER = newId("usr");
const ENT = newId("ent");
const ENT2 = newId("ent");
const ENT_B = newId("ent");
const REID = newId("re");
const REID2 = newId("re");
const LND = newId("lnd");
const user = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext => ({
  tenantId,
  principal: { id, type: "user", roles },
});
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  for (const id of [OWNER, ADMIN, MEMBER]) {
    await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id) values ('tnt_a', $1)",
      [id],
    );
  }
  await db.admin.query(
    `insert into tenancy.legal_entity (id, tenant_id, name)
     values ($1, 'tnt_a', 'A Finance'), ($2, 'tnt_a', 'A Society'), ($3, 'tnt_b', 'B Finance')`,
    [ENT, ENT2, ENT_B],
  );
  engine = new ApprovalsEngine({ kernel, audit, product: "FBX" });
  ids = new EntityEcosystemIds({ kernel, audit, approvals: engine }).register();
});
afterAll(async () => {
  await db?.end();
});

const set = async (entity: string, reid: string) => {
  const { requestId } = await ids.requestSet(user(OWNER, ["ORG_OWNER"]), {
    legalEntityId: entity,
    reid,
    reason: "Onboarded by the Operations Hub",
  });
  return engine.decide(user(ADMIN, ["ORG_ADMIN"]), requestId, "approve");
};

describe("entity ecosystem ids (PR-FBX-920)", () => {
  it("reads the lender type from the id's form", () => {
    expect(lenderTypeOf(REID)).toBe("RE");
    expect(lenderTypeOf(LND)).toBe("NON_RE_SOCIETY");
    expect(() => lenderTypeOf("re_short")).toThrow(RangeError);
    expect(() => lenderTypeOf(ENT)).toThrow(RangeError);
  });

  it("sets an id only after a different ORG_OWNER or ORG_ADMIN approves", async () => {
    const owner = user(OWNER, ["ORG_OWNER"]);
    expect(
      await err(
        ids.requestSet(user(MEMBER, ["ORG_MEMBER"]), {
          legalEntityId: ENT,
          reid: REID,
          reason: "Onboarded",
        }),
      ),
    ).toBe("IPB-UX-011");
    expect(
      await err(
        ids.requestSet(
          { tenantId: "tnt_a", principal: { id: "agt_x", type: "agent", roles: ["ORG_OWNER"] } },
          { legalEntityId: ENT, reid: REID, reason: "Onboarded" },
        ),
      ),
    ).toBe("IPB-SEC-005");
    expect(
      await err(ids.requestSet(owner, { legalEntityId: ENT_B, reid: REID, reason: "Onboarded" })),
    ).toMatch(/legal entity/);
    expect(
      await err(ids.requestSet(owner, { legalEntityId: ENT, reid: "re_x", reason: "Onboarded" })),
    ).toMatch(/ULID/);

    const { requestId } = await ids.requestSet(owner, {
      legalEntityId: ENT,
      reid: REID,
      reason: "Onboarded by the Operations Hub",
    });
    expect(await ids.of(owner, ENT)).toBeNull();
    expect(await err(engine.decide(owner, requestId, "approve"))).toBe("IPB-SEC-007");
    expect(await err(engine.decide(user(MEMBER, ["ORG_CHECKER"]), requestId, "approve"))).toBe(
      "IPB-UX-011",
    );
    const done = await engine.decide(user(ADMIN, ["ORG_ADMIN"]), requestId, "approve");
    expect(done.state).toBe("executed");
    expect(done.action).toBe(ENTITY_REID_SET_ACTION);

    const member = user(MEMBER, ["ORG_MEMBER"]);
    expect(await ids.reidOf(member, ENT)).toBe(REID);
    expect(await ids.of(member, ENT)).toMatchObject({
      legalEntityId: ENT,
      reid: REID,
      lenderType: "RE",
      supersededAt: null,
      makerId: OWNER,
      approvedBy: ADMIN,
    });
    expect(audit.entries.map((e) => e.action)).toContain("tenancy.entity_reid.set");
  });

  it("refuses an id already current, or current on another entity of the tenant", async () => {
    const owner = user(OWNER, ["ORG_OWNER"]);
    expect(
      await err(ids.requestSet(owner, { legalEntityId: ENT, reid: REID, reason: "Again please" })),
    ).toMatch(/already carries/);
    expect(
      await err(ids.requestSet(owner, { legalEntityId: ENT2, reid: REID, reason: "Same id" })),
    ).toMatch(/another entity/);
  });

  it("keeps a non-RE lender's lnd_ id with its lender type", async () => {
    await set(ENT2, LND);
    expect(await ids.of(user(MEMBER, ["ORG_MEMBER"]), ENT2)).toMatchObject({
      reid: LND,
      lenderType: "NON_RE_SOCIETY",
    });
  });

  it("supersedes on correction and keeps the history", async () => {
    await set(ENT, REID2);
    const member = user(MEMBER, ["ORG_MEMBER"]);
    expect(await ids.reidOf(member, ENT)).toBe(REID2);
    const history = (await ids.all(member, { history: true })).filter(
      (r) => r.legalEntityId === ENT,
    );
    expect(history.map((r) => [r.reid, r.supersededAt === null])).toEqual([
      [REID, false],
      [REID2, true],
    ]);
    expect((await ids.all(member)).map((r) => r.reid).sort()).toEqual([LND, REID2].sort());
  });

  it("never deletes or rewrites a row, and another tenant sees nothing", async () => {
    const c = await db.pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role app_rw");
      await c.query("select set_config('app.tenant_id', 'tnt_a', true)");
      await expect(c.query("delete from tenancy.entity_ecosystem_id")).rejects.toThrow();
      await c.query("rollback");
      await c.query("begin");
      await c.query("set local role app_rw");
      await c.query("select set_config('app.tenant_id', 'tnt_a', true)");
      await expect(
        c.query(
          "update tenancy.entity_ecosystem_id set ecosystem_id = $1 where legal_entity_id = $2",
          [REID, ENT],
        ),
      ).rejects.toThrow(/superseded, once/);
      await c.query("rollback");
    } finally {
      c.release();
    }
    expect(await ids.reidOf(user(OWNER, ["ORG_OWNER"], "tnt_b"), ENT)).toBeNull();
    expect(await ids.all(user(OWNER, ["ORG_OWNER"], "tnt_b"))).toEqual([]);
  });
});
