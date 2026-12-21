// Per-user UI preferences on PostgreSQL (config/0008; PR-FBX-15 plan §6.3, owner question #311,
// R1-D-512): a person's choices for a surface persist and restore; RLS keeps them to their owner and
// tenant; values are bounded and refuse a protected identifier; each change is ledgered with digests
// only; an unchanged value or an empty clear writes nothing; an erasure takes them with the person's
// USER settings.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import { UiPreferences } from "@infrabyx/config/views";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

let db: TestDatabase;
let prefs: UiPreferences;
let settings: SettingsService;

const as = (id: string, roles: readonly string[] = ["ORG_MEMBER"], tenantId = "tnt_a") =>
  withTenant(tenantId, roles, { principal: { id } });
const ann = as("usr_ann");
const bob = as("usr_bob");
const annB = as("usr_ann", ["ORG_MEMBER"], "tnt_b");
const admin = as("usr_admin", ["ORG_ADMIN"]);
const HOME = "fbx.settings.home";
const ARR = { order: ["loans", "fees"], pinned: ["kyc"], hidden: ["brand"] };
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name?: string }) => e.code ?? e.name,
  );
const ledger = async (resourceId: string) =>
  (
    await db.admin.query<{ action: string; before: string | null; after: string | null }>(
      `select action, before_digest as before, after_digest as after
         from audit.ledger where resource_id = $1 order by seq`,
      [resourceId],
    )
  ).rows;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  prefs = new UiPreferences({ kernel: db.kernel, audit: db.audit });
  settings = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    product: "FBX",
  });
});
afterAll(async () => db?.end());

describe("UI preferences on PostgreSQL (config/0008, R1-D-512)", () => {
  it("keeps a person's arrangement for a surface, theirs alone", async () => {
    expect(await prefs.get(ann, HOME)).toEqual({});
    await prefs.set(ann, HOME, "sections", ARR);
    await prefs.set(ann, HOME, "collapsed", true);
    expect(await prefs.get(ann, HOME)).toEqual({ collapsed: true, sections: ARR });
    expect(await prefs.get(bob, HOME)).toEqual({});
    expect(await prefs.get(annB, HOME)).toEqual({});
    // Under RLS the table shows the caller's rows only, whatever the query asks.
    const seen = await db.kernel.read(bob, (tx) => tx.query("select * from config.ui_preference"));
    expect(seen.rows).toEqual([]);
    const rows = await ledger(`usr_ann:${HOME}:sections`);
    expect(rows.map((r) => r.action)).toEqual(["ux.preference.set"]);
    expect(rows[0]!.after).toMatch(/^[0-9a-f]{64}$/);
  });

  it("writes nothing for an unchanged value and replaces a changed one", async () => {
    await prefs.set(ann, HOME, "sections", { ...ARR });
    expect(await ledger(`usr_ann:${HOME}:sections`)).toHaveLength(1);
    await prefs.set(ann, HOME, "sections", { order: ["fees", "loans"] });
    const rows = await ledger(`usr_ann:${HOME}:sections`);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.before).toBe(rows[0]!.after);
    expect((await prefs.get(ann, HOME)).sections).toEqual({ order: ["fees", "loans"] });
  });

  it("refuses large, odd or protected values, bad names, agents and the platform scope", async () => {
    expect(await code(prefs.set(ann, HOME, "big", "x".repeat(5000)))).toBe("RangeError");
    expect(await code(prefs.set(ann, HOME, "pan", { q: "ABCDE1234F" }))).toBe("IPB-UX-003");
    expect(await code(prefs.set(ann, HOME, "n", Number.NaN))).toBe("RangeError");
    expect(await code(prefs.set(ann, "Bad Surface", "k", 1))).toBe("RangeError");
    expect(await code(prefs.set(ann, HOME, "bad key", 1))).toBe("RangeError");
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    expect(await code(prefs.set(ann, HOME, "deep", deep))).toBe("RangeError");
    const agent = {
      tenantId: "tnt_a",
      principal: { id: "agt_x", type: "agent" as const, roles: ["AGT_VIDHI"] },
    };
    expect(await code(prefs.get(agent, HOME))).toBe("IPB-SEC-005");
    expect(await code(prefs.get({ ...ann, scope: "platform" as const }, HOME))).toBe("IPB-SEC-005");
  });

  it("clears one key or the whole surface; an empty clear writes nothing", async () => {
    expect(await prefs.clear(ann, HOME, "collapsed")).toBe(1);
    expect(await prefs.get(ann, HOME)).toEqual({ sections: { order: ["fees", "loans"] } });
    expect(await prefs.clear(ann, HOME, "collapsed")).toBe(0);
    expect(await ledger(`usr_ann:${HOME}:collapsed`)).toHaveLength(2);
    await prefs.set(ann, "fbx.loans.list", "k", 1);
    expect(await prefs.clear(ann, HOME)).toBe(1);
    expect(await prefs.get(ann, HOME)).toEqual({});
    expect(await prefs.get(ann, "fbx.loans.list")).toEqual({ k: 1 });
  });

  it("goes with the person's USER settings on an erasure", async () => {
    await prefs.set(bob, HOME, "sections", ARR);
    await prefs.set(annB, HOME, "sections", ARR);
    const r = await settings.eraseUser(admin, "usr_ann", {
      requestRef: "dpr_0101",
      reason: "erasure request under section 12",
    });
    expect(r.preferences).toBe(1);
    expect(await prefs.get(ann, "fbx.loans.list")).toEqual({});
    expect(await prefs.get(bob, HOME)).toEqual({ sections: ARR });
    expect(await prefs.get(annB, HOME)).toEqual({ sections: ARR });
  });
});
