import { describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { notifyApprovalNotifier } from "./approval-notifier.js";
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
});
