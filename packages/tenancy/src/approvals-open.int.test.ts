// A checker sees the values of a sealed request before deciding (Finbyx PR-FBX-115), each time with
// a ledger entry, and nobody else does. On PostgreSQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ApprovalRequestInput, KernelContext } from "@infrabyx/contracts/kernel";
import type { AuditEntryInput, AuditSink, Tx } from "@infrabyx/contracts/kernel";
import { LocalKms, localTenantKeyId, newId } from "@infrabyx/crypto";
import { APPROVAL_OPEN_ACTION, ApprovalsEngine } from "./approvals/engine.js";
import { ApprovalAlteredError, ConflictError, KernelGuardError, NotFoundError } from "./errors.js";
import { FieldCrypto } from "./field-crypto.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  entries: (AuditEntryInput & { actor: string })[] = [];
  fail = false;
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    if (this.fail) throw new Error("the ledger is down");
    this.entries.push({ ...e, actor: tx.ctx.principal.id });
    tx.markAudited();
    return { id: "led_x" };
  }
  opened = () => this.entries.filter((e) => e.action === APPROVAL_OPEN_ACTION);
}

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
const audit = new RecordingAudit();
const user = (id: string, roles: string[], extra: Partial<KernelContext> = {}): KernelContext => ({
  tenantId: "tnt_a",
  principal: { id, type: "user", roles },
  ...extra,
});
const maker = user("usr_maker", ["ORG_CHECKER"]);
const c1 = user("usr_c1", ["ORG_CHECKER"]);
const c2 = user("usr_c2", ["ORG_CHECKER"]);
const VALUES = { amount_paise: 4210055, value_date: "2026-12-24", branch: "BR-7" };

const make = async (input: Partial<ApprovalRequestInput> = {}, by = maker) =>
  (
    await kernel.mutate(by, (tx) =>
      engine.request(tx, {
        action: "ref.pay",
        riskClass: "R2",
        payload: VALUES,
        payloadDataClass: "REGULATED",
        diff: { before: { amount_paise: 1 }, after: VALUES },
        ...input,
      }),
    )
  ).id;

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
});
afterAll(async () => db?.end());
beforeEach(() => {
  audit.entries = [];
  audit.fail = false;
  engine = new ApprovalsEngine({
    kernel,
    audit,
    product: "REF",
    fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
  });
  engine.register("ref.pay", { checkerRoles: ["ORG_CHECKER"] });
});

describe("openForChecker (PR-FBX-115)", () => {
  it("answers the sealed values to a person who may decide, with one entry for each read", async () => {
    const id = await make();
    expect((await engine.get(c1, id)).diff).toEqual({
      fields: ["amount_paise", "branch", "value_date"],
    });
    const seen = await engine.openForChecker(c1, id);
    expect(seen.payload).toEqual(VALUES);
    expect(seen.record).toMatchObject({ id, state: "pending", makerId: "usr_maker" });
    await engine.openForChecker(c1, id);
    expect(audit.opened()).toEqual([
      expect.objectContaining({ resourceId: id, actor: "usr_c1" }),
      expect.objectContaining({ resourceId: id, actor: "usr_c1" }),
    ]);
    // The entry says what kind of value was read, never the value or its digest.
    const text = JSON.stringify(audit.opened());
    expect(text).toContain("REGULATED");
    expect(text).not.toMatch(/4210055|2026-12-24|BR-7|[0-9a-f]{64}/);
  });

  it("logs a request in clear as well", async () => {
    const id = await make({ payloadDataClass: "INTERNAL" });
    expect((await engine.openForChecker(c1, id)).payload).toEqual(VALUES);
    expect(audit.opened()).toHaveLength(1);
  });

  it("answers nothing when the entry cannot be written", async () => {
    const id = await make();
    audit.fail = true;
    await expect(engine.openForChecker(c1, id)).rejects.toThrow("the ledger is down");
  });

  it("is refused inside an ambient mutation, whose failure would take the entry along", async () => {
    const id = await make();
    await expect(
      kernel.ambient(c1, () => engine.openForChecker(c1, id), { action: "ref.batch" }),
    ).rejects.toBeInstanceOf(KernelGuardError);
    expect(audit.opened()).toEqual([]);
  });

  it("is refused to an agent, a service and a session that is not the person's own", async () => {
    const id = await make();
    const grant = "01HZZZZZZZZZZZZZZZZZZZZZZZ";
    const refused: [KernelContext, string][] = [
      [{ tenantId: "tnt_a", principal: { ...c1.principal, type: "agent" } }, "IPB-SEC-004"],
      [user("usr_c1", ["ORG_CHECKER", "AGT_VIDHI"]), "IPB-SEC-004"],
      [{ tenantId: "tnt_a", principal: { ...c1.principal, type: "service" } }, "IPB-SEC-005"],
      [user("usr_c1", ["ORG_CHECKER"], { breakGlassGrantId: `bgr_${grant}` }), "IPB-SEC-005"],
      [user("usr_c1", ["ORG_CHECKER"], { elevationGrantId: `elv_${grant}` }), "IPB-SEC-005"],
      [user("usr_c1", ["ORG_CHECKER"], { act: { sub: "s", sessionId: "i" } }), "IPB-SEC-005"],
    ];
    for (const [ctx, code] of refused)
      await expect(engine.openForChecker(ctx, id)).rejects.toMatchObject({ code });
    expect(audit.opened()).toEqual([]);
  });

  it("is refused to the maker, also under their other id, and to who may not check", async () => {
    const usr = newId("usr");
    await db.admin.query(
      `insert into tenancy."user" (id, idp_subject, type, status) values ($1, 'sub-m', 'user', 'active')`,
      [usr],
    );
    await db.admin.query(
      `insert into tenancy.membership (tenant_id, user_id, roles) values ('tnt_a', $1, '{ORG_CHECKER}')`,
      [usr],
    );
    const id = await make();
    await expect(engine.openForChecker(maker, id)).rejects.toMatchObject({ code: "IPB-SEC-007" });
    const theirs = await make({}, user(usr, ["ORG_CHECKER"]));
    await expect(
      engine.openForChecker(user("sub-m", ["ORG_CHECKER"]), theirs),
    ).rejects.toMatchObject({ code: "IPB-SEC-007" });
    await expect(engine.openForChecker(user("usr_m", ["ORG_MEMBER"]), id)).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    const other: KernelContext = { ...c1, tenantId: "tnt_b" };
    await expect(engine.openForChecker(other, id)).rejects.toBeInstanceOf(NotFoundError);
    expect(audit.opened()).toEqual([]);
  });

  it("follows the open level, and ends with the person's own decision", async () => {
    const id = await make({
      levels: [{ checkerRoles: ["ORG_CHECKER"] }, { checkerRoles: ["ORG_ADMIN"] }],
    });
    const second = user("usr_a", ["ORG_ADMIN"]);
    await expect(engine.openForChecker(second, id)).rejects.toMatchObject({ code: "IPB-UX-011" });
    await engine.openForChecker(c1, id);
    await engine.decide(c1, id, "approve");
    await expect(
      engine.openForChecker(user("usr_c1", ["ORG_CHECKER", "ORG_ADMIN"]), id),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await engine.openForChecker(second, id)).payload).toEqual(VALUES);
    expect(audit.opened().map((e) => (e.after as { level: number }).level)).toEqual([1, 2]);
    await engine.decide(second, id, "reject");
    await expect(engine.openForChecker(c2, id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("is refused after its expiry, and for an altered payload, which the ledger then names", async () => {
    const late = await make();
    await db.admin.query(
      "update tenancy.approval_request set expires_at = now() - interval '1 minute' where id = $1",
      [late],
    );
    await expect(engine.openForChecker(c1, late)).rejects.toMatchObject({ code: "IPB-UX-012" });
    const id = await make({ payloadDataClass: "INTERNAL" });
    await db.admin.query(
      `update tenancy.approval_request set payload = '{"amount_paise": 1}'::jsonb where id = $1`,
      [id],
    );
    await expect(engine.openForChecker(c1, id)).rejects.toBeInstanceOf(ApprovalAlteredError);
    expect(audit.opened()).toEqual([]);
    expect(audit.entries.at(-1)).toMatchObject({
      action: "approvals.request.altered",
      resourceId: id,
    });
  });
});
