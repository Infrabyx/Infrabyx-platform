// Maker-checker engine (IPB-02 §02.4.2, §02.4.6.1; PL1-D-02/D-01). PL3 adds request expiry with a
// reminder and an escalation (PL3-D-07), the checker diff, the tighten-only tenant policy `mc.*`
// (PL3-D-08) and observers called in the same transaction, through which `@infrabyx/workflow`
// keeps its timers, scheduled actions and Work Inbox in step (PL3-D-19). Escalation never decides.
import type { DataClass } from "@infrabyx/contracts/data-class";
import { IpbError } from "@infrabyx/contracts/errors";
import {
  MANDATE_APPROVAL_ACTION,
  MandateApprovalSubject,
  type MandateApprovalVerifier,
} from "@infrabyx/contracts/ports";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { AGENT_ROLE_REGEX, isFunctionRole, RoleSchema } from "@infrabyx/contracts/roles";
import type {
  ApprovalGateway,
  CheckerListProblem,
  ApprovalLevelInput,
  ApprovalRequestInput,
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import {
  RISK_POLICY,
  TENANT_DELETE_ACTION,
  TENANT_DELETE_POLICY,
  type RiskPolicy,
} from "@infrabyx/contracts/tiers";
import { internalEvent } from "@infrabyx/config/events";
import { canonicalDigest, newId, randomBytes, toHex, type SecretKey } from "@infrabyx/crypto";
import { joinsAmbient } from "../ambient.js";
import { inApprovedRun } from "../approved-run.js";
import { isAgentPrincipal } from "../context.js";
import {
  ApprovalAlteredError,
  checkerListKey,
  CheckerRuleError,
  ConflictError,
  KernelGuardError,
  NotFoundError,
} from "../errors.js";
import type { FieldCrypto } from "../field-crypto.js";
import type { ScopedBranchReadOptions } from "../kernel.js";
import { principalUserId } from "../principal-user.js";
import { scopedBranchReadOf } from "../scoped-read-gate.js";
import {
  activeMember,
  APPROVAL_ENTITY_REF,
  entityOfficers,
  functionsHeld,
  isPerson,
  pickScope,
  withoutFunctions,
  type ApprovalStopReason,
  type ApproverScope,
  type CheckerPerson,
} from "./checker.js";

export type { ApprovalStopReason, ApproverScope } from "./checker.js";

/** What the ledger entry of a timer's run says beside the state. */
const dueRun = (run: KernelContext, trigger: ApprovalRunTrigger): Record<string, unknown> => ({
  trigger: { ...trigger },
  ...(run.scope === "platform" ? { scope: "platform" } : {}),
});

/** The classes whose payload `request` seals. */
const SEALED_CLASSES: readonly DataClass[] = ["CONFIDENTIAL", "REGULATED"];

/**
 * A sealed payload is sealed with a random part before it, `s1.<64 hex>.`, that its digest is taken
 * with (Finbyx PR-FBX-1015; R1-D-678). The digest is stored and ledgered in clear: without that part
 * a payload with one unknown, such as a mobile number, could be found by trying. JSON never starts
 * so; a payload sealed before has no part, and its digest is the plain one.
 */
const SEALED_WITH_PART = /^s1\.([0-9a-f]{64})\./;
const digestWith = (part: string, payload: unknown) => canonicalDigest({ part, payload });

export type ApprovalState =
  "pending" | "approved" | "rejected" | "cancelled" | "executed" | "expired";
type Risk = ApprovalRequestInput["riskClass"];

export interface ApprovalRecord {
  id: string;
  tenantId: string;
  action: string;
  riskClass: Risk;
  /**
   * Of a CONFIDENTIAL or REGULATED payload it is taken with a random part, so it never equals a
   * digest made of the payload again: `covers` compares (R1-D-678).
   */
  payloadDigest: string;
  payloadClass: DataClass;
  summary: string | null;
  makerId: string;
  state: ApprovalState;
  requiredCheckers: number;
  delayMinutes: number;
  approvedAt: Date | null;
  delayUntil: Date | null;
  executedAt: Date | null;
  createdAt: Date;
  /** After this a pending request expires and must be raised again (PL3-D-07). */
  expiresAt: Date;
  remindedAt: Date | null;
  escalatedAt: Date | null;
  financial: boolean;
  /** Checker diff; above INTERNAL only the changed field names (`{ fields }`). */
  diff: Record<string, unknown> | null;
  /** Why it was cancelled, when the canceller gave a reason (`cancelIn`; PR-LDC-37). */
  cancelReason: string | null;
  /** Ordered levels (PR-LDC-38), or null for a single-level request. */
  levels: readonly ApprovalLevel[] | null;
  /** The level now deciding (1-based), or null when there are no levels or none is pending. */
  currentLevel: number | null;
  /** Approvals already given at `currentLevel`. */
  currentLevelApprovals: number;
  /** "approver": after its delay it runs in its approver's name (PR-OH-24); null: as the timer. */
  runDelayedAs: "approver" | null;
  /** The user whose approval completed such a request, or null. */
  approvedBy: string | null;
  /** When the check at the delayed run failed, and why: it now waits for a person. */
  runStoppedAt: Date | null;
  runStopReason: ApprovalStopReason | null;
}

/** One stored level: who may decide and how many distinct checkers it needs. */
export interface ApprovalLevel {
  checkerRoles: readonly string[];
  checkers: number;
  /** The legal entity whose own officer decides this level (PR-OH-22), when it names one. */
  entityRef?: string;
}

export const APPROVAL_MAX_LEVELS = 10;
export const APPROVAL_MAX_LEVEL_CHECKERS = 3;

/**
 * A pending request the signed-in principal may check now (PR-UDF-047, R1-D-200). What a checker's
 * list shows, and nothing more: **never** the sealed payload, its digest or data class, or the diff;
 * the checker opens the request with `get` (or the product's own screen) to see the change.
 */
export interface CheckableApproval {
  id: string;
  action: string;
  summary: string | null;
  riskClass: Risk;
  makerId: string;
  createdAt: Date;
  expiresAt: Date;
  /** The level now deciding (1-based), or null for a single-level request. */
  currentLevel: number | null;
  /** Distinct approvals the request needs in all (for a levelled request, the sum of its levels). */
  requiredCheckers: number;
  /** Approvals given so far (at every level). */
  approvals: number;
}

/** What a checker is shown before deciding: the request and the values it was made with. */
export interface OpenedApproval {
  record: ApprovalRecord;
  payload: Record<string, unknown>;
}

/** The ledger entry of one such read (PR-FBX-115). */
export const APPROVAL_OPEN_ACTION = "approvals.request.open";

export interface CheckablePage {
  items: CheckableApproval[];
  /** Opaque; pass it back as `cursor` for the next page. Null when there is none. */
  nextCursor: string | null;
}

export interface CheckableQuery {
  /** A `nextCursor` from the previous page. */
  cursor?: string;
  /** 1 to `CHECKABLE_MAX_LIMIT`; default `CHECKABLE_DEFAULT_LIMIT`. */
  limit?: number;
}

export const CHECKABLE_DEFAULT_LIMIT = 25;
export const CHECKABLE_MAX_LIMIT = 100;

/** The keyset position: `created_at` to the microsecond, in UTC, and the request id. */
const CURSOR_KEY = /^(2\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|(apr_[0-9A-HJKMNP-TV-Z]{26})$/;
const BASE64URL = /^[A-Za-z0-9_-]{1,128}$/;

const encodeCursor = (createdKey: string, id: string): string =>
  Buffer.from(`${createdKey}|${id}`, "utf8").toString("base64url");

/** A cursor `listCheckable` handed out, or a RangeError (a definite refusal) for any other. */
function decodeCursor(cursor: string): { createdKey: string; id: string } {
  const bad = () => new RangeError("invalid checkable-approvals cursor");
  if (typeof cursor !== "string" || !BASE64URL.test(cursor)) throw bad();
  const m = CURSOR_KEY.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  // Only the canonical encoding of a well-formed pair: no padding, trailing bits or other spelling.
  if (!m || encodeCursor(m[1]!, m[2]!) !== cursor) throw bad();
  // A real calendar time (no 30 February, no hour 24), so the database never sees a bad timestamp.
  const second = m[1]!.slice(0, 19);
  const t = new Date(`${second}Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 19) !== second) throw bad();
  return { createdKey: m[1]!, id: m[2]! };
}

function checkableLimit(limit: number | undefined): number {
  if (limit === undefined) return CHECKABLE_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > CHECKABLE_MAX_LIMIT)
    throw new RangeError(`limit is an integer from 1 to ${CHECKABLE_MAX_LIMIT}`);
  return limit;
}

export interface ActionPolicy {
  /** Roles that may check. Default: ORG_CHECKER, ORG_ADMIN, ORG_OWNER in a tenant; PLT_SECURITY_OFFICER, PLT_SUPER_ADMIN in a platform context. */
  checkerRoles?: readonly string[];
  /**
   * Roles that may check in a platform context, when they differ from `checkerRoles` (R1-D-86):
   * an action that adds product roles to its tenant checkers keeps the platform's own here.
   * Omitted: `checkerRoles`, else PLT_SECURITY_OFFICER and PLT_SUPER_ADMIN.
   */
  platformCheckerRoles?: readonly string[];
  /**
   * Named tenant functions (`FN:CRO`, …) a checker must also hold, any one of them (PR-FBX-20,
   * R1-D-39). The checker still needs one of `checkerRoles`; a function never replaces a role.
   */
  checkerFunctions?: readonly string[];
  /**
   * Only a person decides (PR-UDF-147; R1-D-642): no service, no break-glass session. The maker and
   * every checker are then compared under both their ids, the `tenancy.user` id and the subject.
   */
  peopleOnly?: boolean;
  /**
   * Runs in the executing transaction with the decrypted payload. `kernel` is the executor's own
   * kernel access for this one execution (Finbyx PR-FBX-54; R1-D-273), refused once it returns.
   */
  execute?: (
    tx: Tx,
    payload: Record<string, unknown>,
    request: ApprovalRecord,
    kernel: ApprovalExecutorKernel,
  ) => Promise<void>;
  /** Execute in the approving transaction when no delay applies (default true). */
  autoExecute?: boolean;
  /** Delay in minutes; never below the risk class minimum (IPB-02 §02.4.6.1). */
  delayMinutes?: number;
  /** Money-moving action: an R3 request on it expires after 72 hours (PL3-D-07). */
  financial?: boolean;
  /** Amount in minor units, for the tenant's `mc.dual_checker_above.<action>` (PL3-D-08). */
  amountOf?: (payload: Record<string, unknown>) => number | undefined;
  /**
   * Run a delayed request in the name of the person whose approval completed it, not the timer's
   * (Operations Hub PR-OH-24; R1-D-583). At that moment the person is checked again: active, still
   * holding what the last level asks for, and not the maker; if not, nothing runs and the request
   * waits for a person. Fixed on each request when it is made. Needs the engine's `approverNow`.
   */
  runDelayedAs?: "approver";
  /**
   * With `runDelayedAs`: the approver's units and branches for the run, as the product gives them at
   * sign-in. Nothing else it returns is used.
   */
  approverScope?: (
    tx: Tx,
    approver: { userId: string; entityId?: string },
  ) => Promise<ApproverScope | null>;
}

/** What set a delayed run off, for the ledger. */
export interface ApprovalRunTrigger {
  kind: "timer";
  /** The scheduled action (`sca_…`). */
  ref: string;
}

/**
 * What an approval executor may ask the kernel for, during its own execution only (R1-D-273).
 */
export interface ApprovalExecutorKernel {
  /**
   * Run `fn` read-only, inside the executing transaction, under the executor's context with its
   * branch scope set to exactly `opts.branchIds` (each granted to the caller, closed branches
   * included through `PgKernelOptions.branchGrants`). Ledgered `security.branch_scope.read` in the
   * executing transaction, naming this approval request; writes inside are refused. Throws
   * `KernelGuardError` once the executor has returned, or when the engine's kernel is not a
   * `PgKernel`; a refused request is `IPB-SEC-005`.
   */
  scopedBranchRead<T>(opts: ScopedBranchReadOptions, fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/**
 * The tenant's tighten-only maker-checker keys for one action (PL3-D-08). `@infrabyx/workflow`
 * reads them from settings; the engine only ever tightens with them.
 */
export interface TenantApprovalPolicy {
  /**
   * `mc.checker_roles.<action>`: narrows the action's checker roles; never widens them. Entries
   * `FN:<code>` require the checker to hold one of those named functions as well (R1-D-39).
   */
  checkerRoles?: readonly string[] | null;
  /** `mc.dual_checker_above.<action>`: above this amount two distinct checkers decide. */
  dualCheckerAbove?: number | null;
  /**
   * `mc.expiry_hours.<action>` (OWNER-QUESTIONS #106, R1-D-89): a shorter expiry, clamped to
   * [1 hour, the platform period]; it never lengthens the platform period.
   */
  expiryHours?: number | null;
}

/** Called inside the transaction of each transition, after the ledger entry. */
export interface ApprovalObserver {
  onRequested?(tx: Tx, r: ApprovalRecord): Promise<void>;
  onDecided?(tx: Tx, r: ApprovalRecord, decision: "approve" | "reject"): Promise<void>;
  onExecuted?(tx: Tx, r: ApprovalRecord): Promise<void>;
  onCancelled?(tx: Tx, r: ApprovalRecord): Promise<void>;
  onExpired?(tx: Tx, r: ApprovalRecord): Promise<void>;
  onReminded?(tx: Tx, r: ApprovalRecord): Promise<void>;
  onEscalated?(tx: Tx, r: ApprovalRecord, toRole: string): Promise<void>;
  /** A delayed request did not run because its approver failed the check; it waits for a person. */
  onStopped?(tx: Tx, r: ApprovalRecord): Promise<void>;
  /**
   * A decision was refused because the organisation's list of checkers for the action names no
   * possible role (OWNER-QUESTIONS #359). In a transaction of its own, after the refused one. `false`:
   * nothing was written, because an earlier message is still open.
   */
  onCheckerListRefused?(tx: Tx, p: CheckerListProblem): Promise<void | false>;
}

/** What the product's own check is asked about (LDC-95). */
export interface DecisionAsk {
  /**
   * What the person decides; null where nothing is decided yet and the answer is for the request as
   * a whole: a list, opening the request's values, or running a delayed one.
   */
  decision: "approve" | "reject" | null;
  /** The person's reason, as `decide` got it. */
  reason: string | null;
  /** The level now deciding (1-based), or null for a single-level request. */
  level: number | null;
}

/**
 * A product's own check of who may decide this one request (LDC-95; R1-D-740). `tx.ctx` is the
 * person. A text refuses (`IPB-UX-011`, the text as its detail), an error it returns is thrown as it
 * is, and nothing lets the platform's own rules go on. An error it throws is a fault: nothing is
 * decided, and a list fails.
 */
export type DecisionCheck = (
  tx: Tx,
  request: ApprovalRecord,
  ask: DecisionAsk,
) => Promise<string | Error | void>;

/** Ends the unit of a product's check, so that nothing of it stays. */
class CheckDone extends Error {}

/** Expiry periods (PL3-D-07): platform policy in code, never a tenant setting. */
export const APPROVAL_EXPIRY_HOURS = { default: 7 * 24, short: 72 } as const;
export const APPROVAL_REMINDER_HOURS = 24;
export const APPROVAL_ESCALATION_HOURS = 48;
export const APPROVAL_ESCALATION_ROLE = "ORG_ADMIN";

/** The shortest expiry a tenant may set (OWNER-QUESTIONS #106). */
export const APPROVAL_MIN_EXPIRY_HOURS = 1;

/**
 * 72 hours for every R4 and R5 request and for R3 on a financial action; 7 days otherwise. A
 * tenant's `mc.expiry_hours.<action>` may only shorten it, never below 1 hour (R1-D-89).
 */
export function expiryHoursFor(
  risk: Risk,
  financial: boolean,
  tenantHours?: number | null,
): number {
  const platform =
    risk === "R4" || risk === "R5" || (risk === "R3" && financial)
      ? APPROVAL_EXPIRY_HOURS.short
      : APPROVAL_EXPIRY_HOURS.default;
  if (tenantHours == null || !Number.isFinite(tenantHours)) return platform;
  return Math.min(platform, Math.max(APPROVAL_MIN_EXPIRY_HOURS, Math.floor(tenantHours)));
}

export interface ApprovalsEngineOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  outbox?: OutboxWriter;
  fieldCrypto?: FieldCrypto;
  pseudonymKey?: SecretKey;
  /** The tenant's `mc.*` keys for an action (PL3-D-08); omitted means the platform policy only. */
  tenantPolicy?: (ctx: KernelContext, action: string) => Promise<TenantApprovalPolicy>;
  observers?: readonly ApprovalObserver[];
  /**
   * The product's own check at the moment of a decision, for every action (LDC-95). It is asked last,
   * after every rule of the platform has let the person decide, in the deciding transaction, and reads
   * only: a write fails. So it can refuse and never allow more. `listCheckable`, `openForChecker` and
   * a person's run of a delayed request ask it too.
   */
  decisionCheck?: DecisionCheck;
  /**
   * A person's status and roles **now**, from the source the product signs people in with (PR-OH-24):
   * the platform does not keep `tenancy.membership.roles` in step with it. `memberStatus` fits only a
   * product that keeps that table itself. Null: no such person. `FN:` roles are ignored; named
   * functions are read from the platform's own table.
   */
  approverNow?: (
    tx: Tx,
    userId: string,
  ) => Promise<{ active: boolean; roles: readonly string[] } | null>;
}

/** Who checks an action that names no checker roles, in a tenant and in a platform context. */
export const DEFAULT_TENANT_CHECKERS: readonly string[] = ["ORG_CHECKER", "ORG_ADMIN", "ORG_OWNER"];
export const DEFAULT_PLATFORM_CHECKERS: readonly string[] = [
  "PLT_SECURITY_OFFICER",
  "PLT_SUPER_ADMIN",
];
/** The maker, the tenant's ORG_OWNER, or a PLT_SECURITY_OFFICER (IPB-02-80, A-04). */
const CANCEL_ROLES = ["ORG_OWNER", "PLT_SECURITY_OFFICER"];

interface Row {
  cancel_reason?: string | null;
  levels?: ApprovalLevel[] | null;
  run_delayed_as?: "approver" | null;
  approved_by?: string | null;
  approved_level?: number | null;
  approved_entity?: string | null;
  run_stopped_at?: Date | null;
  run_stop_reason?: ApprovalStopReason | null;
  id: string;
  tenant_id: string;
  action: string;
  risk_class: Risk;
  payload_digest: string;
  payload: Record<string, unknown> | null;
  payload_enc: Buffer | null;
  payload_key_id: string | null;
  payload_class: DataClass;
  summary: string | null;
  maker_id: string;
  state: ApprovalState;
  required_checkers: number;
  delay_minutes: number;
  approved_at: Date | null;
  delay_until: Date | null;
  executed_at: Date | null;
  created_at: Date;
  expires_at: Date | null;
  expired_at: Date | null;
  reminded_at: Date | null;
  escalated_at: Date | null;
  financial: boolean;
  diff: Record<string, unknown> | null;
}

/** The columns `listCheckable` reads: never the payload, its digest or class, or the diff. */
interface CheckableRow {
  id: string;
  action: string;
  summary: string | null;
  risk_class: Risk;
  maker_id: string;
  created_at: Date;
  expires_at: Date;
  required_checkers: number;
  levels: ApprovalLevel[] | null;
  created_key: string;
  approvals: number;
}

/** Who is deciding, with what the platform's tables say of them read once per call. */
interface Checker {
  roles: readonly string[];
  person(): Promise<CheckerPerson | null>;
  /** The functions they hold for exactly this entity. */
  officerOf(entityRef: string): Promise<readonly string[]>;
  /** The action's own rule, tested with these roles (kept per action and entity). */
  actionRule(
    action: string,
    entityRef: string | null,
    roles: readonly string[],
  ): Promise<IpbError | null>;
}

/** Undoes a delayed run whose approver no longer passes; caught by `executeAsApprover` only. */
class ApproverCheckFailed extends Error {
  constructor(readonly reason: ApprovalStopReason) {
    super(reason);
  }
}

/** Requests made before tenancy 0002 have no `expires_at`: they expire 7 days after creation. */
const expiresAtOf = (r: Row): Date =>
  r.expires_at ?? new Date(r.created_at.getTime() + APPROVAL_EXPIRY_HOURS.default * 3_600_000);

/** Which level decides now and how many approvals it has, from the decisions at each level. */
function levelProgress(
  levels: readonly ApprovalLevel[] | null | undefined,
  approvals: ReadonlyMap<number, number>,
): { current: number | null; done: number } {
  if (!levels?.length) return { current: null, done: 0 };
  for (let i = 0; i < levels.length; i++) {
    const done = approvals.get(i + 1) ?? 0;
    if (done < levels[i]!.checkers) return { current: i + 1, done };
  }
  return { current: null, done: 0 };
}

const toRecord = (r: Row, approvals: ReadonlyMap<number, number> = new Map()): ApprovalRecord => ({
  id: r.id,
  tenantId: r.tenant_id,
  action: r.action,
  riskClass: r.risk_class,
  payloadDigest: r.payload_digest,
  payloadClass: r.payload_class,
  summary: r.summary,
  makerId: r.maker_id,
  state: r.expired_at ? "expired" : r.state,
  requiredCheckers: r.required_checkers,
  delayMinutes: r.delay_minutes,
  approvedAt: r.approved_at,
  delayUntil: r.delay_until,
  executedAt: r.executed_at,
  createdAt: r.created_at,
  expiresAt: expiresAtOf(r),
  remindedAt: r.reminded_at,
  escalatedAt: r.escalated_at,
  financial: r.financial,
  diff: r.diff,
  cancelReason: r.cancel_reason ?? null,
  levels: r.levels?.length ? r.levels : null,
  runDelayedAs: r.run_delayed_as ?? null,
  approvedBy: r.approved_by ?? null,
  runStoppedAt: r.run_stopped_at ?? null,
  runStopReason: r.run_stop_reason ?? null,
  ...(() => {
    const p =
      r.state === "pending" && !r.expired_at
        ? levelProgress(r.levels, approvals)
        : { current: null, done: 0 };
    return { currentLevel: p.current, currentLevelApprovals: p.done };
  })(),
});

/** Approved, but a person is to run it (or cancel it): the last level's people may. */
const toBeRun = (r: ApprovalRecord): boolean =>
  r.runStoppedAt !== null || (r.state === "approved" && r.runDelayedAs === "approver");

/** The level whose people are to act: the open one, or the last one of a request to be run. */
const turnOf = (r: ApprovalRecord): number | null =>
  r.levels ? (r.currentLevel ?? (toBeRun(r) ? r.levels.length : null)) : null;

const ENCRYPTED: readonly DataClass[] = ["CONFIDENTIAL", "REGULATED"];

/** A cancellation reason: 1 to 500 characters, no control characters other than tab and line breaks. */
function validReason(r: string): boolean {
  if (r.trim().length < 1 || r.length > 500) return false;
  for (const ch of r) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return false;
  }
  return true;
}

/** The checker diff as stored: values only when the payload is PUBLIC or INTERNAL. */
function storedDiff(
  diff: ApprovalRequestInput["diff"],
  cls: DataClass,
): Record<string, unknown> | null {
  if (!diff) return null;
  if (!ENCRYPTED.includes(cls)) return { before: diff.before, after: diff.after };
  const fields = new Set([...Object.keys(diff.before ?? {}), ...Object.keys(diff.after)]);
  return { fields: [...fields].sort() };
}

export function riskPolicyFor(action: string, risk: Risk): RiskPolicy {
  return action === TENANT_DELETE_ACTION ? TENANT_DELETE_POLICY : RISK_POLICY[risk];
}

/** What every mandate approval keeps whatever the product registers (R1-D-66). */
const MANDATE_POLICY_FIXED = {
  autoExecute: false,
  financial: true,
  amountOf: (p: Record<string, unknown>) =>
    typeof p.maxAmountMinor === "number" ? p.maxAmountMinor : undefined,
} satisfies ActionPolicy;
const MANDATE_POLICY: ActionPolicy = { ...MANDATE_POLICY_FIXED };

export class ApprovalsEngine implements ApprovalGateway {
  private readonly policies = new Map<string, ActionPolicy>();
  constructor(private readonly o: ApprovalsEngineOptions) {
    this.policies.set(MANDATE_APPROVAL_ACTION, MANDATE_POLICY);
  }

  /**
   * Register checker roles and the executor for an action. The mandate action (R1-D-66) is
   * registered already; a product may narrow its checkers or lengthen its delay, but it is never
   * executed on approval and has no executor: only `consumeMandateApproval` uses it.
   */
  register(action: string, policy: ActionPolicy): this {
    if (action === MANDATE_APPROVAL_ACTION) {
      if (policy.execute || policy.autoExecute)
        throw new Error(`${action} is consumed by the mandate adapter, never executed`);
      if (policy.runDelayedAs) throw new Error(`${action} never runs in its approver's name`);
      this.policies.set(action, { ...policy, ...MANDATE_POLICY_FIXED });
      return this;
    }
    if (policy.runDelayedAs && !this.o.approverNow)
      throw new Error(`${action}: runDelayedAs needs the engine's approverNow`);
    if (policy.approverScope && !policy.runDelayedAs)
      throw new Error(`${action}: approverScope is for runDelayedAs`);
    this.policies.set(action, policy);
    return this;
  }

  /** Create a request inside the caller's mutation (ApprovalGateway, IPB-SEC-006 flow). */
  async request(tx: Tx, input: ApprovalRequestInput): Promise<{ id: string }> {
    const ctx = tx.ctx;
    const risk = riskPolicyFor(input.action, input.riskClass);
    if (isAgentPrincipal(ctx) && !risk.agentMayMake) {
      throw new IpbError("IPB-SEC-004", {
        detail: `agents may not make ${input.riskClass} requests`,
        meta: { action: input.action },
      });
    }
    const policy = this.policies.get(input.action) ?? {};
    const delay = Math.max(policy.delayMinutes ?? risk.defaultDelayMinutes, risk.minDelayMinutes);
    const tenant = (await this.o.tenantPolicy?.(ctx, input.action)) ?? {};
    const amount = policy.amountOf?.(input.payload);
    const dual =
      tenant.dualCheckerAbove != null && amount !== undefined && amount > tenant.dualCheckerAbove;
    const base = Math.max(risk.checkers, dual ? 2 : 1);
    const levels = input.levels
      ? await this.levelsFor(ctx, input.action, input.levels, base)
      : null;
    const checkers = levels ? levels.reduce((n, l) => n + l.checkers, 0) : base;
    const financial = policy.financial === true;
    const cls = input.payloadDataClass ?? "INTERNAL";
    if (cls === "SECRET") throw new Error("SECRET data never enters an approval payload");
    const id = newId("apr");
    // Refuses what is not JSON; the digest is then taken of what is stored, so that it can be
    // compared with what is read back (PR-LD-33).
    canonicalDigest(input.payload);
    let payload: string | null = JSON.stringify(input.payload);
    let digest = canonicalDigest(JSON.parse(payload));
    let enc: Buffer | null = null;
    let keyId: string | null = null;
    if (SEALED_CLASSES.includes(cls)) {
      if (!this.o.fieldCrypto) throw new Error(`${cls} approval payloads need FieldCrypto`);
      const part = toHex(randomBytes(32));
      digest = digestWith(part, JSON.parse(payload));
      const sealed = await this.o.fieldCrypto.encryptField(
        ctx.tenantId,
        cls,
        `s1.${part}.${payload}`,
        { table: "tenancy.approval_request", column: "payload", rowId: id },
      );
      enc = Buffer.from(sealed.enc);
      keyId = sealed.keyId;
      payload = null;
    }
    await tx.query(
      `insert into tenancy.approval_request
         (id, tenant_id, action, risk_class, payload_digest, payload, payload_enc, payload_key_id, payload_class,
          summary, maker_id, maker_type, required_checkers, delay_minutes, financial, diff, expires_at,
          levels, run_delayed_as)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb,
               now() + make_interval(hours => $17), $18::jsonb, $19)`,
      [
        id,
        ctx.tenantId,
        input.action,
        input.riskClass,
        digest,
        payload,
        enc,
        keyId,
        cls,
        input.summary ?? null,
        ctx.principal.id,
        ctx.principal.type,
        checkers,
        delay,
        financial,
        JSON.stringify(storedDiff(input.diff, cls)),
        expiryHoursFor(input.riskClass, financial, tenant.expiryHours),
        levels ? JSON.stringify(levels) : null,
        policy.runDelayedAs && delay > 0 && ctx.scope !== "platform" ? policy.runDelayedAs : null,
      ],
    );
    await this.o.audit.record(tx, {
      action: "approvals.request.create",
      resourceType: "approval_request",
      resourceId: id,
      after: {
        action: input.action,
        risk_class: input.riskClass,
        payload_digest: digest,
        ...(levels ? { levels: levels.length } : {}),
      },
    });
    await this.emit(tx, "ApprovalRequested", {
      request_id: id,
      action: input.action,
      risk_class: input.riskClass,
      maker_id: ctx.principal.id,
      state: "pending",
    });
    if (this.o.observers?.length) {
      const rec = toRecord(await this.load(tx, id, false));
      for (const ob of this.o.observers) await ob.onRequested?.(tx, rec);
    }
    return { id };
  }

  async get(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    return this.o.kernel.read(ctx, async (tx) => this.record(tx, await this.load(tx, id, false)));
  }

  /**
   * Whether the request was made with exactly this payload, sealed or not (R1-D-678). For code that
   * makes the payload again from its own record; `payloadDigest` cannot answer it for a sealed one.
   * An altered request is refused. Not for a person's guess: it would tell them what is sealed.
   */
  async covers(ctx: KernelContext, id: string, payload: unknown): Promise<boolean> {
    return this.o.kernel.read(
      ctx,
      async (tx) =>
        canonicalDigest(await this.payloadOf(tx, await this.load(tx, id, false))) ===
        canonicalDigest(payload),
    );
  }

  /**
   * The tenant's pending, unexpired requests that `ctx`'s principal may check now (Udofin
   * PR-UDF-047, R1-D-200), oldest first, paged by `(created_at, id)`: not the principal's own
   * (maker ≠ checker), not one they have decided, and only where `decide`'s own rule
   * (`checkerRefusal`: the action's checker roles after the tenant's narrowing and its functions,
   * and the open level's roles) lets them decide. It only lists: who may check, the levels and
   * every decision path are unchanged, and `decide` still checks everything again. Read through the
   * kernel, so RLS keeps it to the tenant. An agent never checks (IPB-02-10), so it gets an empty
   * list. A bad `cursor` or `limit` is refused with a RangeError before any read.
   */
  async listCheckable(ctx: KernelContext, q: CheckableQuery = {}): Promise<CheckablePage> {
    const limit = checkableLimit(q.limit);
    let after = q.cursor === undefined ? null : decodeCursor(q.cursor);
    if (isAgentPrincipal(ctx)) return { items: [], nextCursor: null };
    const me = ctx.principal.id;
    return this.o.kernel.read(ctx, async (tx) => {
      // The action rule (roles after the tenant's narrowing, functions) and what the person holds for
      // an entity are read once per call.
      const who = this.checkerOf(tx);
      const open = await tx.query<{ action: string }>(
        `select distinct action from tenancy.approval_request
          where state = 'pending' and expired_at is null and maker_id <> $1`,
        [me],
      );
      const actions: string[] = [];
      for (const { action } of open.rows)
        if (!(await who.actionRule(action, null, who.roles))) actions.push(action);
      const found: (CheckableApproval & { key: string })[] = [];
      const batch = limit + 1;
      for (;;) {
        const r = await tx.query<CheckableRow>(
          `select r.id, r.action, r.summary, r.risk_class, r.maker_id, r.created_at,
                  coalesce(r.expires_at, r.created_at + make_interval(hours => $2)) as expires_at,
                  r.required_checkers, r.levels,
                  to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_key,
                  (select count(*) from tenancy.approval_decision d
                    where d.request_id = r.id and d.decision = 'approve')::int as approvals
             from tenancy.approval_request r
            where r.state = 'pending' and r.expired_at is null
              and coalesce(r.expires_at, r.created_at + make_interval(hours => $2)) > now()
              and r.maker_id <> $1
              and not exists (select 1 from tenancy.approval_decision d
                               where d.request_id = r.id and d.checker_id = $1)
              and (r.levels is not null or r.action = any($3::text[]))
              and ($4::timestamptz is null or (r.created_at, r.id) > ($4::timestamptz, $5::text))
            order by r.created_at, r.id
            limit $6`,
          [
            me,
            APPROVAL_EXPIRY_HOURS.default,
            actions,
            after?.createdKey ?? null,
            after?.id ?? null,
            batch,
          ],
        );
        const levelled = r.rows.filter((x) => x.levels?.length).map((x) => x.id);
        const byLevel = new Map<string, Map<number, number>>();
        if (levelled.length) {
          const lv = await tx.query<{ request_id: string; level: number; n: number }>(
            `select request_id, level, count(*)::int as n from tenancy.approval_decision
              where request_id = any($1::text[]) and decision = 'approve' and level is not null
              group by request_id, level`,
            [levelled],
          );
          for (const x of lv.rows) {
            const m = byLevel.get(x.request_id) ?? new Map<number, number>();
            m.set(Number(x.level), Number(x.n));
            byLevel.set(x.request_id, m);
          }
        }
        for (const x of r.rows) {
          const level = levelProgress(x.levels, byLevel.get(x.id) ?? new Map()).current;
          if (await this.checkerRefusal(who, x, level)) continue;
          if (await this.listedOut(tx, x.id, level)) continue;
          found.push({
            id: x.id,
            action: x.action,
            summary: x.summary,
            riskClass: x.risk_class,
            makerId: x.maker_id,
            createdAt: x.created_at,
            expiresAt: x.expires_at,
            currentLevel: level,
            requiredCheckers: x.required_checkers,
            approvals: Number(x.approvals),
            key: encodeCursor(x.created_key, x.id),
          });
          if (found.length > limit) break;
        }
        const last = r.rows[r.rows.length - 1];
        if (found.length > limit || r.rows.length < batch || !last) break;
        after = { createdKey: last.created_key, id: last.id };
      }
      const page = found.slice(0, limit);
      return {
        items: page.map(({ key: _key, ...item }) => item),
        nextCursor: found.length > limit ? (page[page.length - 1]?.key ?? null) : null,
      };
    });
  }

  /**
   * The values of a pending request, opened for a person who may decide it now (Finbyx PR-FBX-115):
   * the same rule as `decide`, and under both the person's ids. A request above INTERNAL keeps only
   * the names of its changed fields in `diff`, so without this a checker sees no amount or date. Each
   * call writes one ledger entry that names the request, never a value, and answers only once that
   * entry is committed; so it is refused inside an ambient mutation. Never an agent, a service, an
   * elevated or a break-glass session. An altered request is refused, as in `decide`.
   */
  async openForChecker(ctx: KernelContext, id: string): Promise<OpenedApproval> {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", { detail: "an agent never opens a request" });
    if (ctx.principal.type !== "user" || ctx.act || ctx.breakGlassGrantId || ctx.elevationGrantId)
      throw new IpbError("IPB-SEC-005", {
        detail: "a request is opened by the person who may decide it, as themselves",
      });
    if (joinsAmbient(this.o.kernel, ctx))
      throw new KernelGuardError(
        "a request is opened outside an ambient mutation: its entry must outlive that one",
      );
    return this.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, false);
        await this.assertNotExpired(tx, row);
        if (row.state !== "pending") throw new ConflictError(`approval ${id} is ${row.state}`);
        const who = this.checkerOf(tx);
        const person = await who.person();
        const mine = [
          ctx.principal.id,
          ...(ctx.principal.subject ? [ctx.principal.subject] : []),
          ...(person ? [person.userId, person.subject] : []),
        ];
        if (mine.includes(row.maker_id))
          throw new IpbError("IPB-SEC-007", { meta: { request_id: id } });
        const record = await this.record(tx, row);
        const refusal = await this.checkerRefusal(who, row, record.currentLevel);
        if (refusal) throw refusal;
        const decided = await tx.query(
          "select 1 from tenancy.approval_decision where request_id = $1 and checker_id = any($2::text[])",
          [id, mine],
        );
        if (decided.rows.length) throw new ConflictError("this checker has already decided");
        await this.assertProductAllows(tx, row, {
          decision: null,
          reason: null,
          level: record.currentLevel,
        });
        const payload = await this.payloadOf(tx, row);
        await this.o.audit.record(tx, {
          action: APPROVAL_OPEN_ACTION,
          resourceType: "approval_request",
          resourceId: id,
          after: {
            action: row.action,
            payload_class: row.payload_class,
            ...(record.currentLevel !== null ? { level: record.currentLevel } : {}),
          },
        });
        return { record, payload };
      },
      { action: APPROVAL_OPEN_ACTION },
    );
  }

  /** Approve or reject. Agents never check (IPB-02-10); the maker never checks (IPB-SEC-007). */
  async decide(
    ctx: KernelContext,
    id: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<ApprovalRecord> {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", { detail: "agents are makers only" });
    return this.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        await this.assertNotExpired(tx, row);
        if (row.state !== "pending") throw new ConflictError(`approval ${id} is ${row.state}`);
        if (row.maker_id === ctx.principal.id)
          throw new IpbError("IPB-SEC-007", { meta: { request_id: id } });
        // Ordered levels (PR-LDC-38): the checker decides at the level now open.
        const level = levelProgress(row.levels, await this.approvalsByLevel(tx, id)).current;
        const entityRef = level === null ? undefined : row.levels![level - 1]!.entityRef;
        const who = this.checkerOf(tx);
        const refusal = await this.checkerRefusal(who, row, level);
        if (refusal) throw refusal;
        // An altered request can be refused, never approved. A sealed one is opened when it runs.
        if (decision === "approve") this.assertUnaltered(row);
        // Where any level names an entity, a person is one person under both their ids at every level.
        const peopleOnly = this.policies.get(row.action)?.peopleOnly === true;
        const person =
          peopleOnly || row.run_delayed_as || row.levels?.some((l) => l.entityRef)
            ? await who.person()
            : null;
        const ownSubject = peopleOnly ? ctx.principal.subject : undefined;
        if ((person && isPerson(person, row.maker_id)) || ownSubject === row.maker_id)
          throw new IpbError("IPB-SEC-007", { meta: { request_id: id } });
        const runsAsApprover = decision === "approve" && row.run_delayed_as === "approver";
        // The approver it may later run as passes the later check now, or cannot approve.
        const approvedEntity = entityRef ?? ctx.entityId ?? null;
        if (runsAsApprover) {
          const now = await this.approverCheck(tx, row, {
            userId: person?.userId ?? null,
            level,
            entity: approvedEntity,
          });
          if (typeof now === "string")
            throw now === "approver_is_maker"
              ? new IpbError("IPB-SEC-007", { meta: { request_id: id } })
              : new IpbError("IPB-UX-011", {
                  detail:
                    "this change later runs in its approver's name, which the approver must be able to",
                  meta: { request_id: id, reason: now },
                });
        }
        const dup = await tx.query(
          "select 1 from tenancy.approval_decision where request_id = $1 and checker_id = any($2::text[])",
          [
            id,
            [
              ctx.principal.id,
              ...(person ? [person.userId, person.subject] : []),
              ...(ownSubject ? [ownSubject] : []),
            ],
          ],
        );
        if (dup.rows.length) throw new ConflictError("this checker has already decided");
        await this.assertProductAllows(tx, row, { decision, reason: reason ?? null, level });
        await tx.query(
          `insert into tenancy.approval_decision (request_id, tenant_id, maker_id, checker_id, decision, reason, level)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, ctx.tenantId, row.maker_id, ctx.principal.id, decision, reason ?? null, level],
        );
        let next: Row;
        if (decision === "reject") {
          next = await this.update(tx, id, "state = 'rejected'");
        } else {
          const n = await tx.query<{ n: string }>(
            "select count(*) as n from tenancy.approval_decision where request_id = $1 and decision = 'approve'",
            [id],
          );
          const complete = row.levels?.length
            ? levelProgress(row.levels, await this.approvalsByLevel(tx, id)).current === null
            : Number(n.rows[0]?.n) >= row.required_checkers;
          next = complete
            ? await this.update(
                tx,
                id,
                `state = 'approved', approved_at = now(),
                 delay_until = now() + make_interval(mins => delay_minutes),
                 approved_by = $2, approved_level = $3, approved_entity = $4`,
                runsAsApprover ? [person!.userId, level, approvedEntity] : [null, null, null],
              )
            : row;
        }
        await this.o.audit.record(tx, {
          action: `approvals.request.${decision}`,
          resourceType: "approval_request",
          resourceId: id,
          before: { state: row.state },
          after: {
            state: next.state,
            ...(level !== null ? { level } : {}),
            ...(entityRef ? { entity_ref: entityRef } : {}),
          },
        });
        await this.emit(tx, "ApprovalDecided", {
          request_id: id,
          action: row.action,
          risk_class: row.risk_class,
          maker_id: row.maker_id,
          state: next.state,
          checker_id: ctx.principal.id,
          delay_until: next.delay_until?.toISOString() ?? null,
        });
        const rec = await this.record(tx, next);
        for (const ob of this.o.observers ?? []) await ob.onDecided?.(tx, rec, decision);
        const policy = this.policies.get(row.action);
        if (
          next.state === "approved" &&
          next.delay_minutes === 0 &&
          policy?.execute &&
          policy.autoExecute !== false
        ) {
          next = await this.runExecutor(tx, next);
        }
        return await this.record(tx, next);
      },
      { action: `approvals.request.${decision}` },
    );
  }

  /** Execute an approved request once its delay window has passed (IPB-SEC-008 before that). */
  async execute(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    return this.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        await this.assertRunnable(tx, row);
        await this.assertMayRun(tx, row);
        return toRecord(await this.runExecutor(tx, row));
      },
      { action: "approvals.request.execute" },
    );
  }

  /**
   * Run a delayed request for the timers' service only (PR-EQ-056; R1-D-628): in platform scope where
   * it was approved in platform scope, for this one run, and otherwise as `execute`.
   */
  async executeDue(
    ctx: KernelContext,
    id: string,
    trigger: ApprovalRunTrigger,
  ): Promise<ApprovalRecord> {
    this.assertTimer(ctx);
    return this.inScopeOf(ctx, id, (run) =>
      this.mutate(
        run,
        async (tx) => {
          const row = await this.load(tx, id, true);
          await this.assertRunnable(tx, row);
          await this.assertMayRun(tx, row);
          return toRecord(await this.runExecutor(tx, row, dueRun(run, trigger)));
        },
        { action: "approvals.request.execute" },
        { ctx, run: { trigger: { ...trigger } } },
      ),
    );
  }

  private assertTimer(ctx: KernelContext): void {
    if (ctx.principal.type !== "service" || !ctx.principal.roles.includes("SVC_WORKFLOW"))
      throw new IpbError("IPB-SEC-005", {
        detail: "only the workflow timers run a delayed change",
      });
  }

  /**
   * `fn` with the timer's context for one run. Platform scope only for a request of the platform's
   * own tenant that is approved, and whose every approval was given in platform scope (written by the
   * database, `tenancy/0050`); decisions are never changed, and `state` is checked again in the run.
   */
  private async inScopeOf<T>(
    ctx: KernelContext,
    id: string,
    fn: (run: KernelContext) => Promise<T>,
  ): Promise<T> {
    const platform =
      ctx.tenantId === PLATFORM_TENANT_ID &&
      (await this.o.kernel.read(ctx, async (tx) => {
        const r = await tx.query<{ all: boolean | null }>(
          `select bool_and(d.scope = 'platform') as all
             from tenancy.approval_request a
             join tenancy.approval_decision d on d.request_id = a.id and d.decision = 'approve'
            where a.id = $1 and a.state = 'approved' and a.expired_at is null`,
          [id],
        );
        return r.rows[0]?.all === true;
      }));
    return platform ? inApprovedRun(ctx, fn) : fn(ctx);
  }

  /**
   * Run a delayed request in its approver's name (PR-OH-24; R1-D-583), for the timers' service only.
   * The person is checked in the service's transaction and again, with their rows locked, in the one
   * that runs the change. When a check fails nothing runs: the request is stopped, its observers are
   * told, and from then on only a person runs or cancels it. The record says which
   * (`runStoppedAt`). A fault throws, so the timer tries again with every check.
   */
  async executeAsApprover(
    ctx: KernelContext,
    id: string,
    trigger: ApprovalRunTrigger,
  ): Promise<ApprovalRecord> {
    this.assertTimer(ctx);
    const mine = async (tx: Tx): Promise<Row> => {
      const row = await this.load(tx, id, true);
      await this.assertRunnable(tx, row);
      if (row.run_delayed_as !== "approver" || row.run_stopped_at)
        throw new ConflictError(`approval ${id} does not run by itself`);
      return row;
    };
    const check = async (tx: Tx, row: Row, lock: boolean) =>
      this.approverCheck(tx, row, {
        userId: row.approved_by ?? null,
        level: row.approved_level ?? null,
        entity: row.approved_entity ?? null,
        lock,
      });
    const first = await this.mutate(
      ctx,
      async (tx): Promise<ApprovalRecord | KernelContext> => {
        const row = await mine(tx);
        const c = await check(tx, row, false);
        if (typeof c === "string") return this.stopRun(tx, row, c, trigger);
        const entityId = row.approved_entity ?? undefined;
        const scope = await this.policies
          .get(row.action)
          ?.approverScope?.(tx, { userId: c.person.userId, ...(entityId ? { entityId } : {}) });
        await this.o.audit.record(tx, {
          action: "approvals.request.recheck",
          resourceType: "approval_request",
          resourceId: id,
          after: { approver: c.person.userId, trigger: { ...trigger } },
        });
        return {
          ...pickScope(scope),
          tenantId: ctx.tenantId,
          ...(entityId ? { entityId } : {}),
          ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
          principal: {
            id: c.person.userId,
            subject: c.person.subject,
            type: "user",
            roles: c.roles,
          },
        };
      },
      { action: "approvals.request.recheck" },
    );
    if (!("principal" in first)) return first;
    try {
      return await this.mutate(
        first,
        async (tx) => {
          const row = await mine(tx);
          const c = await check(tx, row, true);
          if (typeof c === "string") throw new ApproverCheckFailed(c);
          const level = row.approved_level ?? null;
          if (await this.productRefusal(tx, row, { decision: null, reason: null, level }))
            throw new ApproverCheckFailed("approver_role");
          return toRecord(
            await this.runExecutor(tx, row, {
              trigger: { ...trigger },
              fired_by: ctx.principal.id,
            }),
          );
        },
        { action: "approvals.request.execute" },
        { ctx, run: { trigger: { ...trigger } } }, // the timer's refusal, not the approver's
      );
    } catch (e) {
      if (!(e instanceof ApproverCheckFailed)) throw e;
      return this.o.kernel.mutate(
        ctx,
        async (tx) => this.stopRun(tx, await mine(tx), e.reason, trigger),
        {
          action: "approvals.request.stop",
        },
      );
    }
  }

  /** Approved, not expired, past its delay, and not the mandate adapter's to use. */
  private async assertRunnable(tx: Tx, row: Row): Promise<void> {
    if (row.expired_at) throw new IpbError("IPB-UX-012", { meta: { request_id: row.id } });
    if (row.state !== "approved") throw new ConflictError(`approval ${row.id} is ${row.state}`);
    if (row.action === MANDATE_APPROVAL_ACTION)
      throw new ConflictError(`approval ${row.id} is consumed only by the mandate adapter`);
    if (row.delay_until && !(await this.isDue(tx, row.delay_until)))
      throw new IpbError("IPB-SEC-008", {
        meta: { request_id: row.id, delay_until: row.delay_until.toISOString() },
      });
  }

  /**
   * A request that runs in its approver's name, or that was stopped, is run only by a person who may
   * check it, by any path. Read from the request, so removing the option does not loosen it.
   */
  private async assertMayRun(tx: Tx, row: Row): Promise<void> {
    if (!row.run_delayed_as && !row.run_stopped_at) return;
    const who = this.checkerOf(tx);
    const person = await who.person();
    if (!person)
      throw new IpbError("IPB-UX-011", {
        detail: "this change is run by a person who may check it, never by a service",
        meta: { request_id: row.id },
      });
    if (isPerson(person, row.maker_id) || row.maker_id === tx.ctx.principal.id)
      throw new IpbError("IPB-SEC-007", { meta: { request_id: row.id } });
    const level = row.approved_level ?? (row.levels?.length || null);
    const refusal = await this.checkerRefusal(who, row, level);
    if (refusal) throw refusal;
    await this.assertProductAllows(tx, row, { decision: null, reason: null, level });
  }

  /** Whether the approver still may: the person and what they hold now, or why not. */
  private async approverCheck(
    tx: Tx,
    row: Row,
    o: { userId: string | null; level: number | null; entity: string | null; lock?: boolean },
  ): Promise<ApprovalStopReason | { person: CheckerPerson; roles: string[] }> {
    if (!o.userId || !this.o.approverNow) return "approver_unknown";
    const person = await activeMember(tx, o.userId, o.lock);
    if (!person) return "approver_inactive";
    if (isPerson(person, row.maker_id)) return "approver_is_maker";
    const now = await this.o.approverNow(tx, person.userId);
    if (!now?.active) return "approver_inactive";
    const base = withoutFunctions(now.roles);
    const roles = [
      ...base,
      ...(await functionsHeld(tx, person.userId, o.entity, {
        exact: false,
        ...(o.lock ? { lock: true } : {}),
      })),
    ];
    const refused = await this.checkerRefusal(
      this.checkerOf(tx, { roles, person: async () => person }),
      row,
      o.level,
    );
    // The approver is not at fault for an unusable list: it is reported, and the timer tries again.
    if (refused instanceof CheckerRuleError) throw refused;
    return refused ? "approver_role" : { person, roles };
  }

  /** Record that a delayed request was not run and now waits for a person. */
  private async stopRun(
    tx: Tx,
    row: Row,
    reason: ApprovalStopReason,
    trigger: ApprovalRunTrigger,
  ): Promise<ApprovalRecord> {
    const next = await this.update(tx, row.id, "run_stopped_at = now(), run_stop_reason = $2", [
      reason,
    ]);
    await this.o.audit.record(tx, {
      action: "approvals.request.stop",
      resourceType: "approval_request",
      resourceId: row.id,
      after: { reason, approver: row.approved_by ?? null, trigger: { ...trigger } },
    });
    const rec = toRecord(next);
    for (const ob of this.o.observers ?? []) await ob.onStopped?.(tx, rec);
    return rec;
  }

  /**
   * Cancel a pending or approved request: the maker, the tenant's ORG_OWNER or PLT_SECURITY_OFFICER
   * (IPB-02-AT-12), with an optional reason (1 to 500 characters).
   */
  async cancel(ctx: KernelContext, id: string, reason?: string): Promise<ApprovalRecord> {
    return this.o.kernel.mutate(ctx, (tx) => this.cancelRow(tx, ctx, id, reason ?? null), {
      action: "approvals.request.cancel",
    });
  }

  /**
   * Cancel inside the caller's own transaction (LawDocsComply PR-LDC-37, R1-D-120): so a product
   * can withdraw a request in the same transaction as the change that made it unnecessary. The same
   * rules as `cancel` (the maker, ORG_OWNER or PLT_SECURITY_OFFICER; pending or approved, never
   * expired or executed), plus a required reason, and never an agent. The checker's inbox item and
   * any scheduled action close in this transaction (the observers), and the cancellation is ledgered
   * in it (the ledger keeps only the digest of the state and reason; the text stays on the request).
   */
  async cancelIn(tx: Tx, id: string, reason: string): Promise<ApprovalRecord> {
    if (isAgentPrincipal(tx.ctx))
      throw new IpbError("IPB-SEC-004", { detail: "an agent cannot cancel an approval" });
    return this.cancelRow(tx, tx.ctx, id, reason);
  }

  private async cancelRow(
    tx: Tx,
    ctx: KernelContext,
    id: string,
    reason: string | null,
  ): Promise<ApprovalRecord> {
    if (reason !== null && !validReason(reason))
      throw new RangeError("a cancellation reason is 1 to 500 characters of text");
    const row = await this.load(tx, id, true);
    if (row.tenant_id !== tx.ctx.tenantId) throw new NotFoundError("approval request");
    if (row.expired_at) throw new IpbError("IPB-UX-012", { meta: { request_id: id } });
    if (row.state !== "pending" && row.state !== "approved")
      throw new ConflictError(`approval ${id} is ${row.state}`);
    const may =
      row.maker_id === ctx.principal.id ||
      ctx.principal.roles.some((r) => CANCEL_ROLES.includes(r));
    if (!may)
      throw new IpbError("IPB-UX-011", {
        detail: "only the maker, ORG_OWNER or PLT_SECURITY_OFFICER may cancel",
      });
    const next = await this.update(
      tx,
      id,
      "state = 'cancelled', cancelled_by = $2, cancel_reason = $3",
      [ctx.principal.id, reason],
    );
    await this.o.audit.record(tx, {
      action: "approvals.request.cancel",
      resourceType: "approval_request",
      resourceId: id,
      before: { state: row.state },
      after: {
        state: "cancelled",
        ...(reason !== null ? { reason } : {}),
      },
    });
    await this.emit(tx, "ApprovalCancelled", {
      request_id: id,
      action: row.action,
      risk_class: row.risk_class,
      maker_id: row.maker_id,
      state: "cancelled",
    });
    for (const ob of this.o.observers ?? []) await ob.onCancelled?.(tx, toRecord(next));
    return toRecord(next);
  }

  /**
   * Consume an approved mandate request once (owner answer #100's gap; R1-D-66). The mandate
   * adapter calls this before any vendor call. Refused unless the request is on
   * `MANDATE_APPROVAL_ACTION` at R3 or above, approved and past its delay, not yet consumed, in
   * `ctx`'s tenant, and its payload is exactly `subject`. Then it is marked executed (consumed) and
   * ledgered in the same transaction, under the row lock, so two calls cannot both consume it.
   */
  async consumeMandateApproval(
    ctx: KernelContext,
    approvalRef: string,
    subject: MandateApprovalSubject,
  ): Promise<ApprovalRecord> {
    const want = MandateApprovalSubject.parse(subject);
    function refuse(reason: string, detail: string): never {
      throw new IpbError("IPB-UX-004", {
        detail: `mandate approval refused: ${detail}`,
        meta: { reason, request_id: approvalRef },
      });
    }
    if (isAgentPrincipal(ctx)) refuse("agent", "agents never move money (IPB-02-10)");
    return this.mutate(
      ctx,
      async (tx) => {
        let row: Row;
        try {
          row = await this.load(tx, approvalRef, true);
        } catch (e) {
          // Row-level security hides another tenant's request: the same answer as no request.
          if (e instanceof NotFoundError) refuse("not_found", "no such request in this tenant");
          throw e;
        }
        if (row.tenant_id !== ctx.tenantId) refuse("other_tenant", "another tenant's request");
        if (row.action !== MANDATE_APPROVAL_ACTION)
          refuse("other_action", `the request is not on ${MANDATE_APPROVAL_ACTION}`);
        if (!["R3", "R4", "R5"].includes(row.risk_class))
          refuse("risk_class", "a mandate approval is R3 or above");
        if (row.expired_at) refuse("expired", "the request expired");
        if (row.state === "executed") refuse("consumed", "the approval was already used");
        if (row.state !== "approved") refuse("not_approved", `the request is ${row.state}`);
        const now = await tx.query<{ now: Date }>("select now() as now");
        if (row.delay_until && row.delay_until > (now.rows[0]?.now as Date))
          throw new IpbError("IPB-SEC-008", {
            meta: { request_id: approvalRef, delay_until: row.delay_until.toISOString() },
          });
        const payload = await this.payloadOf(tx, row);
        const got = MandateApprovalSubject.safeParse(payload);
        if (!got.success)
          refuse("subject_invalid", "the request's payload is not a mandate subject");
        const have = got.data;
        if (have.operation !== want.operation)
          refuse("other_operation", `approved for ${have.operation}, not ${want.operation}`);
        if (have.mandate !== want.mandate) refuse("other_mandate", "approved for another mandate");
        if (have.maxAmountMinor !== want.maxAmountMinor)
          refuse("other_amount", "approved for another amount");
        if (canonicalDigest(want) !== canonicalDigest(payload))
          refuse("subject_mismatch", "the approved payload differs");
        await this.o.audit.record(tx, {
          action: "approvals.request.consume",
          resourceType: "approval_request",
          resourceId: row.id,
          after: {
            action: row.action,
            operation: want.operation,
            payload_digest: row.payload_digest,
          },
        });
        return toRecord(await this.runExecutor(tx, row));
      },
      { action: "approvals.request.consume" },
    );
  }

  /**
   * Use an approved request once, inside the caller's own transaction (OWNER-QUESTIONS #115,
   * R1-D-95): for an action whose change must run in a transaction that carries its own action
   * (so a database guard keyed on that action still holds), not in the checker's. Refused unless
   * the request is in the transaction's tenant, on `action`, approved and past its delay, not yet
   * used and not expired; it is then marked executed and ledgered in that transaction, under the
   * row lock, so two calls cannot both use it. Returns the approved payload for the caller to apply.
   */
  async consumeIn(
    tx: Tx,
    id: string,
    action: string,
  ): Promise<{ record: ApprovalRecord; payload: Record<string, unknown> }> {
    if (action === MANDATE_APPROVAL_ACTION)
      throw new ConflictError(`approval ${id} is consumed only by the mandate adapter`);
    if (isAgentPrincipal(tx.ctx))
      throw new IpbError("IPB-SEC-004", { detail: "an agent cannot use an approval" });
    const row = await this.load(tx, id, true);
    if (row.tenant_id !== tx.ctx.tenantId || row.action !== action)
      throw new NotFoundError("approval request");
    if (row.expired_at) throw new IpbError("IPB-UX-012", { meta: { request_id: id } });
    if (row.state !== "approved") throw new ConflictError(`approval ${id} is ${row.state}`);
    const now = await tx.query<{ now: Date }>("select now() as now");
    if (row.delay_until && row.delay_until > (now.rows[0]?.now as Date))
      throw new IpbError("IPB-SEC-008", {
        meta: { request_id: id, delay_until: row.delay_until.toISOString() },
      });
    await this.assertMayRun(tx, row);
    const payload = await this.payloadOf(tx, row);
    await this.o.audit.record(tx, {
      action: "approvals.request.consume",
      resourceType: "approval_request",
      resourceId: row.id,
      after: { action: row.action, payload_digest: row.payload_digest },
    });
    return { record: toRecord(await this.runExecutor(tx, row)), payload };
  }

  /**
   * The `MandateApprovalVerifier` the mandate adapter takes: `ctxFor` gives the kernel context of
   * the service principal that makes the call in the named tenant.
   */
  mandateVerifier(ctxFor: (tenantId: string) => KernelContext): MandateApprovalVerifier {
    return {
      consume: async ({ tenantId, approvalRef, subject }) => {
        await this.consumeMandateApproval(ctxFor(tenantId), approvalRef, subject);
      },
    };
  }

  /**
   * Expire a pending request past its `expires_at` (timer, PL3-D-07). Terminal: it can no longer be
   * approved, executed or cancelled, and the maker raises it again (IPB-UX-012).
   */
  async expire(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        if (row.expired_at || row.state !== "pending")
          throw new ConflictError(`approval ${id} is ${toRecord(row).state}`);
        if (!(await this.isDue(tx, expiresAtOf(row))))
          throw new ConflictError(`approval ${id} expires at ${expiresAtOf(row).toISOString()}`);
        const next = await this.update(tx, id, "expired_at = now()");
        await this.o.audit.record(tx, {
          action: "approvals.request.expire",
          resourceType: "approval_request",
          resourceId: id,
          before: { state: "pending" },
          after: { state: "expired" },
        });
        await this.emit(tx, "ApprovalExpired", {
          request_id: id,
          action: row.action,
          risk_class: row.risk_class,
          maker_id: row.maker_id,
          expires_at: expiresAtOf(row).toISOString(),
        });
        const rec = await this.record(tx, next);
        for (const ob of this.o.observers ?? []) await ob.onExpired?.(tx, rec);
        return rec;
      },
      { action: "approvals.request.expire" },
    );
  }

  /** Record the reminder to the checkers (timer at 24 h or `mc.reminder_hours`, PL3-D-07). */
  async remind(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        if (row.expired_at || row.state !== "pending" || row.reminded_at)
          throw new ConflictError(`approval ${id} needs no reminder`);
        const next = await this.update(tx, id, "reminded_at = now()");
        await this.o.audit.record(tx, {
          action: "approvals.request.remind",
          resourceType: "approval_request",
          resourceId: id,
          after: { reminded: true },
        });
        const rec = await this.record(tx, next);
        for (const ob of this.o.observers ?? []) await ob.onReminded?.(tx, rec);
        return rec;
      },
      { action: "approvals.request.remind" },
    );
  }

  /**
   * Escalate a request still pending at 48 hours to the tenant's ORG_ADMIN role (PL3-D-07).
   * Escalation notifies and adds an inbox item; it never decides.
   */
  async escalate(ctx: KernelContext, id: string): Promise<ApprovalRecord> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        if (row.expired_at || row.state !== "pending" || row.escalated_at)
          throw new ConflictError(`approval ${id} needs no escalation`);
        const next = await this.update(tx, id, "escalated_at = now()");
        await this.o.audit.record(tx, {
          action: "approvals.request.escalate",
          resourceType: "approval_request",
          resourceId: id,
          after: { escalated_to_role: APPROVAL_ESCALATION_ROLE },
        });
        const hours = Math.max(
          1,
          Math.floor(
            ((next.escalated_at as Date).getTime() - row.created_at.getTime()) / 3_600_000,
          ),
        );
        await this.emit(tx, "ApprovalEscalated", {
          request_id: id,
          action: row.action,
          risk_class: row.risk_class,
          escalated_to_role: APPROVAL_ESCALATION_ROLE,
          pending_hours: hours,
        });
        const rec = await this.record(tx, next);
        for (const ob of this.o.observers ?? [])
          await ob.onEscalated?.(tx, rec, APPROVAL_ESCALATION_ROLE);
        return rec;
      },
      { action: "approvals.request.escalate" },
    );
  }

  /**
   * What is wrong with a tenant's list of checkers, or null (OWNER-QUESTIONS #359). A list names at
   * least one of the action's own roles, or only functions; where the action names functions of its
   * own, the list's functions include one of them. An action nobody registered has the default roles,
   * as it has when a request of it is decided.
   */
  checkerListProblem(segment: string, list: readonly string[]): CheckerListProblem | null {
    const actions = [...this.policies.keys()].filter((a) => a.replace(/\./g, "_") === segment);
    for (const a of actions.length ? actions : [segment]) {
      const possible = this.missingFrom(a, list);
      if (possible) return { action: a, possible };
    }
    return null;
  }

  private missingFrom(action: string, list: readonly string[]): readonly string[] | null {
    const policy = this.policies.get(action);
    const roles = policy?.checkerRoles ?? DEFAULT_TENANT_CHECKERS;
    const own = policy?.checkerFunctions ?? [];
    const named = list.filter((r) => isFunctionRole(r));
    if (!list.length) return roles;
    if (named.length < list.length && !roles.some((r) => list.includes(r))) return roles;
    if (named.length && own.length && !own.some((f) => named.includes(f))) return own;
    return null;
  }

  /** The tenant's stored list for the action, or null without one; one that nobody can meet throws. */
  private async tenantCheckers(
    ctx: KernelContext,
    action: string,
  ): Promise<readonly string[] | null> {
    if (ctx.scope === "platform" || !this.o.tenantPolicy) return null;
    const list = (await this.o.tenantPolicy(ctx, action)).checkerRoles ?? null;
    const possible = list && this.missingFrom(action, list);
    if (possible) throw new CheckerRuleError({ action, possible });
    return list;
  }

  /** The problem with the tenant's stored list for the action, or null when it can be used. */
  async storedCheckerListProblem(
    ctx: KernelContext,
    action: string,
  ): Promise<CheckerListProblem | null> {
    try {
      await this.tenantCheckers(ctx, action);
      return null;
    } catch (e) {
      if (e instanceof CheckerRuleError) return { action: e.action, possible: e.possible };
      throw e;
    }
  }

  /**
   * Checker roles for an action after the tenant's `mc.checker_roles.<action>` (never wider). A list
   * that names none of them is a `CheckerRuleError`, never the action's own rule.
   */
  async checkerRolesFor(ctx: KernelContext, action: string): Promise<readonly string[]> {
    const platform = ctx.scope === "platform";
    const policy = this.policies.get(action);
    const allowed = platform
      ? (policy?.platformCheckerRoles ?? policy?.checkerRoles ?? DEFAULT_PLATFORM_CHECKERS)
      : (policy?.checkerRoles ?? DEFAULT_TENANT_CHECKERS);
    const narrowed = await this.tenantCheckers(ctx, action);
    const subset = narrowed ? allowed.filter((r) => narrowed.includes(r)) : [];
    // None left only where the list names functions alone: they come on top of the action's roles.
    return subset.length ? subset : allowed;
  }

  /**
   * Named functions a checker must also hold (any one), or none (R1-D-39). The action's own
   * `checkerFunctions` apply first; the tenant's `FN:` entries in `mc.checker_roles.<action>` add a
   * requirement where the action names none, and otherwise narrow the action's list (never wider).
   */
  async checkerFunctionsFor(ctx: KernelContext, action: string): Promise<readonly string[]> {
    const own = this.policies.get(action)?.checkerFunctions ?? [];
    const named = ((await this.tenantCheckers(ctx, action)) ?? []).filter((r) => isFunctionRole(r));
    if (!named.length) return own;
    return own.length ? own.filter((f) => named.includes(f)) : named;
  }

  /**
   * Whose turn it is to decide `r` now (or, once a person is to run it, to run or cancel it): the named functions its action requires, else the roles that
   * may check it; at a later level, that level's own roles. For the people to tell, not a permission:
   * while the organisation's list of checkers names nobody, the administrator is told.
   */
  async checkersNow(ctx: KernelContext, r: ApprovalRecord): Promise<readonly string[]> {
    const n = turnOf(r);
    const level = n ? r.levels![n - 1]! : null;
    if (level && n! > 1) return level.checkerRoles;
    if (await this.storedCheckerListProblem(ctx, r.action)) return [APPROVAL_ESCALATION_ROLE];
    const fns = await this.checkerFunctionsFor(ctx, r.action);
    if (fns.length) return fns;
    return level ? level.checkerRoles : this.checkerRolesFor(ctx, r.action);
  }

  /**
   * The people who may decide the open level of a request that names an entity (PR-OH-22), by user
   * id: that entity's active officers, without the maker and those who have decided. Null for any
   * other level, whose checkers are told by role (`checkersNow`). Of one a person is to run: the people
   * who may run it, by its last level.
   */
  async checkerPeopleNow(tx: Tx, r: ApprovalRecord): Promise<readonly string[] | null> {
    const n = turnOf(r);
    const level = n ? r.levels![n - 1]! : null;
    if (!level?.entityRef) return null;
    if (toBeRun(r))
      return (await entityOfficers(tx, level.checkerRoles, level.entityRef))
        .filter((p) => !isPerson(p, r.makerId))
        .map((p) => p.userId);
    const done = await tx.query<{ checker_id: string }>(
      "select checker_id from tenancy.approval_decision where request_id = $1",
      [r.id],
    );
    const out = [r.makerId, ...done.rows.map((d) => d.checker_id)];
    return (await entityOfficers(tx, level.checkerRoles, level.entityRef))
      .filter((p) => !out.some((id) => isPerson(p, id)))
      .map((p) => p.userId);
  }

  /**
   * Check and store a request's levels (PR-LDC-38, #125): 1 to 10, each 1 to 16 roles and 1 to 3
   * checkers; no agent role; level 1's roles among the action's checker roles and its checkers at
   * least the risk class's `base`. A level that names an entity (PR-OH-22) names only functions,
   * because an ordinary role is not held for one entity. A level never loosens the action's rule, so a bad definition is
   * a programming error and throws.
   */
  private async levelsFor(
    ctx: KernelContext,
    action: string,
    input: readonly ApprovalLevelInput[],
    base: number,
  ): Promise<ApprovalLevel[]> {
    const bad = (why: string) => new TypeError(`approval levels for ${action}: ${why}`);
    if (!Array.isArray(input) || input.length < 1 || input.length > APPROVAL_MAX_LEVELS)
      throw bad(`1 to ${APPROVAL_MAX_LEVELS} levels`);
    // While the tenant's list names nobody, the levels are held to the action's own roles; level 1 is
    // still decided under the tenant's list, so nobody passes it before the list is corrected.
    const allowed = (await this.storedCheckerListProblem(ctx, action))
      ? (this.policies.get(action)?.checkerRoles ?? DEFAULT_TENANT_CHECKERS)
      : await this.checkerRolesFor(ctx, action);
    return input.map((l, i) => {
      const roles: string[] = [...new Set<string>(l?.checkerRoles ?? [])];
      if (roles.length < 1 || roles.length > 16) throw bad(`level ${i + 1} needs 1 to 16 roles`);
      for (const r of roles)
        if (typeof r !== "string" || !RoleSchema.safeParse(r).success || AGENT_ROLE_REGEX.test(r))
          throw bad(`level ${i + 1}: ${JSON.stringify(r)} cannot check`);
      if (i === 0 && roles.some((r) => !allowed.includes(r)))
        throw bad(`level 1 roles must be among the action's checker roles (${allowed.join(", ")})`);
      const n: number = l.checkers ?? 1;
      if (!Number.isInteger(n) || n < 1 || n > APPROVAL_MAX_LEVEL_CHECKERS)
        throw bad(`level ${i + 1} needs 1 to ${APPROVAL_MAX_LEVEL_CHECKERS} checkers`);
      const entityRef: unknown = l.entityRef;
      if (entityRef !== undefined) {
        if (typeof entityRef !== "string" || !APPROVAL_ENTITY_REF.test(entityRef))
          throw bad(`level ${i + 1}: entityRef is not a valid reference`);
        if (ctx.scope === "platform")
          throw bad(`level ${i + 1}: an entity is a tenant's, not the platform's`);
        if (!roles.every(isFunctionRole))
          throw bad(`level ${i + 1} names an entity, so its roles are functions (FN:…)`);
      }
      return {
        checkerRoles: roles,
        checkers: i === 0 ? Math.max(n, base) : n,
        ...(entityRef !== undefined ? { entityRef } : {}),
      };
    });
  }

  private async approvalsByLevel(tx: Tx, id: string): Promise<Map<number, number>> {
    const r = await tx.query<{ level: number; n: string }>(
      `select level, count(*) as n from tenancy.approval_decision
        where request_id = $1 and decision = 'approve' and level is not null group by level`,
      [id],
    );
    return new Map(r.rows.map((x) => [Number(x.level), Number(x.n)]));
  }

  private async record(tx: Tx, row: Row): Promise<ApprovalRecord> {
    return toRecord(row, row.levels?.length ? await this.approvalsByLevel(tx, row.id) : new Map());
  }

  private async assertNotExpired(tx: Tx, row: Row): Promise<void> {
    if (row.expired_at || (row.state === "pending" && (await this.isDue(tx, expiresAtOf(row)))))
      throw new IpbError("IPB-UX-012", {
        meta: { request_id: row.id, expires_at: expiresAtOf(row).toISOString() },
      });
  }

  private async isDue(tx: Tx, at: Date): Promise<boolean> {
    const now = await tx.query<{ now: Date }>("select now() as now");
    return at <= (now.rows[0]?.now as Date);
  }

  /** The transaction's principal as a checker, or the person of a delayed run with their roles now. */
  private checkerOf(
    tx: Tx,
    as: { roles: readonly string[]; person: () => Promise<CheckerPerson | null> } = {
      roles: tx.ctx.principal.roles,
      person: async () => {
        const id = await principalUserId(tx);
        return id ? activeMember(tx, id) : null;
      },
    },
  ): Checker {
    let person: Promise<CheckerPerson | null> | undefined;
    const held = new Map<string, Promise<readonly string[]>>();
    const rules = new Map<string, Promise<IpbError | null>>();
    const once = <T>(m: Map<string, Promise<T>>, key: string, read: () => Promise<T>) => {
      let p = m.get(key);
      if (!p) m.set(key, (p = read()));
      return p;
    };
    const who: Checker = {
      roles: as.roles,
      person: () => (person ??= as.person()),
      officerOf: (entityRef) =>
        once(held, entityRef, async () => {
          const p = await who.person();
          return p ? functionsHeld(tx, p.userId, entityRef, { exact: true }) : [];
        }),
      actionRule: (action, entityRef, roles) =>
        once(rules, `${action}|${entityRef ?? ""}`, () =>
          this.actionRefusal(tx.ctx, action, roles),
        ),
    };
    return who;
  }

  /**
   * Why `who` may not check a request at `level` now, or null when they may: the one rule `decide`
   * refuses by, `listCheckable` lists by (PR-UDF-047) and a delayed run repeats, so they cannot
   * drift. With no level, or at level 1, the action's own checker rule applies (`actionRefusal`); at
   * any level, one of that level's roles. At a level that names an entity (PR-OH-22) the functions
   * come from the platform's table, for exactly that entity, and none from the context.
   */
  private async checkerRefusal(
    who: Checker,
    row: Pick<Row, "id" | "action" | "levels" | "maker_id">,
    level: number | null,
  ): Promise<IpbError | null> {
    const at = level === null ? null : row.levels![level - 1]!;
    const entityRef = at?.entityRef ?? null;
    let roles = who.roles;
    if (entityRef !== null) {
      const person = await who.person();
      if (!person)
        return new IpbError("IPB-UX-011", {
          detail: `level ${level} is decided by an active user of this tenant`,
          meta: { request_id: row.id, level },
        });
      if (isPerson(person, row.maker_id))
        return new IpbError("IPB-SEC-007", { meta: { request_id: row.id } });
      roles = [...withoutFunctions(roles), ...(await who.officerOf(entityRef))];
    }
    if (level === null || level === 1) {
      const refused = await who.actionRule(row.action, entityRef, roles);
      if (refused) return refused;
    }
    if (at !== null && !roles.some((r) => at.checkerRoles.includes(r)))
      return new IpbError("IPB-UX-011", {
        detail: `level ${level} checker needs one of ${at.checkerRoles.join(", ")}${entityRef ? ` for ${entityRef}` : ""}`,
        meta: { request_id: row.id, level },
      });
    return null;
  }

  /**
   * What the product's own check answers (LDC-95), or null when it lets the person decide. In a
   * mutation it runs in a unit that is read-only and always undone, so it leaves nothing behind.
   */
  private async productRefusal(
    tx: Tx,
    row: Row,
    ask: DecisionAsk,
    joined = true,
  ): Promise<Error | null> {
    const check = this.o.decisionCheck;
    if (!check) return null;
    const request = await this.record(tx, row);
    let answer: string | Error | void = undefined;
    if (joined) {
      if (!tx.unit) throw new KernelGuardError("a product's own check needs a kernel with units");
      const done = await tx.unit(async (u) => {
        await u.query("set local transaction_read_only = on");
        answer = await check(u, request, ask);
        throw new CheckDone();
      });
      if (!done.ok && !(done.error instanceof CheckDone)) throw done.error;
    } else answer = await check(tx, request, ask);
    // Whatever is not an answer of the contract refuses.
    const a = answer as unknown;
    if (a === undefined) return null;
    if (a instanceof Error) return a;
    return new IpbError("IPB-UX-011", {
      detail:
        typeof a === "string" && a.trim() ? a : "the product's own rule refuses this decision",
      meta: { request_id: row.id },
    });
  }

  private async assertProductAllows(tx: Tx, row: Row, ask: DecisionAsk): Promise<void> {
    const refusal = await this.productRefusal(tx, row, ask);
    if (refusal) throw refusal;
  }

  /** In a list, whose transaction only reads: whether the product's own check leaves it out. */
  private async listedOut(tx: Tx, id: string, level: number | null): Promise<boolean> {
    if (!this.o.decisionCheck) return false;
    const row = await this.load(tx, id, false);
    const ask = { decision: null, reason: null, level };
    return (await this.productRefusal(tx, row, ask, false)) !== null;
  }

  /** The action's checker rule: one of its roles after the tenant's narrowing, and its functions. */
  private async actionRefusal(
    ctx: KernelContext,
    action: string,
    roles: readonly string[],
  ): Promise<IpbError | null> {
    const problem = await this.storedCheckerListProblem(ctx, action);
    if (problem) return new CheckerRuleError(problem);
    if (this.policies.get(action)?.peopleOnly && ctx.principal.type !== "user")
      return new IpbError("IPB-UX-011", { detail: "only a person decides this" });
    const allowed = await this.checkerRolesFor(ctx, action);
    if (!roles.some((r) => allowed.includes(r))) {
      return new IpbError("IPB-UX-011", { detail: `checker needs one of ${allowed.join(", ")}` });
    }
    const fns = await this.checkerFunctionsFor(ctx, action);
    if (fns.length && !roles.some((r) => fns.includes(r))) {
      return new IpbError("IPB-UX-011", {
        detail: `checker must hold the function ${fns.join(" or ")}`,
      });
    }
    return null;
  }

  private async runExecutor(tx: Tx, row: Row, run: Record<string, unknown> = {}): Promise<Row> {
    const policy = this.policies.get(row.action);
    // Also for an action without executor here: whoever acts on "executed" acts on the payload.
    this.assertUnaltered(row);
    if (policy?.execute) {
      const payload = await this.payloadOf(tx, row);
      // Bound to this execution's transaction and request, and refused once the executor has
      // returned (R1-D-273).
      let live = true;
      const impl = scopedBranchReadOf(this.o.kernel);
      const source = Object.freeze({
        kind: "approval" as const,
        requestId: row.id,
        action: row.action,
      });
      const kernel: ApprovalExecutorKernel = Object.freeze({
        scopedBranchRead: <T>(opts: ScopedBranchReadOptions, fn: (tx: Tx) => Promise<T>) => {
          if (!live)
            return Promise.reject(
              new KernelGuardError("the approval executor has returned: its kernel access ended"),
            );
          if (!impl)
            return Promise.reject(
              new KernelGuardError("the approvals engine's kernel has no scoped branch read"),
            );
          return impl(tx, source, opts, fn);
        },
      });
      try {
        await policy.execute(tx, payload, toRecord(row), kernel);
      } finally {
        live = false;
      }
    }
    const next = await this.update(tx, row.id, "state = 'executed', executed_at = now()");
    await this.o.audit.record(tx, {
      action: "approvals.request.execute",
      resourceType: "approval_request",
      resourceId: row.id,
      before: { state: row.state },
      after: { state: "executed", ...run },
    });
    await this.emit(tx, "ApprovalExecuted", {
      request_id: row.id,
      action: row.action,
      risk_class: row.risk_class,
      maker_id: row.maker_id,
      state: "executed",
    });
    for (const ob of this.o.observers ?? []) await ob.onExecuted?.(tx, toRecord(next));
    return next;
  }

  /**
   * The payload is the one the request was made with (PR-LD-33; R1-D-625): in clear, by its digest;
   * a sealed one only where its class is sealed, and by the digest of what was `opened`.
   */
  private assertUnaltered(row: Row, opened?: string): void {
    const sealed = row.payload_enc !== null;
    if (sealed && !SEALED_CLASSES.includes(row.payload_class))
      throw new ApprovalAlteredError(row.id);
    if (sealed && opened === undefined) return;
    if ((sealed ? opened : canonicalDigest(row.payload)) !== row.payload_digest)
      throw new ApprovalAlteredError(row.id);
  }

  /**
   * A mutation of the engine's own; an altered request is ledgered after it was rolled back, by
   * `noteAs`, or whoever asked. Inside an ambient transaction the entry shares that one's fate.
   */
  private async mutate<T>(
    ctx: KernelContext,
    fn: (tx: Tx) => Promise<T>,
    opts: { action: string },
    noteAs: { ctx: KernelContext; run?: Record<string, unknown> } = { ctx },
  ): Promise<T> {
    try {
      return await this.o.kernel.mutate(ctx, fn, opts);
    } catch (e) {
      if (e instanceof ApprovalAlteredError)
        await this.o.kernel
          .mutate(
            noteAs.ctx,
            (tx) =>
              this.o.audit.record(tx, {
                action: "approvals.request.altered",
                resourceType: "approval_request",
                resourceId: e.requestId,
                after: { refused: opts.action, ...noteAs.run },
              }),
            { action: "approvals.request.altered" },
          )
          // The refusal matters more than its entry: a ledger that fails must not hide it.
          .catch(() => undefined);
      if (e instanceof CheckerRuleError) {
        const p: CheckerListProblem = { action: e.action, possible: e.possible };
        const unwritten = (what: string) => (cause: unknown) =>
          void process.stderr.write(
            `${JSON.stringify({
              level: "error",
              msg: "a refusal because of a list of checkers was not recorded",
              what,
              action: p.action,
              error: String((cause as { code?: unknown } | null)?.code ?? "unknown"),
            })}\n`,
          );
        await this.o.kernel
          .mutate(
            noteAs.ctx,
            async (tx) => {
              await this.o.audit.record(tx, {
                action: "approvals.checker_list.refused",
                resourceType: "setting",
                resourceId: checkerListKey(p.action),
                after: { refused: opts.action, possible: [...p.possible] },
              });
            },
            { action: "approvals.checker_list.refused" },
          )
          .catch(unwritten("ledger"));
        // Apart from the entry: an inbox that fails must not take it along.
        for (const ob of this.o.observers ?? [])
          if (ob.onCheckerListRefused) {
            let nothing = false;
            await this.o.kernel
              .mutate(
                noteAs.ctx,
                async (tx) => {
                  nothing = (await ob.onCheckerListRefused!(tx, p)) === false;
                },
                { action: "approvals.checker_list.tell" },
              )
              // The kernel refuses a change without an entry; there was none to write.
              .catch((cause: unknown) => (nothing ? undefined : unwritten("message")(cause)));
          }
      }
      throw e;
    }
  }

  /** The payload as the request was made, opened when it is sealed; an altered one is refused. */
  private async payloadOf(tx: Tx, row: Row): Promise<Record<string, unknown>> {
    this.assertUnaltered(row);
    if (row.payload_enc === null) return row.payload!;
    if (!row.payload_key_id || !this.o.fieldCrypto)
      throw new Error("encrypted payload needs FieldCrypto");
    const text = await this.o.fieldCrypto.decryptFieldText(
      tx.ctx.tenantId,
      { enc: new Uint8Array(row.payload_enc), keyId: row.payload_key_id, alg: "aes-256-gcm" },
      { table: "tenancy.approval_request", column: "payload", rowId: row.id },
    );
    const part = SEALED_WITH_PART.exec(text);
    const payload = JSON.parse(part ? text.slice(part[0].length) : text) as Record<string, unknown>;
    this.assertUnaltered(row, part ? digestWith(part[1]!, payload) : canonicalDigest(payload));
    return payload;
  }

  private async load(tx: Tx, id: string, lock: boolean): Promise<Row> {
    const r = await tx.query<Row>(
      `select * from tenancy.approval_request where id = $1${lock ? " for update" : ""}`,
      [id],
    );
    const row = r.rows[0];
    if (!row) throw new NotFoundError("approval request");
    return row;
  }

  private async update(tx: Tx, id: string, set: string, extra: unknown[] = []): Promise<Row> {
    const r = await tx.query<Row>(
      `update tenancy.approval_request set ${set} where id = $1 returning *`,
      [id, ...extra],
    );
    return r.rows[0] as Row;
  }

  private async emit(
    tx: Tx,
    event:
      | "ApprovalRequested"
      | "ApprovalDecided"
      | "ApprovalExecuted"
      | "ApprovalCancelled"
      | "ApprovalExpired"
      | "ApprovalEscalated",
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
    await this.o.outbox.publish(tx, "tenancy", { envelope });
  }
}
