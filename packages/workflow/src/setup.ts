// One call that wires the approvals engine, the Work Inbox, timers and the approval workflow
// together, so a product cannot forget an observer.
import type { AuditSink, MutationKernel, OutboxWriter, Tx } from "@infrabyx/contracts/kernel";
import type { TimerEngine } from "@infrabyx/contracts/ports";
import type { SecretKey } from "@infrabyx/crypto";
import {
  ApprovalsEngine,
  type ApprovalRecord,
  type ApprovalsEngineOptions,
  type FieldCrypto,
  type ServiceReadRecord,
} from "@infrabyx/tenancy";
import { ApprovalWorkflow, type ApprovalClosure, type ApprovalNotifier } from "./approvals.js";
import { InboxService, type InboxMakerNames } from "./inbox.js";
import { settingsApprovalPolicy, type SettingsReader } from "./policy.js";
import { WorkflowTimers } from "./timers.js";

export interface CreateWorkflowOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  outbox?: OutboxWriter;
  fieldCrypto?: FieldCrypto;
  pseudonymKey?: SecretKey;
  /**
   * Settings for the tenant's `mc.*` keys and `ux.bulk.confirm_threshold`. A `SettingsService` also has the setting
   * version of a refused, cancelled or expired request closed with it, in the same transaction (PR-EQ-041).
   */
  settings?: SettingsReader;
  /** `workflow.timers.engine = temporal`: `TemporalTimers` from `@infrabyx/connectors/workflow`. */
  timerEngine?: TimerEngine;
  notifier?: ApprovalNotifier;
  /**
   * Called when a request is refused, cancelled or expires, in the transaction that closes it, so a product's own
   * waiting record closes too (PR-EQ-041). An error undoes the closing; an expiry is then tried again by its timer.
   * On an expiry `tx.ctx` is the platform's workflow service, not a person.
   */
  onClosed?: (tx: Tx, r: ApprovalRecord, outcome: ApprovalClosure) => Promise<void>;
  onEngineError?: (e: unknown) => void;
  /** Operational log of the timer poller's cross-tenant reads (SVC_SCHEDULER, PL3-D-21). */
  onServiceRead?: (r: ServiceReadRecord) => void;
  /** The inbox makers' display names (PR-FBX-994): the product's own lookup. */
  makerNames?: InboxMakerNames;
  /**
   * A person's status and roles now, for actions with `runDelayedAs: "approver"` (OperationsHub
   * PR-OH-24; R1-D-583): from the source the product signs people in with.
   */
  approverNow?: NonNullable<ApprovalsEngineOptions["approverNow"]>;
  /** The product's own check at the moment of a decision (LDC-95): it can refuse, never allow more. */
  decisionCheck?: NonNullable<ApprovalsEngineOptions["decisionCheck"]>;
}

export function createWorkflow(o: CreateWorkflowOptions): {
  approvals: ApprovalsEngine;
  inbox: InboxService;
  timers: WorkflowTimers;
  workflow: ApprovalWorkflow;
} {
  const shared = {
    kernel: o.kernel,
    audit: o.audit,
    product: o.product,
    ...(o.outbox ? { outbox: o.outbox } : {}),
    ...(o.pseudonymKey ? { pseudonymKey: o.pseudonymKey } : {}),
  };
  const policy = o.settings ? settingsApprovalPolicy(o.settings) : undefined;
  const inbox = new InboxService({
    ...shared,
    ...(o.notifier?.itemEscalated ? { onEscalated: o.notifier.itemEscalated } : {}),
    ...(o.makerNames ? { makerNames: o.makerNames } : {}),
  });
  // The timers need the workflow's give-up handler, and the workflow needs the timers.
  const late: { wf?: ApprovalWorkflow } = {};
  const timers = new WorkflowTimers({
    kernel: o.kernel,
    audit: o.audit,
    ...(o.timerEngine ? { engine: o.timerEngine } : {}),
    ...(o.onEngineError ? { onEngineError: o.onEngineError } : {}),
    ...(o.onServiceRead ? { onServiceRead: o.onServiceRead } : {}),
    onGiveUp: (tx, t, error) => late.wf?.onTimerGiveUp(tx, t, error) ?? Promise.resolve(),
  });
  const { settings } = o;
  const wf = new ApprovalWorkflow({
    ...shared,
    inbox,
    timers,
    ...(o.notifier ? { notifier: o.notifier } : {}),
    onClosed: async (tx, r, outcome) => {
      await settings?.closeRequest?.(tx, r.id, outcome);
      await o.onClosed?.(tx, r, outcome);
    },
    ...(policy ? { reminderHours: policy.reminderHours, bulkThreshold: policy.bulkThreshold } : {}),
  });
  const approvals = new ApprovalsEngine({
    ...shared,
    ...(o.fieldCrypto ? { fieldCrypto: o.fieldCrypto } : {}),
    ...(policy ? { tenantPolicy: policy.tenantPolicy } : {}),
    ...(o.approverNow ? { approverNow: o.approverNow } : {}),
    ...(o.decisionCheck ? { decisionCheck: o.decisionCheck } : {}),
    observers: [wf],
  });
  wf.attach(approvals);
  inbox.useTimers(timers);
  late.wf = wf;
  return { approvals, inbox, timers, workflow: wf };
}
