// The PRODUCT, BRANCH and ROLE setting scopes on PostgreSQL (config/0009; Finbyx PR-FBX-15 part (1),
// owner answer #320; R1-D-525): rows are stored with their tenant, resolved between ENTITY and UNIT,
// versioned and kept in the change history, and bounded to their tenant by RLS.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PgSettingsStore,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  type SettingDef,
} from "@infrabyx/config/settings";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

let db: TestDatabase;
let svc: SettingsService;
const KEY = "fbx.test.max_tenure_months";
const def: SettingDef = {
  key: KEY,
  tier: "ENTITY",
  type: "int",
  default: 36,
  min: 1,
  max: 36,
  tighten: "max",
  locked: false,
  userOverride: false,
  productOverride: true,
  branchOverride: true,
  roleOverride: true,
  change: ["ORG_ADMIN"],
  mc: false,
  source: "test fixture",
};
const adminA = withTenant("tnt_a", ["ORG_ADMIN"], {
  principal: { id: "usr_admin" },
  entityId: "ent_a",
  branchIds: ["br_north"],
});
const adminB = withTenant("tnt_b", ["ORG_ADMIN"], {
  principal: { id: "usr_admin_b" },
  entityId: "ent_b",
  branchIds: ["br_north"],
});
const scope = { productCode: "GOLD", branchId: "br_north", roleIds: ["teller", "branch_head"] };

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    product: "FBX",
    registry: new SettingsRegistry([...defaultRegistry.all(), def]),
  });
});
afterAll(async () => db?.end());

describe("@IPB-07-AT-38 PRODUCT, BRANCH and ROLE setting scopes (PR-FBX-15 part (1), R1-D-525)", () => {
  it("stores and resolves them between ENTITY and UNIT, with history, in the tenant only", async () => {
    await svc.set(adminA, KEY, { tier: "ENTITY", scopeId: "ent_a" }, 30);
    await svc.set(adminA, KEY, { tier: "PRODUCT", scopeId: "GOLD" }, 24);
    await svc.set(adminA, KEY, { tier: "BRANCH", scopeId: "br_north" }, 18);
    await svc.set(adminA, KEY, { tier: "ROLE", scopeId: "teller" }, 6);
    await svc.set(adminA, KEY, { tier: "ROLE", scopeId: "branch_head" }, 12);
    // Without a scope only ENTITY applies; with one, the strictest role wins for a tighten-only key.
    expect((await svc.explain(adminA, KEY, { branchId: "br_other" })).value).toBe(30);
    expect(await svc.explain(adminA, KEY, scope)).toMatchObject({
      value: 6,
      from: "ROLE",
      fromScopeId: "teller",
    });
    expect((await svc.explain(adminA, KEY, { productCode: "GOLD", branchId: "br_x" })).value).toBe(
      24,
    );
    const rows = await db.admin.query(
      "select tier, scope_id, tenant_id, value from config.setting_value where key = $1 order by tier, scope_id",
      [KEY],
    );
    expect(rows.rows).toEqual([
      { tier: "BRANCH", scope_id: "br_north", tenant_id: "tnt_a", value: 18 },
      { tier: "ENTITY", scope_id: "ent_a", tenant_id: "tnt_a", value: 30 },
      { tier: "PRODUCT", scope_id: "GOLD", tenant_id: "tnt_a", value: 24 },
      { tier: "ROLE", scope_id: "branch_head", tenant_id: "tnt_a", value: 12 },
      { tier: "ROLE", scope_id: "teller", tenant_id: "tnt_a", value: 6 },
    ]);
    const h = await svc.history(adminA, KEY, { tier: "PRODUCT", scopeId: "GOLD" });
    expect(h.items.map((c) => [c.tier, c.old, c.new])).toEqual([["PRODUCT", null, 24]]);
    // Tenant B with the same product, branch and role ids sees none of tenant A's values.
    expect((await svc.explain(adminB, KEY, scope)).value).toBe(36);
    expect((await svc.history(adminB, KEY, { tier: "ROLE", scopeId: "teller" })).items).toEqual([]);
  });

  it("keeps versions at the new tiers, readable as of an instant", async () => {
    const before = new Date();
    await svc.set(adminA, KEY, { tier: "PRODUCT", scopeId: "GOLD" }, 20);
    expect((await svc.explain(adminA, KEY, { productCode: "GOLD" }, { asOf: before })).value).toBe(
      24,
    );
    expect((await svc.explain(adminA, KEY, { productCode: "GOLD" })).value).toBe(20);
  });

  it("the database refuses a PRODUCT, BRANCH or ROLE row without a tenant", async () => {
    for (const tier of ["PRODUCT", "BRANCH", "ROLE"])
      await expect(
        db.admin.query(
          `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
           values ('set_01JD0000000000000000000001', $1, $2, 'x', null, '3'::jsonb, 'usr_x')`,
          [KEY, tier],
        ),
      ).rejects.toThrow(/setting_value_scope/);
  });
});
