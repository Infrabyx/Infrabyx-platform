// @IPB-07-AT (settings) the database guard on setting values (config/0010; Equator PR-EQ-030,
// R1-D-548), with the real approvals engine: what the service writes passes, and the application
// role's own SQL is refused for a locked key, for a governed key without an approved request, and
// for an approval that is pending, rejected, of another value or scope, or already used.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PgSettingsStore,
  SETTING_CHANGE_ACTION,
  SettingsRegistry,
  SettingsService,
  defaultRegistry,
  settingGuardStatus,
  settingRules,
  syncSettingGuard,
  type SettingChangePayload,
  type SettingDef,
} from "@infrabyx/config/settings";
import type { Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const base: SettingDef = {
  key: "eqr.open.limit",
  tier: "TENANT",
  type: "int",
  default: 1,
  locked: false,
  userOverride: false,
  change: ["ORG_ADMIN"],
  mc: false,
  source: "PR-EQ-030 fixture",
};
const open = base;
const governed: SettingDef = { ...base, key: "eqr.fee.cap", default: 100, mc: "R2" };
const locked: SettingDef = {
  ...base,
  key: "eqr.audit.on",
  type: "bool",
  default: true,
  locked: true,
};
const offKey: SettingDef = {
  ...base,
  key: "eqr.kill.switch",
  type: "bool",
  default: false,
  mcDeactivate: "R2",
};
/** On unless somebody says otherwise. */
const onKey: SettingDef = { ...offKey, key: "eqr.alerts.on", default: true };
const dueOnKey: SettingDef = { ...onKey, key: "eqr.due.on" };
/** Off by default and never touched, as in a tenant being created. */
const freshKey: SettingDef = { ...offKey, key: "eqr.fresh.switch" };
const dueKey: SettingDef = { ...offKey, key: "eqr.due.switch" };
const roleKey: SettingDef = { ...offKey, key: "eqr.role.switch", roleOverride: true };
const offPattern: SettingDef = {
  ...offKey,
  key: "eqr.desk.{id}.open",
  pattern: "^eqr\\.desk\\.([a-z0-9_-]+)\\.open$",
};
const pattern: SettingDef = {
  ...base,
  key: "eqr.panel.{id}.limit",
  pattern: "^eqr\\.panel\\.([a-z0-9_-]+)\\.limit$",
  mc: "R2",
};
/** An exact key that the governed pattern also matches: the registry finds the exact one. */
const shadow: SettingDef = { ...base, key: "eqr.panel.free.limit" };
const defs = [
  open,
  governed,
  locked,
  offKey,
  onKey,
  dueKey,
  dueOnKey,
  freshKey,
  roleKey,
  offPattern,
  pattern,
  shadow,
];
const registry = new SettingsRegistry([...defaultRegistry.all(), ...defs]);

const T = { tier: "TENANT", scopeId: "tnt_a" } as const;
const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } });
const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } });
const sweeper = withTenant("tnt_a", [], { principal: { id: "svc_sweep", type: "service" } });

let db: TestDatabase;
let engine: ApprovalsEngine;
let svc: SettingsService;
let ahead = 0;

/** Change a request in a way its content guard (tenancy/0049) refuses, as only a test needs. */
const unguardedContent = async <T>(fn: () => Promise<T>): Promise<T> => {
  const guard = (what: string) =>
    db.admin.query(
      `alter table tenancy.approval_request ${what} trigger approval_request_content_guard`,
    );
  await guard("disable");
  try {
    return await fn();
  } finally {
    await guard("enable");
  }
};
/** The application role's own statement, ledgered so that only the guard can refuse it. */
const raw = (sql: string, args: unknown[]) =>
  db.kernel.mutate(
    maker,
    async (tx: Tx) => {
      await db.audit.record(tx, { action: "test.raw", resourceType: "test", resourceId: "raw" });
      return (await tx.query(sql, args)).rows;
    },
    { action: "test.raw" },
  );
const put = (key: string, value: unknown) =>
  raw(
    `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
     values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', $3::jsonb, 'usr_maker')
     on conflict (key, tier, scope_id) do update set value = excluded.value`,
    [newId("set"), key, JSON.stringify(value)],
  );
const clear = (key: string) => raw("delete from config.setting_value where key = $1", [key]);
const retire = (key: string) =>
  raw(
    `update config.setting_version set status = 'SUPERSEDED', superseded_at = now()
      where key = $1 and status = 'ACTIVE'`,
    [key],
  );
/** With the rules unloaded, as before a product loads them. */
const unguarded = async (work: () => Promise<unknown>) => {
  await db.admin.query("delete from config.setting_rule");
  try {
    await work();
  } finally {
    await syncSettingGuard(db.admin, registry);
  }
};
/** Every stored value of a key gone, for the next case. */
const wipe = (key: string) =>
  unguarded(() => db.admin.query("delete from config.setting_value where key = $1", [key]));
/** The request's own version made ACTIVE by hand, without the engine. */
const forceActive = async (key: string, request: string) => {
  await retire(key);
  await raw(
    `update config.setting_version set status = 'ACTIVE', activated_at = now(), effective_from = now()
      where mc_request_id = $1`,
    [request],
  );
};
/** An ACTIVE version written by hand, naming `request`. */
const forgeVersion = async (key: string, value: unknown, request: string | null) => {
  await retire(key);
  return raw(
    `insert into config.setting_version
       (id, key, tier, scope_id, tenant_id, value, effective_from, status, mc_request_id, created_by, activated_at)
     values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', $3::jsonb, now(), 'ACTIVE', $4, 'usr_maker', now())`,
    [newId("stv"), key, JSON.stringify(value), request],
  );
};
const stored = async (key: string) =>
  (
    await db.admin.query<{ value: unknown }>(
      "select value from config.setting_value where key = $1",
      [key],
    )
  ).rows[0]?.value;
const change = async (key: string, value: unknown): Promise<string> => {
  const r = await svc.set(maker, key, T, value);
  if (r.status !== "pending") throw new Error(`${key} was ${r.status}`);
  return r.requestId;
};
const cli = fileURLToPath(new URL("../../tenancy/dist/migrate/cli.js", import.meta.url));
const migrateCli = (...args: string[]) =>
  spawnSync("node", [cli, "--db", db.url, ...args], { encoding: "utf8" });
const REFUSED = /under maker-checker; no approved request/;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'), ('tnt_a', 'EQ', 'A')",
  );
  engine = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    outbox: new PgOutbox(),
    product: "EQ",
  });
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals: engine,
    product: "EQ",
    registry,
    now: () => new Date(Date.now() + ahead),
  });
  engine.register(SETTING_CHANGE_ACTION, {
    checkerRoles: ["ORG_CHECKER"],
    execute: async (tx, payload, request) => {
      await svc.applyApproved(tx, payload as unknown as SettingChangePayload, request.id);
    },
  });
});
afterAll(async () => db?.end());

describe("the settings guard in the database (PR-EQ-030)", () => {
  it("refuses nothing until the rules are loaded, and says so", async () => {
    expect(await settingGuardStatus(db.admin, registry)).toMatchObject({
      inSync: false,
      empty: true,
    });
    await put(governed.key, 5);
    await put(locked.key, false);
    // Rows stored before the rules stay, and are removed by hand or by the next approved change.
    expect(await syncSettingGuard(db.admin, registry)).toEqual({
      rules: settingRules(registry).length,
    });
    expect(await stored(governed.key)).toBe(5);
    expect(await stored(locked.key)).toBe(false);
    expect(await settingGuardStatus(db.admin, registry)).toEqual({
      inSync: true,
      empty: false,
      differing: [],
    });
  });

  it("takes every change the service makes: open, governed, cleared and switched off", async () => {
    expect((await svc.set(maker, open.key, T, 7)).status).toBe("applied");
    const id = await change(governed.key, 120);
    expect(await stored(governed.key)).toBe(5);
    await engine.decide(checker, id, "approve");
    expect(await stored(governed.key)).toBe(120);

    // A templated key is stored, read and approved under the key itself.
    const panel = await change("eqr.panel.a1.limit", 9);
    await engine.decide(checker, panel, "approve");
    expect(await stored("eqr.panel.a1.limit")).toBe(9);
    expect((await svc.explain(maker, "eqr.panel.a1.limit")).value).toBe(9);
    expect((await svc.explain(maker, "eqr.panel.a2.limit")).value).toBe(1);
    expect((await svc.set(maker, shadow.key, T, 3)).status).toBe("applied");

    expect((await svc.set(maker, offKey.key, T, true)).status).toBe("applied");
    const off = await change(offKey.key, false);
    expect(await stored(offKey.key)).toBe(true);
    await engine.decide(checker, off, "approve");
    expect(await stored(offKey.key)).toBe(false);

    const draft = await svc.propose(maker, governed.key, T, null, {
      reason: "Back to the default",
    });
    const s = await svc.submit(maker, draft.id);
    await engine.decide(checker, (s as { requestId: string }).requestId, "approve");
    expect(await stored(governed.key)).toBeUndefined();
  });

  it("refuses a value for a locked key, and lets one be removed", async () => {
    await expect(put(locked.key, true)).rejects.toThrow(/eqr\.audit\.on is locked/);
    await expect(
      raw("update config.setting_value set value = 'true'::jsonb where key = $1", [locked.key]),
    ).rejects.toThrow(/is locked/);
    await clear(locked.key);
    await expect(put(locked.key, false)).rejects.toThrow(/is locked/);
  });

  it("refuses a governed value with no request, a pending one, a rejected one or another value", async () => {
    await expect(put(governed.key, 999)).rejects.toThrow(REFUSED);
    await expect(put("eqr.panel.b2.limit", 1)).rejects.toThrow(REFUSED);
    await put(shadow.key, 4);

    const pending = await change(governed.key, 200);
    await expect(put(governed.key, 200)).rejects.toThrow(REFUSED);
    await engine.decide(checker, pending, "reject");
    await expect(put(governed.key, 200)).rejects.toThrow(REFUSED);

    const ok = await change(governed.key, 210);
    await engine.decide(checker, ok, "approve");
    await expect(put(governed.key, 211)).rejects.toThrow(REFUSED);
    await expect(clear(governed.key)).rejects.toThrow(/no approved request clears it/);
    await expect(
      raw("update config.setting_value set key = $2 where key = $1", [
        governed.key,
        open.key + "2",
      ]),
    ).rejects.toThrow(/not moved/);
    expect(await stored(governed.key)).toBe(210);
  });

  it("does not take an approval a second time, or one given for another change", async () => {
    const first = await change(governed.key, 300);
    await engine.decide(checker, first, "approve");
    const second = await change(governed.key, 310);
    await engine.decide(checker, second, "approve");
    // The first approval was real, and is used.
    await expect(forgeVersion(governed.key, 300, first)).rejects.toThrow(REFUSED);
    await expect(forgeVersion("eqr.panel.c3.limit", 300, first)).rejects.toThrow(REFUSED);
    // Nor the approval of the value in force, once that value was changed or removed.
    await unguarded(() => clear(governed.key));
    await expect(put(governed.key, 310)).rejects.toThrow(REFUSED);
    // An approved state with no checker behind it.
    const alone = await change(governed.key, 320);
    await raw(
      "update tenancy.approval_request set state = 'approved', approved_at = now() where id = $1",
      [alone],
    );
    await expect(forceActive(governed.key, alone)).rejects.toThrow(REFUSED);
  });

  it("refuses a forged version that would read as the value in force", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const forge = (key: string, value: unknown, extra = "") =>
      raw(
        `insert into config.setting_version
           (id, key, tier, scope_id, tenant_id, value, effective_from, status, created_by ${extra && ", backfilled"})
         values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', $3::jsonb, $4, 'SCHEDULED', 'usr_maker' ${extra})`,
        [newId("stv"), key, JSON.stringify(value), past],
      );
    await expect(forge(governed.key, 777)).rejects.toThrow(REFUSED);
    await expect(forge(governed.key, 777, ", true")).rejects.toThrow(REFUSED);
    await expect(forge(locked.key, false)).rejects.toThrow(/is locked/);
    expect((await svc.set(maker, offKey.key, T, true)).status).toBe("applied");
    await expect(forge(offKey.key, false)).rejects.toThrow(REFUSED);
    // Without the rules the service still does not read it as in force.
    await unguarded(() => forge(offKey.key, false));
    expect((await svc.explain(maker, offKey.key)).value).toBe(true);
    expect(await svc.activateDue(sweeper)).toEqual({ activated: [] });
  });

  it("waits for the cooling-off delay and for the approved instant", async () => {
    const slow = await change(governed.key, 400);
    await unguardedContent(() =>
      raw("update tenancy.approval_request set delay_minutes = 60 where id = $1", [slow]),
    );
    await engine.decide(checker, slow, "approve");
    await expect(forceActive(governed.key, slow)).rejects.toThrow(REFUSED);

    const d = await svc.propose(maker, governed.key, T, 410, {
      effectiveFrom: new Date(Date.now() + 3_600_000).toISOString(),
      reason: "In an hour",
    });
    const s = (await svc.submit(maker, d.id)) as { requestId: string };
    await engine.decide(checker, s.requestId, "approve");
    await retire(governed.key);
    await raw(
      "update config.setting_version set status = 'ACTIVE', activated_at = now() where id = $1",
      [d.id],
    );
    await expect(put(governed.key, 410)).rejects.toThrow(REFUSED);
  });

  it("refuses switching off without a checker, and allows switching on", async () => {
    expect((await svc.set(maker, offKey.key, T, true)).status).toBe("applied");
    await expect(put(offKey.key, false)).rejects.toThrow(REFUSED);
    expect(await stored(offKey.key)).toBe(true);
  });

  it("asks a checker for a removal that switches a setting off, and for no other (#338 (3))", async () => {
    const remove = async (key: string) => {
      const d = await svc.propose(maker, key, T, null, { reason: "Back to the default" });
      return svc.submit(maker, d.id);
    };
    const platform = (key: string, value: unknown) =>
      db.admin.query(
        `insert into config.setting_value (id, key, tier, value, updated_by)
         values ($1, $2, 'PLATFORM', $3::jsonb, 'usr_p')
         on conflict (key, tier, scope_id) do update set value = excluded.value`,
        [newId("set"), key, JSON.stringify(value)],
      );
    const noChecker = /no approved request/;

    // The default is off, so removing the explicit true switches it off.
    expect(await stored(offKey.key)).toBe(true);
    await expect(clear(offKey.key)).rejects.toThrow(noChecker);
    const r = await remove(offKey.key);
    expect(r.status).toBe("pending");
    expect(await stored(offKey.key)).toBe(true);
    await engine.decide(checker, (r as { requestId: string }).requestId, "approve");
    expect(await stored(offKey.key)).toBeUndefined();

    // An explicit false, or a true under a platform value that is on, goes without one.
    await svc.set(maker, offKey.key, T, false);
    expect((await remove(offKey.key)).status).toBe("applied");
    await svc.set(maker, offKey.key, T, true);
    await platform(offKey.key, true);
    expect((await remove(offKey.key)).status).toBe("applied");
    await wipe(offKey.key);

    // The default is on: free, unless a tier outside this one says off.
    await svc.set(maker, onKey.key, T, true);
    expect((await remove(onKey.key)).status).toBe("applied");
    await svc.set(maker, onKey.key, T, true);
    await clear(onKey.key);
    await svc.set(maker, onKey.key, T, true);
    await unguarded(() => platform(onKey.key, false));
    expect((await remove(onKey.key)).status).toBe("pending");
    await expect(clear(onKey.key)).rejects.toThrow(noChecker);
    // A plan's value counts too: which plan the tenant has is not known here.
    await platform(onKey.key, true);
    await unguarded(() =>
      db.admin.query(
        `insert into config.setting_value (id, key, tier, scope_id, value, updated_by)
         values ($1, $2, 'PLAN', 'pln_free', 'false'::jsonb, 'usr_p')`,
        [newId("set"), onKey.key],
      ),
    );
    expect((await remove(onKey.key)).status).toBe("pending");
    await expect(clear(onKey.key)).rejects.toThrow(noChecker);

    // Units nest, so for a unit's value another unit that is off counts.
    await wipe(onKey.key);
    const takeover = async () =>
      (
        await db.admin.query<{ off: boolean }>(
          "select config.setting_takeover_off($1, 'UNIT', 'tnt_a') as off",
          [onKey.key],
        )
      ).rows[0]?.off;
    expect(await takeover()).toBe(false);
    await unguarded(() =>
      db.admin.query(
        `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
         values ($1, $2, 'UNIT', 'unt_parent', 'tnt_a', 'false'::jsonb, 'usr_p')`,
        [newId("set"), onKey.key],
      ),
    );
    expect(await takeover()).toBe(true);

    // A removal dated ahead meets the same rule, and SQL cannot write one as in force.
    await svc.set(maker, offKey.key, T, true);
    await expect(
      raw(
        `insert into config.setting_version
           (id, key, tier, scope_id, tenant_id, value, effective_from, status, created_by)
         values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', null, now() - interval '1 minute', 'SCHEDULED', 'usr_maker')`,
        [newId("stv"), offKey.key],
      ),
    ).rejects.toThrow(noChecker);

    // Rules loaded before config/0011 refuse no removal until they are loaded again.
    await db.admin.query("update config.setting_rule set default_on = null");
    expect((await settingGuardStatus(db.admin, registry)).inSync).toBe(false);
    await clear(offKey.key);
    await syncSettingGuard(db.admin, registry);
    await wipe(onKey.key);
    await svc.set(maker, offKey.key, T, true);
  });

  it("asks a checker for off whenever the setting is on, stored or by default (#347 (2))", async () => {
    const row = (key: string, tier: string, scope: string | null, value: unknown) =>
      unguarded(() =>
        db.admin.query(
          `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
           values ($1, $2, $3, $4, $5, $6::jsonb, 'usr_p')`,
          [newId("set"), key, tier, scope, tier === "UNIT" ? "tnt_a" : null, JSON.stringify(value)],
        ),
      );
    const inheritedOn = async (key: string, tier = "TENANT") =>
      (
        await db.admin.query<{ on: boolean }>(
          `select config.setting_switches_off($1, $2, $2 || '_x', 'tnt_a', 'false'::jsonb) as on`,
          [key, tier],
        )
      ).rows[0]?.on;
    await wipe(onKey.key);
    await wipe(offKey.key);

    // On by its default, nothing stored: the way round #338 (3) was to remove the stored true first.
    await svc.set(maker, onKey.key, T, true);
    expect((await svc.set(maker, onKey.key, T, null)).status).toBe("applied");
    await expect(put(onKey.key, false)).rejects.toThrow(REFUSED);
    const off = await svc.set(maker, onKey.key, T, false);
    expect(off.status).toBe("pending");
    expect(await stored(onKey.key)).toBeUndefined();
    // Dated ahead as well, and SQL cannot write a version as in force.
    const d = await svc.propose(maker, onKey.key, T, false, { reason: "Off" });
    expect((await svc.submit(maker, d.id)).status).toBe("pending");
    await expect(
      raw(
        `insert into config.setting_version
           (id, key, tier, scope_id, tenant_id, value, effective_from, status, created_by)
         values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', 'false'::jsonb, now() - interval '1 minute', 'SCHEDULED', 'usr_maker')`,
        [newId("stv"), onKey.key],
      ),
    ).rejects.toThrow(/no approved request/);
    await engine.decide(checker, (off as { requestId: string }).requestId, "approve");
    expect(await stored(onKey.key)).toBe(false);
    // Off already: writing it again, or removing it, is free; so is switching on.
    expect((await svc.set(maker, onKey.key, T, false)).status).toBe("applied");
    await put(onKey.key, false);
    expect((await svc.set(maker, onKey.key, T, null)).status).toBe("applied");
    await wipe(onKey.key);
    await put(onKey.key, true);
    await wipe(onKey.key);

    // Off by its default: free, until a wider scope that may apply switches it on.
    expect((await svc.set(maker, offKey.key, T, false)).status).toBe("applied");
    await svc.set(maker, offKey.key, T, null);
    await row(offKey.key, "PLAN", "pln_free", true);
    expect(await inheritedOn(offKey.key)).toBe(true);
    expect((await svc.set(maker, offKey.key, T, false)).status).toBe("pending");
    await expect(put(offKey.key, false)).rejects.toThrow(REFUSED);
    await wipe(offKey.key);
    await row(offKey.key, "PLATFORM", null, true);
    expect((await svc.set(maker, offKey.key, T, false)).status).toBe("pending");
    // Another tenant's row never counts, and a wider false over a default that is on is off.
    await wipe(onKey.key);
    await row(onKey.key, "PLATFORM", null, false);
    expect(await inheritedOn(onKey.key)).toBe(false);
    expect((await svc.set(maker, onKey.key, T, false)).status).toBe("applied");
    // Units nest: one unit that is on may be around another.
    await row(onKey.key, "UNIT", "unt_parent", true);
    expect([await inheritedOn(onKey.key), await inheritedOn(onKey.key, "UNIT")]).toEqual([
      false,
      true,
    ]);
    await wipe(onKey.key);
    await wipe(offKey.key);
    // Rules loaded before config/0011 do not say the default: it counts as off until loaded again.
    await db.admin.query("update config.setting_rule set default_on = null");
    expect(await inheritedOn(onKey.key)).toBe(false);
    await syncSettingGuard(db.admin, registry);
    expect(await inheritedOn(onKey.key)).toBe(true);
  });

  it("counts a version that is due but not activated yet as on (#347 (2))", async () => {
    await wipe(dueKey.key);
    const past = () => new Date(Date.now() - 1000).toISOString();
    const scheduled = async (key: string, tier: string, scope: string | null, value: unknown) =>
      db.admin.query(
        `insert into config.setting_version
           (id, key, tier, scope_id, tenant_id, value, effective_from, status, created_by)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, 'SCHEDULED', 'usr_maker')`,
        [
          newId("stv"),
          key,
          tier,
          scope,
          tier === "TENANT" ? "tnt_a" : null,
          JSON.stringify(value),
          past(),
        ],
      );
    await scheduled(dueKey.key, "TENANT", "tnt_a", true);
    expect((await svc.explain(maker, dueKey.key)).value).toBe(true);
    expect((await svc.set(maker, dueKey.key, T, false)).status).toBe("pending");
    await expect(put(dueKey.key, false)).rejects.toThrow(REFUSED);
    // Nor by taking the due version back, and a later false that needs a checker leaves it in force.
    for (const status of ["WITHDRAWN", "SUPERSEDED"])
      await expect(
        raw(
          "update config.setting_version set status = $2 where key = $1 and status = 'SCHEDULED'",
          [dueKey.key, status],
        ),
      ).rejects.toThrow(/under maker-checker/);
    await unguarded(() => scheduled(dueKey.key, "TENANT", "tnt_a", false));
    expect((await svc.explain(maker, dueKey.key)).value).toBe(true);
    await db.admin.query("delete from config.setting_version where key = $1", [dueKey.key]);
    // The same at a wider scope, and for a removal over which a due false would take over.
    await scheduled(dueKey.key, "PLATFORM", null, true);
    expect((await svc.set(maker, dueKey.key, T, false)).status).toBe("pending");
    await expect(put(dueKey.key, false)).rejects.toThrow(REFUSED);
    await db.admin.query("delete from config.setting_version where key = $1", [dueKey.key]);
    await wipe(dueOnKey.key);
    await svc.set(maker, dueOnKey.key, T, true);
    await unguarded(() => scheduled(dueOnKey.key, "PLATFORM", null, false));
    await expect(clear(dueOnKey.key)).rejects.toThrow(/no approved request/);
    expect((await svc.set(maker, dueOnKey.key, T, null)).status).toBe("pending");
    await db.admin.query("delete from config.setting_version where key = $1", [dueOnKey.key]);
    await wipe(dueOnKey.key);
  });

  it("counts the other roles a person can hold, and asks for a templated key itself", async () => {
    const role = (r: string) => ({ tier: "ROLE", scopeId: r }) as const;
    expect((await svc.set(maker, roleKey.key, role("ORG_VIEWER"), true)).status).toBe("applied");
    expect((await svc.set(maker, roleKey.key, role("ORG_MEMBER"), false)).status).toBe("pending");
    // Another role's removal is free only when nothing off can take over.
    await wipe(roleKey.key);
    expect((await svc.set(maker, roleKey.key, role("ORG_MEMBER"), false)).status).toBe("applied");
    await wipe(roleKey.key);

    const key = "eqr.desk.one.open";
    await db.admin.query(
      `insert into config.setting_version
         (id, key, tier, scope_id, tenant_id, value, effective_from, status, created_by)
       values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', 'false'::jsonb, now() - interval '1 second', 'SCHEDULED', 'usr_maker')`,
      [newId("stv"), key],
    );
    await db.admin.query(
      `insert into config.setting_value (id, key, tier, value, updated_by)
       values ($1, $2, 'PLATFORM', 'true'::jsonb, 'usr_p')`,
      [newId("set"), key],
    );
    // It was free while the setting was off; now it needs a checker, so it does not count.
    expect((await svc.explain(maker, key as never)).value).toBe(true);
    await db.admin.query("delete from config.setting_version where key = $1", [key]);
    await wipe(key);
  });

  it("refuses to create a tenant with a setting switched off that needs a checker", async () => {
    const platform = { ...platformContext(["PLT_SUPER_ADMIN"]), tenantId: "tnt_a" };
    const initial = (key: string, value: unknown) =>
      db.kernel.mutate(
        platform,
        async (tx: Tx) => {
          await svc.setInitial(tx, key, value);
        },
        { action: "test.initial" },
      );
    await expect(initial(onKey.key, false)).rejects.toMatchObject({ code: "IPB-UX-008" });
    await initial(freshKey.key, false);
    expect(await stored(freshKey.key)).toBe(false);
  });

  it("withdraws a scheduled version that no checker approved once the key needs one", async () => {
    await wipe(offKey.key);
    const d = await svc.propose(maker, offKey.key, T, false, {
      effectiveFrom: new Date(Date.now() + 3_600_000).toISOString(),
      reason: "Off in an hour",
    });
    expect((await svc.submit(maker, d.id)).status).toBe("scheduled");
    await svc.set(maker, offKey.key, T, true);
    ahead = 7_200_000;
    try {
      expect(await svc.activateDue(sweeper)).toEqual({ activated: [] });
    } finally {
      ahead = 0;
    }
    expect(await stored(offKey.key)).toBe(true);
    const v = await db.admin.query("select status from config.setting_version where id = $1", [
      d.id,
    ]);
    expect(v.rows[0].status).toBe("WITHDRAWN");
  });

  it("asks a checker for a tenant's own field only when it holds personal data (#353)", async () => {
    const key = "cst.custom_fields.matter";
    const field = { key: "branch_code", label: "Branch code", type: "text", pii_class: "none" };
    const other = { ...field, key: "floor_code", label: "Floor code" };
    const phone = { ...field, key: "contact", label: "Mobile no.", pii_class: "personal" };
    // The role's own statement: free for a plain field, refused for any other or for one with no class.
    await put(key, [field]);
    const { pii_class: _, ...unclassed } = field;
    for (const v of [
      [field, phone],
      [{ ...field, pii_class: "personal" }],
      [unclassed],
      ["x"],
      {},
      "x",
    ])
      await expect(put(key, v), JSON.stringify(v)).rejects.toThrow(REFUSED);
    await clear(key);
    // The service: applied alone, then with a checker.
    expect(await svc.set(maker, key, T, [field])).toMatchObject({ status: "applied" });
    await engine.decide(checker, await change(key, [field, phone]), "approve");
    expect(await stored(key)).toEqual([field, phone]);
    // Beside a personal field: the others stay free in any order, that field does not.
    expect(await svc.set(maker, key, T, [phone, other, field])).toMatchObject({
      status: "applied",
    });
    for (const v of [[other, field], [{ ...phone, label: "Contact" }, other, field], null]) {
      await expect(put(key, v)).rejects.toThrow(REFUSED);
      await expect(forgeVersion(key, v, null)).rejects.toThrow(REFUSED);
    }
    await expect(clear(key)).rejects.toThrow(REFUSED);
    expect(await stored(key)).toEqual([phone, other, field]);
    const retired = [{ ...phone, retired: true }, other, field];
    await engine.decide(checker, await change(key, retired), "approve");
    expect(await stored(key)).toEqual(retired);
    await wipe(key);
  });

  it("lets the application role read the rules and never write them", async () => {
    const n = await raw("select count(*)::int as n from config.setting_rule", []);
    expect((n[0] as { n: number }).n).toBeGreaterThan(300);
    await expect(
      raw("update config.setting_rule set rule = 'open' where key = $1", [governed.key]),
    ).rejects.toThrow(/permission denied/);
    await expect(raw("delete from config.setting_rule", [])).rejects.toThrow(/permission denied/);
    await expect(
      raw("alter table config.setting_value disable trigger setting_value_guard", []),
    ).rejects.toThrow(/must be owner|not allowed|refuse/i);
  });

  it("is loaded by a non-superuser migration identity through infrabyx-migrate", async () => {
    await db.admin.query("set role app_migrate");
    try {
      await syncSettingGuard(db.admin, new SettingsRegistry([open]));
      const s = await settingGuardStatus(db.admin, registry);
      expect(s).toMatchObject({ inSync: false, empty: false });
      expect(s.differing).toContain(governed.key);
    } finally {
      await db.admin.query("reset role");
    }
    const dir = mkdtempSync(join(tmpdir(), "ipb-guard-"));
    const file = join(dir, "settings.mjs");
    writeFileSync(
      file,
      `export const settingsRegistry = ${JSON.stringify([...defaultRegistry.all(), ...defs])};\n`,
    );
    const run = migrateCli("--settings", file);
    expect(run.stderr).toBe("");
    expect(run.stdout).toMatch(/settings guard: \d+ rules/);
    expect(await settingGuardStatus(db.admin, registry)).toMatchObject({ inSync: true });
    const wrong = migrateCli("--settings", file, "--settings-export", "nope");
    expect([wrong.status, wrong.stderr]).toEqual([
      1,
      expect.stringMatching(/exports no settings registry named nope/),
    ]);
  });
});
