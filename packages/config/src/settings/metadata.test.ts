// @IPB-07-AT (settings) definition metadata and the regulatory floor (Finbyx PR-FBX-15 parts (3)
// and (4); R1-D-509): each class, the citation's shape, the floor refusal at every tier and on
// read, the checker role narrowing the approval request, step-up, the tiers allowed, and the
// attention reads behind the settings page (the owner's addendum of 19 Dec 2026, 05:45 IST).
import { describe, expect, it } from "vitest";
import type { IpbError } from "@infrabyx/contracts/errors";
import { SettingsRegistry, defaultRegistry } from "./registry.js";
import { SettingsService } from "./service.js";
import { MemorySettingsStore } from "./store.js";
import type { SettingDef } from "./types.js";
import { definitionErrors } from "./validate.js";
import { FakeApprovals, FakeAudit, FakeKernel, FakeOutbox, ctxFor } from "../__tests__/fakes.js";

const CITE = {
  instrumentRef: "RBI/DOR/2025-26/362",
  section: "para 15",
  url: "https://rbi.org.in/",
} as const;
/** A plain commercial key the fixtures start from. */
const base: SettingDef = {
  key: "fbx.loan.base",
  tier: "TENANT",
  type: "int",
  default: 100,
  min: 0,
  locked: false,
  userOverride: false,
  unitOverride: false,
  change: ["PLT_SUPER_ADMIN", "FBX_CREDIT_HEAD"],
  mc: false,
  source: "PR-FBX-15 fixture",
};
/** A cap a regulator sets: lower tiers may only lower it (`tighten: max`), never past 200. */
const cap: SettingDef = {
  ...base,
  key: "fbx.loan.penal_cap_bps",
  default: 200,
  tighten: "max",
  class: "REGULATORY_FLOOR",
  citation: CITE,
  uiGroup: "charges",
  owner: "FN:CCO",
};
const entityCap: SettingDef = { ...cap, key: "fbx.loan.entity_cap_bps", tier: "ENTITY" };
const fixed: SettingDef = {
  ...base,
  key: "fbx.gl.coa_version",
  class: "FIXED",
  change: ["pipeline"],
  default: 3,
};
const checked: SettingDef = {
  ...base,
  key: "fbx.loan.rate_band_bps",
  class: "COMMERCIAL",
  mc: "R4",
  checkerRole: "FBX_CCO",
  uiGroup: "pricing",
};
const plainMc: SettingDef = { ...base, key: "fbx.loan.tenor_max", mc: "R4" };
// PR-FBX-987: the role owner, then the CRO or the CFO (FinbyxCl's RK8 rule).
const leveled: SettingDef = {
  ...base,
  key: "fbx.risk.dashboard_extra_tiles",
  class: "COMMERCIAL",
  mc: "R2",
  checkerLevels: [
    { checkerRoles: ["FBX_TEMPLATE_OWNER"] },
    { checkerRoles: ["FBX_CRO", "FBX_CFO"] },
  ],
  uiGroup: "risk",
};
const stepped: SettingDef = {
  ...base,
  key: "fbx.loan.write_off_limit",
  uiGroup: "pricing",
  stepUp: true,
};
const tenantOnly: SettingDef = {
  ...base,
  key: "fbx.loan.branch_limit",
  tier: "ENTITY",
  levelsAllowed: ["PLATFORM", "ENTITY"],
};
const needed: SettingDef = {
  ...base,
  key: "fbx.org.gstin",
  type: "string",
  tier: "ENTITY",
  default: null,
  required: true,
  uiGroup: "organisation",
};
const T = { tier: "TENANT", scopeId: "tnt_a" } as const;
const P = { tier: "PLATFORM", scopeId: null } as const;
const E = { tier: "ENTITY", scopeId: "ent_1" } as const;

function setup(now = new Date("2027-01-04T05:00:00.000Z")) {
  let clock = now.getTime();
  const store = new MemorySettingsStore();
  const kernel = new FakeKernel();
  const approvals = new FakeApprovals();
  const svc = new SettingsService({
    store,
    kernel,
    audit: new FakeAudit(),
    outbox: new FakeOutbox(),
    approvals,
    product: "FBX",
    registry: new SettingsRegistry([
      ...defaultRegistry.all(),
      cap,
      entityCap,
      fixed,
      checked,
      plainMc,
      leveled,
      stepped,
      tenantOnly,
      needed,
    ]),
    now: () => new Date(clock),
  });
  const head = ctxFor(["FBX_CREDIT_HEAD"], {
    entityId: "ent_1",
    principal: { id: "usr_head", type: "user", roles: ["FBX_CREDIT_HEAD"] },
  });
  const other = ctxFor(["FBX_CREDIT_HEAD"], {
    principal: { id: "usr_other", type: "user", roles: ["FBX_CREDIT_HEAD"] },
  });
  const admin = ctxFor(["PLT_SUPER_ADMIN"], {
    scope: "platform",
    principal: { id: "usr_admin", type: "user", roles: ["PLT_SUPER_ADMIN"] },
  });
  const pipeline = ctxFor([], { principal: { id: "svc_deploy", type: "service", roles: [] } });
  return {
    store,
    svc,
    approvals,
    head,
    other,
    admin,
    pipeline,
    at: (d: Date) => void (clock = d.getTime()),
    now: () => clock,
  };
}
const err = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: IpbError) => ({ code: e.code, detail: e.detail, meta: e.meta }),
  );

describe("@IPB-07-AT setting metadata: registration", () => {
  it("accepts the four fixtures and refuses inconsistent definitions", () => {
    for (const d of [cap, fixed, checked, stepped, tenantOnly, needed])
      expect(definitionErrors(d), d.key).toEqual([]);
    const bad = (over: Partial<SettingDef>) => definitionErrors({ ...cap, ...over }).join("; ");
    const { tighten: _t, ...loose } = cap;
    expect(definitionErrors(loose).join("; ")).toMatch(/declares tighten/);
    expect(bad({ citation: { ...CITE, url: "http://rbi.org.in/" } })).toMatch(/https url/);
    expect(bad({ citation: { instrumentRef: "", section: "x" } })).toMatch(/citation/);
    expect(bad({ floor: 150 })).toMatch(/default is looser than the floor/);
    expect(bad({ floor: 250 })).toBe("");
    expect(bad({ class: "COMMERCIAL", floor: 250 })).toMatch(/REGULATORY_FLOOR keys only/);
    expect(bad({ class: "FIXED" })).toMatch(/pipeline or system/);
    expect(bad({ class: "OTHER" as never })).toMatch(/class is one of/);
    expect(bad({ owner: "CCO" })).toMatch(/FN:CCO/);
    expect(bad({ checkerRole: "FBX_CCO" })).toMatch(/needs maker-checker/);
    const levels = (l: unknown) => ({
      mc: "R2" as const,
      checkerLevels: l as NonNullable<SettingDef["checkerLevels"]>,
    });
    expect(bad({ checkerLevels: [{ checkerRoles: ["FBX_CRO"] }] })).toMatch(
      /checkerLevels needs maker-checker/,
    );
    expect(bad(levels([{ checkerRoles: ["FBX_CRO"] }]))).toBe("");
    expect(bad({ ...levels([{ checkerRoles: ["FBX_CRO"] }]), checkerRole: "FBX_CCO" })).toMatch(
      /replaces checkerRole/,
    );
    expect(bad(levels([]))).toMatch(/1 to 10 levels/);
    expect(bad(levels(Array.from({ length: 11 }, () => ({ checkerRoles: ["FBX_CRO"] }))))).toMatch(
      /1 to 10 levels/,
    );
    expect(bad(levels([{ checkerRoles: [] }]))).toMatch(/\[0\] has 1 to 16 checkerRoles/);
    expect(bad(levels([{ checkerRoles: ["cro"] }]))).toMatch(/\[0\] holds role names/);
    expect(bad(levels([{ checkerRoles: ["FBX_CRO", "FBX_CRO"] }]))).toMatch(/names a role twice/);
    expect(
      bad(levels([{ checkerRoles: ["FBX_CRO"] }, { checkerRoles: ["FBX_CFO"], checkers: 4 }])),
    ).toMatch(/\[1\]\.checkers is 1 to 3/);
    expect(bad({ uiGroup: "Pricing Rules" })).toMatch(/uiGroup/);
    expect(bad({ levelsAllowed: [] })).toMatch(/levelsAllowed/);
    expect(bad({ levelsAllowed: ["TENANT", "TENANT"] })).toMatch(/levelsAllowed/);
    expect(bad({ required: true, tier: "PLATFORM" })).toMatch(/settable at TENANT/);
    expect(bad({ required: true, levelsAllowed: ["ENTITY"] })).toMatch(/settable at TENANT/);
    const { citation: _c, ...uncited } = cap;
    expect(() => new SettingsRegistry([uncited])).toThrow(/cites its rule/);
  });
});

describe("@IPB-07-AT setting metadata: the regulatory floor (floor_violation)", () => {
  it("refuses a value past the floor at every tier, with the citation, and keeps IPB-UX-008 for precedence", async () => {
    const s = setup();
    const platform = await err(s.svc.set(s.admin, cap.key, P, 250));
    expect(platform).toMatchObject({
      code: "IPB-UX-015",
      meta: {
        key: cap.key,
        tier: "PLATFORM",
        reason: "floor_violation",
        instrument_ref: "RBI/DOR/2025-26/362",
        section: "para 15",
      },
    });
    expect(platform?.detail).toMatch(
      /below the regulatory floor.*para 15 of RBI\/DOR\/2025-26\/362/,
    );
    expect(await err(s.svc.set(s.head, cap.key, T, 201))).toMatchObject({ code: "IPB-UX-015" });
    expect(await err(s.svc.propose(s.head, cap.key, T, 300))).toMatchObject({
      code: "IPB-UX-015",
    });
    expect(await s.svc.set(s.head, cap.key, T, 150)).toMatchObject({ status: "applied" });
    // Looser than what the tenant set, inside the floor: scope precedence, as before.
    expect(await err(s.svc.set(s.head, entityCap.key, T, 150))).toBeNull();
    expect(await err(s.svc.set(s.head, entityCap.key, E, 180))).toMatchObject({
      code: "IPB-UX-008",
    });
    expect(await err(s.svc.set(s.head, entityCap.key, E, 250))).toMatchObject({
      code: "IPB-UX-015",
      meta: { tier: "ENTITY" },
    });
    expect(await s.svc.set(s.head, entityCap.key, E, 120)).toMatchObject({ status: "applied" });
    // Clearing a value goes back to what is inherited, never past the floor.
    expect(await s.svc.set(s.head, cap.key, T, null)).toMatchObject({ status: "applied" });
    expect(await s.svc.get(s.head, cap.key as never)).toBe(200);
  });

  it("ignores a stored value past the floor on read, whoever wrote it", async () => {
    const s = setup();
    await s.store.write(null, {
      key: cap.key,
      tier: "TENANT",
      scopeId: "tnt_a",
      tenantId: "tnt_a",
      value: 500,
      actorId: "usr_x",
    });
    const r = await s.svc.explain(s.head, cap.key);
    expect(r.value).toBe(200);
    expect(r.ignored).toEqual([
      { tier: "TENANT", reason: expect.stringMatching(/below the regulatory floor/), looser: true },
    ]);
  });
});

describe("@IPB-07-AT setting metadata: classes, checker role, step-up and tiers", () => {
  it("lets only the pipeline write a FIXED key", async () => {
    const s = setup();
    expect(await err(s.svc.set(s.head, fixed.key, T, 4))).toMatchObject({ code: "IPB-UX-011" });
    expect(await s.svc.set(s.pipeline, fixed.key, T, 4)).toMatchObject({ status: "applied" });
  });

  it("passes the checker role as the approval request's first level", async () => {
    const s = setup();
    expect(await s.svc.set(s.head, checked.key, T, 120)).toMatchObject({ status: "pending" });
    expect(s.approvals.requests[0]).toMatchObject({
      riskClass: "R4",
      levels: [{ checkerRoles: ["FBX_CCO"] }],
    });
    const v = await s.svc.propose(s.head, checked.key, T, 130);
    await s.svc.submit(s.head, v.id);
    expect(s.approvals.requests[1]).toMatchObject({ levels: [{ checkerRoles: ["FBX_CCO"] }] });
    // A key without one keeps the action's rule.
    expect(await s.svc.set(s.head, plainMc.key, T, 120)).toMatchObject({ status: "pending" });
    expect(s.approvals.requests[2]).toMatchObject({ riskClass: "R4" });
    expect(s.approvals.requests[2]!.levels).toBeUndefined();
  });

  it("passes a key's checkerLevels as the approval request's levels, in order (PR-FBX-987)", async () => {
    const s = setup();
    expect(await s.svc.set(s.head, leveled.key, T, 3)).toMatchObject({ status: "pending" });
    expect(s.approvals.requests[0]).toMatchObject({
      riskClass: "R2",
      levels: [{ checkerRoles: ["FBX_TEMPLATE_OWNER"] }, { checkerRoles: ["FBX_CRO", "FBX_CFO"] }],
    });
    expect(s.approvals.requests[0]!.levels![0]).not.toHaveProperty("checkers");
    const v = await s.svc.propose(s.head, leveled.key, T, 4);
    await s.svc.submit(s.head, v.id);
    expect(s.approvals.requests[1]!.levels).toEqual(s.approvals.requests[0]!.levels);
    const a = await s.svc.attention(s.head);
    expect(a.pending).toContainEqual({
      uiGroup: "risk",
      count: 2,
      checkers: [
        {
          riskClass: "R2",
          checkerRole: null,
          checkerLevels: [
            { checkerRoles: ["FBX_TEMPLATE_OWNER"], checkers: 1 },
            { checkerRoles: ["FBX_CRO", "FBX_CFO"], checkers: 1 },
          ],
        },
      ],
    });
  });

  it("needs a fresh MFA step-up from a person for a stepUp key", async () => {
    const s = setup();
    const t = s.now() / 1000;
    expect(await err(s.svc.set(s.head, stepped.key, T, 90))).toMatchObject({
      code: "IPB-UX-011",
      meta: { reason: "step_up_required", required_acr: "mfa" },
    });
    for (const stepUp of [
      { mfa: false, iat: t },
      { mfa: true, iat: t - 301 },
      { mfa: true, iat: t + 31 },
      { mfa: true, iat: t, authTime: t - 400 },
    ])
      expect(
        await err(s.svc.set(s.head, stepped.key, T, 90, { stepUp })),
        JSON.stringify(stepUp),
      ).toMatchObject({ code: "IPB-UX-011" });
    expect(
      await s.svc.set(s.head, stepped.key, T, 90, { stepUp: { mfa: true, iat: t - 60 } }),
    ).toMatchObject({ status: "applied" });
    expect(await err(s.svc.propose(s.head, stepped.key, T, 80))).toMatchObject({
      code: "IPB-UX-011",
    });
    const v = await s.svc.propose(s.head, stepped.key, T, 80, { stepUp: { mfa: true, iat: t } });
    expect(await err(s.svc.submit(s.head, v.id))).toMatchObject({ code: "IPB-UX-011" });
    expect(await s.svc.submit(s.head, v.id, { stepUp: { mfa: true, iat: t } })).toMatchObject({
      status: "applied",
    });
    // A service holding the role has no session to step up (as the export approval's rule).
    const svcCtx = ctxFor(["FBX_CREDIT_HEAD"], {
      principal: { id: "svc_batch", type: "service", roles: ["FBX_CREDIT_HEAD"] },
    });
    expect(await s.svc.set(svcCtx, stepped.key, T, 70)).toMatchObject({ status: "applied" });
  });

  it("narrows the tiers with levelsAllowed, on write and on read", async () => {
    const s = setup();
    expect(await err(s.svc.set(s.head, tenantOnly.key, T, 50))).toMatchObject({
      code: "IPB-UX-008",
      meta: { tier: "TENANT" },
    });
    expect(await s.svc.set(s.head, tenantOnly.key, E, 50)).toMatchObject({ status: "applied" });
    await s.store.write(null, {
      key: tenantOnly.key,
      tier: "TENANT",
      scopeId: "tnt_a",
      tenantId: "tnt_a",
      value: 70,
      actorId: "usr_x",
    });
    expect(await s.svc.get(s.head, tenantOnly.key as never)).toBe(50);
  });
});

describe("@IPB-07-AT settings attention (the 05:45 addendum's reads)", () => {
  it("counts pending versions per section with their checkers, the caller's drafts, changes soon and unset required keys", async () => {
    const s = setup(new Date("2027-01-04T05:00:00.000Z"));
    const day = 86_400_000;
    await s.svc.set(s.head, checked.key, T, 120); // PENDING_APPROVAL, R4 / FBX_CCO
    const draft = await s.svc.propose(s.head, cap.key, T, 150);
    await s.svc.propose(s.other, cap.key, T, 160); // another maker's draft: not listed
    const soon = await s.svc.propose(s.head, entityCap.key, T, 140, {
      effectiveFrom: new Date(s.now() + 7 * day),
    });
    await s.svc.submit(s.head, soon.id);
    const later = await s.svc.propose(s.head, stepped.key, T, 60, {
      effectiveFrom: new Date(s.now() + 7 * day + 1),
      stepUp: { mfa: true, iat: s.now() / 1000 },
    });
    await s.svc.submit(s.head, later.id, { stepUp: { mfa: true, iat: s.now() / 1000 } });
    const gone = await s.svc.propose(s.head, fixed.key, T, 5).catch(() => null);
    expect(gone).toBeNull(); // FIXED: never a person's draft
    const a = await s.svc.attention(s.head);
    expect(a.withinDays).toBe(7);
    expect(a.pending).toEqual([
      { uiGroup: "pricing", count: 1, checkers: [{ riskClass: "R4", checkerRole: "FBX_CCO" }] },
    ]);
    expect(a.myDrafts).toEqual([
      { versionId: draft.id, key: cap.key, uiGroup: "charges", createdAt: draft.createdAt },
    ]);
    expect(a.scheduledSoon.map((x) => x.versionId)).toEqual([soon.id]);
    expect(a.setupIncomplete).toContainEqual({ uiGroup: "organisation", keys: [needed.key] });
    // No value is disclosed. Version ids and timestamps are blanked first: a random id or a
    // millisecond field can hold these digits by chance.
    const noIds = JSON.stringify(a, (_k, v: unknown) =>
      typeof v === "string" && /^stv_|^\d{4}-\d\d-\d\dT/.test(v) ? "" : v,
    );
    expect(noIds).not.toMatch(/120|150|140/);
    expect((await s.svc.attention(s.head, { withinDays: 8 })).scheduledSoon).toHaveLength(2);
    // The other maker sees its own draft only.
    expect((await s.svc.attention(s.other)).myDrafts.map((d) => d.createdAt)).toHaveLength(1);
  });

  it("drops withdrawn versions, counts a required key set at ENTITY only, and clears it at TENANT", async () => {
    const s = setup();
    const v = await s.svc.propose(s.head, cap.key, T, 150);
    await s.svc.withdraw(s.head, v.id, { reason: "Not needed" });
    await s.svc.set(s.head, needed.key, E, "29ABCDE1234F1Z5");
    const a = await s.svc.attention(s.head);
    expect(a.myDrafts).toEqual([]);
    expect(a.setupIncomplete).toContainEqual({ uiGroup: "organisation", keys: [needed.key] });
    await s.svc.set(s.head, needed.key, T, "29ABCDE1234F1Z5");
    const b = await s.svc.attention(s.head);
    expect(b.setupIncomplete.flatMap((g) => g.keys)).not.toContain(needed.key);
  });

  it("shows another tenant nothing, and refuses agents and a bad window", async () => {
    const s = setup();
    await s.svc.propose(s.head, cap.key, T, 150);
    await s.svc.set(s.head, checked.key, T, 120);
    const b = ctxFor(["FBX_CREDIT_HEAD"], {
      tenantId: "tnt_b",
      principal: { id: "usr_head", type: "user", roles: ["FBX_CREDIT_HEAD"] },
    });
    const other = await s.svc.attention(b);
    expect(other.pending).toEqual([]);
    expect(other.myDrafts).toEqual([]);
    const agent = ctxFor([], { principal: { id: "agt_1", type: "agent", roles: [] } });
    expect(await err(s.svc.attention(agent))).toMatchObject({ code: "IPB-UX-011" });
    for (const withinDays of [0, 91, 1.5])
      await expect(s.svc.attention(s.head, { withinDays })).rejects.toThrow(/1 to 90/);
  });

  it("names further approval actions only for a key that is not locked (PR-FBX-1011, PR-LD-67)", () => {
    const with_ = (over: Partial<SettingDef>) =>
      definitionErrors({ ...plainMc, approvalActions: ["com.policy.loosen"], ...over }).join("; ");
    expect(with_({})).toBe("");
    // A tenant may mark such a key "needs two people".
    expect(with_({ mc: false })).toBe("");
    expect(with_({ locked: true })).toMatch(/not locked/);
    expect(with_({ approvalActions: [] })).toMatch(/1 to 8 actions/);
    expect(with_({ approvalActions: ["loosen"] })).toMatch(/action names/);
    expect(with_({ approvalActions: ["a.b", "a.b"] })).toMatch(/twice/);
    expect(with_({ approvalActions: ["settings.setting.change"] })).toMatch(/always applies/);
  });
});
