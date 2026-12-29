// RULES service (IPB-01 RULES; PL3 plan §4.3–4.4, PL3-D-18): rule sets as data, versioned and
// immutable once published; publish through maker-checker at R4 (PL3-D-09); evaluation with a
// decision log; simulation; explain. A decision never defaults to allow: an invalid input, an
// engine error or timeout, or a `verify` row driving a statutory output is UNDETERMINED and goes to
// a human queue.
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  AuditSink,
  HumanQueue,
  InboxItemInput,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  SecurityEventSink,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { DataClass } from "@infrabyx/contracts/data-class";
import type {
  AdapterDescriptor,
  CelResult,
  RuleParameter,
  CompiledRuleSet,
  Decision,
  DecisionOutcome,
  ExplainOptions,
  Explanation,
  FoundRow,
  ParameterScheduleBody as ParameterScheduleBodyType,
  ParameterScheduleSummary,
  PortHealth,
  PublishOptions,
  RuleEngine,
  RuleSetBody,
  RuleSetRef,
  RuleSetSummary,
  RevealEntitlement,
  RevealRefusal,
  RevealRequest,
  RowReview,
  RowReviewInput,
  RulesPort,
  ScheduleCitationTrace,
  SimulatedAnswer,
  SimulationOptions,
  SimulationReport,
} from "@infrabyx/contracts/ports";
import {
  isScheduleParameter,
  ParameterScheduleBody,
  REVEAL_GRANT_TTL_MS,
  REVEAL_PURPOSE_CODE_REGEX,
  REVEAL_PURPOSE_CODES,
  REVEAL_PURPOSE_MAX,
  REVEAL_PURPOSE_MIN,
  ROW_REVIEW_MAX_DAYS,
  RuleSetKey,
  ruleParameterValueError,
} from "@infrabyx/contracts/ports";
import { RevealRefusalsRepeatedData } from "@infrabyx/contracts/events";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { PLATFORM_ROLES, PRODUCT_ROLE_REGEX, TENANT_ROLES } from "@infrabyx/contracts/roles";
import { internalEvent } from "@infrabyx/config/events";
import { canonicalDigest, FIELD_ALG, newId, sha256Hex, type SecretKey } from "@infrabyx/crypto";
import {
  APPROVAL_ESCALATION_HOURS,
  ConflictError,
  DEFAULT_PLATFORM_CHECKERS,
  DEFAULT_TENANT_CHECKERS,
  NotFoundError,
  tenantHasRoleHolder,
  type ApprovalsEngine,
  type FieldCrypto,
} from "@infrabyx/tenancy";
import {
  evaluateCel,
  ruleEngine,
  RuleCompileError,
  RULE_ENGINES,
  type InProcessRuleEngine,
  type RuleEngineName,
} from "@infrabyx/connectors/rules";
import {
  dayNow,
  line,
  personOnly,
  REVIEW_SELECT,
  reviewedRows,
  reviewFacts,
  reviewOf,
  rowFingerprint,
  rowPrints,
  fillRowPrints,
  reviewStates,
  widenedRows,
  type ReviewRow,
} from "./row-reviews.js";

export const PUBLISH_ACTION = "rules.ruleset.publish";
/** Ledger action of an entitled reveal of a CONFIDENTIAL input (PR-LDC-59, R1-D-173). */
export const REVEAL_ACTION = "rules.decision.input_revealed";
/** A reveal rule's id: lower case, 3 to 64 characters. */
const REVEAL_RULE_ID = /^[a-z][a-z0-9_.-]{2,63}$/;
/** The ledger action of a raised `RevealRefusalsRepeated` (owner answer #132 (5); R1-D-187). */
export const REVEAL_REFUSALS_REPEATED_ACTION = "rules.reveal.refusals_repeated";
/** The security event kind of a refused reveal, and its rate-limit bucket. */
export const REVEAL_REFUSED_EVENT = "rules.reveal.refused";
/** Defaults of `rules.reveal.refusal_alert_threshold` and `..._window_minutes` (R1-D-187). */
export const REVEAL_REFUSAL_ALERT_DEFAULTS = { threshold: 5, windowMinutes: 15 } as const;
/** The service principal that raises the alert in the tenant (the refused caller may not write). */
export const REVEAL_ALERT_PRINCIPAL = Object.freeze({
  id: "svc_rules_security",
  type: "service" as const,
  roles: Object.freeze(["SVC_RULES_SECURITY"]),
});
/** Names and ids recorded in a refusal's security event (never a value or the purpose text). */
const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,63}$/;
const SAFE_ID = /^[A-Za-z0-9_.:@/+=-]{1,128}$/;
/** Platform staff roles never see a tenant's sealed inputs through a reveal (R1-D-173). */
const PLATFORM_ROLE = /^PLT_/;
/**
 * The zone whose calendar day a schedule entry's `effectiveFrom` is compared with (PR-LDC-57,
 * R1-D-175 [ASSUMED – owner review]): the platform default zone (PL3-D-21, OWNER-QUESTIONS #23).
 * A product that needs another zone passes `asOf` at that zone's midnight.
 */
export const SCHEDULE_ZONE = "Asia/Kolkata";
/** How far ahead a cut-over may be scheduled (PR-LDC-34). */
export const MAX_CUTOVER_DAYS = 366;
/** Most inputs one simulation may run (PL3 plan §4.4). */
export const MAX_SIMULATION_INPUTS = 1000;
const CACHE_SIZE = 256;
/** Prefixes a product's publish checker role may never carry (R1-D-86). */
const NON_TENANT_ROLE = /^(PLT|AGT|SVC|OPS)_/;
/** Platform roles that never approve anything: read-only, support and finance. */
const NEVER_CHECKS: readonly string[] = ["PLT_AUDITOR_RO", "PLT_SUPPORT", "PLT_FINANCE"];

/** Reads the tenant's value of a parameter's setting (a `SettingsService` fits). */
export interface RuleParameterSettings {
  explain(
    ctx: KernelContext,
    key: string,
  ): Promise<{ value: unknown; ignored?: readonly { looser?: true }[] }>;
}
const CLEAR_CLASSES: readonly DataClass[] = ["PUBLIC", "INTERNAL"];
const CLASS_RANK: Record<DataClass, number> = {
  PUBLIC: 0,
  INTERNAL: 1,
  CONFIDENTIAL: 2,
  REGULATED: 3,
  SECRET: 4,
};

export interface RulesServiceOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The tenancy engine; the service registers `rules.ruleset.publish` on it. */
  approvals: ApprovalsEngine;
  /** Product code for event types (`in.<product>.rules.RuleSetPublished.v1`). */
  product: string;
  /** `rules.engine` (default `zen`). */
  engine?: RuleEngineName;
  /** `rules.cel.max_cost`: the most AST nodes in one CEL expression (default 10 000). */
  celMaxCost?: number;
  /** `rules.eval.timeout_ms` (default 50). */
  evalTimeoutMs?: number;
  /** The longest life of one row review, in days (PR-LD-58): shorter than `ROW_REVIEW_MAX_DAYS`, never longer. */
  rowReviewMaxDays?: number;
  /** Override the engine adapters (tests). Drafts compile on every validator. */
  engines?: { primary: InProcessRuleEngine; validators?: readonly RuleEngine[] };
  outbox?: OutboxWriter;
  /** Seals decision-log inputs above INTERNAL. Required when a rule set has such inputs. */
  fieldCrypto?: FieldCrypto;
  /** Work Inbox for UNDETERMINED decisions (implemented by `@infrabyx/workflow`). */
  humanQueue?: HumanQueue;
  /**
   * Who reviews an UNDETERMINED decision. Default (OWNER-QUESTIONS #21, PL3-D-21): the tenant's
   * ORG_CHECKER role, or ORG_ADMIN when no member holds ORG_CHECKER (`hasRoleHolder`).
   */
  undeterminedAssignee?: InboxItemInput["assignee"];
  /** Whether a member of the tenant holds the role (default: `tenancy.membership`). */
  hasRoleHolder?: (tx: Tx, role: string) => Promise<boolean>;
  pseudonymKey?: SecretKey;
  /**
   * Where parameter values come from (R1-D-88): the product's `SettingsService`, whose registry
   * holds each parameter's `setting` key. Required when a rule set declares parameters.
   */
  settings?: RuleParameterSettings;
  /**
   * The product's own tenant roles that may also check `rules.ruleset.publish` (OWNER-QUESTIONS
   * #109, R1-D-86), beside ORG_CHECKER, ORG_ADMIN and ORG_OWNER; e.g. `["TEN_CCO", "TEN_ADMIN"]`.
   * Platform, agent, service and operations roles are refused. Maker ≠ checker is unchanged.
   */
  publishCheckerRoles?: readonly string[];
  /**
   * The platform staff roles that check `rules.ruleset.publish` in a platform context (PR-EQ-043), in
   * place of PLT_SECURITY_OFFICER and PLT_SUPER_ADMIN; an empty list: nobody does. Read-only, support
   * and finance roles are refused. Maker ≠ checker and the R4 delay are unchanged.
   */
  publishPlatformCheckerRoles?: readonly string[];
  /**
   * The product's own check of a version that is about to be published (PR-EQ-043), for a rule set or a
   * schedule. It runs in the publishing transaction, after the approval and the platform's own checks:
   * throw, and nothing is published and the approval stays unused. It can only refuse. Do not call
   * outside services in it.
   */
  publishCheck?: (tx: Tx, version: PublishingVersion) => Promise<void | { effectiveFrom: Date }>;
  /**
   * The product's access rule for an entitled reveal of one CONFIDENTIAL input in `explain`
   * (PR-LDC-59, R1-D-173). Without it `entitleReveal` always refuses and `explain` stays
   * name-only above INTERNAL.
   */
  revealRule?: RevealRule;
  /**
   * Where refused reveals are recorded (owner answer #132 (5); R1-D-187): `PgSecurityEvents` from
   * `@infrabyx/audit`. Required with `revealRule`.
   */
  securityEvents?: SecurityEventSink;
  /**
   * Counts refusals per principal (`RateLimiter` from `@infrabyx/tenancy`, bucket
   * `rules.reveal.refused`). Required with `revealRule`, as is `outbox` for the alert.
   */
  refusalCounter?: RevealRefusalCounter;
  /**
   * `rules.reveal.refusal_alert_threshold` (default 5, 2 to 50) and
   * `rules.reveal.refusal_alert_window_minutes` (default 15, 1 to 1440): the refusal that reaches
   * the threshold within one window raises `RevealRefusalsRepeated`, once per window.
   */
  revealRefusalAlert?: { threshold?: number; windowMinutes?: number };
}

/** The date `publishCheck` answered: never earlier than the one the version was approved for. */
function laterDate(cut: Date, answer: void | { effectiveFrom: Date }): Date {
  if (!answer) return cut;
  const at = answer.effectiveFrom;
  if (!(at instanceof Date) || Number.isNaN(at.getTime()) || at < cut)
    throw new IpbError("IPB-RULE-003", {
      detail: "publishCheck may only move the date of a version to a later one",
      meta: { effective_from: cut.toISOString() },
    });
  return at;
}

/** What `publishCheck` is given. */
export type PublishingVersion = {
  key: string;
  version: number;
  digest: string;
  approvalId: string;
  /** When the version comes into force: now, or its scheduled date. */
  effectiveFrom: Date;
} & (
  | { kind: "ruleset"; ruleSetId: string; body: RuleSetBody }
  | { kind: "schedule"; body: ParameterScheduleBodyType }
);

/** The part of the shared rate limiter the reveal alert uses (`RateLimiter.hit`). */
export interface RevealRefusalCounter {
  hit(
    ctx: Pick<KernelContext, "tenantId">,
    bucket: string,
    key: string,
    rule: { limit: number; windowSeconds: number },
  ): Promise<{ allowed: boolean; remaining: number; resetAt: string }>;
}

/**
 * The product's own access rule for reveals (PR-LDC-59, #130, R1-D-157 (1)): may this principal
 * see this CONFIDENTIAL input of this decision, for this purpose? The platform checks everything
 * else (context, tenant, input, data class) before it asks.
 */
export interface RevealRule {
  /** Stable id of the rule, recorded in each grant's ledger entry (`^[a-z][a-z0-9_.-]{2,63}$`). */
  id: string;
  /**
   * The purpose codes this product accepts (owner answer #132 (4); R1-D-187): non-empty, each
   * `^[a-z][a-z0-9_]{2,31}$`; default the platform's `REVEAL_PURPOSE_CODES`. Read once, at
   * construction of `RulesService`.
   */
  purposeCodes?: readonly string[];
  /** Asked only after the platform's checks pass; `req.purposeCode` is a listed code by then. */
  allows(ctx: KernelContext, req: RevealRequest & { purposeCode: string }): Promise<boolean>;
}

interface RevealGrant {
  id: string;
  ruleId: string;
  tenantId: string;
  principalId: string;
  principalType: string;
  decisionId: string;
  input: string;
  purpose: string;
  purposeCode: string;
  expiresAt: number;
}

interface VersionRow {
  rule_set_id: string;
  version: number;
  tenant_id: string;
  state: "draft" | "pending_approval" | "published" | "retired";
  body: RuleSetBody;
  digest: string;
  approval_id: string | null;
  effective_from: Date | null;
}

/** How one parameter's value was found, as kept in `rules.decision_log.parameters`. */
type ParameterTrace =
  | { value: unknown; source: "setting" | "default" }
  | { value: unknown; source: "schedule"; schedule: ScheduleCitationTrace };

interface ResolvedParameters {
  values: Record<string, unknown>;
  trace: Record<string, ParameterTrace>;
  /** The first parameter whose value is invalid, if any. */
  invalid: string | null;
  /** The first dated parameter with no schedule entry in force, if any (PR-LDC-57). */
  notInForce: string | null;
}

interface ScheduleVersionRow {
  key: string;
  version: number;
  tenant_id: string;
  state: "draft" | "pending_approval" | "published" | "retired";
  body: ParameterScheduleBodyType;
  digest: string;
  approval_id: string | null;
  effective_from: Date | null;
  effective_to: Date | null;
}

/** One version of a parameter schedule, as `getSchedule` returns it. */
export interface ParameterScheduleVersion {
  key: string;
  version: number;
  state: ScheduleVersionRow["state"];
  body: ParameterScheduleBodyType;
  digest: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

/** The last version published, and whether its date has come by the database clock. */
type Last<T> = T & { in_force: boolean };

interface RuleSetRow {
  id: string;
  tenant_id: string;
  key: string;
  owner_module: string;
  data_class: DataClass;
  purpose?: "decision" | "projection";
}

/** At most this many inputs in one `project` call. */
export const RULES_PROJECT_MAX_INPUTS = 1000;

/** One projected result: the outcome only, never a decision id (PR-LDC-49). */
export interface Projection {
  outcome: DecisionOutcome;
  outputs: Record<string, unknown>;
  reason: string;
  /** With `row_not_reviewed` and `verify_row`: the rows that were found, and why (PR-LD-66). */
  rowsFound?: FoundRow[];
}

interface Evaluated {
  outcome: DecisionOutcome;
  outputs: Record<string, unknown>;
  ruleIds: string[];
  reason: string;
  /** The reviews that the matched rows needed and had (PR-LD-58). */
  rowReviews?: { rowId: string; id: string; goodUntil: string }[];
  /** Every row that was found, when the answer is held back (PR-LD-66). */
  rowsFound?: FoundRow[];
}

export class RulesService implements RulesPort {
  private readonly o: RulesServiceOptions;
  private readonly primary: InProcessRuleEngine;
  private readonly validators: readonly RuleEngine[];
  private readonly timeoutMs: number;
  private readonly reviewDays: number;
  private readonly celMaxCost: number;
  private readonly cache = new Map<string, Promise<CompiledRuleSet>>();
  /** Grants this instance issued, keyed by the grant object itself (R1-D-173). */
  private readonly grants = new WeakMap<object, RevealGrant>();
  /** Grants already used, so a replay is reported as such (and recorded with its input). */
  private readonly usedGrants = new WeakMap<object, RevealGrant>();
  /** The product's purpose codes, fixed at construction (#132 (4)). */
  private readonly purposeCodes: ReadonlySet<string>;
  private readonly refusalAlert: { threshold: number; windowMinutes: number };

  constructor(opts: RulesServiceOptions) {
    this.o = opts;
    this.celMaxCost = opts.celMaxCost ?? 10_000;
    this.timeoutMs = opts.evalTimeoutMs ?? 50;
    this.reviewDays = opts.rowReviewMaxDays ?? ROW_REVIEW_MAX_DAYS;
    if (
      !Number.isInteger(this.reviewDays) ||
      this.reviewDays < 1 ||
      this.reviewDays > ROW_REVIEW_MAX_DAYS
    )
      throw new RangeError(`rowReviewMaxDays is a whole number from 1 to ${ROW_REVIEW_MAX_DAYS}`);
    const limits = { maxAstNodes: this.celMaxCost };
    this.primary = opts.engines?.primary ?? ruleEngine(opts.engine ?? "zen", { limits });
    this.validators =
      opts.engines?.validators ??
      RULE_ENGINES.map((n) => (n === this.primary.name ? this.primary : ruleEngine(n, { limits })));
    if (opts.revealRule && !REVEAL_RULE_ID.test(opts.revealRule.id))
      throw new Error(`revealRule.id ${opts.revealRule.id} is not ${REVEAL_RULE_ID.source}`);
    const codes = [...(opts.revealRule?.purposeCodes ?? REVEAL_PURPOSE_CODES)];
    if (codes.length === 0) throw new Error("revealRule.purposeCodes is empty");
    for (const c of codes)
      if (typeof c !== "string" || !REVEAL_PURPOSE_CODE_REGEX.test(c))
        throw new Error(
          `revealRule.purposeCodes: ${String(c)} is not ${REVEAL_PURPOSE_CODE_REGEX.source}`,
        );
    this.purposeCodes = new Set(codes);
    const threshold = opts.revealRefusalAlert?.threshold ?? REVEAL_REFUSAL_ALERT_DEFAULTS.threshold;
    const windowMinutes =
      opts.revealRefusalAlert?.windowMinutes ?? REVEAL_REFUSAL_ALERT_DEFAULTS.windowMinutes;
    if (!Number.isInteger(threshold) || threshold < 2 || threshold > 50)
      throw new Error("revealRefusalAlert.threshold is a whole number from 2 to 50");
    if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 1440)
      throw new Error("revealRefusalAlert.windowMinutes is a whole number from 1 to 1440");
    this.refusalAlert = { threshold, windowMinutes };
    // #132 (5): a product cannot turn reveals on without recording and alerting on refusals.
    if (opts.revealRule && (!opts.securityEvents || !opts.refusalCounter || !opts.outbox))
      throw new Error(
        "revealRule needs securityEvents, refusalCounter and outbox: refused reveals are recorded and repeated refusals raise an alert (owner answer #132 (5))",
      );
    const extra = opts.publishCheckerRoles ?? [];
    for (const r of extra)
      if (
        NON_TENANT_ROLE.test(r) ||
        !((TENANT_ROLES as readonly string[]).includes(r) || PRODUCT_ROLE_REGEX.test(r))
      )
        throw new Error(`publishCheckerRoles: ${r} is not a tenant or product role`);
    const platform = opts.publishPlatformCheckerRoles;
    for (const r of platform ?? [])
      if (!(PLATFORM_ROLES as readonly string[]).includes(r) || NEVER_CHECKS.includes(r))
        throw new Error(`publishPlatformCheckerRoles: ${r} is not a platform role that may check`);
    opts.approvals.register(PUBLISH_ACTION, {
      ...(extra.length || platform
        ? {
            checkerRoles: [...new Set([...DEFAULT_TENANT_CHECKERS, ...extra])],
            platformCheckerRoles: platform ? [...platform] : DEFAULT_PLATFORM_CHECKERS,
          }
        : {}),
      // One action publishes rule sets and parameter schedules alike (PR-LDC-57, R1-D-175): a
      // payload without `kind` is a rule set, so requests raised before schedules existed work.
      execute: (tx, payload, request) =>
        payload.kind === undefined
          ? this.executePublish(tx, payload, request.id)
          : payload.kind === "schedule"
            ? this.executeSchedulePublish(tx, payload, request.id)
            : payload.kind === "row_review"
              ? this.executeRowReview(tx, payload, request.id)
              : Promise.reject(
                  new IpbError("IPB-RULE-003", { detail: "unknown publication kind" }),
                ),
    });
  }

  get descriptor(): AdapterDescriptor {
    return this.primary.descriptor;
  }

  health(): Promise<PortHealth> {
    return this.primary.health();
  }

  /** Create a rule set in the caller's tenant (platform sets: a platform context in `tnt_platform`). */
  async createRuleSet(
    ctx: KernelContext,
    input: {
      key: string;
      ownerModule: string;
      dataClass?: DataClass;
      /**
       * `projection` (PR-LDC-49): evaluated only by `project`, which records nothing. Fixed at
       * creation; default `decision`, evaluated only by `evaluate`, which always records.
       */
      purpose?: "decision" | "projection";
    },
  ): Promise<{ ruleSetId: string }> {
    const purpose = input.purpose ?? "decision";
    if (purpose !== "decision" && purpose !== "projection")
      throw new IpbError("IPB-RULE-001", { detail: "purpose is decision or projection" });
    if (!RuleSetKey.safeParse(input.key).success)
      throw new IpbError("IPB-RULE-001", { detail: "rule set key must be dotted lower case" });
    const cls = input.dataClass ?? "INTERNAL";
    if (cls === "SECRET")
      throw new IpbError("IPB-RULE-001", { detail: "SECRET never enters rules" });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const id = newId("rls");
        await tx.query(
          `insert into rules.rule_set (id, tenant_id, key, owner_module, data_class, created_by, purpose)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, ctx.tenantId, input.key, input.ownerModule, cls, ctx.principal.id, purpose],
        );
        await this.o.audit.record(tx, {
          action: "rules.ruleset.create",
          resourceType: "rule_set",
          resourceId: id,
          after: {
            key: input.key,
            owner_module: input.ownerModule,
            data_class: cls,
            ...(purpose === "projection" ? { purpose } : {}),
          },
        });
        return { ruleSetId: id };
      },
      { action: "rules.ruleset.create" },
    );
  }

  /**
   * Save the open draft (or open a new one). The body is compiled on every engine first, so a
   * draft that one engine cannot run is refused (IPB-RULE-001).
   */
  async saveDraft(
    ctx: KernelContext,
    ruleSetId: string,
    body: RuleSetBody,
  ): Promise<{ version: number; digest: string }> {
    const set = await this.o.kernel.read(ctx, (tx) => this.loadSet(tx, ruleSetId));
    const bind = await this.checkParameters(ctx, body);
    await this.validate(body, set, bind);
    const digest = canonicalDigest(body);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const open = await tx.query<VersionRow>(
          `select * from rules.rule_set_version
            where rule_set_id = $1 and state in ('draft', 'pending_approval') for update`,
          [ruleSetId],
        );
        const cur = open.rows[0];
        if (cur?.state === "pending_approval")
          throw new IpbError("IPB-RULE-003", {
            detail: `version ${cur.version} is pending approval`,
            meta: { rule_set_id: ruleSetId, version: cur.version },
          });
        let version: number;
        if (cur) {
          version = cur.version;
          await tx.query(
            `update rules.rule_set_version set body = $3::jsonb, digest = $4,
                    row_prints = $5::jsonb
              where rule_set_id = $1 and version = $2`,
            [ruleSetId, version, JSON.stringify(body), digest, JSON.stringify(rowPrints(body))],
          );
        } else {
          const max = await tx.query<{ v: number | null }>(
            "select max(version) as v from rules.rule_set_version where rule_set_id = $1",
            [ruleSetId],
          );
          version = (max.rows[0]?.v ?? 0) + 1;
          await tx.query(
            `insert into rules.rule_set_version
               (rule_set_id, version, tenant_id, state, body, digest, created_by, row_prints)
             values ($1, $2, $3, 'draft', $4::jsonb, $5, $6, $7::jsonb)`,
            [
              ruleSetId,
              version,
              ctx.tenantId,
              JSON.stringify(body),
              digest,
              ctx.principal.id,
              JSON.stringify(rowPrints(body)),
            ],
          );
        }
        await this.o.audit.record(tx, {
          action: "rules.ruleset.draft",
          resourceType: "rule_set_version",
          resourceId: `${ruleSetId}@${version}`,
          before: cur ? { digest: cur.digest } : undefined,
          after: { digest, rows: body.rows.length },
        });
        return { version, digest };
      },
      { action: "rules.ruleset.draft" },
    );
  }

  /** Submit a draft for publication: an R4 approval request with `{ ruleSetId, version, digest }`. */
  async publish(
    ctx: KernelContext,
    ruleSetId: string,
    version: number,
    opts: PublishOptions = {},
  ): Promise<{ approvalId: string }> {
    const effectiveFrom =
      opts.effectiveFrom === undefined ? null : cutoverInstant(opts.effectiveFrom);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const set = await this.loadSet(tx, ruleSetId);
        const v = await this.loadVersion(tx, ruleSetId, version, true);
        if (v.state !== "draft")
          throw new IpbError("IPB-RULE-003", {
            detail: `version ${version} is ${v.state}`,
            meta: { rule_set_id: ruleSetId, version },
          });
        if (effectiveFrom) await this.checkCutover(tx, effectiveFrom);
        const current = await this.lastPublished(tx, ruleSetId);
        refuseBeforeLast(current, effectiveFrom, { rule_set_id: ruleSetId });
        const { id } = await this.o.approvals.request(tx, {
          action: PUBLISH_ACTION,
          riskClass: "R4",
          payload: {
            ruleSetId,
            version,
            digest: v.digest,
            ...(effectiveFrom ? { effectiveFrom: effectiveFrom.toISOString() } : {}),
          },
          summary:
            publishSummary(set.key, v, current) +
            (effectiveFrom ? `, in force from ${effectiveFrom.toISOString()}` : ""),
        });
        await tx.query(
          `update rules.rule_set_version set state = 'pending_approval', approval_id = $3
            where rule_set_id = $1 and version = $2`,
          [ruleSetId, version, id],
        );
        await this.o.audit.record(tx, {
          action: "rules.ruleset.submit",
          resourceType: "rule_set_version",
          resourceId: `${ruleSetId}@${version}`,
          before: { state: "draft" },
          after: { state: "pending_approval", approval_id: id, digest: v.digest },
        });
        return { approvalId: id };
      },
      { action: "rules.ruleset.submit" },
    );
  }

  /** Return a pending version to draft once its approval request was rejected, cancelled or expired. */
  async reopen(ctx: KernelContext, ruleSetId: string, version: number): Promise<void> {
    const v = await this.o.kernel.read(ctx, (tx) =>
      this.loadVersion(tx, ruleSetId, version, false),
    );
    if (v.state !== "pending_approval" || !v.approval_id)
      throw new IpbError("IPB-RULE-003", { detail: `version ${version} is ${v.state}` });
    const approval = await this.o.approvals.get(ctx, v.approval_id);
    if (!["rejected", "cancelled", "expired"].includes(approval.state))
      throw new IpbError("IPB-RULE-003", {
        detail: `approval ${approval.id} is ${approval.state}`,
      });
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          `update rules.rule_set_version set state = 'draft', approval_id = null
            where rule_set_id = $1 and version = $2 and state = 'pending_approval' and approval_id = $3`,
          [ruleSetId, version, approval.id],
        );
        if (!r.rowCount) throw new IpbError("IPB-RULE-003", { detail: "version changed" });
        await this.o.audit.record(tx, {
          action: "rules.ruleset.reopen",
          resourceType: "rule_set_version",
          resourceId: `${ruleSetId}@${version}`,
          before: { state: "pending_approval", approval_id: approval.id },
          after: { state: "draft" },
        });
      },
      { action: "rules.ruleset.reopen" },
    );
  }

  /** The approved request's executor: publish the version and retire the previous one. */
  private async executePublish(
    tx: Tx,
    payload: Record<string, unknown>,
    approvalId: string,
  ): Promise<void> {
    const ruleSetId = String(payload.ruleSetId);
    const version = Number(payload.version);
    const set = await this.loadSet(tx, ruleSetId);
    const v = await this.loadVersion(tx, ruleSetId, version, true);
    if (
      v.state !== "pending_approval" ||
      v.approval_id !== approvalId ||
      v.digest !== payload.digest
    )
      throw new IpbError("IPB-RULE-003", {
        detail: "the version no longer matches the approved request",
        meta: { rule_set_id: ruleSetId, version },
      });
    // The cut-over: the requested instant, or now when the approval came after it (PR-LDC-34). The
    // version in force keeps applying until then; both windows meet exactly at the cut-over.
    const requested = typeof payload.effectiveFrom === "string" ? payload.effectiveFrom : null;
    let cut = (
      await tx.query<{ cut: Date }>(
        "select greatest(coalesce($1::timestamptz, now()), now()) as cut",
        [requested],
      )
    ).rows[0]!.cut;
    refuseBeforeLast(await this.lastPublished(tx, ruleSetId), cut, { rule_set_id: ruleSetId });
    cut = laterDate(
      cut,
      await this.o.publishCheck?.(tx, {
        kind: "ruleset",
        ruleSetId,
        key: set.key,
        version,
        digest: v.digest,
        approvalId,
        effectiveFrom: cut,
        body: v.body,
      }),
    );
    const prev = await tx.query<{ version: number }>(
      `update rules.rule_set_version set state = 'retired', effective_to = $2
        where rule_set_id = $1 and state = 'published' returning version`,
      [ruleSetId, cut],
    );
    const pub = await tx.query<{ effective_from: Date }>(
      `update rules.rule_set_version
          set state = 'published', effective_from = $3, published_at = now()
        where rule_set_id = $1 and version = $2 returning effective_from`,
      [ruleSetId, version, cut],
    );
    const effectiveFrom = (pub.rows[0]?.effective_from as Date).toISOString();
    await fillRowPrints(tx, ruleSetId);
    // Compile the new version for this tenant now, outside any evaluation's budget (PR-LDC-25,
    // R1-D-88); a failure is dropped from the cache and retried by the first evaluation.
    const ctx = tx.ctx;
    void this.resolveParameters(ctx, v.body, null)
      .then((p) => (p.invalid || p.notInForce ? undefined : this.compiledFor(v, p.values)))
      .catch(() => undefined);
    await this.o.audit.record(tx, {
      action: "rules.ruleset.publish",
      resourceType: "rule_set_version",
      resourceId: `${ruleSetId}@${version}`,
      before: { state: "pending_approval", retired: prev.rows[0]?.version ?? null },
      after: {
        state: "published",
        digest: v.digest,
        approval_id: approvalId,
        effective_from: effectiveFrom,
      },
    });
    if (this.o.outbox) {
      const envelope = internalEvent({
        product: this.o.product,
        event: "RuleSetPublished",
        tenantId: tx.ctx.tenantId,
        data: {
          rule_set_id: ruleSetId,
          key: set.key,
          version,
          digest: v.digest,
          approval_id: approvalId,
          effective_from: effectiveFrom,
        },
        actorId: tx.ctx.principal.id,
        ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
        ...(tx.ctx.traceId ? { traceId: tx.ctx.traceId } : {}),
      });
      await this.o.outbox.publish(tx, "rules", { envelope });
    }
  }

  // The review of one row (PR-LD-58, R1-D-710): entered by one person, released by another through
  // `rules.ruleset.publish` (the same checkers and delay as a publication), ended by one person.

  /** Enter what a reviewer said about one row, and ask for its release. It releases nothing. */
  async enterRowReview(
    ctx: KernelContext,
    input: RowReviewInput,
  ): Promise<{ id: string; approvalId: string }> {
    personOnly(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const set = await this.loadSet(tx, input.ruleSetId);
        if (set.tenant_id !== ctx.tenantId) throw new NotFoundError("rule set");
        const v = await this.loadVersion(tx, set.id, input.version, false);
        if (!reviewedRows(v.body).includes(input.rowId))
          throw new IpbError("IPB-RULE-001", {
            detail: `version ${v.version} has no row ${input.rowId} that takes a review`,
          });
        const f = reviewFacts(input, await dayNow(tx, SCHEDULE_ZONE), this.reviewDays);
        const fingerprint = rowFingerprint(v.body, input.rowId);
        await fillRowPrints(tx, set.id);
        const id = newId("rrv");
        const { id: approvalId } = await this.o.approvals.request(tx, {
          action: PUBLISH_ACTION,
          riskClass: "R4",
          payload: { kind: "row_review", reviewId: id, fingerprint },
          summary: `Release the review of row ${input.rowId} of ${set.key} (read in v${v.version}), good until ${f.goodUntil}`,
        });
        await tx.query(
          `insert into rules.row_review (id, tenant_id, rule_set_id, row_id, fingerprint, reviewed_on,
             good_until, approval_id, entered_by, entered_at)
           values ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, clock_timestamp())`,
          [
            id,
            ctx.tenantId,
            set.id,
            input.rowId,
            fingerprint,
            f.reviewedOn,
            f.goodUntil,
            approvalId,
            ctx.principal.id,
          ],
        );
        await tx.query(
          `insert into rules.row_reviewer (review_id, tenant_id, reviewer, qualification, enrolment, kept_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, ctx.tenantId, f.reviewer, f.qualification, f.enrolment, f.keptAt],
        );
        await this.o.audit.record(tx, {
          action: "rules.row_review.enter",
          resourceType: "row_review",
          resourceId: id,
          after: {
            rule_set_id: set.id,
            row_id: input.rowId,
            fingerprint,
            reviewed_on: f.reviewedOn,
            good_until: f.goodUntil,
            approval_id: approvalId,
          },
        });
        return { id, approvalId };
      },
      { action: "rules.row_review.enter" },
    );
  }

  /** The approved request's executor: the review counts from now, and ends the one before it. */
  private async executeRowReview(
    tx: Tx,
    payload: Record<string, unknown>,
    approvalId: string,
  ): Promise<void> {
    const id = String(payload.reviewId);
    const r = await this.loadReview(tx, id);
    if (
      r.state !== "waiting" ||
      r.approval_id !== approvalId ||
      r.fingerprint !== payload.fingerprint
    )
      throw new IpbError("IPB-RULE-003", {
        detail: "the row review no longer matches the approved request",
        meta: { row_review_id: id },
      });
    if (r.good_until < (await dayNow(tx, SCHEDULE_ZONE)))
      throw new IpbError("IPB-RULE-003", { detail: "the last day of the row review has passed" });
    // An older review never takes the place of a newer one, nor of an ending that came after it: the
    // person who ended the review of this row knew something that the older one does not say.
    const newer = await tx.query(
      `select 1 from rules.row_review where rule_set_id = $1 and row_id = $2 and fingerprint = $3
          and id <> $4 and released_at is not null
          and (entered_at > $5 or (state = 'ended' and replaced_by is null and ended_at > $5)) limit 1`,
      [r.rule_set_id, r.row_id, r.fingerprint, id, r.entered_at],
    );
    if (newer.rows.length)
      throw new IpbError("IPB-RULE-003", {
        detail: "a later review of this row was released or ended since; enter a new one",
        meta: { row_review_id: id },
      });
    const before = await tx.query<{ id: string }>(
      `update rules.row_review
          set state = 'ended', ended_by = $4, ended_at = clock_timestamp(), replaced_by = $5
        where rule_set_id = $1 and row_id = $2 and fingerprint = $3 and state = 'released'
        returning id`,
      [r.rule_set_id, r.row_id, r.fingerprint, tx.ctx.principal.id, id],
    );
    await tx.query(
      `update rules.row_review set state = 'released', released_at = now() where id = $1`,
      [id],
    );
    await this.o.audit.record(tx, {
      action: "rules.row_review.release",
      resourceType: "row_review",
      resourceId: id,
      before: { state: "waiting", replaced: before.rows[0]?.id ?? null },
      after: { state: "released", good_until: r.good_until, approval_id: approvalId },
    });
  }

  /** End a review, waiting or released. One person is enough: a row without one does not answer. */
  async endRowReview(ctx: KernelContext, id: string, reason: string): Promise<void> {
    personOnly(ctx);
    const why = line("reason", reason, 500);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await this.loadReview(tx, id);
        if (r.state === "ended")
          throw new IpbError("IPB-RULE-003", { detail: "the row review has ended" });
        await tx.query(
          `update rules.row_review set state = 'ended', ended_by = $2, ended_at = clock_timestamp()
            where id = $1`,
          [id, ctx.principal.id],
        );
        await tx.query("update rules.row_reviewer set end_reason = $2 where review_id = $1", [
          id,
          why,
        ]);
        // The reason is a person's own words, so it stays out of the ledger.
        await this.o.audit.record(tx, {
          action: "rules.row_review.end",
          resourceType: "row_review",
          resourceId: id,
          before: { state: r.state },
          after: { state: "ended" },
        });
        // Nobody should still be asked to release it. Who may not withdraw the request leaves it: it
        // releases nothing any more.
        if (r.state === "waiting")
          await this.o.approvals
            .cancelIn(tx, r.approval_id, "the review of the row was ended")
            .catch((e: unknown) => {
              if (!(e instanceof IpbError) && !(e instanceof ConflictError)) throw e;
            });
      },
      { action: "rules.row_review.end" },
    );
  }

  /**
   * The reviews of a rule set of the caller's tenant, the newest first, and the rows of `version` (the
   * one in force when left out) that have none today: those answer `row_not_reviewed`.
   */
  async rowReviews(
    ctx: KernelContext,
    ruleSetId: string,
    version?: number,
  ): Promise<{ reviews: RowReview[]; missing: string[] }> {
    return this.o.kernel.read(ctx, async (tx) => {
      const set = await this.loadSet(tx, ruleSetId);
      if (set.tenant_id !== ctx.tenantId) throw new NotFoundError("rule set");
      const v =
        version === undefined
          ? await this.publishedRow(tx, ruleSetId)
          : await this.loadVersion(tx, ruleSetId, version, false);
      const need = v ? reviewedRows(v.body) : [];
      const prints = new Map(need.map((id) => [id, rowFingerprint(v!.body, id)]));
      const has = v
        ? await reviewStates(tx, ruleSetId, v.body, need, SCHEDULE_ZONE)
        : new Map<string, { state: string }>();
      const r = await tx.query<ReviewRow>(
        `${REVIEW_SELECT} where v.rule_set_id = $1 order by v.entered_at desc, v.id desc`,
        [ruleSetId],
      );
      return {
        reviews: r.rows.map((x) => reviewOf(x, prints.get(x.row_id) === x.fingerprint)),
        missing: need.filter((id) => has.get(id)?.state !== "reviewed"),
      };
    });
  }

  /** Under one lock per rule set: two reviews of one row are released or ended one after the other. */
  private async loadReview(tx: Tx, id: string): Promise<ReviewRow> {
    const of = await tx.query<{ rule_set_id: string }>(
      "select rule_set_id from rules.row_review where id = $1 and tenant_id = $2",
      [id, tx.ctx.tenantId],
    );
    if (!of.rows[0]) throw new NotFoundError("row review");
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `rules.row_review:${of.rows[0].rule_set_id}`,
    ]);
    const r = await tx.query<ReviewRow>(`${REVIEW_SELECT} where v.id = $1`, [id]);
    return r.rows[0]!;
  }

  // Parameter schedules (PR-LDC-57, R1-D-146, R1-D-175): platform-owned, versioned and cited
  // dated values for dated rule parameters. Written in a platform context only; published through
  // `rules.ruleset.publish` (R4, the platform checkers, the R4 delay and the scheduled cut-over of
  // R1-D-113); immutable once published; readable by every tenant.

  /** Create a parameter schedule in `tnt_platform` (a platform context only). */
  async createSchedule(ctx: KernelContext, input: { key: string }): Promise<{ key: string }> {
    platformOnly(ctx);
    if (!RuleSetKey.safeParse(input.key).success)
      throw new IpbError("IPB-RULE-001", { detail: "schedule key must be dotted lower case" });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const dup = await tx.query("select 1 from rules.parameter_schedule where key = $1", [
          input.key,
        ]);
        if (dup.rows.length)
          throw new IpbError("IPB-RULE-003", {
            detail: `schedule ${input.key} exists`,
            meta: { schedule: input.key },
          });
        await tx.query(
          `insert into rules.parameter_schedule (key, tenant_id, created_by) values ($1, $2, $3)`,
          [input.key, PLATFORM_TENANT_ID, ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: "rules.schedule.create",
          resourceType: "parameter_schedule",
          resourceId: input.key,
          after: { key: input.key },
        });
        return { key: input.key };
      },
      { action: "rules.schedule.create" },
    );
  }

  /**
   * Save the open draft of a schedule (or open a new version). The body is checked against
   * `ipb.parameter_schedule.v1` (sorted, non-overlapping, cited entries of one type); the type is
   * fixed for the schedule's life; a version after the first needs its `reason`.
   */
  async saveScheduleDraft(
    ctx: KernelContext,
    key: string,
    raw: ParameterScheduleBodyType,
  ): Promise<{ version: number; digest: string }> {
    platformOnly(ctx);
    const parsed = ParameterScheduleBody.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new IpbError("IPB-RULE-001", {
        detail:
          `schedule body: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`.trim(),
        meta: { schedule: key, path: issue?.path.join(".") ?? "" },
      });
    }
    const body = parsed.data;
    const digest = canonicalDigest(body);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.loadSchedule(tx, key);
        // The versions are locked as a rule set's are; two first drafts at once meet the key.
        const all = await tx.query<ScheduleVersionRow>(
          "select * from rules.parameter_schedule_version where key = $1 order by version for update",
          [key],
        );
        const cur = all.rows.find((v) => v.state === "draft" || v.state === "pending_approval");
        if (cur?.state === "pending_approval")
          throw new IpbError("IPB-RULE-003", {
            detail: `version ${cur.version} is pending approval`,
            meta: { schedule: key, version: cur.version },
          });
        const others = all.rows.filter((v) => v !== cur);
        const typed = others.find((v) => v.body.type !== body.type);
        if (typed)
          throw new IpbError("IPB-RULE-001", {
            detail: `schedule ${key} is ${typed.body.type}; a version cannot change its type`,
            meta: { schedule: key },
          });
        const version = cur?.version ?? (all.rows.at(-1)?.version ?? 0) + 1;
        if (version > 1 && !body.reason)
          throw new IpbError("IPB-RULE-001", {
            detail: `version ${version} of schedule ${key} needs the reason for the correction`,
            meta: { schedule: key, version },
          });
        if (cur)
          await tx.query(
            `update rules.parameter_schedule_version set body = $3::jsonb, digest = $4
              where key = $1 and version = $2`,
            [key, version, JSON.stringify(body), digest],
          );
        else
          await tx.query(
            `insert into rules.parameter_schedule_version
               (key, version, tenant_id, state, body, digest, created_by)
             values ($1, $2, $3, 'draft', $4::jsonb, $5, $6)`,
            [key, version, PLATFORM_TENANT_ID, JSON.stringify(body), digest, ctx.principal.id],
          );
        await this.o.audit.record(tx, {
          action: "rules.schedule.draft",
          resourceType: "parameter_schedule_version",
          resourceId: `${key}@${version}`,
          before: cur ? { digest: cur.digest } : undefined,
          after: { digest, entries: body.entries.length },
        });
        return { version, digest };
      },
      { action: "rules.schedule.draft" },
    );
  }

  /**
   * Submit a schedule draft for publication: the R4 request `rules.ruleset.publish` with
   * `{ kind: "schedule", key, version, digest, effectiveFrom? }` (R1-D-175). `effectiveFrom`
   * schedules the cut-over (R1-D-113); entries inside a version keep their own dates.
   */
  async publishSchedule(
    ctx: KernelContext,
    key: string,
    version: number,
    opts: PublishOptions = {},
  ): Promise<{ approvalId: string }> {
    platformOnly(ctx);
    const effectiveFrom =
      opts.effectiveFrom === undefined ? null : cutoverInstant(opts.effectiveFrom);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.loadSchedule(tx, key);
        const v = await this.loadScheduleVersion(tx, key, version, true);
        if (v.state !== "draft")
          throw new IpbError("IPB-RULE-003", {
            detail: `version ${version} is ${v.state}`,
            meta: { schedule: key, version },
          });
        if (effectiveFrom) await this.checkCutover(tx, effectiveFrom);
        const current = await this.lastPublishedSchedule(tx, key);
        refuseBeforeLast(current, effectiveFrom, { schedule: key });
        const { id } = await this.o.approvals.request(tx, {
          action: PUBLISH_ACTION,
          riskClass: "R4",
          payload: {
            kind: "schedule",
            key,
            version,
            digest: v.digest,
            ...(effectiveFrom ? { effectiveFrom: effectiveFrom.toISOString() } : {}),
          },
          summary:
            scheduleSummary(key, v, current) +
            (effectiveFrom ? `, in force from ${effectiveFrom.toISOString()}` : ""),
        });
        await tx.query(
          `update rules.parameter_schedule_version set state = 'pending_approval', approval_id = $3
            where key = $1 and version = $2`,
          [key, version, id],
        );
        await this.o.audit.record(tx, {
          action: "rules.schedule.submit",
          resourceType: "parameter_schedule_version",
          resourceId: `${key}@${version}`,
          before: { state: "draft" },
          after: { state: "pending_approval", approval_id: id, digest: v.digest },
        });
        return { approvalId: id };
      },
      { action: "rules.schedule.submit" },
    );
  }

  /** Return a pending schedule version to draft once its request was rejected, cancelled or expired. */
  async reopenSchedule(ctx: KernelContext, key: string, version: number): Promise<void> {
    platformOnly(ctx);
    const v = await this.o.kernel.read(ctx, (tx) =>
      this.loadScheduleVersion(tx, key, version, false),
    );
    if (v.state !== "pending_approval" || !v.approval_id)
      throw new IpbError("IPB-RULE-003", { detail: `version ${version} is ${v.state}` });
    const approval = await this.o.approvals.get(ctx, v.approval_id);
    if (!["rejected", "cancelled", "expired"].includes(approval.state))
      throw new IpbError("IPB-RULE-003", {
        detail: `approval ${approval.id} is ${approval.state}`,
      });
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          `update rules.parameter_schedule_version set state = 'draft', approval_id = null
            where key = $1 and version = $2 and state = 'pending_approval' and approval_id = $3`,
          [key, version, approval.id],
        );
        if (!r.rowCount) throw new IpbError("IPB-RULE-003", { detail: "version changed" });
        await this.o.audit.record(tx, {
          action: "rules.schedule.reopen",
          resourceType: "parameter_schedule_version",
          resourceId: `${key}@${version}`,
          before: { state: "pending_approval", approval_id: approval.id },
          after: { state: "draft" },
        });
      },
      { action: "rules.schedule.reopen" },
    );
  }

  /** Every parameter schedule, with its versions in force, open and scheduled (any context). */
  async listSchedules(ctx: KernelContext): Promise<ParameterScheduleSummary[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{
        key: string;
        published: number | null;
        draft: number | null;
        scheduled: { version: number; at: string }[] | null;
      }>(
        `select s.key,
                max(v.version) filter (where v.state in ('published', 'retired')
                  and v.effective_from <= now() and (v.effective_to is null or v.effective_to > now())) as published,
                max(v.version) filter (where v.state in ('draft', 'pending_approval')) as draft,
                ${SCHEDULED_VERSIONS} as scheduled
           from rules.parameter_schedule s
           left join rules.parameter_schedule_version v on v.key = s.key
          group by s.key
          order by s.key`,
      );
      return r.rows.map((x) => ({
        key: x.key,
        publishedVersion: x.published,
        draftVersion: x.draft,
        ...scheduledOf(x.scheduled),
      }));
    });
  }

  /** One version of a schedule; without `version`, the one in force now (any context). */
  async getSchedule(
    ctx: KernelContext,
    key: string,
    version?: number,
  ): Promise<ParameterScheduleVersion> {
    return this.o.kernel.read(ctx, async (tx) => {
      await this.loadSchedule(tx, key);
      const v =
        version === undefined
          ? await this.scheduleInForce(tx, key)
          : await this.loadScheduleVersion(tx, key, version, false);
      if (!v)
        throw new IpbError("IPB-RULE-002", {
          detail: `schedule ${key} has no version in force`,
          meta: { schedule: key },
        });
      return {
        key: v.key,
        version: v.version,
        state: v.state,
        body: v.body,
        digest: v.digest,
        effectiveFrom: v.effective_from ? v.effective_from.toISOString() : null,
        effectiveTo: v.effective_to ? v.effective_to.toISOString() : null,
      };
    });
  }

  /** The approved schedule request's executor: publish the version and retire the previous one. */
  private async executeSchedulePublish(
    tx: Tx,
    payload: Record<string, unknown>,
    approvalId: string,
  ): Promise<void> {
    platformOnly(tx.ctx);
    const key = String(payload.key);
    const version = Number(payload.version);
    const v = await this.loadScheduleVersion(tx, key, version, true);
    if (
      v.state !== "pending_approval" ||
      v.approval_id !== approvalId ||
      v.digest !== payload.digest
    )
      throw new IpbError("IPB-RULE-003", {
        detail: "the schedule version no longer matches the approved request",
        meta: { schedule: key, version },
      });
    const requested = typeof payload.effectiveFrom === "string" ? payload.effectiveFrom : null;
    let cut = (
      await tx.query<{ cut: Date }>(
        "select greatest(coalesce($1::timestamptz, now()), now()) as cut",
        [requested],
      )
    ).rows[0]!.cut;
    refuseBeforeLast(await this.lastPublishedSchedule(tx, key), cut, { schedule: key });
    cut = laterDate(
      cut,
      await this.o.publishCheck?.(tx, {
        kind: "schedule",
        key,
        version,
        digest: v.digest,
        approvalId,
        effectiveFrom: cut,
        body: v.body,
      }),
    );
    const prev = await tx.query<{ version: number }>(
      `update rules.parameter_schedule_version set state = 'retired', effective_to = $2
        where key = $1 and state = 'published' returning version`,
      [key, cut],
    );
    const pub = await tx.query<{ effective_from: Date }>(
      `update rules.parameter_schedule_version
          set state = 'published', effective_from = $3, published_at = now()
        where key = $1 and version = $2 returning effective_from`,
      [key, version, cut],
    );
    await this.o.audit.record(tx, {
      action: "rules.schedule.publish",
      resourceType: "parameter_schedule_version",
      resourceId: `${key}@${version}`,
      before: { state: "pending_approval", retired: prev.rows[0]?.version ?? null },
      after: {
        state: "published",
        digest: v.digest,
        approval_id: approvalId,
        effective_from: (pub.rows[0]?.effective_from as Date).toISOString(),
      },
    });
  }

  private async loadSchedule(tx: Tx, key: string): Promise<void> {
    const r = await tx.query("select key from rules.parameter_schedule where key = $1", [key]);
    if (!r.rows.length) throw new NotFoundError("parameter schedule");
  }

  private async loadScheduleVersion(
    tx: Tx,
    key: string,
    version: number,
    lock: boolean,
  ): Promise<ScheduleVersionRow> {
    const r = await tx.query<ScheduleVersionRow>(
      `select * from rules.parameter_schedule_version where key = $1 and version = $2${lock ? " for update" : ""}`,
      [key, version],
    );
    const row = r.rows[0];
    if (!row) throw new NotFoundError("parameter schedule version");
    return row;
  }

  /** The schedule version in force now: published, or retired with its cut-over still ahead. */
  private async scheduleInForce(tx: Tx, key: string): Promise<ScheduleVersionRow | null> {
    const r = await tx.query<ScheduleVersionRow>(
      `select * from rules.parameter_schedule_version
        where key = $1 and state in ('published', 'retired')
          and effective_from <= now() and (effective_to is null or effective_to > now())
        order by version desc limit 1`,
      [key],
    );
    return r.rows[0] ?? null;
  }

  /** The last version published: the one in force, or the last of those waiting. Locked. */
  private async lastPublishedSchedule(
    tx: Tx,
    key: string,
  ): Promise<Last<ScheduleVersionRow> | null> {
    const r = await tx.query<Last<ScheduleVersionRow>>(
      `select *, effective_from <= now() as in_force from rules.parameter_schedule_version where key = $1 and state = 'published' for update`,
      [key],
    );
    return r.rows[0] ?? null;
  }

  /** A requested cut-over is now or later, at most `MAX_CUTOVER_DAYS` ahead (PR-LDC-34). */
  private async checkCutover(tx: Tx, effectiveFrom: Date): Promise<void> {
    const w = await tx.query<{ ok: boolean }>(
      `select $1::timestamptz >= now() and $1::timestamptz <= now() + make_interval(days => $2) as ok`,
      [effectiveFrom, MAX_CUTOVER_DAYS],
    );
    if (!w.rows[0]?.ok)
      throw new IpbError("IPB-RULE-001", {
        detail: `effectiveFrom must be now or later, at most ${MAX_CUTOVER_DAYS} days ahead`,
      });
  }

  async evaluate(ctx: KernelContext, ref: RuleSetRef, input: unknown): Promise<Decision> {
    const asOf = ref.asOf === undefined ? null : asOfInstant(ref);
    const { set, v } = await this.o.kernel.read(ctx, async (tx) => {
      const set = await this.loadSet(tx, ref.ruleSetId);
      if (set.purpose === "projection")
        throw new IpbError("IPB-RULE-003", {
          detail: "a projection rule set is evaluated with project, never as a decision",
          meta: { rule_set_id: ref.ruleSetId },
        });
      const v =
        asOf !== null
          ? await this.versionAt(tx, ref.ruleSetId, asOf)
          : ref.version === undefined
            ? await this.publishedRow(tx, ref.ruleSetId)
            : await this.loadVersion(tx, ref.ruleSetId, ref.version, false).catch(() => null);
      if (!v || (ref.version !== undefined && !["published", "retired"].includes(v.state)))
        throw new IpbError("IPB-RULE-002", {
          meta: { rule_set_id: ref.ruleSetId, ...(asOf ? { as_of: asOf.toISOString() } : {}) },
        });
      return { set, v };
    });
    const params = await this.resolveParameters(ctx, v.body, asOf);
    const [result] = (await this.withReviews(ctx, v, [
      parameterRefusal(params) ?? (await this.run(v, input, params.values)),
    ])) as [Evaluated];
    const id = newId("dcs");
    const inputs = result.reason === "input_invalid" ? null : splitInputs(v.body, input);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        let enc: Buffer | null = null;
        let keyId: string | null = null;
        if (inputs?.sealed) {
          if (!this.o.fieldCrypto)
            throw new Error(`rule set ${set.key} has inputs above INTERNAL and needs FieldCrypto`);
          const s = await this.o.fieldCrypto.encryptField(
            ctx.tenantId,
            inputs.sealedClass,
            JSON.stringify(inputs.sealed),
            { table: "rules.decision_log", column: "inputs_enc", rowId: id },
          );
          enc = Buffer.from(s.enc);
          keyId = s.keyId;
        }
        let inboxId: string | null = null;
        if (result.outcome === "UNDETERMINED" && this.o.humanQueue) {
          inboxId = (
            await this.o.humanQueue.raise(tx, {
              type: "task",
              productModule: "rules",
              recordRef: id,
              title: `Rule decision undetermined (${set.key}, ${result.reason})`,
              assignee: await this.undeterminedAssignee(tx),
              // The principal whose request produced the decision never reviews it (#21).
              excludePrincipal: ctx.principal.id,
              escalateAfterHours: APPROVAL_ESCALATION_HOURS,
              severity: "warning",
              actionHint: "review_undetermined",
              deepLink: `/rules/decisions/${id}`,
              helpKey: "hlp.rules.undetermined",
            })
          ).id;
        }
        await tx.query(
          `insert into rules.decision_log
             (id, tenant_id, rule_set_id, version, engine, outcome, reason, rule_ids, inputs_digest,
              inputs, inputs_enc, inputs_key_id, inbox_item_id, actor_id, actor_type, parameters,
              as_of)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15,
                   $16::jsonb, $17)`,
          [
            id,
            ctx.tenantId,
            set.id,
            v.version,
            this.primary.name,
            result.outcome,
            result.reason,
            result.ruleIds,
            inputsDigest(input, inputs, enc),
            inputs ? JSON.stringify(inputs.clear) : null,
            enc,
            keyId,
            inboxId,
            ctx.principal.id,
            ctx.principal.type,
            Object.keys(params.trace).length ? JSON.stringify(params.trace) : null,
            asOf,
          ],
        );
        await this.o.audit.record(tx, {
          action: "rules.decision.record",
          resourceType: "decision",
          resourceId: id,
          after: {
            rule_set_id: set.id,
            version: v.version,
            outcome: result.outcome,
            reason: result.reason,
            rule_ids: result.ruleIds,
            ...(result.rowReviews ? { row_reviews: result.rowReviews.map((r) => r.id) } : {}),
            ...(result.rowsFound ? { rows_found: result.rowsFound } : {}),
            ...(params.notInForce || params.invalid
              ? { parameter: params.notInForce ?? params.invalid }
              : {}),
            ...(asOf ? { as_of: asOf.toISOString() } : {}),
          },
        });
        return {
          id,
          outcome: result.outcome,
          outputs: result.outputs,
          ruleIds: result.ruleIds,
          ruleSetId: set.id,
          version: v.version,
          reason: result.reason,
          ...(Object.keys(params.trace).length ? { parameters: params.values } : {}),
          ...(asOf ? { asOf: asOf.toISOString() } : {}),
          ...(result.rowReviews ? { rowReviews: result.rowReviews } : {}),
          ...(result.rowsFound ? { rowsFound: result.rowsFound } : {}),
        };
      },
      { action: "rules.decision.record" },
    );
  }

  /**
   * Project a batch of inputs through a projection rule set (PR-LDC-49): a read, with no decision
   * record, no ledger entry and no human queue item; outcomes only, never a decision id. Refused
   * (`IPB-RULE-003`) for a decision-grade rule set, so a decision is always recorded.
   */
  async project(
    ctx: KernelContext,
    ref: RuleSetRef,
    inputs: readonly unknown[],
  ): Promise<{ ruleSetId: string; version: number; results: Projection[] }> {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > RULES_PROJECT_MAX_INPUTS)
      throw new IpbError("IPB-RULE-001", {
        detail: `project takes 1 to ${RULES_PROJECT_MAX_INPUTS} inputs`,
      });
    const asOf = ref.asOf === undefined ? null : asOfInstant(ref);
    const v = await this.o.kernel.read(ctx, async (tx) => {
      const set = await this.loadSet(tx, ref.ruleSetId);
      if (set.purpose !== "projection")
        throw new IpbError("IPB-RULE-003", {
          detail: "only a rule set created for projection is projected; decisions use evaluate",
          meta: { rule_set_id: ref.ruleSetId },
        });
      const v =
        asOf !== null
          ? await this.versionAt(tx, ref.ruleSetId, asOf)
          : ref.version === undefined
            ? await this.publishedRow(tx, ref.ruleSetId)
            : await this.loadVersion(tx, ref.ruleSetId, ref.version, false).catch(() => null);
      if (!v || (ref.version !== undefined && !["published", "retired"].includes(v.state)))
        throw new IpbError("IPB-RULE-002", { meta: { rule_set_id: ref.ruleSetId } });
      return v;
    });
    const params = await this.resolveParameters(ctx, v.body, asOf);
    const found: Evaluated[] = [];
    for (const input of inputs)
      found.push(parameterRefusal(params) ?? (await this.run(v, input, params.values)));
    const results: Projection[] = (await this.withReviews(ctx, v, found)).map((r) => ({
      outcome: r.outcome,
      outputs: r.outputs,
      reason: r.reason,
      ...(r.rowsFound ? { rowsFound: r.rowsFound } : {}),
    }));
    return { ruleSetId: ref.ruleSetId, version: v.version, results };
  }

  /** ORG_CHECKER first; ORG_ADMIN only if the tenant has no checker (OWNER-QUESTIONS #21). */
  private async undeterminedAssignee(tx: Tx): Promise<InboxItemInput["assignee"]> {
    if (this.o.undeterminedAssignee) return this.o.undeterminedAssignee;
    const has = this.o.hasRoleHolder ?? tenantHasRoleHolder;
    return { kind: "role", id: (await has(tx, "ORG_CHECKER")) ? "ORG_CHECKER" : "ORG_ADMIN" };
  }

  async evaluateCel(
    expr: string,
    input: unknown,
    opts: { maxAstNodes?: number } = {},
  ): Promise<CelResult> {
    return evaluateCel(expr, input, {
      maxAstNodes: Math.min(opts.maxAstNodes ?? this.celMaxCost, this.celMaxCost),
    });
  }

  async listRuleSets(ctx: KernelContext): Promise<RuleSetSummary[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{
        id: string;
        key: string;
        owner_module: string;
        published: number | null;
        draft: number | null;
        scheduled: { version: number; at: string }[] | null;
      }>(
        `select s.id, s.key, s.owner_module,
                max(v.version) filter (where v.state in ('published', 'retired')
                  and v.effective_from <= now() and (v.effective_to is null or v.effective_to > now())) as published,
                max(v.version) filter (where v.state in ('draft', 'pending_approval')) as draft,
                ${SCHEDULED_VERSIONS} as scheduled
           from rules.rule_set s left join rules.rule_set_version v on v.rule_set_id = s.id
          group by s.id, s.key, s.owner_module
          order by s.key`,
      );
      return r.rows.map((x) => ({
        ruleSetId: x.id,
        key: x.key,
        ownerModule: x.owner_module,
        publishedVersion: x.published,
        draftVersion: x.draft,
        ...scheduledOf(x.scheduled),
      }));
    });
  }

  /**
   * Run inputs on a version (a draft included) and on the published one; report what changes, and with
   * `answers` the version's full answer to each input. Neither inputs nor answers are stored.
   */
  async simulate(
    ctx: KernelContext,
    ref: Required<Pick<RuleSetRef, "ruleSetId" | "version">>,
    inputs: unknown[],
    opts: SimulationOptions = {},
  ): Promise<SimulationReport> {
    if (inputs.length > MAX_SIMULATION_INPUTS)
      throw new IpbError("IPB-RULE-001", { detail: `at most ${MAX_SIMULATION_INPUTS} inputs` });
    const { v, base } = await this.o.kernel.read(ctx, async (tx) => {
      await this.loadSet(tx, ref.ruleSetId);
      const v = await this.loadVersion(tx, ref.ruleSetId, ref.version, false);
      const base = await this.publishedRow(tx, ref.ruleSetId);
      return { v, base: base && base.version !== v.version ? base : null };
    });
    // Both versions run with the tenant's current parameter values (R1-D-88).
    const pv = await this.resolveParameters(ctx, v.body, null);
    const pb = base ? await this.resolveParameters(ctx, base.body, null) : null;
    const changed: SimulationReport["changed"] = [];
    const answers: SimulatedAnswer[] = [];
    // A row without its review does not answer in a simulation either (PR-LD-58).
    const all = async (x: VersionRow, p: ResolvedParameters) => {
      const out: Evaluated[] = [];
      for (const input of inputs)
        out.push(parameterRefusal(p) ?? (await this.run(x, input, p.values)));
      return this.withReviews(ctx, x, out);
    };
    const afters = await all(v, pv);
    const befores = base && pb ? await all(base, pb) : null;
    for (const [index, after] of afters.entries()) {
      if (opts.answers)
        answers.push({
          outcome: after.outcome,
          outputs: after.outputs,
          ruleIds: after.ruleIds,
          reason: after.reason,
        });
      const before = befores?.[index] ?? null;
      if (before && sameResult(before, after)) continue;
      changed.push({
        index,
        before: before?.outcome ?? "NO_MATCH",
        after: after.outcome,
        ...(before?.ruleIds[0] ? { rowBefore: before.ruleIds.join(",") } : {}),
        ...(after.ruleIds[0] ? { rowAfter: after.ruleIds.join(",") } : {}),
      });
    }
    const runId = newId("run");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const summary = { changed: changed.length, indexes: changed.map((c) => c.index) };
        await tx.query(
          `insert into rules.simulation_run
             (id, tenant_id, rule_set_id, version, baseline, input_count, diff_summary, created_by)
           values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
          [
            runId,
            ctx.tenantId,
            ref.ruleSetId,
            ref.version,
            base?.version ?? null,
            inputs.length,
            JSON.stringify(summary),
            ctx.principal.id,
          ],
        );
        await this.o.audit.record(tx, {
          action: "rules.simulation.run",
          resourceType: "simulation_run",
          resourceId: runId,
          after: {
            rule_set_id: ref.ruleSetId,
            version: ref.version,
            input_count: inputs.length,
            ...summary,
            ...(opts.answers ? { answers_returned: true } : {}),
          },
        });
      },
      { action: "rules.simulation.run" },
    );
    return { runId, inputCount: inputs.length, changed, ...(opts.answers ? { answers } : {}) };
  }

  /**
   * "Why this?" (IPB-07-16): the matched rows, their conditions and the inputs they read. Values
   * only for PUBLIC and INTERNAL inputs, unless `opts.reveal` holds a grant from `entitleReveal`:
   * then the one CONFIDENTIAL input it names is returned too, and the reveal is ledgered in the
   * same transaction, without the value (PR-LDC-59, R1-D-173).
   */
  async explain(
    ctx: KernelContext,
    decisionId: string,
    opts: ExplainOptions = {},
  ): Promise<Explanation> {
    if (opts.reveal !== undefined) {
      const reveal = opts.reveal;
      const g =
        typeof reveal === "object" && reveal !== null
          ? (this.grants.get(reveal as unknown as object) ??
            this.usedGrants.get(reveal as unknown as object))
          : undefined;
      return this.recordingRefusals(
        ctx,
        { decisionId, input: g?.input, purposeCode: g?.purposeCode },
        () => this.explainRevealed(ctx, decisionId, reveal),
      );
    }
    return this.o.kernel.read(ctx, (tx) => this.explanation(tx, decisionId));
  }

  /**
   * Step 1 of an entitled reveal (PR-LDC-59, #130, R1-D-157 (1), R1-D-173): a single-use grant,
   * valid for 60 seconds, for this principal to see one CONFIDENTIAL input of one decision. The
   * platform refuses an agent, a platform context, platform staff, break-glass, impersonation and
   * an external principal, a decision outside the tenant, an undeclared input, any class but
   * CONFIDENTIAL and a decision whose inputs were not recorded, before it asks the product's
   * `revealRule`. Every refusal is `IPB-RULE-004` with `meta.reason`; nothing is ledgered until
   * the grant is used.
   */
  async entitleReveal(ctx: KernelContext, req: RevealRequest): Promise<RevealEntitlement> {
    return this.recordingRefusals(ctx, req, () => this.entitle(ctx, req));
  }

  private async entitle(ctx: KernelContext, req: RevealRequest): Promise<RevealEntitlement> {
    const rule = this.o.revealRule;
    if (!rule) throw refuse("no_reveal_rule");
    if (!revealAllowedFor(ctx)) throw refuse("context_not_allowed");
    if (typeof req !== "object" || req === null) throw refuse("purpose_invalid");
    const purpose = typeof req.purpose === "string" ? req.purpose.trim() : "";
    if (
      purpose.length < REVEAL_PURPOSE_MIN ||
      purpose.length > REVEAL_PURPOSE_MAX ||
      /\p{Cc}/u.test(purpose)
    )
      throw refuse("purpose_invalid");
    // #132 (4): a listed purpose code, recorded as a business id beside the purpose's digest.
    const purposeCode = req.purposeCode;
    if (typeof purposeCode !== "string" || !this.purposeCodes.has(purposeCode))
      throw refuse("purpose_code_invalid");
    if (typeof req.decisionId !== "string" || typeof req.input !== "string")
      throw refuse("decision_not_found");
    const { decisionId, input } = req;
    await this.o.kernel.read(ctx, async (tx) => {
      const d = await this.decisionRow(tx, decisionId);
      if (!d) throw refuse("decision_not_found");
      revealableInput(await this.loadVersion(tx, d.rule_set_id, d.version, false), d, input);
    });
    let allowed: boolean;
    try {
      allowed = (await rule.allows(ctx, { decisionId, input, purpose, purposeCode })) === true;
    } catch {
      allowed = false;
    }
    if (!allowed) throw refuse("rule_refused");
    const expiresAt = Date.now() + REVEAL_GRANT_TTL_MS;
    const id = newId("rvg");
    const grant = Object.freeze({
      id,
      decisionId,
      input,
      expiresAt: new Date(expiresAt).toISOString(),
    }) as unknown as RevealEntitlement;
    this.grants.set(grant, {
      id,
      ruleId: rule.id,
      tenantId: ctx.tenantId,
      principalId: ctx.principal.id,
      principalType: ctx.principal.type,
      decisionId,
      input,
      purpose,
      purposeCode,
      expiresAt,
    });
    return grant;
  }

  /**
   * Runs one step of a reveal; a refusal (`IPB-RULE-004`) is recorded as a security event before
   * it is thrown (owner answer #132 (5)): who, when, which decision and input, the reason and the
   * purpose code, never the value or the purpose text. The refusals of one principal are counted;
   * the one that reaches the threshold within the window raises `RevealRefusalsRepeated`.
   */
  private async recordingRefusals<T>(
    ctx: KernelContext,
    target: { decisionId?: unknown; input?: unknown; purposeCode?: unknown },
    step: () => Promise<T>,
  ): Promise<T> {
    try {
      return await step();
    } catch (e) {
      const reason =
        e instanceof IpbError && e.code === "IPB-RULE-004"
          ? (e.meta as { reason?: unknown } | undefined)?.reason
          : undefined;
      if (typeof reason === "string") await this.recordRefusal(ctx, target, reason);
      throw e;
    }
  }

  private async recordRefusal(
    ctx: KernelContext,
    target: { decisionId?: unknown; input?: unknown; purposeCode?: unknown },
    reason: string,
  ): Promise<void> {
    const sink = this.o.securityEvents;
    if (!sink) return;
    const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);
    const input = str(target.input, SAFE_NAME);
    const code = str(target.purposeCode, REVEAL_PURPOSE_CODE_REGEX);
    await sink.record(ctx, {
      kind: REVEAL_REFUSED_EVENT,
      resourceType: "decision",
      resourceId: str(target.decisionId, SAFE_ID) ?? null,
      detail: {
        reason,
        ...(input ? { input } : {}),
        ...(code ? { purpose_code: code } : {}),
        ...(this.o.revealRule ? { rule_id: this.o.revealRule.id } : {}),
      },
    });
    const counter = this.o.refusalCounter;
    if (!counter) return;
    const { threshold, windowMinutes } = this.refusalAlert;
    const hit = await counter.hit(
      ctx,
      REVEAL_REFUSED_EVENT,
      `${ctx.principal.type}:${ctx.principal.id}`,
      { limit: threshold, windowSeconds: windowMinutes * 60 },
    );
    // The hit that uses up the window's last allowance is the threshold-th: raise once.
    if (hit.allowed && hit.remaining === 0) await this.raiseRepeated(ctx, reason, hit.resetAt);
  }

  /** One `RevealRefusalsRepeated` in the tenant, ledgered, as the platform's alert service. */
  private async raiseRepeated(ctx: KernelContext, reason: string, windowEndsAt: string) {
    const outbox = this.o.outbox;
    if (!outbox) return;
    const { threshold, windowMinutes } = this.refusalAlert;
    const alertCtx: KernelContext = {
      tenantId: ctx.tenantId,
      scope: "tenant",
      principal: { ...REVEAL_ALERT_PRINCIPAL, roles: [...REVEAL_ALERT_PRINCIPAL.roles] },
      ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
    };
    const data = RevealRefusalsRepeatedData.parse({
      principal_id: ctx.principal.id,
      principal_type: ctx.principal.type,
      refusals: threshold,
      window_minutes: windowMinutes,
      window_ends_at: windowEndsAt,
      last_reason: reason,
    });
    await this.o.kernel.mutate(
      alertCtx,
      async (tx) => {
        await this.o.audit.record(tx, {
          action: REVEAL_REFUSALS_REPEATED_ACTION,
          resourceType: "principal",
          resourceId: SAFE_ID.test(ctx.principal.id) ? ctx.principal.id : "unknown",
          after: data,
        });
        await outbox.publish(tx, "rules", {
          envelope: internalEvent({
            product: this.o.product,
            event: "RevealRefusalsRepeated",
            tenantId: ctx.tenantId,
            data,
            ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
          }),
        });
      },
      { action: REVEAL_REFUSALS_REPEATED_ACTION },
    );
  }

  /** Step 2: the grant is used once, checked, the input unsealed and the reveal ledgered. */
  private async explainRevealed(
    ctx: KernelContext,
    decisionId: string,
    reveal: RevealEntitlement,
  ): Promise<Explanation> {
    const key = reveal as unknown as object;
    const g = typeof key === "object" && key !== null ? this.grants.get(key) : undefined;
    if (!g) throw refuse(this.usedGrants.has(key) ? "grant_used" : "grant_invalid");
    this.grants.delete(key);
    this.usedGrants.set(key, g);
    if (!revealAllowedFor(ctx)) throw refuse("context_not_allowed");
    if (
      g.tenantId !== ctx.tenantId ||
      g.principalId !== ctx.principal.id ||
      g.principalType !== ctx.principal.type ||
      g.decisionId !== decisionId ||
      g.ruleId !== this.o.revealRule?.id
    )
      throw refuse("grant_mismatch");
    if (Date.now() > g.expiresAt) throw refuse("grant_expired");
    const crypto = this.o.fieldCrypto;
    if (!crypto) throw new Error("an entitled reveal needs FieldCrypto");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const d = await this.decisionRow(tx, decisionId);
        if (!d) throw refuse("decision_not_found");
        const v = await this.loadVersion(tx, d.rule_set_id, d.version, false);
        revealableInput(v, d, g.input);
        const sealed = JSON.parse(
          await crypto.decryptFieldText(
            ctx.tenantId,
            { enc: new Uint8Array(d.inputs_enc!), keyId: d.inputs_key_id!, alg: FIELD_ALG },
            { table: "rules.decision_log", column: "inputs_enc", rowId: decisionId },
          ),
        ) as Record<string, unknown>;
        const x = this.explain0(decisionId, d, v);
        await this.o.audit.record(tx, {
          action: REVEAL_ACTION,
          resourceType: "decision",
          resourceId: decisionId,
          after: {
            input: g.input,
            purpose: g.purpose,
            purpose_code: g.purposeCode,
            rule_id: g.ruleId,
            grant_id: g.id,
          },
          // Readable in `AuditService.history`; the purpose text is covered by the entry's digest,
          // the purpose code is readable beside it (#132 (4)).
          businessIds: [
            decisionId,
            g.id,
            `input:${g.input}`,
            `rule:${g.ruleId}`,
            `purpose:${g.purposeCode}`,
          ],
        });
        return {
          ...x,
          inputs: x.inputs.map((f) =>
            f.name === g.input ? { name: f.name, value: sealed[f.name], revealed: true } : f,
          ),
        };
      },
      { action: REVEAL_ACTION },
    );
  }

  private async decisionRow(tx: Tx, decisionId: string): Promise<DecisionRow | null> {
    const r = await tx.query<DecisionRow>(
      `select rule_set_id, version, outcome, rule_ids, inputs, inputs_enc, inputs_key_id,
              parameters, as_of
         from rules.decision_log where id = $1`,
      [decisionId],
    );
    return r.rows[0] ?? null;
  }

  private async explanation(tx: Tx, decisionId: string): Promise<Explanation> {
    const d = await this.decisionRow(tx, decisionId);
    if (!d) throw new NotFoundError("decision");
    const v = await this.loadVersion(tx, d.rule_set_id, d.version, false);
    return this.explain0(decisionId, d, v);
  }

  /** The name-only explanation of a decision row (values for PUBLIC and INTERNAL inputs only). */
  private explain0(decisionId: string, d: DecisionRow, v: VersionRow): Explanation {
    const rows = v.body.rows.filter((x) => d.rule_ids.includes(x.id));
    return {
      decisionId,
      outcome: d.outcome,
      ruleIds: d.rule_ids,
      conditions: rows.map((x) => x.when),
      inputs: v.body.inputs.map((f) =>
        CLEAR_CLASSES.includes(f.dataClass) && d.inputs && f.name in d.inputs
          ? { name: f.name, value: d.inputs[f.name] }
          : { name: f.name },
      ),
      help_keys: rows.flatMap((x) => (x.help_key ? [x.help_key] : [])),
      ...(d.parameters
        ? {
            // In the order the version declares them (jsonb keeps its own key order).
            parameters: Object.entries(d.parameters)
              .sort(([a], [b]) => declared(v.body, a) - declared(v.body, b))
              .map(([name, p]) => ({
                name,
                value: p.value,
                source: p.source,
                ...(p.source === "schedule" ? { schedule: p.schedule } : {}),
              })),
          }
        : {}),
      ...(d.as_of ? { asOf: new Date(d.as_of).toISOString() } : {}),
      source: "rules",
    };
  }

  /**
   * Compile ahead of traffic (PR-LDC-25, R1-D-88): warms the engine once, then compiles the
   * version in force now of each rule set given (default: every rule set the caller can read),
   * so no evaluation pays for compilation. Call it at start-up and when `RuleSetPublished`
   * arrives from another instance.
   */
  async prepare(
    ctx: KernelContext,
    ruleSetIds?: readonly string[],
  ): Promise<{ compiled: number; failed: string[] }> {
    await this.primary.health();
    const versions = await this.o.kernel.read(ctx, async (tx) => {
      const ids =
        ruleSetIds ??
        (await tx.query<{ id: string }>("select id from rules.rule_set order by id")).rows.map(
          (r) => r.id,
        );
      const out: VersionRow[] = [];
      for (const id of ids) {
        const v = await this.publishedRow(tx, id);
        if (v) out.push(v);
      }
      return out;
    });
    const failed: string[] = [];
    for (const v of versions) {
      const ok = await this.resolveParameters(ctx, v.body, null)
        .then((p) =>
          p.invalid || p.notInForce ? false : this.compiledFor(v, p.values).then(() => true),
        )
        .catch(() => false);
      if (!ok) failed.push(`${v.rule_set_id}@${v.version}`);
    }
    return { compiled: versions.length - failed.length, failed };
  }

  /**
   * Each parameter's value, checked against its type and bounds: a setting-backed parameter takes
   * the tenant's current setting, else its default (R1-D-88); a dated parameter takes the entry of
   * its schedule in force at `at` (the decision's `asOf`, or now), and is locked: no setting is
   * read and there is no default (PR-LDC-57, R1-D-175).
   */
  private async resolveParameters(
    ctx: KernelContext,
    body: RuleSetBody,
    at: Date | null,
  ): Promise<ResolvedParameters> {
    const out: ResolvedParameters = { values: {}, trace: {}, invalid: null, notInForce: null };
    const params: readonly RuleParameter[] = body.parameters ?? [];
    if (!params.length) return out;
    const dated = params.filter(isScheduleParameter);
    const settings = this.o.settings;
    if (!settings && dated.length < params.length)
      throw new Error("a rule set with setting-backed parameters needs the settings option");
    const inForce = dated.length
      ? await this.scheduleEntriesAt(
          ctx,
          dated.map((p) => p.schedule),
          at,
        )
      : new Map<string, { value: unknown; trace: ScheduleCitationTrace }>();
    for (const p of params) {
      if (isScheduleParameter(p)) {
        const hit = inForce.get(p.schedule);
        if (!hit) {
          out.notInForce ??= p.name;
          continue;
        }
        out.values[p.name] = hit.value;
        out.trace[p.name] = { value: hit.value, source: "schedule", schedule: hit.trace };
        if (!out.invalid && ruleParameterValueError(p, hit.value)) out.invalid = p.name;
        continue;
      }
      const { value: read, ignored } = await settings!.explain(ctx, p.setting);
      // A stored value that was left out may have been stricter: the decision is not made on the rest.
      if (ignored?.some((i) => !i.looser)) out.invalid ??= p.name;
      const fromSetting = read !== null && read !== undefined;
      const value = fromSetting ? read : p.default;
      out.values[p.name] = value;
      out.trace[p.name] = { value, source: fromSetting ? "setting" : "default" };
      if (!out.invalid && ruleParameterValueError(p, value)) out.invalid = p.name;
    }
    return out;
  }

  /**
   * The entry in force at `at` (default now) of each schedule: the version whose publication
   * window holds `at` (as `versionAt` for rule sets), then its last entry whose `effectiveFrom` is
   * on or before `at`'s calendar day in `SCHEDULE_ZONE`. A schedule with none is absent.
   */
  private async scheduleEntriesAt(
    ctx: KernelContext,
    keys: readonly string[],
    at: Date | null,
  ): Promise<Map<string, { value: unknown; trace: ScheduleCitationTrace }>> {
    const rows = await this.o.kernel.read(ctx, async (tx) => {
      if (at) {
        const now = await tx.query<{ ok: boolean }>("select $1::timestamptz <= now() as ok", [at]);
        if (!now.rows[0]?.ok)
          throw new IpbError("IPB-RULE-001", { detail: "asOf must not be in the future" });
      }
      return (
        await tx.query<{
          key: string;
          version: number;
          body: ParameterScheduleBodyType;
          day: string;
        }>(
          `with t as (select coalesce($2::timestamptz, now()) as at)
           select distinct on (v.key) v.key, v.version, v.body,
                  to_char(t.at at time zone $3, 'YYYY-MM-DD') as day
             from rules.parameter_schedule_version v, t
            where v.key = any($1::text[]) and v.state in ('published', 'retired')
              and v.effective_from <= t.at and (v.effective_to is null or v.effective_to > t.at)
            order by v.key, v.version desc`,
          [[...new Set(keys)], at, SCHEDULE_ZONE],
        )
      ).rows;
    });
    const out = new Map<string, { value: unknown; trace: ScheduleCitationTrace }>();
    for (const r of rows) {
      const e = entryOn(r.body, r.day);
      if (e)
        out.set(r.key, {
          value: e.value,
          trace: {
            key: r.key,
            version: r.version,
            effectiveFrom: e.effectiveFrom,
            citation: e.citation,
          },
        });
    }
    return out;
  }

  /**
   * A draft's parameters (IPB-07: registered before read): a setting-backed one names a
   * registered setting; a dated one names a published schedule of its type whose every entry in
   * force now or later fits its bounds (PR-LDC-57). Returns a value for each dated parameter, so
   * every engine can compile the draft.
   */
  private async checkParameters(
    ctx: KernelContext,
    body: RuleSetBody,
  ): Promise<Record<string, unknown>> {
    const params = body.parameters ?? [];
    const bind: Record<string, unknown> = {};
    if (!params.length) return bind;
    const dated = params.filter(isScheduleParameter);
    if (dated.length < params.length && !this.o.settings)
      throw new IpbError("IPB-RULE-001", {
        detail: "rule parameters need the settings option on the RULES service",
      });
    for (const p of params) {
      if (isScheduleParameter(p)) continue;
      try {
        await this.o.settings!.explain(ctx, p.setting);
      } catch {
        throw new IpbError("IPB-RULE-001", {
          detail: `parameter ${p.name}: setting ${p.setting} is not registered`,
          meta: { parameter: p.name, setting: p.setting },
        });
      }
    }
    if (!dated.length) return bind;
    const live = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<{ key: string; version: number; body: ParameterScheduleBodyType }>(
            `select key, version, body from rules.parameter_schedule_version
            where key = any($1::text[]) and state in ('published', 'retired')
              and (effective_to is null or effective_to > now())
            order by key, version`,
            [[...new Set(dated.map((p) => p.schedule))]],
          )
        ).rows,
    );
    for (const p of dated) {
      const versions = live.filter((v) => v.key === p.schedule);
      const meta = { parameter: p.name, schedule: p.schedule };
      if (!versions.length)
        throw new IpbError("IPB-RULE-001", {
          detail: `parameter ${p.name}: schedule ${p.schedule} is unknown or has no published version`,
          meta,
        });
      for (const v of versions) {
        if (v.body.type !== p.type)
          throw new IpbError("IPB-RULE-001", {
            detail: `parameter ${p.name} is ${p.type}; schedule ${p.schedule} is ${v.body.type}`,
            meta,
          });
        for (const e of v.body.entries) {
          const why = ruleParameterValueError(p, e.value);
          if (why)
            throw new IpbError("IPB-RULE-001", {
              detail: `parameter ${p.name}: schedule ${p.schedule} v${v.version} entry from ${e.effectiveFrom} is ${why}`,
              meta: { ...meta, version: v.version, effective_from: e.effectiveFrom },
            });
        }
      }
      bind[p.name] = versions.at(-1)!.body.entries.at(-1)!.value;
    }
    return bind;
  }

  private async run(
    v: VersionRow,
    input: unknown,
    parameters: Record<string, unknown> = {},
  ): Promise<Evaluated> {
    let compiled: CompiledRuleSet;
    try {
      compiled = await this.compiledFor(v, parameters);
    } catch {
      return { outcome: "UNDETERMINED", outputs: {}, ruleIds: [], reason: "engine_error" };
    }
    const r = await compiled.evaluate(input as Record<string, unknown>, {
      timeoutMs: this.timeoutMs,
    });
    if (r.outcome !== "MATCHED") return r;
    // A `verify` row may not drive a statutory output (Ecosystem §12.3, PL3 plan §4.2).
    const statutory = new Set(v.body.outputs.filter((o) => o.statutory).map((o) => o.name));
    const verifyHit = v.body.rows.some(
      (row) =>
        row.verify &&
        r.ruleIds.includes(row.id) &&
        Object.keys(row.then).some((k) => statutory.has(k)),
    );
    if (verifyHit)
      return {
        ...undetermined("verify_row"),
        ruleIds: r.ruleIds,
        rowsFound: v.body.rows
          .filter((row) => r.ruleIds.includes(row.id))
          .map((row) =>
            row.verify
              ? { rowId: row.id, counts: false, why: "not_verified" }
              : { rowId: row.id, counts: true },
          ),
      };
    return r;
  }

  /**
   * A matched row that asks for a review answers only while a released one stands for it, as it is
   * written, until its last day (PR-LD-58, R1-D-710). The day is always today's, with `asOf` too.
   */
  private async withReviews(
    ctx: KernelContext,
    v: VersionRow,
    results: readonly Evaluated[],
  ): Promise<Evaluated[]> {
    const need = new Set(reviewedRows(v.body));
    // Those of an answer that `verify` holds back as well: it names why each row does not count.
    const asked = (r: Evaluated) =>
      r.outcome === "MATCHED" || r.rowsFound ? r.ruleIds.filter((id) => need.has(id)) : [];
    const hit = new Set(results.flatMap(asked));
    if (!hit.size) return [...results];
    const has = await this.o.kernel.read(ctx, (tx) =>
      reviewStates(tx, v.rule_set_id, v.body, [...hit], SCHEDULE_ZONE),
    );
    const found = (r: Evaluated): FoundRow[] =>
      r.ruleIds.map((rowId) => {
        const known = r.rowsFound?.find((f) => f.rowId === rowId);
        if (known?.why || !need.has(rowId)) return known ?? { rowId, counts: true };
        const { state = "not_reviewed", goodUntil = null } = has.get(rowId) ?? {};
        return {
          rowId,
          ...(state === "reviewed" ? { counts: true } : { counts: false, why: state }),
          ...(goodUntil === null ? {} : { goodUntil }),
        };
      });
    return results.map((r) => {
      const rows = asked(r);
      if (!rows.length) return r;
      if (r.rowsFound) return { ...r, rowsFound: found(r) };
      const without = rows.filter((id) => has.get(id)?.state !== "reviewed");
      if (without.length)
        return { ...undetermined("row_not_reviewed"), ruleIds: without, rowsFound: found(r) };
      return {
        ...r,
        rowReviews: rows.map((rowId) => {
          const x = has.get(rowId)!;
          return { rowId, id: x.id!, goodUntil: x.goodUntil! };
        }),
      };
    });
  }

  /** One compiled table per version and parameter values (R1-D-88), least recently built out. */
  private compiledFor(
    v: VersionRow,
    parameters: Record<string, unknown> = {},
  ): Promise<CompiledRuleSet> {
    const bound = Object.keys(parameters).length ? `:${canonicalDigest(parameters)}` : "";
    const key = `${v.rule_set_id}@${v.version}:${v.digest}${bound}`;
    let c = this.cache.get(key);
    if (!c) {
      if (this.cache.size >= CACHE_SIZE)
        this.cache.delete(this.cache.keys().next().value as string);
      c = this.primary.compile(v.body, parameters);
      c.catch(() => this.cache.delete(key));
      this.cache.set(key, c);
    }
    return c;
  }

  private async validate(
    body: RuleSetBody,
    set: RuleSetRow,
    bind: Record<string, unknown> = {},
  ): Promise<void> {
    for (const f of body.inputs)
      if (CLASS_RANK[f.dataClass] > CLASS_RANK[set.data_class])
        throw new IpbError("IPB-RULE-001", {
          detail: `input ${f.name} is ${f.dataClass}, above the rule set's ${set.data_class}`,
        });
    for (const e of this.validators) {
      try {
        await e.compile(body, bind);
      } catch (err) {
        if (err instanceof RuleCompileError)
          throw new IpbError("IPB-RULE-001", {
            detail: err.message,
            meta: { engine: e.name, row: err.rowId, reason: err.reason },
          });
        throw err;
      }
    }
    for (const r of body.rows)
      if (r.review !== undefined && (r.review !== true || r.verify))
        throw new IpbError("IPB-RULE-001", {
          detail: `row ${r.id}: review is true or left out, and never together with verify`,
          meta: { row: r.id },
        });
  }

  private async loadSet(tx: Tx, id: string): Promise<RuleSetRow> {
    const r = await tx.query<RuleSetRow>("select * from rules.rule_set where id = $1", [id]);
    const row = r.rows[0];
    if (!row) throw new NotFoundError("rule set");
    return row;
  }

  private async loadVersion(
    tx: Tx,
    id: string,
    version: number,
    lock: boolean,
  ): Promise<VersionRow> {
    const r = await tx.query<VersionRow>(
      `select * from rules.rule_set_version where rule_set_id = $1 and version = $2${lock ? " for update" : ""}`,
      [id, version],
    );
    const row = r.rows[0];
    if (!row) throw new NotFoundError("rule set version");
    return row;
  }

  /** The version in force at `at`: published or since retired, effective then (PR-LDC-22 (b)). */
  private async versionAt(tx: Tx, id: string, at: Date): Promise<VersionRow | null> {
    const now = await tx.query<{ ok: boolean }>("select $1::timestamptz <= now() as ok", [at]);
    if (!now.rows[0]?.ok)
      throw new IpbError("IPB-RULE-001", { detail: "asOf must not be in the future" });
    const r = await tx.query<VersionRow>(
      `select * from rules.rule_set_version
        where rule_set_id = $1 and state in ('published', 'retired')
          and effective_from <= $2 and (effective_to is null or effective_to > $2)
        order by version desc limit 1`,
      [id, at],
    );
    return r.rows[0] ?? null;
  }

  /** The version in force now: published, or retired with its cut-over still ahead (PR-LDC-34). */
  private async publishedRow(tx: Tx, id: string): Promise<VersionRow | null> {
    const r = await tx.query<VersionRow>(
      `select * from rules.rule_set_version
        where rule_set_id = $1 and state in ('published', 'retired')
          and effective_from <= now() and (effective_to is null or effective_to > now())
        order by version desc limit 1`,
      [id],
    );
    return r.rows[0] ?? null;
  }

  /** The last version published: the one in force, or the last of those waiting. Locked. */
  private async lastPublished(tx: Tx, id: string): Promise<Last<VersionRow> | null> {
    const r = await tx.query<Last<VersionRow>>(
      `select *, effective_from <= now() as in_force from rules.rule_set_version where rule_set_id = $1 and state = 'published' for update`,
      [id],
    );
    return r.rows[0] ?? null;
  }
}

/**
 * Versions wait for their dates in the order they were published (PR-EQ-043): a new one takes effect
 * after the last one published, whether that is in force or still waiting.
 */
function refuseBeforeLast(
  last: { version: number; effective_from: Date | null; in_force: boolean } | null,
  cut: Date | null,
  meta: Record<string, unknown>,
): void {
  const at = last?.effective_from;
  if (!last || !at || (cut ? at.getTime() < cut.getTime() : last.in_force)) return;
  throw new IpbError("IPB-RULE-003", {
    detail: `version ${last.version} comes into force at ${at.toISOString()}; the next version must take effect after it`,
    meta: { ...meta, version: last.version },
  });
}

/** The versions waiting for their dates, the next one first; a waiting one may already have a successor. */
const SCHEDULED_VERSIONS = `json_agg(json_build_object('version', v.version, 'at', v.effective_from) order by v.effective_from)
                  filter (where v.state in ('published', 'retired') and v.effective_from > now())`;

function scheduledOf(rows: { version: number; at: string }[] | null) {
  const scheduled = (rows ?? []).map((r) => ({
    version: r.version,
    effectiveFrom: new Date(r.at).toISOString(),
  }));
  return {
    scheduledVersion: scheduled[0]?.version ?? null,
    scheduledFrom: scheduled[0]?.effectiveFrom ?? null,
    scheduled,
  };
}

/** Schedules are written in a platform context in `tnt_platform` only (PR-LDC-57). */
function platformOnly(ctx: KernelContext): void {
  if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
    throw new IpbError("IPB-UX-011", {
      detail: "parameter schedules are written in a platform context",
    });
}

function scheduleSummary(
  key: string,
  v: ScheduleVersionRow,
  current: ScheduleVersionRow | null,
): string {
  const n = v.body.entries.length;
  if (!current)
    return `Publish parameter schedule ${key} v${v.version} (${n} entries, first version)`;
  const before = new Map(current.body.entries.map((e) => [e.effectiveFrom, canonicalDigest(e)]));
  const after = new Map(v.body.entries.map((e) => [e.effectiveFrom, canonicalDigest(e)]));
  const added = [...after.keys()].filter((k) => !before.has(k)).length;
  const removed = [...before.keys()].filter((k) => !after.has(k)).length;
  const changed = [...after].filter(([k, d]) => before.has(k) && before.get(k) !== d).length;
  return `Publish parameter schedule ${key} v${v.version} replacing v${current.version} (+${added} −${removed} ~${changed} entries; ${v.body.reason ?? "no reason"})`;
}

/** UNDETERMINED when a parameter has no entry in force or an invalid value, else null. */
function parameterRefusal(p: ResolvedParameters): Evaluated | null {
  if (p.notInForce) return undetermined("parameter_not_in_force");
  if (p.invalid) return undetermined("parameter_invalid");
  return null;
}

/** A parameter's position in the version's declaration (unknown names last). */
function declared(body: RuleSetBody, name: string): number {
  const i = (body.parameters ?? []).findIndex((p) => p.name === name);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/** The last entry whose `effectiveFrom` is on or before `day` (both YYYY-MM-DD), if any. */
function entryOn(
  body: ParameterScheduleBodyType,
  day: string,
): ParameterScheduleBodyType["entries"][number] | null {
  let hit: ParameterScheduleBodyType["entries"][number] | null = null;
  for (const e of body.entries) {
    if (e.effectiveFrom > day) break;
    hit = e;
  }
  return hit;
}

const undetermined = (reason: string): Evaluated => ({
  outcome: "UNDETERMINED",
  outputs: {},
  ruleIds: [],
  reason,
});

function cutoverInstant(v: Date | string): Date {
  const at = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(at.getTime()))
    throw new IpbError("IPB-RULE-001", { detail: "effectiveFrom is not a valid instant" });
  return at;
}

function asOfInstant(ref: RuleSetRef): Date {
  if (ref.version !== undefined)
    throw new IpbError("IPB-RULE-001", { detail: "asOf and version are exclusive" });
  const at = ref.asOf instanceof Date ? ref.asOf : new Date(String(ref.asOf));
  if (Number.isNaN(at.getTime()))
    throw new IpbError("IPB-RULE-001", { detail: "asOf is not a valid instant" });
  return at;
}

function publishSummary(key: string, v: VersionRow, current: VersionRow | null): string {
  if (!current) return `Publish ${key} v${v.version} (${v.body.rows.length} rows, first version)`;
  const before = new Map(current.body.rows.map((r) => [r.id, canonicalDigest(r)]));
  const after = new Map(v.body.rows.map((r) => [r.id, canonicalDigest(r)]));
  const added = [...after.keys()].filter((k) => !before.has(k)).length;
  const removed = [...before.keys()].filter((k) => !after.has(k)).length;
  const changed = [...after].filter(([k, d]) => before.has(k) && before.get(k) !== d).length;
  const free = v.body.rows.filter((r) => !r.review).map((r) => r.id);
  const [was, is] = [reviewedRows(current.body), reviewedRows(v.body).length];
  const wider = widenedRows(current.body, v.body);
  const some =
    wider.length > 5
      ? `${wider.slice(0, 5).join(", ")} and ${wider.length - 5} more`
      : wider.join(", ");
  const freed = was.filter((id) => free.includes(id)).length;
  return (
    `Publish ${key} v${v.version} replacing v${current.version} (+${added} −${removed} ~${changed} rows)` +
    (was.length || is
      ? `; ${is} of ${v.body.rows.length} rows need a review, before ${was.length} of ${current.body.rows.length}`
      : "") +
    (freed ? `; ${freed} rows no longer need a review` : "") +
    (wider.length ? `; may now answer cases that an earlier row took: ${some}` : "")
  );
}

interface DecisionRow {
  rule_set_id: string;
  version: number;
  outcome: DecisionOutcome;
  rule_ids: string[];
  inputs: Record<string, unknown> | null;
  inputs_enc: Buffer | null;
  inputs_key_id: string | null;
  parameters: Record<string, ParameterTrace> | null;
  as_of: Date | null;
}

function refuse(reason: RevealRefusal): IpbError {
  return new IpbError("IPB-RULE-004", { meta: { reason } });
}

/**
 * Who may hold a reveal grant (R1-D-157 (1), R1-D-173): a user or service principal acting in
 * its own tenant. Never an agent, a platform context or platform staff, a break-glass session, an
 * impersonation, or an external principal (which only reads through `ExternalReads`, R1-D-29).
 */
function revealAllowedFor(ctx: KernelContext): boolean {
  const p = ctx.principal;
  return (
    (p.type === "user" || p.type === "service") &&
    ctx.scope !== "platform" &&
    ctx.breakGlassGrantId === undefined &&
    ctx.act === undefined &&
    !p.roles.some((r) => PLATFORM_ROLE.test(r))
  );
}

/** The input must be declared in the decision's version, CONFIDENTIAL, and recorded sealed. */
function revealableInput(v: VersionRow, d: DecisionRow, input: string): void {
  const f = v.body.inputs.find((x) => x.name === input);
  if (!f) throw refuse("unknown_input");
  if (f.dataClass !== "CONFIDENTIAL") throw refuse("class_not_revealable");
  if (!d.inputs_enc || !d.inputs_key_id) throw refuse("inputs_not_recorded");
}

/** Inputs at PUBLIC/INTERNAL stay readable for explain; the rest are sealed together. */
function splitInputs(
  body: RuleSetBody,
  input: unknown,
): {
  clear: Record<string, unknown>;
  sealed: Record<string, unknown> | null;
  sealedClass: DataClass;
} {
  const rec = input as Record<string, unknown>;
  const clear: Record<string, unknown> = {};
  const sealed: Record<string, unknown> = {};
  let sealedClass: DataClass = "CONFIDENTIAL";
  for (const f of body.inputs) {
    if (CLEAR_CLASSES.includes(f.dataClass)) clear[f.name] = rec[f.name];
    else {
      sealed[f.name] = rec[f.name];
      if (CLASS_RANK[f.dataClass] > CLASS_RANK[sealedClass]) sealedClass = f.dataClass;
    }
  }
  return { clear, sealed: Object.keys(sealed).length ? sealed : null, sealedClass };
}

/**
 * What was decided on. A sealed input counts by its ciphertext, never by its value: a score or an
 * amount has so few values that a digest of it gives it away (R1-D-656). Input that did not fit is
 * not kept, so nothing is said about it.
 */
function inputsDigest(
  input: unknown,
  kept: { clear: Record<string, unknown> } | null,
  enc: Uint8Array | null,
): string {
  if (!kept) return canonicalDigest("input_invalid");
  return enc ? safeDigest({ data: kept.clear, sealed: sha256Hex(enc) }) : safeDigest(input);
}

function safeDigest(input: unknown): string {
  try {
    return canonicalDigest(input ?? null);
  } catch {
    return canonicalDigest("unserialisable");
  }
}

function sameResult(a: Evaluated, b: Evaluated): boolean {
  return (
    a.outcome === b.outcome &&
    a.ruleIds.join(",") === b.ruleIds.join(",") &&
    canonicalDigest(a.outputs) === canonicalDigest(b.outputs)
  );
}
