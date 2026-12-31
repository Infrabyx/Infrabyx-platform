import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FLAG_RELEASE_ACTION,
  FlagAdmin,
  FlagService,
  MemoryFlagProvider,
  PgFlagProvider,
  PgSnapshotStore,
} from "@infrabyx/config/flags";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import { main as seedCli } from "@infrabyx/seed/cli";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { agentContext, platformContext, withTenant } from "./context.js";
import {
  describeAuditChain,
  describeLockedActions,
  describeMakerChecker,
  describeSeedRefusal,
  describeTenantIsolation,
} from "./nn.js";
import { startPostgres, type TestDatabase } from "./postgres.js";
import { scanDatabaseForAadhaar } from "./aadhaar-scan/index.js";
import { newId } from "@infrabyx/crypto";

let db: TestDatabase;
let engine: ApprovalsEngine;
const outbox = new PgOutbox();
const settings = () =>
  new SettingsService({
    store: new PgSettingsStore(),
    kernel: db.kernel,
    audit: db.audit,
    outbox,
    product: "LD",
  });

beforeAll(async () => {
  // Every NN suite below writes this database; before it is dropped, no text column of any table
  // may hold what reads as an Aadhaar number or VID (PR-UDF-042, R1-D-195).
  db = await startPostgres({
    beforeDrop: async (admin) => expect(await scanDatabaseForAadhaar(admin)).toEqual([]),
  });
  engine = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, outbox, product: "LD" });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'), ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
});
afterAll(async () => db?.end());

describeTenantIsolation({
  db: () => db,
  table: "tenancy.legal_entity",
  tenantA: "tnt_a",
  tenantB: "tnt_b",
  async insert(tx) {
    const id = newId("ent");
    await tx.query(
      "insert into tenancy.legal_entity (id, tenant_id, name) values ($1, $2, 'NN-01 Ltd')",
      [id, tx.ctx.tenantId],
    );
    await db.audit.record(tx, {
      action: "tenancy.entity.create",
      resourceType: "legal_entity",
      resourceId: id,
    });
    return id;
  },
  select: async (tx, id) =>
    (await tx.query("select id from tenancy.legal_entity where id = $1", [id])).rows,
});

describeTenantIsolation({
  db: () => db,
  table: "config.setting_value",
  tenantA: "tnt_a",
  tenantB: "tnt_b",
  async insert(tx) {
    const svc = settings();
    await svc.applyApproved(
      tx,
      {
        key: "trust.auth.session_idle_minutes",
        tier: "TENANT",
        scopeId: tx.ctx.tenantId,
        value: 20,
      },
      "apr_nn01",
    );
    return (
      await tx.query<{ id: string }>("select id from config.setting_value where tenant_id = $1", [
        tx.ctx.tenantId,
      ])
    ).rows[0]?.id as string;
  },
  select: async (tx, id) =>
    (await tx.query("select id from config.setting_value where id = $1", [id])).rows,
});

describeAuditChain({
  db: () => db,
  tenantId: "tnt_a",
  ctx: withTenant("tnt_a", ["ORG_ADMIN"]),
  mutate: (ctx) =>
    settings().set(
      ctx,
      "trust.auth.session_absolute_hours",
      { tier: "TENANT", scopeId: "tnt_a" },
      10,
    ),
});

describeMakerChecker({
  db: () => db,
  engine: () => engine,
  request: {
    action: "access.ip_allowlist.change",
    riskClass: "R4",
    payload: { cidrs: ["203.0.113.0/24"] },
  },
  maker: withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker" } }),
  checker: withTenant("tnt_a", ["ORG_CHECKER"], { principal: { id: "usr_checker" } }),
  agent: agentContext("tnt_a", ["AGT_VIDHI", "ORG_CHECKER"]),
});

describeLockedActions({
  db: () => db,
  actions: [
    "approvals.request.approve",
    "documents.document.sign",
    "loans.loan.disburse",
    "cases.case.delete",
    "access.role.grant",
  ],
  agent: agentContext("tnt_a"),
});

describeSeedRefusal({
  entrypoint: (env) =>
    seedCli(["--profile", "demo"], { ...env, SEED_ENABLED: "true", APP_PRODUCT: "LD" }),
});

describe("config on PostgreSQL", () => {
  it("settings: TENANT rows follow RLS; PLATFORM rows need a platform context", async () => {
    const svc = settings();
    await svc.set(
      withTenant("tnt_b", ["ORG_ADMIN"]),
      "trust.auth.session_idle_minutes",
      { tier: "TENANT", scopeId: "tnt_b" },
      25,
    );
    expect(await svc.get(withTenant("tnt_b"), "trust.auth.session_idle_minutes")).toBe(25);
    expect(await svc.get(withTenant("tnt_a"), "trust.auth.session_idle_minutes")).not.toBe(25);
    const raw = await db.admin.query("select type from config.outbox where tenant_id = 'tnt_b'");
    expect(raw.rows.map((r) => r.type)).toContain("in.ld.settings.SettingChanged.v1");
    expect(
      await db.kernel
        .mutate(withTenant("tnt_a"), async (tx) => {
          await db.audit.record(tx, { action: "t.t.t", resourceType: "t", resourceId: "t" });
          await new PgSettingsStore().write(tx, {
            key: "ux.undo.window_s",
            tier: "PLATFORM",
            scopeId: null,
            tenantId: null,
            value: 20,
            actorId: "usr_x",
          });
        })
        .then(
          () => null,
          (e: Error) => e.message,
        ),
    ).toMatch(/row-level security/);
    const withApprovals = new SettingsService({
      store: new PgSettingsStore(),
      kernel: db.kernel,
      audit: db.audit,
      outbox,
      approvals: engine,
      product: "LD",
    });
    expect(
      await withApprovals.set(
        platformContext(["PLT_RELEASE_MANAGER"]),
        "ux.undo.window_s",
        { tier: "PLATFORM", scopeId: null },
        12,
      ),
    ).toMatchObject({ status: "pending" });
  });
  it("flags: kill switch written through the kernel with the ledger; safe state when the provider fails", async () => {
    const provider = new PgFlagProvider(db.pool);
    const admin = new FlagAdmin({
      kernel: db.kernel,
      audit: db.audit,
      outbox,
      writer: provider,
      product: "LD",
    });
    await admin.set(platformContext(["PLT_SECURITY_OFFICER"]), "kill.webhooks", true);
    expect(await provider.getBooleanValue("kill.webhooks", false)).toBe(true);
    const snapshots = new PgSnapshotStore(db.pool);
    const svc = new FlagService({ provider, snapshots });
    await svc.refreshSnapshot();
    expect((await snapshots.load())?.values["kill.webhooks"]).toBe(true);
    const broken = new PgFlagProvider({ query: async () => Promise.reject(new Error("down")) });
    const stale = new FlagService({
      provider: broken,
      snapshots,
      now: () => Date.now() + 25 * 3_600_000,
    });
    expect(await stale.evaluate("kill.payments")).toMatchObject({
      value: true,
      source: "safe-state",
    });
  });
});

describe("two people release kill.payouts (R1-D-803)", () => {
  const [ONE, TWO] = [newId("usr"), newId("usr")];
  const officer = (id: string) => platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", id);
  const provider = () => new PgFlagProvider(db.pool);
  const on = () => provider().getBooleanValue("kill.payouts", false);
  const approvals = () =>
    new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, outbox, product: "LD" });
  const make = (gateway: ApprovalsEngine) =>
    new FlagAdmin({
      kernel: db.kernel,
      audit: db.audit,
      outbox,
      writer: provider(),
      product: "LD",
      approvals: gateway,
    });
  /** As in the guide. */
  const register = (gateway: ApprovalsEngine, admin: FlagAdmin) =>
    gateway.register(FLAG_RELEASE_ACTION, {
      checkerRoles: ["PLT_SECURITY_OFFICER", "PLT_RELEASE_MANAGER"],
      peopleOnly: true,
      autoExecute: true,
      execute: (tx, payload) => admin.applyApproved(tx, payload as { key: string; value: boolean }),
    });
  const ask = async (admin: FlagAdmin, who: string) => {
    const r = await admin.set(officer(who), "kill.payouts", false);
    if (r.status !== "pending") throw new Error("released by one person");
    return r.requestId;
  };
  /** SQL that goes round `FlagAdmin`. */
  const raw = (sql: string) =>
    db.kernel
      .mutate(
        officer(ONE),
        async (tx) => {
          await tx.query(sql);
          await db.audit.record(tx, { action: "t.t.t", resourceType: "t", resourceId: "t" });
        },
        { action: "t.t.t" },
      )
      .then(
        () => null,
        (e: Error) => e.message,
      );

  it("one turns it on, another approves the release, and an approval counts once", async () => {
    const gateway = approvals();
    const admin = make(gateway);
    register(gateway, admin);
    expect(await admin.set(officer(ONE), "kill.payouts", true)).toEqual({ status: "applied" });
    const off = "update config.flag_value set value = 'false' where flag_key = 'kill.payouts'";
    expect(await raw(off)).toMatch(/two people release/);
    expect(await raw(off.replace("'false'", `'"no"'`))).toMatch(/two people release/);
    expect(
      await raw("update config.flag_value set flag_key = 'kill.x' where flag_key = 'kill.payouts'"),
    ).toMatch(/keeps its key/);
    const asked = await admin.set(officer(ONE), "kill.payouts", false);
    if (asked.status !== "pending") throw new Error("released by one person");
    expect(await raw(off)).toMatch(/two people release/);
    await expect(gateway.decide(officer(ONE), asked.requestId, "approve")).rejects.toMatchObject({
      code: expect.stringMatching(/^IPB-SEC/) as string,
    });
    expect(await on()).toBe(true);
    await gateway.decide(officer(TWO), asked.requestId, "approve");
    expect(await on()).toBe(false);
    // Turned on again, the earlier approval releases nothing.
    await admin.set(officer(TWO), "kill.payouts", true);
    expect(await raw(off)).toMatch(/two people release/);
    expect(
      await raw(
        "update config.flag_value set updated_at = 'epoch' where flag_key = 'kill.payouts'",
      ),
    ).toBeNull();
    expect(await raw(off)).toMatch(/two people release/);
    expect(await on()).toBe(true);
  });

  it("a request made before a stop does not end it", async () => {
    const gateway = approvals();
    const admin = make(gateway);
    register(gateway, admin);
    await admin.set(officer(ONE), "kill.payouts", true);
    const [first, left] = [await ask(admin, ONE), await ask(admin, ONE)];
    await gateway.decide(officer(TWO), first, "approve");
    expect(await on()).toBe(false);
    const whileOff = await ask(admin, ONE);
    await admin.set(officer(TWO), "kill.payouts", true);
    for (const old of [left, whileOff]) {
      await gateway.decide(officer(TWO), old, "approve").catch(() => undefined);
      expect(await on()).toBe(true);
    }
    // A new request does.
    await gateway.decide(officer(TWO), await ask(admin, ONE), "approve");
    expect(await on()).toBe(false);
  });

  it("an approval for another flag, another value or a rejected one releases nothing", async () => {
    const gateway = approvals();
    const admin = make(gateway);
    gateway.register(FLAG_RELEASE_ACTION, { checkerRoles: ["PLT_SECURITY_OFFICER"] });
    await admin.set(officer(ONE), "kill.payouts", true);
    const off = "update config.flag_value set value = 'false' where flag_key = 'kill.payouts'";
    for (const [payload, how] of [
      [{ key: "kill.payments", value: false }, "approve"],
      [{ key: "kill.payouts", value: true }, "approve"],
      [{ key: "kill.payouts", value: false }, "reject"],
    ] as const) {
      const { id } = await db.kernel.mutate(
        officer(ONE),
        (tx) => gateway.request(tx, { action: FLAG_RELEASE_ACTION, riskClass: "R3", payload }),
        { action: "t.t.t" },
      );
      await gateway.decide(officer(TWO), id, how, "a reason for it");
      expect(await raw(off)).toMatch(/two people release/);
    }
    expect(await raw("delete from config.flag_value where flag_key = 'kill.payouts'")).toMatch(
      /permission denied/,
    );
    expect(await on()).toBe(true);
  });

  it("holds when the flag is kept elsewhere, as with Unleash", async () => {
    const gateway = approvals();
    const elsewhere = new MemoryFlagProvider();
    const admin = new FlagAdmin({
      kernel: db.kernel,
      audit: db.audit,
      writer: elsewhere,
      product: "LD",
      approvals: gateway,
    });
    register(gateway, admin);
    const stopped = () => elsewhere.getBooleanValue("kill.payouts", false);
    await admin.set(officer(ONE), "kill.payouts", true);
    const old = await ask(admin, ONE);
    await admin.set(officer(TWO), "kill.payouts", true);
    await gateway.decide(officer(TWO), old, "approve").catch(() => undefined);
    expect(await stopped()).toBe(true);
    await gateway.decide(officer(TWO), await ask(admin, ONE), "approve");
    expect(await stopped()).toBe(false);
    expect(await on()).toBe(false);
  });
});

describe("rls-lint over every platform schema", () => {
  it("is clean", async () => {
    expect(
      await lintRls(db.admin, { schemas: ["tenancy", "audit", "config", "seed", "meta"] }),
    ).toEqual([]);
  });
});
