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
import { AGENT_ROLE_REGEX, isFunctionRole, RoleSchema } from "@infrabyx/contracts/roles";
import type {
  ApprovalGateway,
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
import { canonicalDigest, newId, type SecretKey } from "@infrabyx/crypto";
import { isAgentPrincipal } from "../context.js";
import { ConflictError, KernelGuardError, NotFoundError } from "../errors.js";
import type { FieldCrypto } from "../field-crypto.js";
import type { ScopedBranchReadOptions } from "../kernel.js";
import { scopedBranchReadOf } from "../scoped-read-gate.js";

export type ApprovalState =
  "pending" | "approved" | "rejected" | "cancelled" | "executed" | "expired";
type Risk = ApprovalRequestInput["riskClass"];

export interface ApprovalRecord {
  id: string;
  tenantId: string;
  action: string;
  riskClass: Risk;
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
}

/** One stored level: who may decide and how many distinct checkers it needs. */
export interface ApprovalLevel {
  checkerRoles: readonly string[];
  checkers: number;
}

export const APPROVAL_MAX_LEVELS = 5;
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
}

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
  ...(() => {
    const p =
      r.state === "pending" && !r.expired_at
        ? levelProgress(r.levels, approvals)
        : { current: null, done: 0 };
    return { currentLevel: p.current, currentLevelApprovals: p.done };
  })(),
});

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
      this.policies.set(action, { ...policy, ...MANDATE_POLICY_FIXED });
      return this;
    }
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
    const digest = canonicalDigest(input.payload);
    let payload: string | null = JSON.stringify(input.payload);
    let enc: Buffer | null = null;
    let keyId: string | null = null;
    if (cls === "CONFIDENTIAL" || cls === "REGULATED") {
      if (!this.o.fieldCrypto) throw new Error(`${cls} approval payloads need FieldCrypto`);
      const sealed = await this.o.fieldCrypto.encryptField(ctx.tenantId, cls, payload, {
        table: "tenancy.approval_request",
        column: "payload",
        rowId: id,
      });
      enc = Buffer.from(sealed.enc);
      keyId = sealed.keyId;
      payload = null;
    }
    await tx.query(
      `insert into tenancy.approval_request
         (id, tenant_id, action, risk_class, payload_digest, payload, payload_enc, payload_key_id, payload_class,
          summary, maker_id, maker_type, required_checkers, delay_minutes, financial, diff, expires_at,
          levels)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb,
               now() + make_interval(hours => $17), $18::jsonb)`,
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
      // The action rule (roles after the tenant's narrowing, functions) once per action per call.
      const byAction = new Map<string, Promise<IpbError | null>>();
      const actionRule = (a: string) => {
        let p = byAction.get(a);
        if (!p) byAction.set(a, (p = this.actionRefusal(ctx, a)));
        return p;
      };
      const open = await tx.query<{ action: string }>(
        `select distinct action from tenancy.approval_request
          where state = 'pending' and expired_at is null and maker_id <> $1`,
        [me],
      );
      const actions: string[] = [];
      for (const { action } of open.rows) if (!(await actionRule(action))) actions.push(action);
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
          if (await this.checkerRefusal(ctx, x, level, actionRule)) continue;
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

  /** Approve or reject. Agents never check (IPB-02-10); the maker never checks (IPB-SEC-007). */
  async decide(
    ctx: KernelContext,
    id: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<ApprovalRecord> {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", { detail: "agents are makers only" });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        await this.assertNotExpired(tx, row);
        if (row.state !== "pending") throw new ConflictError(`approval ${id} is ${row.state}`);
        if (row.maker_id === ctx.principal.id)
          throw new IpbError("IPB-SEC-007", { meta: { request_id: id } });
        // Ordered levels (PR-LDC-38): the checker decides at the level now open.
        const level = levelProgress(row.levels, await this.approvalsByLevel(tx, id)).current;
        const refusal = await this.checkerRefusal(ctx, row, level);
        if (refusal) throw refusal;
        const dup = await tx.query(
          "select 1 from tenancy.approval_decision where request_id = $1 and checker_id = $2",
          [id, ctx.principal.id],
        );
        if (dup.rows.length) throw new ConflictError("this checker has already decided");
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
                "state = 'approved', approved_at = now(), delay_until = now() + make_interval(mins => delay_minutes)",
              )
            : row;
        }
        await this.o.audit.record(tx, {
          action: `approvals.request.${decision}`,
          resourceType: "approval_request",
          resourceId: id,
          before: { state: row.state },
          after: { state: next.state, ...(level !== null ? { level } : {}) },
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
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id, true);
        if (row.expired_at) throw new IpbError("IPB-UX-012", { meta: { request_id: id } });
        if (row.state !== "approved") throw new ConflictError(`approval ${id} is ${row.state}`);
        if (row.action === MANDATE_APPROVAL_ACTION)
          throw new ConflictError(`approval ${id} is consumed only by the mandate adapter`);
        const now = await tx.query<{ now: Date }>("select now() as now");
        if (row.delay_until && row.delay_until > (now.rows[0]?.now as Date)) {
          throw new IpbError("IPB-SEC-008", {
            meta: { request_id: id, delay_until: row.delay_until.toISOString() },
          });
        }
        return toRecord(await this.runExecutor(tx, row));
      },
      { action: "approvals.request.execute" },
    );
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
    return this.o.kernel.mutate(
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
        const got = MandateApprovalSubject.safeParse(await this.payloadOf(tx, row));
        if (!got.success)
          refuse("subject_invalid", "the request's payload is not a mandate subject");
        const have = got.data;
        if (have.operation !== want.operation)
          refuse("other_operation", `approved for ${have.operation}, not ${want.operation}`);
        if (have.mandate !== want.mandate) refuse("other_mandate", "approved for another mandate");
        if (have.maxAmountMinor !== want.maxAmountMinor)
          refuse("other_amount", "approved for another amount");
        if (canonicalDigest(want) !== row.payload_digest)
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
    const payload = await this.payloadOf(tx, row);
    if (canonicalDigest(payload) !== row.payload_digest)
      throw new Error("approval payload digest mismatch");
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

  /** Checker roles for an action after the tenant's `mc.checker_roles.<action>` (never wider). */
  async checkerRolesFor(ctx: KernelContext, action: string): Promise<readonly string[]> {
    const platform = ctx.scope === "platform";
    const policy = this.policies.get(action);
    const allowed = platform
      ? (policy?.platformCheckerRoles ?? policy?.checkerRoles ?? DEFAULT_PLATFORM_CHECKERS)
      : (policy?.checkerRoles ?? DEFAULT_TENANT_CHECKERS);
    if (platform || !this.o.tenantPolicy) return allowed;
    const narrowed = (await this.o.tenantPolicy(ctx, action)).checkerRoles;
    const subset = narrowed ? allowed.filter((r) => narrowed.includes(r)) : [];
    return subset.length ? subset : allowed;
  }

  /**
   * Named functions a checker must also hold (any one), or none (R1-D-39). The action's own
   * `checkerFunctions` apply first; the tenant's `FN:` entries in `mc.checker_roles.<action>` add a
   * requirement where the action names none, and otherwise narrow the action's list (never wider).
   */
  async checkerFunctionsFor(ctx: KernelContext, action: string): Promise<readonly string[]> {
    const own = this.policies.get(action)?.checkerFunctions ?? [];
    if (ctx.scope === "platform" || !this.o.tenantPolicy) return own;
    const named = ((await this.o.tenantPolicy(ctx, action)).checkerRoles ?? []).filter((r) =>
      isFunctionRole(r),
    );
    if (!named.length) return own;
    if (!own.length) return named;
    const subset = own.filter((f) => named.includes(f));
    return subset.length ? subset : own;
  }

  /**
   * Whose turn it is to decide `r` now: the named functions its action requires, else the roles that
   * may check it; at a later level, that level's own roles. For the people to tell, not a permission.
   */
  async checkersNow(ctx: KernelContext, r: ApprovalRecord): Promise<readonly string[]> {
    const level = r.levels && r.currentLevel ? r.levels[r.currentLevel - 1]! : null;
    if (level && r.currentLevel! > 1) return level.checkerRoles;
    const fns = await this.checkerFunctionsFor(ctx, r.action);
    if (fns.length) return fns;
    return level ? level.checkerRoles : this.checkerRolesFor(ctx, r.action);
  }

  /**
   * Check and store a request's levels (PR-LDC-38, #125): 1 to 5, each 1 to 16 roles and 1 to 3
   * checkers; no agent role; level 1's roles among the action's checker roles and its checkers at
   * least the risk class's `base`. A level never loosens the action's rule, so a bad definition is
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
    const allowed = await this.checkerRolesFor(ctx, action);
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
      return { checkerRoles: roles, checkers: i === 0 ? Math.max(n, base) : n };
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

  /**
   * Why `ctx`'s principal may not check a request at `level` now, or null when it may: the one rule
   * `decide` refuses by and `listCheckable` lists by (PR-UDF-047), so the two cannot drift. With no
   * level, or at level 1, the action's own checker rule applies (`actionRefusal`); at any level,
   * one of that level's roles. `actionRule` lets a caller reuse the action rule's answer per action.
   */
  private async checkerRefusal(
    ctx: KernelContext,
    row: Pick<Row, "id" | "action" | "levels">,
    level: number | null,
    actionRule: (action: string) => Promise<IpbError | null> = (a) => this.actionRefusal(ctx, a),
  ): Promise<IpbError | null> {
    if (level === null || level === 1) {
      const refused = await actionRule(row.action);
      if (refused) return refused;
    }
    if (level !== null) {
      const roles = row.levels![level - 1]!.checkerRoles;
      if (!ctx.principal.roles.some((r) => roles.includes(r)))
        return new IpbError("IPB-UX-011", {
          detail: `level ${level} checker needs one of ${roles.join(", ")}`,
          meta: { request_id: row.id, level },
        });
    }
    return null;
  }

  /** The action's checker rule: one of its roles after the tenant's narrowing, and its functions. */
  private async actionRefusal(ctx: KernelContext, action: string): Promise<IpbError | null> {
    const allowed = await this.checkerRolesFor(ctx, action);
    if (!ctx.principal.roles.some((r) => allowed.includes(r))) {
      return new IpbError("IPB-UX-011", { detail: `checker needs one of ${allowed.join(", ")}` });
    }
    const fns = await this.checkerFunctionsFor(ctx, action);
    if (fns.length && !ctx.principal.roles.some((r) => fns.includes(r))) {
      return new IpbError("IPB-UX-011", {
        detail: `checker must hold the function ${fns.join(" or ")}`,
      });
    }
    return null;
  }

  private async runExecutor(tx: Tx, row: Row): Promise<Row> {
    const policy = this.policies.get(row.action);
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
      after: { state: "executed" },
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

  private async payloadOf(tx: Tx, row: Row): Promise<Record<string, unknown>> {
    if (row.payload) return row.payload;
    if (!row.payload_enc || !row.payload_key_id || !this.o.fieldCrypto)
      throw new Error("encrypted payload needs FieldCrypto");
    const text = await this.o.fieldCrypto.decryptFieldText(
      tx.ctx.tenantId,
      { enc: new Uint8Array(row.payload_enc), keyId: row.payload_key_id, alg: "aes-256-gcm" },
      { table: "tenancy.approval_request", column: "payload", rowId: row.id },
    );
    const payload = JSON.parse(text) as Record<string, unknown>;
    if (canonicalDigest(payload) !== row.payload_digest)
      throw new Error("approval payload digest mismatch");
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
