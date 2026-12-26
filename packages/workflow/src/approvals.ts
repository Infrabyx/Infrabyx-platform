// Maker-checker around the tenancy engine (PL3 plan §5.1–5.5, PL3-D-07, PL3-D-08, PL3-D-19).
// `ApprovalWorkflow` observes every transition inside its transaction and keeps the Work Inbox,
// scheduled actions and timers in step: checkers get an approval item (never the maker); a delayed
// approval becomes a scheduled action that a timer executes; pending requests are reminded at
// 24 hours (or the tenant's shorter `mc.reminder_hours`), escalated to ORG_ADMIN at 48 hours and
// expired at `expires_at`. The engine stays the only place a request is decided or executed.
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type {
  AuditSink,
  CheckerListProblem,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import { MANDATE_APPROVAL_ACTION } from "@infrabyx/contracts/ports";
import { internalEvent } from "@infrabyx/config/events";
import { newId, type SecretKey } from "@infrabyx/crypto";
import {
  APPROVAL_ESCALATION_HOURS,
  APPROVAL_ESCALATION_ROLE,
  APPROVAL_REMINDER_HOURS,
  checkerListKey,
  ConflictError,
  NotFoundError,
  type ApprovalObserver,
  type ApprovalRecord,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";
import type { InboxItem, InboxService } from "./inbox.js";
import type { DueTimer, TimerKind, WorkflowTimers } from "./timers.js";

const HOUR = 3_600_000;
/** Who is told that a list of checkers names nobody; ORG_OWNER alone changes the list. */
const CHECKER_LIST_ROLES = [APPROVAL_ESCALATION_ROLE, "ORG_OWNER"];
const PENDING_TIMERS: readonly TimerKind[] = [
  "approval.remind",
  "approval.escalate",
  "approval.expire",
];

/**
 * Sends the mandatory NOTIFY classes `approval.reminder` and `approval.escalated` (session 4), and
 * `inbox.escalated` for escalated inbox items (UNDETERMINED rule decisions, PL3-D-21).
 */
export interface ApprovalNotifier {
  reminder(
    tx: Tx,
    r: ApprovalRecord,
    checkerRoles: readonly string[],
    people?: readonly string[],
  ): Promise<void>;
  escalated(tx: Tx, r: ApprovalRecord, role: string): Promise<void>;
  /**
   * A request, or its next level, waits for these roles or named functions (`approval.requested`;
   * OperationsHub PR-OH-22 (1), R1-D-565). `people`: at a level that names a legal entity, the
   * user ids to tell instead of the roles (R1-D-582).
   */
  requested?(
    tx: Tx,
    r: ApprovalRecord,
    checkerRoles: readonly string[],
    people?: readonly string[],
  ): Promise<void>;
  itemEscalated?(
    tx: Tx,
    item: InboxItem,
    role: string,
    excludePrincipal: string | null,
  ): Promise<void>;
  /**
   * The request's outcome for its maker (`approval.decided`; R1-D-511): approved once every level
   * has approved, or rejected. A product that returns a request to its maker sends "returned" itself.
   */
  decided?(tx: Tx, r: ApprovalRecord, outcome: "approved" | "rejected" | "returned"): Promise<void>;
}

/** How a request ended without its change being applied. */
export type ApprovalClosure = "rejected" | "cancelled" | "expired";

export interface ApprovalWorkflowOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  inbox: InboxService;
  timers: WorkflowTimers;
  product: string;
  outbox?: OutboxWriter;
  notifier?: ApprovalNotifier;
  /** The tenant's `mc.reminder_hours` (1–24; only ever shortens the 24 h reminder). */
  reminderHours?: (ctx: KernelContext) => Promise<number>;
  /** `ux.bulk.confirm_threshold` for `decideMany` (IPB-07-14; default 20). */
  bulkThreshold?: (ctx: KernelContext) => Promise<number>;
  /** Called in the closing transaction when a request is refused, cancelled or expires (PR-EQ-041). */
  onClosed?: (tx: Tx, r: ApprovalRecord, outcome: ApprovalClosure) => Promise<void>;
  pseudonymKey?: SecretKey;
}

export interface ScheduledAction {
  id: string;
  approvalId: string;
  action: string;
  executeAt: Date;
  state: "scheduled" | "executed" | "cancelled" | "failed";
  attempts: number;
  lastErrorCode: string | null;
}

interface ScaRow {
  id: string;
  approval_id: string;
  action: string;
  execute_at: Date;
  state: ScheduledAction["state"];
  attempts: number;
  last_error_code: string | null;
}
const toSca = (r: ScaRow): ScheduledAction => ({
  id: r.id,
  approvalId: r.approval_id,
  action: r.action,
  executeAt: r.execute_at,
  state: r.state,
  attempts: r.attempts,
  lastErrorCode: r.last_error_code,
});

/** A failed run that is now a person's to run or cancel: stopped, or the timer gave it up. */
const leftToPerson = (r: ApprovalRecord): boolean =>
  r.runStoppedAt !== null || r.runDelayedAs === "approver";

/** Whether settling `r` settles its scheduled action: still waiting, or left to a person (R1-D-583). */
const open = (sca: ScaRow, r: ApprovalRecord): boolean =>
  sca.state === "scheduled" || (sca.state === "failed" && leftToPerson(r));

export type BulkResult =
  { id: string; ok: true; state: string } | { id: string; ok: false; code: string };

export class ApprovalWorkflow implements ApprovalObserver {
  private engine: ApprovalsEngine | null = null;

  constructor(private readonly o: ApprovalWorkflowOptions) {
    o.timers
      .on("approval.execute", (ctx, t) => this.fireExecute(ctx, t))
      .on("approval.remind", (ctx, t) => this.fireOn(ctx, t, (e) => e.remind(ctx, t.ref)))
      .on("approval.escalate", (ctx, t) => this.fireOn(ctx, t, (e) => e.escalate(ctx, t.ref)))
      .on("approval.expire", (ctx, t) => this.fireOn(ctx, t, (e) => e.expire(ctx, t.ref)));
  }

  /** Connect the engine (constructed with this workflow among its `observers`). */
  attach(engine: ApprovalsEngine): this {
    this.engine = engine;
    return this;
  }

  private get approvals(): ApprovalsEngine {
    if (!this.engine) throw new Error("ApprovalWorkflow.attach(engine) was not called");
    return this.engine;
  }

  /**
   * Whom an approval's later items go to: the holders of the named functions the action requires
   * (`FN:CRO`, …; R1-D-39), or else its checker roles.
   */
  private async recipients(tx: Tx, action: string): Promise<readonly string[]> {
    if (await this.approvals.storedCheckerListProblem(tx.ctx, action))
      return [APPROVAL_ESCALATION_ROLE];
    const fns = await this.approvals.checkerFunctionsFor(tx.ctx, action);
    return fns.length ? fns : this.approvals.checkerRolesFor(tx.ctx, action);
  }

  /**
   * Who is asked now: the officers of the open level's entity by name (R1-D-582), so that another
   * entity's officer is not asked to decide what they may not, or else `roles`. An entity with
   * nobody in office goes to ORG_ADMIN, who can appoint one.
   */
  private async askNow(
    tx: Tx,
    r: ApprovalRecord,
    roles: readonly string[],
  ): Promise<{
    to: InboxItem["assignee"][];
    people?: readonly string[];
    roles: readonly string[];
  }> {
    const people = await this.approvals.checkerPeopleNow(tx, r);
    if (!people) return { to: roles.map((id) => ({ kind: "role", id })), roles };
    if (people.length) return { to: people.map((id) => ({ kind: "user", id })), people, roles };
    return {
      to: [{ kind: "role", id: APPROVAL_ESCALATION_ROLE }],
      roles: [APPROVAL_ESCALATION_ROLE],
    };
  }

  private async raiseApproval(tx: Tx, r: ApprovalRecord): Promise<void> {
    const level =
      r.levels && r.currentLevel ? ` level ${r.currentLevel} of ${r.levels.length}` : "";
    const ask = await this.askNow(tx, r, await this.approvals.checkersNow(tx.ctx, r));
    for (const assignee of ask.to)
      await this.o.inbox.raise(
        tx,
        {
          type: "approval",
          productModule: "approvals",
          recordRef: r.id,
          title: `Approval needed: ${r.action} (${r.riskClass})${level}`,
          assignee,
          severity: r.riskClass === "R4" || r.riskClass === "R5" ? "warning" : "info",
          actionHint: "decide",
          deepLink: `/approvals/${r.id}`,
          helpKey: "hlp.approvals.request",
          dueAt: r.expiresAt.toISOString(),
        },
        { excludePrincipal: r.makerId },
      );
    await this.o.notifier?.requested?.(tx, r, ask.roles, ask.people);
  }

  // ------------------------------------------------------------------ observer (same transaction)

  async onRequested(tx: Tx, r: ApprovalRecord): Promise<void> {
    await this.raiseApproval(tx, r);
    const problem = await this.approvals.storedCheckerListProblem(tx.ctx, r.action);
    if (problem) await this.onCheckerListRefused(tx, problem);
    const remindH = Math.min(
      APPROVAL_REMINDER_HOURS,
      Math.max(1, (await this.o.reminderHours?.(tx.ctx)) ?? APPROVAL_REMINDER_HOURS),
    );
    const at = (h: number) => new Date(r.createdAt.getTime() + h * HOUR);
    if (at(remindH) < r.expiresAt)
      await this.o.timers.schedule(tx, "approval.remind", r.id, at(remindH));
    if (at(APPROVAL_ESCALATION_HOURS) < r.expiresAt)
      await this.o.timers.schedule(tx, "approval.escalate", r.id, at(APPROVAL_ESCALATION_HOURS));
    await this.o.timers.schedule(tx, "approval.expire", r.id, r.expiresAt);
  }

  /**
   * The organisation's list of checkers names no role that may check the action (OWNER-QUESTIONS
   * #359): its administrator is told, and its owner, who alone changes the list. Once for each
   * action, until the item is closed; `false` when nobody had to be told again.
   */
  async onCheckerListRefused(tx: Tx, p: CheckerListProblem): Promise<void | false> {
    const recordRef = checkerListKey(p.action);
    let told = false;
    for (const id of CHECKER_LIST_ROLES) {
      const open = await tx.query(
        `select 1 from workflow.inbox_item
          where product_module = 'approvals' and record_ref = $1 and assignee_id = $2
            and resolved_at is null limit 1`,
        [recordRef, id],
      );
      if (open.rowCount) continue;
      await this.o.inbox.raise(tx, {
        type: "task",
        productModule: "approvals",
        recordRef,
        title:
          `Nobody may approve ${p.action}: its list of checkers must name one of ${p.possible.join(", ")}`.slice(
            0,
            200,
          ),
        assignee: { kind: "role", id },
        severity: "critical",
        actionHint: "correct_setting",
        deepLink: "/settings/organisation/maker-checker",
        helpKey: "hlp.approvals.checker_list",
      });
      told = true;
    }
    if (!told) return false;
  }

  async onDecided(tx: Tx, r: ApprovalRecord): Promise<void> {
    if (r.state === "rejected") {
      await this.closed(tx, r, "rejected");
      await this.o.notifier?.decided?.(tx, r, "rejected");
      return;
    }
    if (r.state === "pending" && r.levels && r.currentLevel && r.currentLevelApprovals === 0) {
      // The previous level is complete: its items close and the next level's open.
      // A reminder that named one entity's officers ends with their level.
      await this.o.inbox.resolveFor(tx, "approvals", r.id, "approved", [
        "approval",
        ...(r.levels.some((l) => l.entityRef) ? (["due"] as const) : []),
      ]);
      await this.raiseApproval(tx, r);
      return;
    }
    if (r.state !== "approved") return;
    await this.o.timers.cancel(tx, r.id, PENDING_TIMERS);
    await this.o.inbox.resolveFor(tx, "approvals", r.id, "approved", ["approval", "due"]);
    await this.o.notifier?.decided?.(tx, r, "approved");
    if (!r.delayUntil || r.delayMinutes === 0) return;
    const id = newId("sca");
    await tx.query(
      `insert into workflow.scheduled_action (id, tenant_id, approval_id, action, execute_at)
       values ($1, $2, $3, $4, $5)`,
      [id, tx.ctx.tenantId, r.id, r.action, r.delayUntil],
    );
    await this.o.audit.record(tx, {
      action: "workflow.scheduled_action.create",
      resourceType: "scheduled_action",
      resourceId: id,
      after: { approval_id: r.id, action: r.action, execute_at: r.delayUntil.toISOString() },
    });
    await this.emit(tx, "ScheduledActionCreated", {
      scheduled_action_id: id,
      request_id: r.id,
      action: r.action,
      execute_at: r.delayUntil.toISOString(),
    });
    await this.o.timers.schedule(tx, "approval.execute", id, r.delayUntil);
    // Checkers and the owner see what will run, and when, until it runs (@IPB-07-AT-07).
    for (const role of await this.recipients(tx, r.action))
      await this.o.inbox.raise(tx, {
        type: "due",
        productModule: "approvals",
        recordRef: r.id,
        title: `Scheduled: ${r.action} runs at ${r.delayUntil.toISOString()}`,
        assignee: { kind: "role", id: role },
        actionHint: "cancel_scheduled",
        deepLink: `/audit/scheduled-actions/${id}`,
        helpKey: "hlp.approvals.scheduled_action",
        dueAt: r.delayUntil.toISOString(),
      });
  }

  async onExecuted(tx: Tx, r: ApprovalRecord): Promise<void> {
    const sca = await this.scheduledFor(tx, r.id);
    if (sca && open(sca, r)) {
      await this.setSca(tx, sca.id, "executed");
      await this.emit(tx, "ScheduledActionExecuted", {
        scheduled_action_id: sca.id,
        request_id: r.id,
        action: r.action,
        execute_at: sca.execute_at.toISOString(),
      });
      await this.o.timers.cancel(tx, sca.id, ["approval.execute"]);
    }
    await this.closed(tx, r, "executed");
  }

  async onCancelled(tx: Tx, r: ApprovalRecord): Promise<void> {
    const sca = await this.scheduledFor(tx, r.id);
    if (sca && open(sca, r)) {
      await this.setSca(tx, sca.id, "cancelled");
      await this.emit(tx, "ScheduledActionCancelled", {
        scheduled_action_id: sca.id,
        request_id: r.id,
        action: r.action,
        execute_at: sca.execute_at.toISOString(),
      });
      await this.o.timers.cancel(tx, sca.id, ["approval.execute"]);
    }
    await this.closed(tx, r, "cancelled");
  }

  /**
   * The approver of a delayed change no longer passed the check (PR-OH-24; R1-D-583): its timer ends
   * for good and the people who may run or cancel it are asked.
   */
  async onStopped(tx: Tx, r: ApprovalRecord): Promise<void> {
    const sca = await this.scheduledFor(tx, r.id);
    if (sca && sca.state === "scheduled") {
      await tx.query("update workflow.scheduled_action set last_error_code = $2 where id = $1", [
        sca.id,
        r.runStopReason,
      ]);
      await this.setSca(tx, sca.id, "failed");
      await this.o.timers.cancel(tx, sca.id, ["approval.execute"]);
    }
    await this.o.inbox.resolveFor(tx, "approvals", r.id, "stopped", ["due"]);
    const ask = await this.askNow(tx, r, await this.approvals.checkersNow(tx.ctx, r));
    for (const assignee of ask.to)
      await this.o.inbox.raise(
        tx,
        {
          type: "job_failed",
          productModule: "approvals",
          recordRef: r.id,
          title: `Not run: ${r.action}. Its approver may no longer approve it; run it or cancel it`,
          assignee,
          severity: "critical",
          actionHint: "review_failed",
          deepLink: sca ? `/audit/scheduled-actions/${sca.id}` : `/approvals/${r.id}`,
          helpKey: "hlp.approvals.scheduled_failed",
        },
        { excludePrincipal: r.makerId },
      );
  }

  async onExpired(tx: Tx, r: ApprovalRecord): Promise<void> {
    await this.closed(tx, r, "expired");
  }

  async onReminded(tx: Tx, r: ApprovalRecord): Promise<void> {
    const ask = await this.askNow(tx, r, await this.recipients(tx, r.action));
    for (const assignee of ask.to)
      await this.o.inbox.raise(
        tx,
        {
          type: "due",
          productModule: "approvals",
          recordRef: r.id,
          title: `Reminder: ${r.action} is waiting for a decision`,
          assignee,
          actionHint: "decide",
          deepLink: `/approvals/${r.id}`,
          helpKey: "hlp.approvals.reminder",
          dueAt: r.expiresAt.toISOString(),
        },
        { excludePrincipal: r.makerId },
      );
    await this.o.notifier?.reminder(tx, r, ask.roles, ask.people);
  }

  async onEscalated(tx: Tx, r: ApprovalRecord, role: string): Promise<void> {
    await this.o.inbox.raise(
      tx,
      {
        type: "due",
        productModule: "approvals",
        recordRef: r.id,
        title: `Escalated: ${r.action} pending for ${APPROVAL_ESCALATION_HOURS} hours`,
        assignee: { kind: "role", id: role },
        severity: "warning",
        actionHint: "follow_up",
        deepLink: `/approvals/${r.id}`,
        helpKey: "hlp.approvals.escalated",
        dueAt: r.expiresAt.toISOString(),
      },
      { excludePrincipal: r.makerId },
    );
    await this.o.notifier?.escalated(tx, r, role);
  }

  // ------------------------------------------------------------------ API

  /** Scheduled actions of the tenant (Audit trails › Scheduled actions). */
  async listScheduled(
    ctx: KernelContext,
    state?: ScheduledAction["state"],
  ): Promise<ScheduledAction[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<ScaRow>(
        `select * from workflow.scheduled_action where ($1::text is null or state = $1)
          order by execute_at`,
        [state ?? null],
      );
      return r.rows.map(toSca);
    });
  }

  /**
   * Execute a scheduled action by hand; before `execute_at` it is IPB-UX-005 (@IPB-07-AT-07). Also
   * one that was stopped because its approver failed the check (R1-D-583).
   */
  async executeScheduled(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    const sca = await this.openSca(ctx, id);
    if (sca.executeAt.getTime() > Date.now())
      throw new IpbError("IPB-UX-005", {
        meta: { scheduled_action_id: id, execute_at: sca.executeAt.toISOString() },
      });
    try {
      return await this.approvals.execute(ctx, sca.approvalId);
    } catch (e) {
      if ((e as { code?: string }).code === "IPB-SEC-008")
        throw new IpbError("IPB-UX-005", { meta: { scheduled_action_id: id } });
      throw e;
    }
  }

  /** Cancel a scheduled action until it runs: the maker, ORG_OWNER or PLT_SECURITY_OFFICER. */
  async cancelScheduled(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    const sca = await this.openSca(ctx, id);
    return this.approvals.cancel(ctx, sca.approvalId);
  }

  /**
   * Bulk decide (IPB-07-14, @IPB-07-AT-09): each request is decided on its own, with its own ledger
   * entry. Above `ux.bulk.confirm_threshold` the caller must type `<decision> <count>` (for example
   * `approve 25`), or nothing is decided (IPB-UX-006).
   */
  async decideMany(
    ctx: KernelContext,
    ids: readonly string[],
    decision: "approve" | "reject",
    opts: { confirmation?: string; reason?: string } = {},
  ): Promise<BulkResult[]> {
    const unique = [...new Set(ids)];
    const threshold = (await this.o.bulkThreshold?.(ctx)) ?? 20;
    if (unique.length > threshold && opts.confirmation?.trim() !== `${decision} ${unique.length}`)
      throw new IpbError("IPB-UX-006", {
        meta: { count: unique.length, threshold, expected: `${decision} ${unique.length}` },
      });
    const out: BulkResult[] = [];
    for (const id of unique) {
      try {
        const r = await this.approvals.decide(ctx, id, decision, opts.reason);
        out.push({ id, ok: true, state: r.state });
      } catch (e) {
        out.push({ id, ok: false, code: (e as { code?: string }).code ?? (e as Error).name });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ timer handlers

  private async fireExecute(ctx: KernelContext, t: DueTimer): Promise<"done" | "stale"> {
    const sca = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<ScaRow>("select * from workflow.scheduled_action where id = $1", [
        t.ref,
      ]);
      return r.rows[0];
    });
    if (!sca || sca.state !== "scheduled") return "stale";
    try {
      const r = await this.approvals.get(ctx, sca.approval_id);
      if (r.state !== "approved" || r.runStoppedAt) return "stale";
      // A mandate approval is used by the mandate adapter only: its timer has nothing to run.
      if (r.action === MANDATE_APPROVAL_ACTION) return "stale";
      // In the approver's name where the request says so; a failed check stops it (`onStopped`).
      const trigger = { kind: "timer", ref: sca.id } as const;
      if (r.runDelayedAs === "approver") await this.approvals.executeAsApprover(ctx, r.id, trigger);
      // In platform scope where, and only where, it was approved in platform scope (PR-EQ-056).
      else await this.approvals.executeDue(ctx, r.id, trigger);
      return "done";
    } catch (e) {
      // A conflict or "expired" means "already settled" only when the request says so: an executor may
      // throw either, and that is a failure to retry and report (R1-D-583).
      if (e instanceof ConflictError || (e as { code?: string }).code === "IPB-UX-012") {
        const now = await this.approvals.get(ctx, sca.approval_id);
        if (now.state !== "approved" || now.runStoppedAt) return "stale";
      }
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(
            `update workflow.scheduled_action set attempts = attempts + 1, last_error_code = $2,
                    updated_at = now() where id = $1`,
            [sca.id, (e as { code?: string }).code ?? (e as Error).name],
          );
          await this.o.audit.record(tx, {
            action: "workflow.scheduled_action.attempt",
            resourceType: "scheduled_action",
            resourceId: sca.id,
            after: { error: (e as { code?: string }).code ?? (e as Error).name },
          });
        },
        { action: "workflow.scheduled_action.attempt" },
      );
      throw e;
    }
  }

  private async fireOn(
    _ctx: KernelContext,
    _t: DueTimer,
    run: (e: ApprovalsEngine) => Promise<unknown>,
  ): Promise<"done" | "stale"> {
    try {
      await run(this.approvals);
      return "done";
    } catch (e) {
      if (e instanceof ConflictError || e instanceof NotFoundError) return "stale";
      throw e;
    }
  }

  /** A timer given up after its retries: the scheduled action fails and its checkers are told. */
  async onTimerGiveUp(tx: Tx, t: DueTimer, error: string): Promise<void> {
    if (t.kind !== "approval.execute") return;
    const r = await tx.query<ScaRow>(
      "update workflow.scheduled_action set state = 'failed', updated_at = now() where id = $1 and state = 'scheduled' returning *",
      [t.ref],
    );
    const sca = r.rows[0];
    if (!sca) return;
    for (const assignee of await this.toldOfFailure(tx, sca))
      await this.o.inbox.raise(tx, {
        type: "job_failed",
        productModule: "approvals",
        recordRef: sca.approval_id,
        title: `Scheduled ${sca.action} failed (${error})`,
        assignee,
        severity: "critical",
        actionHint: "review_failed",
        deepLink: `/audit/scheduled-actions/${sca.id}`,
        helpKey: "hlp.approvals.scheduled_failed",
      });
  }

  // ------------------------------------------------------------------ helpers

  /** Of an action left to a person: the people who may run it. Of any other: its checkers. */
  private async toldOfFailure(tx: Tx, sca: ScaRow): Promise<readonly InboxItem["assignee"][]> {
    const roles = (ids: readonly string[]) => ids.map((id) => ({ kind: "role" as const, id }));
    if (await this.byPlatform(tx, sca.approval_id))
      return roles(
        await this.approvals.checkerRolesFor({ ...tx.ctx, scope: "platform" }, sca.action),
      );
    try {
      const r = await this.approvals.get(tx.ctx, sca.approval_id);
      if (leftToPerson(r))
        return (await this.askNow(tx, r, await this.approvals.checkersNow(tx.ctx, r))).to;
      return roles(await this.recipients(tx, sca.action));
    } catch {
      // Who is told must not depend on a rule that cannot be read: that may be why it failed.
      return roles([APPROVAL_ESCALATION_ROLE]);
    }
  }

  /** Whether every approval of a request was given in platform scope (`tenancy/0050`). */
  private async byPlatform(tx: Tx, approvalId: string): Promise<boolean> {
    if (tx.ctx.tenantId !== PLATFORM_TENANT_ID) return false;
    const r = await tx.query<{ all: boolean | null }>(
      `select bool_and(scope = 'platform') as all from tenancy.approval_decision
        where request_id = $1 and decision = 'approve'`,
      [approvalId],
    );
    return r.rows[0]?.all === true;
  }

  private async closed(
    tx: Tx,
    r: ApprovalRecord,
    resolution: ApprovalClosure | "executed",
  ): Promise<void> {
    await this.o.timers.cancel(tx, r.id, PENDING_TIMERS);
    await this.o.inbox.resolveFor(tx, "approvals", r.id, resolution);
    if (resolution !== "executed") await this.o.onClosed?.(tx, r, resolution);
  }

  private async scheduledFor(tx: Tx, approvalId: string): Promise<ScaRow | undefined> {
    const r = await tx.query<ScaRow>(
      "select * from workflow.scheduled_action where approval_id = $1 for update",
      [approvalId],
    );
    return r.rows[0];
  }

  private async setSca(tx: Tx, id: string, state: ScheduledAction["state"]): Promise<void> {
    await tx.query(
      "update workflow.scheduled_action set state = $2, updated_at = now() where id = $1",
      [id, state],
    );
    await this.o.audit.record(tx, {
      action: `workflow.scheduled_action.${state}`,
      resourceType: "scheduled_action",
      resourceId: id,
      after: { state },
    });
  }

  /** A scheduled action a person may still run or cancel: waiting for its time, or left to them. */
  private async openSca(ctx: KernelContext, id: string): Promise<ScheduledAction> {
    const sca = await this.loadSca(ctx, id);
    if (
      sca.state === "scheduled" ||
      (sca.state === "failed" && leftToPerson(await this.approvals.get(ctx, sca.approvalId)))
    )
      return sca;
    throw new ConflictError(`scheduled action ${id} is ${sca.state}`);
  }

  private async loadSca(ctx: KernelContext, id: string): Promise<ScheduledAction> {
    const row = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<ScaRow>("select * from workflow.scheduled_action where id = $1", [
        id,
      ]);
      return r.rows[0];
    });
    if (!row) throw new NotFoundError("scheduled action");
    return toSca(row);
  }

  private async emit(
    tx: Tx,
    event: "ScheduledActionCreated" | "ScheduledActionExecuted" | "ScheduledActionCancelled",
    data: Record<string, unknown>,
  ): Promise<void> {
    if (!this.o.outbox) return;
    const envelope = internalEvent({
      product: this.o.product,
      event,
      tenantId: tx.ctx.tenantId,
      data,
      actorId: tx.ctx.principal.id,
      ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
      ...(tx.ctx.traceId ? { traceId: tx.ctx.traceId } : {}),
    });
    await this.o.outbox.publish(tx, "workflow", { envelope });
  }
}

/**
 * The standard `RefundApprovals` for `@infrabyx/connectors/payments` (PL3 plan §5.5): products
 * register `payments.refund` (financial, R3) on the engine and pass this to the PAYMENTS adapters.
 */
export function engineRefundApprovals(
  engine: ApprovalsEngine,
  context: () => KernelContext,
): {
  get(ref: string): Promise<{
    action: string;
    state: string;
    payloadDigest: string;
    delayUntil: Date | null;
    covers: (payload: Record<string, unknown>) => Promise<boolean>;
  }>;
} {
  return {
    async get(ref) {
      const r = await engine.get(context(), ref);
      return {
        action: r.action,
        state: r.state,
        payloadDigest: r.payloadDigest,
        delayUntil: r.delayUntil,
        covers: (payload) => engine.covers(context(), ref, payload),
      };
    },
  };
}
