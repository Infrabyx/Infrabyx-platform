// The NOTIFY side of `@infrabyx/workflow`'s `ApprovalNotifier` (PL3-D-07): reminders and escalations
// go out as the mandatory classes `approval.reminder` and `approval.escalated` (and escalated inbox
// items, such as UNDETERMINED rule decisions, as `inbox.escalated`, PL3-D-21), recorded inside the
// timer's transaction (`enqueue`) and delivered by the dispatcher, so a rolled-back timer sends
// nothing. Role members come from the product (the identity directory). The outcome of a request
// goes to its maker as `approval.decided` (approved, rejected, or returned for changes by a product
// that sends a request back; owner question #312, R1-D-511). With `requested: true` the people whose
// turn it is get `approval.requested` when a request, or its next level, opens (OperationsHub
// PR-OH-22 (1); R1-D-565). A product that runs the engine without `@infrabyx/workflow` puts
// `approvalNotices` among the engine's `observers` instead.
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { ApprovalObserver, ApprovalRecord } from "@infrabyx/tenancy";
import type { NotifyService } from "./service.js";

/** How a request ended for its maker. */
export type ApprovalOutcome = "approved" | "rejected" | "returned";
const OUTCOMES: readonly ApprovalOutcome[] = ["approved", "rejected", "returned"];

interface ApprovalLike {
  id: string;
  action: string;
  makerId: string;
  currentLevel?: number | null;
}

export interface ApprovalNoticeOptions {
  /**
   * Send `approval.requested` too. Default false: the class is mandatory, so turning it on writes to
   * every checker of every request.
   */
  requested?: boolean;
}

export function notifyApprovalNotifier(
  notify: NotifyService,
  members: (ctx: KernelContext, role: string) => Promise<readonly string[]>,
  o: ApprovalNoticeOptions = {},
): {
  requested(
    tx: Tx,
    r: ApprovalLike,
    roles: readonly string[],
    people?: readonly string[],
  ): Promise<void>;
  reminder(
    tx: Tx,
    r: ApprovalLike,
    roles: readonly string[],
    people?: readonly string[],
  ): Promise<void>;
  escalated(tx: Tx, r: ApprovalLike, role: string): Promise<void>;
  itemEscalated(
    tx: Tx,
    item: { id: string; productModule: string },
    role: string,
    excludePrincipal: string | null,
  ): Promise<void>;
  decided(tx: Tx, r: ApprovalLike, outcome: ApprovalOutcome): Promise<void>;
} {
  // At a level that names a legal entity (R1-D-582) its officers are told by name, not the roles.
  const to = async (
    tx: Tx,
    roles: readonly string[],
    maker: string,
    people?: readonly string[],
  ) => {
    if (people) return people.filter((u) => u !== maker).map((ref) => ({ ref }));
    const refs = new Set<string>();
    for (const role of roles)
      for (const u of await members(tx.ctx, role)) if (u !== maker) refs.add(u);
    return [...refs].map((ref) => ({ ref }));
  };
  return {
    async requested(tx, r, roles, people) {
      if (!o.requested) return;
      // Whoever completed the last level cannot decide the next one, so is not asked to.
      const recipients = (await to(tx, roles, r.makerId, people)).filter(
        (x) => x.ref !== tx.ctx.principal.id,
      );
      if (!recipients.length) return;
      await notify.enqueue(tx, {
        class: "approval.requested",
        to: recipients,
        vars: { action: r.action, id: r.id },
        deepLink: `/approvals/${r.id}`,
        idempotencyKey: `approval.requested:${r.id}:${r.currentLevel ?? 1}`,
      });
    },
    async reminder(tx, r, roles, people) {
      const recipients = await to(tx, roles, r.makerId, people);
      if (!recipients.length) return;
      await notify.enqueue(tx, {
        class: "approval.reminder",
        to: recipients,
        vars: { action: r.action, id: r.id },
        deepLink: `/approvals/${r.id}`,
        idempotencyKey: `approval.reminder:${r.id}`,
      });
    },
    async escalated(tx, r, role) {
      const recipients = await to(tx, [role], r.makerId);
      if (!recipients.length) return;
      await notify.enqueue(tx, {
        class: "approval.escalated",
        to: recipients,
        vars: { action: r.action, id: r.id },
        deepLink: `/approvals/${r.id}`,
        idempotencyKey: `approval.escalated:${r.id}`,
      });
    },
    async decided(tx, r, outcome) {
      if (!OUTCOMES.includes(outcome)) throw new RangeError(`unknown outcome ${String(outcome)}`);
      // The maker learns the outcome; a decision the maker took on their own request is not sent.
      if (!r.makerId || r.makerId === tx.ctx.principal.id) return;
      await notify.enqueue(tx, {
        class: "approval.decided",
        to: [{ ref: r.makerId }],
        vars: { action: r.action, id: r.id, outcome },
        deepLink: `/approvals/${r.id}`,
        idempotencyKey: `approval.decided:${r.id}:${outcome}`,
      });
    },
    async itemEscalated(tx, item, role, excludePrincipal) {
      const recipients = await to(tx, [role], excludePrincipal ?? "");
      if (!recipients.length) return;
      await notify.enqueue(tx, {
        class: "inbox.escalated",
        to: recipients,
        vars: { module: item.productModule, id: item.id },
        deepLink: `/inbox/${item.id}`,
        idempotencyKey: `inbox.escalated:${item.id}`,
      });
    },
  };
}

/**
 * `approval.requested` and `approval.decided` for a product that runs the approvals engine without
 * `@infrabyx/workflow`: put it among the engine's `observers`. Never beside `createWorkflow`, whose
 * notifier sends the same. `engine` is read when a request opens, so it may be the engine that is
 * being built.
 */
export function approvalNotices(
  notify: NotifyService,
  members: (ctx: KernelContext, role: string) => Promise<readonly string[]>,
  engine: () => {
    checkersNow(ctx: KernelContext, r: ApprovalRecord): Promise<readonly string[]>;
    checkerPeopleNow?(tx: Tx, r: ApprovalRecord): Promise<readonly string[] | null>;
  },
): ApprovalObserver {
  const n = notifyApprovalNotifier(notify, members, { requested: true });
  const open = async (tx: Tx, r: ApprovalRecord) =>
    n.requested(
      tx,
      r,
      await engine().checkersNow(tx.ctx, r),
      (await engine().checkerPeopleNow?.(tx, r)) ?? undefined,
    );
  return {
    onRequested: open,
    async onDecided(tx, r) {
      if (r.state === "approved" || r.state === "rejected") await n.decided(tx, r, r.state);
      else if (r.levels && r.currentLevelApprovals === 0) await open(tx, r);
    },
  };
}
