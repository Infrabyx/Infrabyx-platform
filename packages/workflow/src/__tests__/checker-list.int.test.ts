// A tenant's list of checkers that names nobody who could approve (OWNER-QUESTIONS #359; R1-D-630):
// refused when it is saved; where one is stored, the approval is refused and the administrator told.
// The looser rule of the action is never used in its place. On the real engine and settings service.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PgSettingsStore, SettingsService } from "@infrabyx/config/settings";
import type { ApprovalGateway } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import type { ApprovalsEngine } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { createWorkflow } from "../setup.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let settings: SettingsService;
const as = (role: string, tenantId = "tnt_a") =>
  withTenant(tenantId, [role], { principal: { id: `usr_${role.toLowerCase()}` } });
const maker = as("ORG_MAKER");
const store = (key: string, list: string[], tenantId = "tnt_a") =>
  db.admin.query(
    `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, updated_by)
     values ($1, $2, 'TENANT', $3, $3, $4, 'usr_x')`,
    [newId("set"), key, tenantId, JSON.stringify(list)],
  );
const ask = (action: string) =>
  db.kernel.mutate(maker, (tx) => approvals.request(tx, { action, riskClass: "R2", payload: {} }));
const told = (action: string) =>
  db.admin
    .query<{ assignee_id: string; title: string }>(
      `select assignee_id, title from workflow.inbox_item
        where tenant_id = 'tnt_a' and record_ref = $1 and type = 'task' order by assignee_id`,
      [`mc.checker_roles.${action.replace(/\./g, "_")}`],
    )
    .then((r) => r.rows);

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A') on conflict do nothing",
  );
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
  ({ approvals } = createWorkflow({ kernel: db.kernel, audit: db.audit, product: "EQ", settings }));
  engine.gateway = approvals;
  approvals.register("ref.pay", { checkerRoles: ["ORG_CHECKER", "ORG_ADMIN"] });
  approvals.register("ref.old", { checkerRoles: ["ORG_CHECKER", "ORG_ADMIN"] });
  approvals.register("ref.levels", { checkerRoles: ["ORG_CHECKER", "ORG_ADMIN"] });
});
afterAll(async () => db?.end());

describe("a list of checkers that names nobody (#359)", () => {
  it("is refused when it is saved, and the possible roles are named", async () => {
    const owner = as("ORG_OWNER");
    const at = { tier: "TENANT", scopeId: "tnt_a" } as const;
    for (const list of [["ORG_OWNER"], ["ORG_MAKER", "FN:CRO"], []]) {
      const e = await settings.set(owner, "mc.checker_roles.ref_pay", at, list).then(
        () => null,
        (x: unknown) => x as { code: string; message: string; meta?: unknown },
      );
      expect(e).toMatchObject({ code: "IPB-UX-008" });
      expect(JSON.stringify([e?.message, e])).toMatch(/ORG_CHECKER, ORG_ADMIN/);
    }
    // An action nobody registered has the default roles.
    await expect(
      settings.set(owner, "mc.checker_roles.not_known", at, ["ORG_MAKER"]),
    ).rejects.toMatchObject({ code: "IPB-UX-008" });
    // One possible role is enough; the list may also only add a function.
    for (const list of [["ORG_ADMIN", "ORG_OWNER"], ["FN:CRO"]])
      await expect(
        settings.set(owner, "mc.checker_roles.ref_pay", at, list),
      ).resolves.toMatchObject({ status: "pending" });
  });

  it("where one is stored: nobody approves, and the administrator and the owner are told once", async () => {
    const before = await ask("ref.old");
    await store("mc.checker_roles.ref_old", ["ORG_OWNER"]);
    const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    for (const role of ["ORG_CHECKER", "ORG_ADMIN", "ORG_OWNER"])
      for (const d of ["approve", "reject"] as const)
        await expect(approvals.decide(as(role), before.id, d)).rejects.toMatchObject({
          code: "IPB-UX-011",
          meta: {
            reason: "checker_list",
            action: "ref.old",
            possible: ["ORG_CHECKER", "ORG_ADMIN"],
          },
        });
    // Told already is no error; a message that writes no entry is one.
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
    expect((await approvals.get(maker, before.id)).state).toBe("pending");
    const items = await told("ref.old");
    expect(items.map((i) => i.assignee_id)).toEqual(["ORG_ADMIN", "ORG_OWNER"]);
    expect(items[0]!.title).toMatch(/Nobody may approve ref\.old.*ORG_CHECKER, ORG_ADMIN/);
    const ledger = await db.admin.query(
      `select 1 from audit.ledger where tenant_id = 'tnt_a' and action = 'approvals.checker_list.refused'`,
    );
    expect(ledger.rowCount).toBe(6);
    // Lists of what a person may check leave it out, and go on for everything else.
    const other = await ask("ref.pay");
    const { items: mine } = await approvals.listCheckable(as("ORG_CHECKER"));
    expect(mine.map((r) => r.id)).toContain(other.id);
    expect(mine.map((r) => r.id)).not.toContain(before.id);
    // A new request may be made; it waits for the list to be corrected.
    const after = await ask("ref.old");
    await db.admin.query(
      `update config.setting_value set value = '["ORG_ADMIN"]' where key = 'mc.checker_roles.ref_old'`,
    );
    await expect(approvals.decide(as("ORG_CHECKER"), after.id, "approve")).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    await approvals.decide(as("ORG_ADMIN"), before.id, "approve");
    await approvals.decide(as("ORG_ADMIN"), after.id, "approve");
  });

  it("levels are no way around it", async () => {
    await store("mc.checker_roles.ref_levels", ["ORG_OWNER"]);
    const { id } = await db.kernel.mutate(maker, (tx) =>
      approvals.request(tx, {
        action: "ref.levels",
        riskClass: "R2",
        payload: {},
        levels: [{ checkerRoles: ["ORG_CHECKER"] }, { checkerRoles: ["ORG_ADMIN"] }],
      }),
    );
    expect(await told("ref.levels")).toHaveLength(2); // told when it is asked for, too
    await expect(approvals.decide(as("ORG_CHECKER"), id, "approve")).rejects.toMatchObject({
      meta: { reason: "checker_list" },
    });
  });
});
