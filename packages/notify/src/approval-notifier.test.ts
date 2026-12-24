import { describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { ApprovalRecord } from "@infrabyx/tenancy";
import { approvalNotices, notifyApprovalNotifier } from "./approval-notifier.js";
import { notifySoleMemberExport } from "./export-notifier.js";
import { notifySettingsNotifier } from "./settings-notifier.js";
import type { NotifyService } from "./service.js";

const sent: Array<{ class: string; to: Array<{ ref: string }>; vars: Record<string, unknown> }> =
  [];
const notify = {
  enqueue: async (_tx: Tx, req: (typeof sent)[number]) => {
    sent.push(req);
  },
} as unknown as NotifyService;
const tx = (principal: string, type = "user"): Tx =>
  ({ ctx: { tenantId: "tnt_a", principal: { id: principal, type, roles: [] } } }) as unknown as Tx;

describe("approval.decided and the settings classes (owner question #312, R1-D-511)", () => {
  it("a maker deciding their own request is not told; the outcome is one of three", async () => {
    sent.length = 0;
    const n = notifyApprovalNotifier(notify, async () => []);
    const r = { id: "apr_1", action: "loans.sanction", makerId: "usr_m" };
    await n.decided(tx("usr_m"), r, "approved");
    expect(sent).toEqual([]);
    await n.decided(tx("usr_c"), r, "rejected");
    expect(sent.map((x) => [x.class, x.to, x.vars])).toEqual([
      [
        "approval.decided",
        [{ ref: "usr_m" }],
        { action: "loans.sanction", id: "apr_1", outcome: "rejected" },
      ],
    ]);
    await expect(n.decided(tx("usr_c"), r, "lost" as "approved")).rejects.toThrow(RangeError);
  });
  it("PR-OH-22 (1): approval.requested goes to the level whose turn it is, once per level, when asked for", async () => {
    sent.length = 0;
    const members = async (_c: KernelContext, role: string) =>
      role === "ORG_CHECKER" ? ["usr_m", "usr_c"] : ["usr_c", "usr_o"];
    const r = { id: "apr_1", action: "loans.sanction", makerId: "usr_m", currentLevel: null };
    await notifyApprovalNotifier(notify, members).requested(tx("usr_m"), r, ["ORG_CHECKER"]);
    expect(sent).toEqual([]);
    const ob = approvalNotices(notify, members, () => ({
      checkersNow: async (_c, x) => x.levels![(x.currentLevel ?? 1) - 1]!.checkerRoles,
    }));
    const levels = [
      { checkerRoles: ["ORG_CHECKER"], checkers: 1 },
      { checkerRoles: ["ORG_OWNER"], checkers: 2 },
    ];
    const rec = (over: Partial<ApprovalRecord>) =>
      ({ ...r, state: "pending", levels, currentLevelApprovals: 0, ...over }) as ApprovalRecord;
    await ob.onRequested!(tx("usr_m"), rec({ currentLevel: 1 }));
    await ob.onDecided!(tx("usr_c"), rec({ currentLevel: 2 }), "approve");
    await ob.onDecided!(tx("usr_o"), rec({ currentLevel: 2, currentLevelApprovals: 1 }), "approve");
    await ob.onDecided!(tx("usr_p"), rec({ state: "approved", currentLevel: null }), "approve");
    expect(sent.map((x) => [x.class, x.to.map((t) => t.ref)])).toEqual([
      ["approval.requested", ["usr_c"]],
      ["approval.requested", ["usr_o"]],
      ["approval.decided", ["usr_m"]],
    ]);
    expect(sent.map((x) => (x as unknown as { idempotencyKey: string }).idempotencyKey)).toEqual([
      "approval.requested:apr_1:1",
      "approval.requested:apr_1:2",
      "approval.decided:apr_1:approved",
    ]);
  });
  it("a level of one entity's officers: only the people named are told, never the maker", async () => {
    sent.length = 0;
    const asked: string[] = [];
    const n = notifyApprovalNotifier(
      notify,
      async (_c, role) => {
        asked.push(role);
        return ["usr_everyone"];
      },
      { requested: true },
    );
    const r = { id: "apr_2", action: "loans.sanction", makerId: "usr_m", currentLevel: 1 };
    await n.requested(tx("usr_m"), r, ["FN:HEAD"], ["usr_head", "usr_m"]);
    await n.requested(tx("usr_m"), { ...r, id: "apr_3" }, ["FN:HEAD"], []);
    await n.reminder!(tx("svc_t", "service"), r, ["FN:HEAD"], ["usr_head"]);
    expect(sent.map((x) => x.to.map((t) => t.ref))).toEqual([["usr_head"], ["usr_head"]]);
    expect(asked).toEqual([]);
  });
  it("settings notices go to people only, once each, and never carry the value", async () => {
    sent.length = 0;
    const members = async (_ctx: KernelContext, fn: string) =>
      fn === "FN:CCO" ? ["usr_o", "usr_m", "svc_x"] : [];
    const n = notifySettingsNotifier(notify, members);
    const v = {
      versionId: "stv_1",
      key: "a.b",
      effectiveFrom: "2027-01-01T00:00:00.000Z",
      makerId: "usr_m",
      decidedBy: "svc_pipeline",
      owner: "FN:CCO",
    };
    await n.scheduled(tx("svc_pipeline", "service"), v);
    await n.effective(tx("svc_sweep", "service"), v);
    await n.scheduled(tx("svc_pipeline", "service"), { ...v, makerId: "svc_seed" });
    expect(sent.map((x) => [x.class, x.to.map((t) => t.ref)])).toEqual([
      ["settings.change_scheduled", ["usr_m"]],
      ["settings.change_effective", ["usr_m", "usr_o"]],
    ]);
    for (const x of sent)
      expect(Object.keys(x.vars).sort()).toEqual(["effective_from", "id", "key"]);
  });
  it("a full export by one person is told to that person once, without its content (PR-LD-21)", async () => {
    sent.length = 0;
    await notifySoleMemberExport(notify)(tx("usr_a", "user"), {
      jobId: "exp_1",
      userId: "usr_a",
      requestedAt: "2026-12-24T04:00:00.000Z",
    });
    expect(
      sent.map((x) => [
        x.class,
        x.to,
        x.vars,
        (x as unknown as { idempotencyKey: string }).idempotencyKey,
      ]),
    ).toEqual([
      [
        "export.sole_member",
        [{ ref: "usr_a" }],
        { id: "exp_1", requested_at: "2026-12-24T04:00:00.000Z" },
        "export.sole_member:exp_1",
      ],
    ]);
  });
});
