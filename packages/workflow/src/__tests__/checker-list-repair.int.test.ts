// Two people of the platform remove a tenant's list of checkers for settings that blocks its own
// repair (OWNER-QUESTIONS #360; R1-D-660): only the removal, only while nobody can approve with it.
// On the real engine and settings service, with the database's settings guard loaded.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defaultRegistry, PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import { syncSettingGuard } from "@infrabyx/config";
import type { ApprovalGateway, KernelContext } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import type { ApprovalsEngine } from "@infrabyx/tenancy";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { CHECKER_LIST_REMOVE_ACTION, CheckerListRepair } from "../checker-list-repair.js";
import { createWorkflow } from "../setup.js";

const KEY = "mc.checker_roles.settings_setting_change";
const T = "tnt_a";
let db: TestDatabase;
let approvals: ApprovalsEngine;
let settings: SettingsService;
let repair: CheckerListRepair;
const told: string[] = [];
const admin = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_one");
const officer = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_two");
const owner = withTenant(T, ["ORG_OWNER"], { principal: { id: "usr_owner" } });
/** As it may have been stored before R1-D-630: past the service and past the guard. */
const store = (value: unknown) =>
  db.admin.query("begin").then(async () => {
    await db.admin.query("set local session_replication_role = replica");
    await db.admin.query("delete from config.setting_value where key = $1", [KEY]);
    await db.admin.query(
      `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
       values ($1, $2, 'TENANT', $3, $3, $4, 'usr_x')`,
      [newId("set"), KEY, T, JSON.stringify(value)],
    );
    await db.admin.query("commit");
  });
const stored = async () =>
  (
    await db.admin.query<{ value: unknown }>(
      "select value from config.setting_value where key = $1",
      [KEY],
    )
  ).rows[0]?.value ?? null;
const ask = (c: KernelContext = admin) =>
  repair.request(c, { tenantId: T, reference: "ticket 4711, letter of 26 Dec" });
const decide = (
  requestId: string,
  c: KernelContext = officer,
  d: "approve" | "reject" = "approve",
) => repair.decide(c, { tenantId: T, requestId }, d);
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string; name: string }) => e.code ?? e.name,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_platform', 'PLATFORM', 'P') on conflict do nothing",
  );
  await db.admin.query(
    `insert into tenancy."user" (id, idp_subject) values ('usr_01JB0000000000000000000001', 'sub_both')`,
  );
  await syncSettingGuard(db.admin, defaultRegistry);
  const engine: { gateway?: ApprovalsEngine } = {};
  const gateway: ApprovalGateway = {
    request: (tx, i) => engine.gateway!.request(tx, i),
    checkerListProblem: (segment, list) => engine.gateway!.checkerListProblem(segment, list),
  };
  settings = new SettingsService({
    kernel: db.kernel,
    audit: db.audit,
    store: new PgSettingsStore(),
    approvals: gateway,
    product: "EQ",
  });
  const wf = createWorkflow({ kernel: db.kernel, audit: db.audit, product: "EQ", settings });
  approvals = wf.approvals;
  engine.gateway = approvals;
  approvals.register("settings.setting.change", { checkerRoles: ["ORG_ADMIN", "ORG_OWNER"] });
  repair = new CheckerListRepair({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    settings,
    inbox: wf.inbox,
    deepLink: "/settings/approvals",
    onRemoved: async (tx, r) => void told.push(`${tx.ctx.tenantId} ${r.reference}`),
  });
});
afterAll(async () => db?.end());
beforeEach(async () => {
  told.length = 0;
  await store(["ORG_MAKER"]);
});

describe("a list of checkers that blocks its own repair (#360)", () => {
  it("two people of the platform remove it, the owners are told, and settings can be approved again", async () => {
    const change = await settings.set(
      owner,
      "mc.checker_roles.ref_pay",
      { tier: "TENANT", scopeId: T },
      ["ORG_ADMIN"],
    );
    const id = (change as { requestId: string }).requestId;
    const other = withTenant(T, ["ORG_ADMIN"], { principal: { id: "usr_admin" } });
    expect(await code(approvals.decide(other, id, "approve"))).toBe("IPB-UX-011");

    expect(await repair.problem(officer, T)).toMatchObject({ action: "settings.setting.change" });
    const { requestId } = await ask();
    expect(await stored()).toEqual(["ORG_MAKER"]);
    expect(await decide(requestId)).toEqual({ removed: true });
    expect(await stored()).toBeNull();
    expect(told).toEqual([`${T} ticket 4711, letter of 26 Dec`]);
    const task = await db.admin.query(
      "select assignee_id, title from workflow.inbox_item where record_ref = $1 and type = 'task'",
      [requestId],
    );
    expect(task.rows).toMatchObject([{ assignee_id: "ORG_OWNER" }]);
    // The organisation sees who did what.
    const ledger = await db.admin.query<{ action: string; actor_id: string }>(
      `select action, actor_id from audit.ledger where tenant_id = $1
          and action in ('settings.checker_list.remove_request', 'settings.setting.change') and actor_id in ('usr_one', 'usr_two')`,
      [T],
    );
    expect(ledger.rows).toEqual(
      expect.arrayContaining([
        { action: "settings.checker_list.remove_request", actor_id: "usr_one" },
        { action: "settings.setting.change", actor_id: "usr_two" },
      ]),
    );
    expect(await repair.problem(admin, T)).toBeNull();
    expect((await approvals.decide(other, id, "approve")).state).toMatch(/approved|executed/);
  });

  it("a value that is no list, and an empty one, count as unusable; a usable one does not", async () => {
    for (const bad of [[], "ORG_ADMIN", { a: 1 }]) {
      await store(bad);
      expect(await decide((await ask()).requestId)).toEqual({ removed: true });
    }
    await store(["ORG_OWNER"]);
    expect(await repair.problem(admin, T)).toBeNull();
    expect(await code(ask())).toBe("ConflictError");
  });

  it("is refused once the list can be used again, and the list stays", async () => {
    const { requestId } = await ask();
    await store(["ORG_OWNER"]);
    expect(await code(decide(requestId))).toBe("ConflictError");
    expect(await stored()).toEqual(["ORG_OWNER"]);
  });

  it("needs two different people with their own roles, in person, from the platform", async () => {
    const both = ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"];
    const mine = platformContext(both, "tnt_platform", "usr_one");
    const { requestId } = await ask(mine);
    expect(await code(decide(requestId, mine))).toBe("IPB-SEC-007");
    // One person under the user's id and under the subject of the sign-in.
    const second = await ask(platformContext(both, "tnt_platform", "sub_both"));
    expect(
      await code(
        decide(
          second.requestId,
          platformContext(both, "tnt_platform", "usr_01JB0000000000000000000001"),
        ),
      ),
    ).toBe("IPB-SEC-007");
    for (const c of [
      officer,
      owner,
      withTenant(T, ["PLT_SUPER_ADMIN"], { principal: { id: "usr_o" } }),
      { ...admin, breakGlassGrantId: "bgg_1" },
      { ...admin, principal: { ...admin.principal, type: "service" as const } },
    ])
      expect(await code(ask(c as KernelContext))).toBe("IPB-SEC-005");
    for (const c of [admin, owner]) expect(await code(decide(requestId, c))).toBe("IPB-SEC-005");
    // Nobody of the organisation approves it, whatever the role; an owner may cancel it.
    for (const role of ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"])
      expect(
        await code(
          approvals.decide(
            withTenant(T, [role], { principal: { id: "usr_q" } }),
            requestId,
            "approve",
          ),
        ),
      ).not.toBe("ok");
    expect((await approvals.cancel(owner, requestId, "we settle it ourselves")).state).toBe(
      "cancelled",
    );
    expect(await stored()).toEqual(["ORG_MAKER"]);
  });

  it("a request of this action that asks for anything else changes nothing", async () => {
    const at: KernelContext = { tenantId: T, scope: "platform", principal: admin.principal };
    for (const over of [
      { value: ["ORG_OWNER"] },
      { key: "mc.checker_roles.ref_pay" },
      { scopeId: "tnt_b" },
    ]) {
      const { id } = await db.kernel.mutate(at, (tx) =>
        approvals.request(tx, {
          action: CHECKER_LIST_REMOVE_ACTION,
          riskClass: "R3",
          payload: { key: KEY, tier: "TENANT", scopeId: T, value: null, ...over },
          payloadDataClass: "INTERNAL",
        }),
      );
      expect(await code(decide(id))).toBe("ConflictError");
    }
    expect(await stored()).toEqual(["ORG_MAKER"]);
  });

  it("nor does break-glass or an elevation approve it through the engine itself", async () => {
    const { requestId } = await ask();
    const at: KernelContext = { tenantId: T, scope: "platform", principal: officer.principal };
    for (const over of [{ breakGlassGrantId: "bgg_1" }, { elevationGrantId: "elv_1" }])
      expect(await code(approvals.decide({ ...at, ...over }, requestId, "approve"))).not.toBe("ok");
    expect(await stored()).toEqual(["ORG_MAKER"]);
  });

  it("a rejection leaves the list", async () => {
    const { requestId } = await ask();
    expect(await decide(requestId, officer, "reject")).toEqual({ removed: false });
    expect(await stored()).toEqual(["ORG_MAKER"]);
  });
});
