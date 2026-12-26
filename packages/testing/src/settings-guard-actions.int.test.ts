// @IPB-07-AT (settings) the settings guard and a product's own approval action (config/0015; Finbyx
// PR-FBX-1011, R1-D-648), with the real approvals engine: an approved request of an action the
// registry names for the key carries its value, and every other request is refused as before.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PgSettingsStore,
  SETTING_CHANGE_ACTION,
  SettingsRegistry,
  SettingsService,
  settingGuardStatus,
  syncSettingGuard,
  type SettingChangePayload,
  type SettingDef,
} from "@infrabyx/config/settings";
import type { Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const LOOSEN = "com.policy.loosen";
const OTHER = "com.policy.other";
const cap: SettingDef = {
  key: "fbx.contact.cap",
  tier: "TENANT",
  type: "int",
  default: 1,
  locked: false,
  userOverride: false,
  change: ["ORG_ADMIN"],
  mc: "R2",
  approvalActions: [LOOSEN],
  source: "PR-FBX-1011 fixture",
};
const { approvalActions: _named, ...unnamed } = cap;
const plain: SettingDef = { ...unnamed, key: "fbx.contact.plain" };
const desk: SettingDef = {
  ...cap,
  key: "fbx.desk.{id}.cap",
  pattern: "^fbx\\.desk\\.([a-z0-9_-]+)\\.cap$",
};
/** An exact key that the pattern matches too: its own rule decides, and it names nothing. */
const shadow: SettingDef = { ...plain, key: "fbx.desk.main.cap" };
const sw: SettingDef = {
  ...cap,
  key: "fbx.contact.barred",
  type: "bool",
  default: true,
  mc: false,
  mcDeactivate: "R2",
};
const registry = new SettingsRegistry([cap, plain, desk, shadow, sw]);

const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } });
const checker = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } });
const second = withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_second" } });
const REFUSED = /under maker-checker; no approved request/;

let db: TestDatabase;
let engine: ApprovalsEngine;
let svc: SettingsService;
/** What the product's executor writes, when it is not what the checkers approved. */
let swap: Partial<SettingChangePayload> | undefined;
let from: Date | undefined;

const ask = async (action: string, payload: Record<string, unknown>): Promise<string> =>
  db.kernel.mutate(
    maker,
    async (tx) =>
      (
        await engine.request(tx, {
          action,
          riskClass: "R2",
          payload,
          payloadDataClass: "INTERNAL",
          summary: "A wider cap under the Board's policy",
        })
      ).id,
    { action: `${action}.request` },
  );
const change = (key: string, value: unknown, more: Record<string, unknown> = {}) => ({
  key,
  tier: "TENANT",
  scopeId: "tnt_a",
  value,
  boardPolicyRef: "Board policy 4.2",
  ...more,
});
const stored = async (key: string) =>
  (
    await db.admin.query<{ value: unknown }>(
      "select value from config.setting_value where key = $1",
      [key],
    )
  ).rows[0]?.value;
/** The application role's own version row, ledgered so that only the guard can refuse it. */
const forge = (key: string, value: unknown, request: string) =>
  db.kernel.mutate(
    maker,
    async (tx: Tx) => {
      await db.audit.record(tx, { action: "test.raw", resourceType: "test", resourceId: "raw" });
      await tx.query(
        "update config.setting_version set status = 'SUPERSEDED', superseded_at = now() where key = $1 and status = 'ACTIVE'",
        [key],
      );
      await tx.query(
        `insert into config.setting_version
           (id, key, tier, scope_id, tenant_id, value, effective_from, status, mc_request_id, created_by, activated_at)
         values ($1, $2, 'TENANT', 'tnt_a', 'tnt_a', $3::jsonb, now(), 'ACTIVE', $4, 'usr_maker', now())`,
        [newId("stv"), key, JSON.stringify(value), request],
      );
    },
    { action: "test.raw" },
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'), ('tnt_a', 'FBX', 'A')",
  );
  engine = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    outbox: new PgOutbox(),
    product: "FBX",
  });
  svc = new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    approvals: engine,
    product: "FBX",
    registry,
  });
  engine.register(SETTING_CHANGE_ACTION, {
    checkerRoles: ["ORG_CHECKER"],
    execute: async (tx, payload, request) => {
      await svc.applyApproved(tx, payload as unknown as SettingChangePayload, request.id);
    },
  });
  for (const action of [LOOSEN, OTHER])
    engine.register(action, {
      checkerRoles: ["ORG_CHECKER"],
      execute: async (tx, payload, request) => {
        const p = payload as unknown as SettingChangePayload;
        const c = { key: p.key, tier: p.tier, scopeId: p.scopeId, value: p.value, ...swap };
        if (from) {
          const { key, tier, scopeId, value } = c;
          await svc.scheduleApproved(
            tx,
            { key, tier, scopeId, value, effectiveFrom: from },
            request.id,
          );
        } else await svc.applyApproved(tx, c, request.id);
      },
    });
  await syncSettingGuard(db.admin, registry);
});
afterAll(async () => db?.end());

describe("a product's own approval of a governed setting (PR-FBX-1011)", () => {
  it("loads the named actions with the rules and reports a difference", async () => {
    const rows = await db.admin.query(
      "select key, actions from config.setting_rule where cardinality(actions) > 0 order by key",
    );
    expect(rows.rows).toHaveLength(3);
    expect(rows.rows).toEqual(
      expect.arrayContaining(
        [desk.pattern, sw.key, cap.key].map((key) => ({ key, actions: [LOOSEN] })),
      ),
    );
    expect((await settingGuardStatus(db.admin, registry)).inSync).toBe(true);
    const more = new SettingsRegistry([
      { ...cap, approvalActions: [LOOSEN, OTHER] },
      plain,
      desk,
      shadow,
      sw,
    ]);
    expect(await settingGuardStatus(db.admin, more)).toMatchObject({
      inSync: false,
      differing: [cap.key],
    });
  });

  it("takes the approved value of a named action, also for a templated and a switch-off key", async () => {
    for (const [key, value] of [
      [cap.key, 5],
      ["fbx.desk.a1.cap", 6],
      [sw.key, false],
    ] as const) {
      const id = await ask(LOOSEN, change(key, value));
      expect(await stored(key)).toBeUndefined();
      await engine.decide(checker, id, "approve");
      expect(await stored(key)).toBe(value);
      // Used: it does not carry a second version. (Off already is free for a switch-off key.)
      if (key !== sw.key) await expect(forge(key, value, id)).rejects.toThrow(REFUSED);
    }
    // The platform's own way stays.
    const r = await svc.set(maker, cap.key, { tier: "TENANT", scopeId: "tnt_a" }, 4);
    await engine.decide(checker, (r as { requestId: string }).requestId, "approve");
    expect(await stored(cap.key)).toBe(4);
  });

  it("refuses an action the registry does not name for the key", async () => {
    for (const [action, key] of [
      [OTHER, cap.key],
      [LOOSEN, plain.key],
      [LOOSEN, shadow.key],
    ] as const) {
      const id = await ask(action, change(key, 9));
      // The service says so for a key that names actions; the database for every key.
      await expect(engine.decide(checker, id, "approve")).rejects.toThrow(
        action === OTHER ? /not one that the key names/ : REFUSED,
      );
    }
    expect(await stored(cap.key)).toBe(4);
    expect(await stored(plain.key)).toBeUndefined();
  });

  it("refuses another value, key or scope than the checkers approved, and a payload without them", async () => {
    for (const other of [{ value: 99 }, { key: "fbx.desk.b2.cap" }]) {
      swap = other;
      const id = await ask(LOOSEN, change(cap.key, 9));
      await expect(engine.decide(checker, id, "approve")).rejects.toThrow(REFUSED);
    }
    swap = { tier: "TENANT", scopeId: "tnt_a", value: null };
    for (const missing of ["tier", "scopeId", "value"]) {
      const { [missing]: _, ...p } = change(cap.key, 9) as Record<string, unknown>;
      const id = await ask(LOOSEN, p);
      await expect(engine.decide(checker, id, "approve")).rejects.toThrow(REFUSED);
    }
    swap = undefined;
    expect(await stored(cap.key)).toBe(4);
  });

  it("refuses a request that is pending, rejected or sealed", async () => {
    const pending = await ask(LOOSEN, change(cap.key, 9));
    await expect(forge(cap.key, 9, pending)).rejects.toThrow(REFUSED);
    await engine.decide(second, pending, "reject");
    await expect(forge(cap.key, 9, pending)).rejects.toThrow(REFUSED);

    const ok = await ask(LOOSEN, change(cap.key, 9));
    await engine.decide(checker, ok, "approve");
    const allowed = async () =>
      (
        await db.admin.query<{ ok: boolean }>(
          "select config.setting_request_approved($1, v.id, v.key, v.tier, v.scope_id, v.value) as ok from config.setting_version v where v.mc_request_id = $1",
          [ok],
        )
      ).rows[0]?.ok;
    expect(await allowed()).toBe(true);
    const guard = (what: string) =>
      db.admin.query(
        `alter table tenancy.approval_request ${what} trigger approval_request_content_guard`,
      );
    await guard("disable");
    await db.admin.query(
      "update tenancy.approval_request set payload = null, payload_enc = '\\x00', payload_key_id = 'k' where id = $1",
      [ok],
    );
    await guard("enable");
    expect(await allowed()).toBe(false);
  });

  it("schedules a dated value under the named action", async () => {
    from = new Date(Date.now() + 3_600_000);
    const id = await ask(LOOSEN, change(cap.key, 12));
    await engine.decide(checker, id, "approve");
    const v = await db.admin.query<{ status: string }>(
      "select status from config.setting_version where mc_request_id = $1",
      [id],
    );
    expect(v.rows).toEqual([{ status: "SCHEDULED" }]);
    const no = await ask(LOOSEN, change(plain.key, 12));
    await expect(engine.decide(checker, no, "approve")).rejects.toMatchObject({
      code: "IPB-UX-014",
    });
    from = undefined;
  });

  it("asks for the named action also while the guard's rules are not loaded, and for a value", async () => {
    const before = await stored(cap.key);
    await db.admin.query("delete from config.setting_rule");
    try {
      const id = await ask(OTHER, change(cap.key, 21));
      for (const at of [undefined, new Date(Date.now() + 3_600_000)]) {
        from = at;
        await expect(engine.decide(checker, id, "approve")).rejects.toMatchObject({
          code: "IPB-UX-014",
        });
      }
      from = undefined;
      const { value: _, ...p } = change(cap.key, 21) as Record<string, unknown>;
      const empty = await ask(LOOSEN, p);
      await expect(engine.decide(checker, empty, "approve")).rejects.toThrow(/name the value/);
      expect(await stored(cap.key)).toBe(before);
    } finally {
      from = undefined;
      await syncSettingGuard(db.admin, registry);
    }
  });

  it("goes back to the platform's action alone when the registry names none", async () => {
    await db.admin.query("update config.setting_rule set actions = '{}'");
    const id = await ask(LOOSEN, change(cap.key, 20));
    await expect(engine.decide(checker, id, "approve")).rejects.toThrow(REFUSED);
    await syncSettingGuard(db.admin, registry);
    await engine.decide(checker, id, "approve");
    expect(await stored(cap.key)).toBe(20);
  });
});
