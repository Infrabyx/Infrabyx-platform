// Tenant entitlements (Finbyx PR-FBX-43; OWNER-QUESTIONS #123; R1-D-107; tenancy/0020), with RLS
// on: a change is requested by a PLT_SUPER_ADMIN or PLT_FINANCE and approved by a different
// PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER, never the requester, a tenant user, a support role or an
// impersonation; R3 outside production, R4 (delay) in production; the tenant is told of every
// grant, revocation and lapse and sees them; a lapsed or revoked licence refuses writes and keeps
// records readable.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/engine.js";
import { TenantBootstrap } from "./bootstrap.js";
import { PLATFORM_TENANT_ID } from "./context.js";
import {
  ENTITLEMENT_CHANGE_ACTION,
  EntitlementRefusal,
  type EntitlementNotice,
  TenantEntitlements,
} from "./entitlements.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: Array<AuditEntryInput & { tenantId: string; principal: string }> = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push({ ...e, tenantId: tx.ctx.tenantId, principal: tx.ctx.principal.id });
    tx.markAudited();
    return { id: "led_x" };
  }
}

let db: TestDb;
let kernel: PgKernel;
let ents: TenantEntitlements;
const audit = new RecordingAudit();
const told: EntitlementNotice[] = [];
const plt = (id: string, role: string, extra: Partial<KernelContext> = {}): KernelContext => ({
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id, type: "user", roles: [role] },
  ...extra,
});
const superAdmin = plt("usr_sa", "PLT_SUPER_ADMIN");
const superAdmin2 = plt("usr_sa2", "PLT_SUPER_ADMIN");
const finance = plt("usr_fin", "PLT_FINANCE");
const officer = plt("usr_sec", "PLT_SECURITY_OFFICER");
const member = (tenantId: string, roles = ["ORG_OWNER"]): KernelContext => ({
  tenantId,
  principal: { id: "usr_owner", type: "user", roles },
});
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );
const day = (offset: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const grant = (validFrom = day(-1), validUntil: string | null = null) => ({
  sku: "RECOVERY_CORE",
  kind: "GRANT",
  validFrom,
  validUntil,
  reason: "signed order for the recovery suite",
});
/** A write a product guards with the licence. */
const write = (tenantId: string) =>
  kernel.mutate(
    member(tenantId),
    async (tx) => {
      await ents.assertWritableIn(tx, "RECOVERY_CORE");
      await audit.record(tx, { action: "rec.case.open", resourceType: "case", resourceId: "c1" });
      return "written";
    },
    { action: "rec.case.open" },
  );
const status = (tenantId: string) =>
  kernel.read(member(tenantId), (tx) => ents.statusIn(tx, "RECOVERY_CORE"));

let tA: string;
let tB: string;

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool, audit });
  ents = new TenantEntitlements({
    kernel,
    audit,
    approvals: new ApprovalsEngine({ kernel, audit, product: "FBX" }),
    appEnv: "local",
    onNotice: async (_tx, n) => {
      told.push(n);
    },
  });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx')",
  );
  const boot = new TenantBootstrap({ kernel, audit, appEnv: "local" });
  tA = newId("tnt");
  tB = newId("tnt");
  await boot.bootstrap(superAdmin, { tenantId: tA, product: "FBX", name: "A Co" });
  await boot.bootstrap(superAdmin, { tenantId: tB, product: "FBX", name: "B Co" });
});
afterAll(async () => db?.end());

describe("PR-FBX-43 tenant entitlements (#123)", () => {
  it("refuses a write with no licence and keeps reads", async () => {
    expect(await status(tA)).toBe("NONE");
    expect(await err(write(tA))).toBe("not_entitled");
    expect((await ents.forTenant(member(tA))).licences).toEqual([]);
  });

  it("is requested by PLT_SUPER_ADMIN or PLT_FINANCE only, in person, from the platform", async () => {
    for (const c of [
      officer,
      plt("usr_sup", "PLT_SUPPORT"),
      { ...member(tA), scope: "platform" as const },
      member(tA, ["ORG_OWNER", "PLT_SUPER_ADMIN"]),
      { ...finance, act: { sub: "usr_fin", sessionId: "s1" } },
      { ...finance, principal: { id: "svc_x", type: "service" as const, roles: ["PLT_FINANCE"] } },
    ])
      expect(await err(ents.request(c, tA, grant())), c.principal.id).toBe("IPB-SEC-005");
    await expect(ents.request(finance, tA, { ...grant(), reason: "short" })).rejects.toThrow();
    await expect(
      ents.request(finance, tA, { ...grant(), kind: "REVOKE", validUntil: day(9) }),
    ).rejects.toThrow(/no end date/);
  });

  it("is approved by a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER, never the requester, then applied once", async () => {
    const { requestId } = await ents.request(finance, tA, grant());
    // Not the requester, not finance, not support, not the tenant, not an impersonation.
    expect(await err(ents.decide(finance, tA, requestId, "approve"))).toBe("IPB-SEC-005");
    expect(await err(ents.decide(plt("usr_sup", "PLT_SUPPORT"), tA, requestId, "approve"))).toBe(
      "IPB-SEC-005",
    );
    expect(
      await err(
        ents.decide(
          { ...officer, act: { sub: "usr_x", sessionId: "s" } },
          tA,
          requestId,
          "approve",
        ),
      ),
    ).toBe("IPB-SEC-005");
    expect(await err(ents.apply(superAdmin, tA, requestId))).toMatch(/pending/);
    await ents.decide(officer, tA, requestId, "approve", "matches the signed order");
    const v = await ents.apply(superAdmin, tA, requestId);
    expect(v).toMatchObject({
      sku: "RECOVERY_CORE",
      version: 1,
      kind: "GRANT",
      requestedBy: "usr_fin",
      approvedBy: "usr_sec",
    });
    expect(await err(ents.apply(superAdmin, tA, requestId))).toMatch(/executed/);
    expect(await status(tA)).toBe("ACTIVE");
    expect(await write(tA)).toBe("written");
    // The other tenant is untouched.
    expect(await status(tB)).toBe("NONE");
    // A PLT_SUPER_ADMIN requester is never its own approver either.
    const own = await ents.request(superAdmin, tB, grant());
    expect(await err(ents.decide(superAdmin, tB, own.requestId, "approve"))).toBe("IPB-SEC-007");
    await ents.decide(superAdmin2, tB, own.requestId, "approve");
    expect((await ents.apply(finance, tB, own.requestId)).approvedBy).toBe("usr_sa2");
    // Both steps are ledgered, in the tenant.
    const mine = audit.entries.filter(
      (e) => e.tenantId === tA && e.action.startsWith("tenancy.entitlement"),
    );
    expect(mine.map((e) => [e.action, e.principal])).toEqual([
      ["tenancy.entitlement.request", "usr_fin"],
      [ENTITLEMENT_CHANGE_ACTION, "usr_sa"],
    ]);
  });

  it("tells the tenant of a grant and a revocation; a revocation refuses writes and keeps records readable", async () => {
    expect(told.filter((n) => n.kind === "GRANT").length).toBe(2);
    const { requestId } = await ents.request(superAdmin, tA, {
      sku: "RECOVERY_CORE",
      kind: "REVOKE",
      validFrom: day(0),
      reason: "the order was cancelled by the customer",
    });
    await ents.decide(officer, tA, requestId, "approve");
    await ents.apply(superAdmin, tA, requestId);
    expect(await status(tA)).toBe("REVOKED");
    const refused = await write(tA).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(EntitlementRefusal);
    expect(refused).toMatchObject({
      status: 403,
      code: "not_entitled",
      entitlementStatus: "REVOKED",
    });
    const view = await ents.forTenant(member(tA));
    expect(view.licences).toEqual([
      expect.objectContaining({
        sku: "RECOVERY_CORE",
        version: 2,
        kind: "REVOKE",
        status: "REVOKED",
      }),
    ]);
    expect(view.notices.map((n) => n.kind).sort()).toEqual(["GRANT", "REVOKE"]);
    expect(told.at(-1)).toMatchObject({ kind: "REVOKE", sku: "RECOVERY_CORE", version: 2 });
    // The other tenant sees none of it.
    expect((await ents.forTenant(member(tB))).notices.every((n) => n.version === 1)).toBe(true);
  });

  it("records a lapse once, tells the tenant, and the lapsed licence refuses writes", async () => {
    const tC = newId("tnt");
    await new TenantBootstrap({ kernel, audit, appEnv: "local" }).bootstrap(superAdmin, {
      tenantId: tC,
      product: "FBX",
      name: "C Co",
    });
    const { requestId } = await ents.request(finance, tC, grant(day(-30), day(-1)));
    await ents.decide(officer, tC, requestId, "approve");
    await ents.apply(finance, tC, requestId);
    expect(await status(tC)).toBe("LAPSED");
    expect(await err(write(tC))).toBe("not_entitled");
    // The cross-tenant list is the platform sweep's alone: a tenant context sees nothing.
    expect(
      await kernel.read(member(tC), async (tx) =>
        Number(
          (await tx.query("select count(*) as n from tenancy.entitlement_lapses_due()")).rows[0]!.n,
        ),
      ),
    ).toBe(0);
    const sweep = plt("svc_entitlements", "PLT_SUPER_ADMIN");
    expect(await ents.recordLapses(sweep)).toBe(1);
    expect(await ents.recordLapses(sweep)).toBe(0);
    expect((await ents.forTenant(member(tC))).notices.map((n) => n.kind).sort()).toEqual([
      "GRANT",
      "LAPSE",
    ]);
    expect(told.at(-1)).toMatchObject({ kind: "LAPSE", validUntil: day(-1) });
  });

  it("is R4 in production: not applied before its delay", async () => {
    const prod = new TenantEntitlements({
      kernel,
      audit,
      approvals: new ApprovalsEngine({ kernel, audit, product: "FBX" }),
      appEnv: "prod",
    });
    const { requestId } = await prod.request(finance, tB, grant());
    const r = await prod.decide(officer, tB, requestId, "approve");
    expect(r.riskClass).toBe("R4");
    expect(r.delayMinutes).toBeGreaterThanOrEqual(60);
    expect(await err(prod.apply(superAdmin, tB, requestId))).toBe("IPB-SEC-008");
  });

  it("is written only by the platform's approved path, and only ever added to", async () => {
    // A tenant context, even with the action name, cannot write a version.
    await expect(
      kernel.mutate(
        member(tB),
        async (tx) => {
          await audit.record(tx, {
            action: ENTITLEMENT_CHANGE_ACTION,
            resourceType: "x",
            resourceId: "x",
          });
          await tx.query(
            `insert into tenancy.entitlement (id, tenant_id, sku, version, kind, valid_from, reason, requested_by, approved_by, approval_id)
             values ($1, $2, 'RECOVERY_CORE', 9, 'GRANT', current_date, 'self-granted licence', 'a', 'b', 'x')`,
            [newId("lic"), tB],
          );
        },
        { action: ENTITLEMENT_CHANGE_ACTION },
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      db.admin.query("update tenancy.entitlement set reason = 'edited reason here'"),
    ).rejects.toThrow(/insert-only/);
    await expect(db.admin.query("delete from tenancy.entitlement_notice")).rejects.toThrow(
      /insert-only/,
    );
  });
});

/** A new workspace. */
const workspace = async (): Promise<string> => {
  const id = newId("tnt");
  await new TenantBootstrap({ kernel, audit, appEnv: "local" }).bootstrap(superAdmin, {
    tenantId: id,
    product: "FBX",
    name: "D Co",
  });
  return id;
};

describe("PR-UDF-177 (a): the product's own people change licences", () => {
  let home: string;
  let own: TenantEntitlements;
  let engine: ApprovalsEngine;
  const at = (id: string, roles: string[], extra: Partial<KernelContext> = {}): KernelContext => ({
    tenantId: home,
    principal: { id, type: "user", roles, subject: `sub-${id}` },
    ...extra,
  });
  const claims = (c: KernelContext, over: Partial<VerifiedClaims> = {}): VerifiedClaims =>
    ({
      sub: `sub-${c.principal.id}`,
      uid: c.principal.id,
      tid: c.tenantId,
      typ: "user",
      roles: c.principal.roles,
      auth_time: Math.floor(Date.now() / 1000),
      iat: 1,
      exp: 9_999_999_999,
      ...over,
    }) as VerifiedClaims;
  const reason = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { code?: string; meta?: { refusal?: string }; message?: string }) =>
        e.meta?.refusal ?? e.code ?? e.message,
    );

  beforeAll(async () => {
    home = await workspace();
    engine = new ApprovalsEngine({ kernel, audit, product: "FBX" });
    own = new TenantEntitlements({
      kernel,
      audit,
      approvals: engine,
      appEnv: "local",
      productPeople: { tenantId: home, asks: ["ORG_ADMIN"], approves: ["ORG_OWNER", "FBX_SALES"] },
    });
  });

  it("is asked by one and approved by another, each as themselves in the ledger", async () => {
    const t = await workspace();
    const admin = at("usr_a", ["ORG_ADMIN"]);
    const owner = at("usr_o", ["ORG_OWNER"]);
    const { requestId } = await own.request(admin, t, grant(), claims(admin));
    expect(await own.waiting(owner, t)).toEqual([
      expect.objectContaining({ requestId, state: "pending", requestedBy: "usr_a" }),
    ]);
    // Who may only ask does not approve.
    expect(await reason(own.decide(admin, t, requestId, "approve", undefined, claims(admin)))).toBe(
      "IPB-SEC-005",
    );
    await own.decide(owner, t, requestId, "approve", undefined, claims(owner));
    // An approved change stays in the list after the time to decide is over: it can still be applied.
    await db.admin.query("alter table tenancy.approval_request disable trigger user");
    await db.admin.query(
      "update tenancy.approval_request set expires_at = now() - interval '1 hour' where tenant_id = $1",
      [t],
    );
    await db.admin.query("alter table tenancy.approval_request enable trigger user");
    expect((await own.waiting(admin, t))[0]).toMatchObject({ state: "approved" });
    const v = await own.apply(owner, t, requestId, claims(owner));
    expect(v).toMatchObject({ requestedBy: "usr_a", approvedBy: "usr_o" });
    expect(await own.waiting(admin, t)).toEqual([]);
    expect((await own.history(admin, t)).map((x) => x.version)).toEqual([1]);
    expect(await status(t)).toBe("ACTIVE");
    const mine = audit.entries.filter(
      (e) => e.tenantId === t && e.action.startsWith("tenancy.entitlement"),
    );
    expect(mine.map((e) => e.principal)).toEqual(["usr_a", "usr_o"]);
  });

  it("is never one person: by the id, by the subject, or by both in the user table", async () => {
    const t = await workspace();
    const both = at("usr_b", ["ORG_ADMIN", "ORG_OWNER"]);
    const one = await own.request(both, t, grant(), claims(both));
    expect(
      await reason(own.decide(both, t, one.requestId, "approve", undefined, claims(both))),
    ).toBe("IPB-SEC-007");
    const bySubject = { ...both, principal: { ...both.principal, id: "sub-usr_b" } };
    const c = claims(both, { uid: undefined });
    expect(await reason(own.decide(bySubject, t, one.requestId, "approve", undefined, c))).toBe(
      "IPB-SEC-007",
    );
    const two = newId("usr");
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      two,
      "idp-two",
    ]);
    const asked = await own.request(
      { ...finance, principal: { ...finance.principal, id: two } },
      t,
      { ...grant(), sku: "OTHER_CORE" },
    );
    const other: KernelContext = {
      tenantId: home,
      principal: { id: "idp-two", type: "user", roles: ["ORG_OWNER"] },
    };
    expect(
      await reason(
        own.decide(
          other,
          t,
          asked.requestId,
          "approve",
          undefined,
          claims(other, { sub: "idp-two", uid: undefined }),
        ),
      ),
    ).toBe("IPB-SEC-007");
  });

  it("needs each person's own sign-in of the last five minutes", async () => {
    const t = await workspace();
    const admin = at("usr_a", ["ORG_ADMIN"]);
    const owner = at("usr_o", ["ORG_OWNER"]);
    const old = { auth_time: Math.floor(Date.now() / 1000) - 400 };
    expect(await reason(own.request(admin, t, grant()))).toBe("fresh_sign_in");
    expect(await reason(own.request(admin, t, grant(), claims(admin, old)))).toBe("fresh_sign_in");
    expect(await reason(own.request(admin, t, grant(), claims(owner)))).toBe("passkey_person");
    expect(await reason(own.request(admin, t, grant(), claims(admin, { tid: t })))).toBe(
      "passkey_person",
    );
    const { requestId } = await own.request(admin, t, grant(), claims(admin));
    expect(await reason(own.decide(owner, t, requestId, "approve"))).toBe("fresh_sign_in");
    await own.decide(owner, t, requestId, "approve", undefined, claims(owner));
    expect(await reason(own.apply(owner, t, requestId))).toBe("fresh_sign_in");
    expect(await reason(own.apply(owner, t, requestId, claims(owner, old)))).toBe("fresh_sign_in");
  });

  it("is nobody of a customer, no service, nobody in another's name, and nobody where none is named", async () => {
    const t = await workspace();
    const admin = at("usr_a", ["ORG_ADMIN"]);
    const { requestId } = await own.request(admin, t, grant(), claims(admin));
    for (const c of [
      // The same role in the customer's own workspace.
      { ...at("usr_c", ["ORG_OWNER", "ORG_ADMIN"]), tenantId: t },
      at("usr_v", ["ORG_VIEWER"]),
      at("usr_o", ["ORG_OWNER"], { act: { sub: "usr_o", sessionId: "s" } }),
      at("usr_o", ["ORG_OWNER"], { scope: "platform" }),
      at("usr_o", ["product:licence_approver"]),
      {
        ...at("svc_x", ["ORG_OWNER"]),
        principal: { id: "svc_x", type: "service" as const, roles: ["ORG_OWNER"] },
      },
    ]) {
      expect(await reason(own.decide(c, t, requestId, "approve", undefined, claims(c)))).toBe(
        "IPB-SEC-005",
      );
      expect(await reason(own.waiting(c, t))).toBe("IPB-SEC-005");
      expect(await reason(own.history(c, t))).toBe("IPB-SEC-005");
    }
    // Straight at the approvals, past this class: in the customer's workspace and in platform scope.
    for (const c of [
      { ...at("usr_c", ["ORG_OWNER", "FBX_SALES"]), tenantId: t },
      {
        ...at("usr_c", ["ORG_OWNER", "FBX_SALES", "PLT_DPO"], { scope: "platform" as const }),
        tenantId: t,
      },
    ])
      expect(await reason(engine.decide(c, requestId, "approve"))).toBe("IPB-UX-011");
    // Without the option it is the platform's people alone, as before.
    const owner = at("usr_o", ["ORG_OWNER"]);
    expect(
      await reason(ents.decide(owner, t, requestId, "approve", undefined, claims(owner))),
    ).toBe("IPB-SEC-005");
    // The platform's own people go on as before, beside them.
    await own.decide(officer, t, requestId, "approve");
    await own.apply(superAdmin, t, requestId);
    expect(await status(t)).toBe("ACTIVE");
  });

  it("refuses a list that names the platform, its roles or nobody", () => {
    const make = (p: { tenantId?: string; asks?: string[]; approves?: string[] }) => () =>
      new TenantEntitlements({
        kernel,
        audit,
        productPeople: { tenantId: home, asks: ["ORG_ADMIN"], approves: ["ORG_OWNER"], ...p },
      });
    expect(make({})).not.toThrow();
    for (const p of [
      { tenantId: PLATFORM_TENANT_ID },
      { tenantId: "" },
      { asks: [] },
      { approves: [] },
      { approves: ["PLT_SUPPORT"] },
      { asks: ["SVC_JOB"] },
      { asks: ["AGT_X"] },
      { approves: ["product:licence_approver"] },
    ])
      expect(make(p), JSON.stringify(p)).toThrow(RangeError);
  });
});

describe("PR-UDF-177 (b): a withdrawal with a later day", () => {
  const change = async (t: string, input: unknown) => {
    const { requestId } = await ents.request(finance, t, input);
    await ents.decide(officer, t, requestId, "approve");
    return ents.apply(superAdmin, t, requestId);
  };
  const revoke = (validFrom: string) => ({
    sku: "RECOVERY_CORE",
    kind: "REVOKE",
    validFrom,
    reason: "the contract ends on that day",
  });
  /** The same record some days later. */
  const later = async (t: string, days: number) => {
    await db.admin.query("alter table tenancy.entitlement disable trigger entitlement_append_only");
    await db.admin.query(
      `update tenancy.entitlement set valid_from = valid_from - $2::int, valid_until = valid_until - $2::int
        where tenant_id = $1`,
      [t, days],
    );
    await db.admin.query("alter table tenancy.entitlement enable trigger entitlement_append_only");
  };

  it("counts from that day; until then the grant before it decides", async () => {
    const t = await workspace();
    await change(t, grant());
    const v = await change(t, revoke(day(3)));
    expect(v).toMatchObject({ kind: "REVOKE", validFrom: day(3), fromItsDay: true });
    expect(await status(t)).toBe("ACTIVE");
    expect(await write(t)).toBe("written");
    expect(told.at(-1)).toMatchObject({ kind: "REVOKE", validFrom: day(3) });
    expect((await ents.forTenant(member(t))).licences).toEqual([
      expect.objectContaining({ version: 1, kind: "GRANT", status: "ACTIVE", revokedFrom: day(3) }),
    ]);
    await later(t, 2);
    expect(await status(t)).toBe("ACTIVE");
    await later(t, 1);
    expect(await status(t)).toBe("REVOKED");
    expect(await err(write(t))).toBe("not_entitled");
    const [now] = (await ents.forTenant(member(t))).licences;
    expect(now).toMatchObject({ version: 2, kind: "REVOKE", status: "REVOKED" });
    expect(now).not.toHaveProperty("revokedFrom");
  });

  it("names the first day when a second withdrawal has a later one", async () => {
    const t = await workspace();
    await change(t, grant());
    await change(t, revoke(day(2)));
    await change(t, revoke(day(9)));
    const shown = async () => (await ents.forTenant(member(t))).licences[0];
    expect(await shown()).toMatchObject({ version: 1, status: "ACTIVE", revokedFrom: day(2) });
    await later(t, 2);
    expect(await shown()).toMatchObject({ version: 2, status: "REVOKED" });
    expect(await shown()).not.toHaveProperty("revokedFrom");
  });

  it("can come sooner, is taken back by a new grant, and gives nothing where nothing was", async () => {
    const t = await workspace();
    await change(t, revoke(day(5)));
    expect(await status(t)).toBe("NONE");
    await change(t, grant());
    await change(t, revoke(day(9)));
    await change(t, revoke(day(2)));
    expect(await status(t)).toBe("ACTIVE");
    await later(t, 2);
    expect(await status(t)).toBe("REVOKED");
    await change(t, grant());
    expect(await status(t)).toBe("ACTIVE");
    await later(t, 9);
    expect(await status(t)).toBe("ACTIVE");
  });

  it("tells of a grant that ends before the withdrawal's day", async () => {
    const t = await workspace();
    await change(t, grant(day(-1), day(0)));
    await change(t, revoke(day(9)));
    await later(t, 1);
    expect(await status(t)).toBe("LAPSED");
    expect(await ents.recordLapses(plt("svc_entitlements", "PLT_SUPER_ADMIN"))).toBe(1);
    expect((await ents.forTenant(member(t))).notices.map((n) => n.kind).sort()).toEqual([
      "GRANT",
      "LAPSE",
      "REVOKE",
    ]);
  });

  it("leaves a withdrawal from before the migration as it was: at once", async () => {
    const t = await workspace();
    await change(t, grant());
    await change(t, revoke(day(3)));
    await db.admin.query("alter table tenancy.entitlement disable trigger entitlement_append_only");
    await db.admin.query(
      "update tenancy.entitlement set from_its_day = false where tenant_id = $1",
      [t],
    );
    await db.admin.query("alter table tenancy.entitlement enable trigger entitlement_append_only");
    expect(await status(t)).toBe("REVOKED");
    expect((await ents.forTenant(member(t))).licences[0]).toMatchObject({ kind: "REVOKE" });
  });
});
