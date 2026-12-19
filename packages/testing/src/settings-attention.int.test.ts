// @IPB-07-AT (settings) the regulatory floor and the attention reads on PostgreSQL (Finbyx PR-FBX-15
// parts (3) and (4), R1-D-509; the owner's addendum of 19 Dec 2026, 05:45 IST): `IPB-UX-015` at the
// PLATFORM and TENANT tiers with the ledger untouched, and `attention` under RLS: another tenant's
// versions are never read, values never leave, and a required key counts until set at TENANT.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApprovalGateway } from "@infrabyx/contracts/kernel";
import {
  PgSettingsStore,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  type SettingDef,
} from "@infrabyx/config/settings";
import { newId } from "@infrabyx/crypto";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const cap: SettingDef = {
  key: "fbx.loan.penal_cap_bps",
  tier: "TENANT",
  type: "int",
  default: 200,
  min: 0,
  locked: false,
  tighten: "max",
  userOverride: false,
  change: ["PLT_SUPER_ADMIN", "FBX_CREDIT_HEAD"],
  mc: false,
  class: "REGULATORY_FLOOR",
  citation: { instrumentRef: "RBI/DOR/2025-26/362", section: "para 15" },
  uiGroup: "charges",
  source: "PR-FBX-15 fixture",
};
const { tighten: _tighten, citation: _citation, ...plain } = cap;
const band: SettingDef = {
  ...plain,
  key: "fbx.loan.rate_band_bps",
  class: "COMMERCIAL",
  default: 100,
  mc: "R4",
  checkerRole: "FBX_CCO",
  uiGroup: "pricing",
};
const gstin: SettingDef = {
  key: "fbx.org.gstin",
  tier: "ENTITY",
  type: "string",
  default: null,
  locked: false,
  userOverride: false,
  change: ["FBX_CREDIT_HEAD"],
  mc: false,
  required: true,
  uiGroup: "organisation",
  source: "PR-FBX-15 fixture",
};
const T = { tier: "TENANT", scopeId: "tnt_a" } as const;

let db: TestDatabase;
const levelsSeen: unknown[] = [];
let svc: SettingsService;
const head = withTenant("tnt_a", ["FBX_CREDIT_HEAD"], { principal: { id: "usr_head" } });
const headB = withTenant("tnt_b", ["FBX_CREDIT_HEAD"], { principal: { id: "usr_head" } });
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'), ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  const approvals: ApprovalGateway = {
    async request(tx, input) {
      const id = newId("apr");
      levelsSeen.push(input.levels ?? null);
      await db.audit.record(tx, {
        action: "approvals.request.create",
        resourceType: "approval_request",
        resourceId: id,
        after: { action: input.action },
      });
      return { id };
    },
  };
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    product: "FBX",
    registry: new SettingsRegistry([...defaultRegistry.all(), cap, band, gstin]),
  });
});
afterAll(async () => db?.end());

describe("the regulatory floor and attention on PostgreSQL (PR-FBX-15 parts (3), (4))", () => {
  it("refuses a value past the floor before anything is written", async () => {
    const admin = withTenant("tnt_platform", ["PLT_SUPER_ADMIN"], {
      scope: "platform",
      principal: { id: "usr_admin" },
    });
    expect(await code(svc.set(admin, cap.key, { tier: "PLATFORM", scopeId: null }, 250))).toBe(
      "IPB-UX-015",
    );
    expect(await code(svc.set(head, cap.key, T, 201))).toBe("IPB-UX-015");
    const n = await db.admin.query<{ n: string }>(
      "select count(*)::text as n from config.setting_version where key = $1",
      [cap.key],
    );
    expect(n.rows[0]!.n).toBe("0");
    expect(await svc.set(head, cap.key, T, 150)).toMatchObject({ status: "applied" });
  });

  it("reads what needs action in the caller's tenant only, without values", async () => {
    await svc.set(head, band.key, T, 120); // PENDING_APPROVAL with the checker role as level 1
    const draft = await svc.propose(head, cap.key, T, 140);
    await svc.propose(headB, cap.key, { tier: "TENANT", scopeId: "tnt_b" }, 130);
    const a = await svc.attention(head);
    expect(a.pending).toEqual([
      { uiGroup: "pricing", count: 1, checkers: [{ riskClass: "R4", checkerRole: "FBX_CCO" }] },
    ]);
    expect(a.myDrafts.map((d) => d.versionId)).toEqual([draft.id]);
    expect(a.setupIncomplete).toContainEqual({ uiGroup: "organisation", keys: [gstin.key] });
    expect(JSON.stringify(a)).not.toMatch(/"(120|140|130)"|:1[234]0\b/);
    const b = await svc.attention(headB);
    expect(b.pending).toEqual([]);
    expect(b.myDrafts).toHaveLength(1);
    expect(b.myDrafts[0]!.versionId).not.toBe(draft.id);
    expect(levelsSeen).toEqual([[{ checkerRoles: ["FBX_CCO"] }]]);
    await svc.set(head, gstin.key, T, "29ABCDE1234F1Z5");
    expect((await svc.attention(head)).setupIncomplete.flatMap((g) => g.keys)).not.toContain(
      gstin.key,
    );
  });

  it("is refused for an agent, and RLS hides another tenant's versions even when asked for", async () => {
    const agent = withTenant("tnt_a", [], { principal: { id: "agt_1", type: "agent" } });
    expect(await code(svc.attention(agent))).toBe("IPB-UX-011");
    const store = new PgSettingsStore();
    const asB = await db.kernel.read(headB, (tx) =>
      store.versions!.openWork(tx, {
        tenantId: "tnt_a",
        statuses: ["DRAFT", "PENDING_APPROVAL", "SCHEDULED"],
        limit: 100,
      }),
    );
    expect(asB).toEqual([]);
    const asA = await db.kernel.read(head, (tx) =>
      store.versions!.openWork(tx, { tenantId: "tnt_a", statuses: ["DRAFT"], limit: 100 }),
    );
    expect(asA.length).toBeGreaterThan(0);
    expect(asA.every((v) => !("value" in v) && !("reason" in v))).toBe(true);
  });
});
