// Settings reads and writes (IPB-07 §07.3.3). Writes go through the mutation kernel so every change
// writes the audit ledger and SettingChanged / UserPreferenceChanged in the same transaction
// (IPB-07-39); maker-checker keys create an approval request instead (IPB-SEC-006).
import {
  customFieldChangeErrors,
  customFieldErrors,
  customFieldsNeedChecker,
  type CustomFieldDef,
} from "@infrabyx/contracts/custom-fields";
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  ApprovalLevelInput,
  ApprovalGateway,
  AuditSink,
  CheckerListProblem,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import { isPlatformRole } from "@infrabyx/contracts/roles";
import type {
  SettingsAttention,
  SettingTier,
  SettingVersion,
  SettingVersionStatus,
} from "@infrabyx/contracts/tiers";
import { isTenantScopedTier, tierRank } from "@infrabyx/contracts/tiers";
import { canonicalDigest, type SecretKey } from "@infrabyx/crypto";
import { internalEvent } from "../events.js";
import { defaultRegistry, type SettingsRegistry } from "./registry.js";
import type { SettingKey, SettingValueMap } from "./registry.generated.js";
import {
  inChainOrder,
  resolve,
  scopeChain,
  isScopeId,
  roleChain,
  scopeId,
  unitChain,
  type Resolution,
} from "./resolve.js";
import { changeRolesAt, tierAllowed } from "./tier-rules.js";
import {
  MAX_HISTORY_PAGE,
  PEER_TIERS,
  historyCursor,
  type SettingAt,
  type SettingVersionPage,
  type SettingVersionStore,
  type SettingsStore,
} from "./store.js";
import type {
  ResolutionScope,
  SettingDef,
  SettingHistoryPage,
  SettingScopeRef,
  StoredSetting,
} from "./types.js";
import { assertMark, markable, markedTier, marksOf, TWO_PEOPLE_PREFIX } from "./two-people.js";
import {
  assertValid,
  citationText,
  floorError,
  isCustomFieldsKey,
  tightenError,
  typeError,
} from "./validate.js";
import {
  checkReason,
  earliestEffective,
  effectiveModeOf,
  instantOf,
  isInstantOfMode,
  missingCalendars,
  notRetroactive,
  type EffectiveCalendars,
} from "./versions.js";

export const SETTING_CHANGE_ACTION = "settings.setting.change";
const CHECKER_LIST_PREFIX = "mc.checker_roles.";
/** Ledger action of a change refused by a limit (Udofin PR-UDF-143). */
export const SETTING_REFUSED_ACTION = "settings.setting.refused";
/** Which limit refused a change: the key's `min`, its `max`, its regulatory floor, or `tighten`. */
export type SettingLimit = "floor" | "ceiling" | "regulatory_floor" | "tighten";
/** The refusals a limit raised, so they can be recorded once their transaction has ended. */
const limitRefusals = new WeakMap<
  object,
  { key: string; target: SettingScopeRef; limit: SettingLimit }
>();
/** Tenant roles that read a TENANT or ENTITY setting's change history besides its changers. */
export const HISTORY_READER_ROLES = ["ORG_OWNER", "ORG_ADMIN", "ORG_AUDITOR_RO"] as const;
/** Ledger action of a DPDP erasure of a person's USER settings (#110, R1-D-95). */
export const SETTING_USER_ERASE_ACTION = "settings.user.erase";
/** Tenant roles that may erase a person's USER settings; a service principal (the product's erasure workflow) may too. */
export const USER_ERASURE_ROLES = ["ORG_OWNER", "ORG_ADMIN"] as const;
const ERASURE_REQUEST_REF = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Ledger actions of the version lifecycle (PR-FBX-15 part (2); R1-D-500, R1-D-503). */
export const SETTING_VERSION_ACTIONS = {
  propose: "settings.setting.propose",
  submit: "settings.setting.submit",
  withdraw: "settings.setting.withdraw",
  schedule: "settings.setting.schedule",
  reject: "settings.setting.reject",
  activate: "settings.setting.activate",
  supersede: "settings.setting.supersede",
  backfill: "settings.setting.backfill",
} as const;
/** Approval action of withdrawing a SCHEDULED version of a key under maker-checker. */
export const SETTING_WITHDRAW_ACTION = SETTING_VERSION_ACTIONS.withdraw;
export const MAX_VERSION_PAGE = 100;
const YEAR_MS = 366 * 86_400_000;
/** The most open versions `attention` reads in one call. */
export const ATTENTION_SCAN_LIMIT = 1000;

export interface SettingsServiceOptions extends EffectiveCalendars {
  store: SettingsStore;
  kernel: MutationKernel;
  audit: AuditSink;
  outbox?: OutboxWriter;
  approvals?: ApprovalGateway;
  product: string;
  registry?: SettingsRegistry;
  pseudonymKey?: SecretKey;
  /**
   * Called in the scheduling transaction for each version that becomes SCHEDULED, so the product
   * fires `activateDue` at its instant (a `WorkflowTimers` kind of its own, `<product>.settings.
   * activate`, with the version id as the reference). Without it the product's sweep calls
   * `activateDue`; reads at an instant are correct either way.
   */
  scheduleActivation?: (tx: Tx, versionId: string, at: Date) => Promise<void>;
  /**
   * Told, in the same transaction, when a version is scheduled and when a scheduled version takes
   * effect, so the product's notifications go out with the change or not at all (`@infrabyx/notify`
   * `notifySettingsNotifier`; owner question #312, R1-D-511). Values are never passed.
   */
  versionObserver?: SettingVersionObserver;
  /** The clock (tests). */
  now?: () => Date;
}

/** What a version observer is told: never the value. */
export interface SettingVersionNotice {
  versionId: string;
  key: string;
  uiGroup: string;
  tier: SettingTier;
  scopeId: string | null;
  /** ISO 8601 UTC. */
  effectiveFrom: string;
  /** Who proposed the version. */
  makerId: string;
  /** Who took the decision that scheduled it (the checker, or the maker of a key without one). */
  decidedBy: string | null;
  /** The key's owner function (PR-FBX-15 part (3)), when it names one. */
  owner: string | null;
}

export interface SettingVersionObserver {
  scheduled?(tx: Tx, v: SettingVersionNotice): Promise<void>;
  effective?(tx: Tx, v: SettingVersionNotice): Promise<void>;
}

/** How fresh a step-up must be for a `stepUp` key (PR-FBX-15 part (3), R1-D-509), as for exports. */
export const SETTING_STEP_UP_MAX_AGE_SECONDS = 300;

/** The MFA step-up the caller passes from the verified session token (`mfa`, `iat`, `auth_time`). */
export interface SettingStepUp {
  mfa?: boolean;
  /** Token issue time, seconds since the epoch; the MFA time when `authTime` is absent. */
  iat: number;
  /** When the user last authenticated, seconds since the epoch; preferred to `iat`. */
  authTime?: number;
}

/** What a write may carry besides the value. */
export interface WriteOptions {
  /** Needed for a `stepUp` key by any principal but a service (R1-D-509). */
  stepUp?: SettingStepUp;
}

export interface ProposeOptions extends WriteOptions {
  /** When the value takes effect; omitted, as soon as the key allows after approval. */
  effectiveFrom?: Date | string;
  /** Why (1 to 500 characters); kept with the version and shown to the checker. */
  reason?: string;
}

export type SubmitResult =
  | { status: "pending"; versionId: string; requestId: string }
  | { status: "scheduled"; versionId: string; effectiveFrom: string }
  | { status: "applied"; versionId: string; effectiveFrom: string; version: number };

export type WithdrawResult =
  { status: "withdrawn"; versionId: string } | { status: "pending"; requestId: string };

/** The value in force at an instant, with the version that carried it. */
export interface SettingValueAt extends Resolution {
  def: SettingDef;
  asOf: string;
  /** The version (or pre-version change) of the scope that supplied the value; null for the default. */
  versionId: string | null;
  effectiveFrom: string | null;
  approvalRequestId: string | null;
}

export type SetResult =
  { status: "applied"; version: number } | { status: "pending"; requestId: string };

export interface SettingChangePayload {
  key: string;
  tier: SettingScopeRef["tier"];
  scopeId: string | null;
  value: unknown;
  /** The version the request carries (config/0007); absent on requests raised before it. */
  versionId?: string;
  /** The instant the maker chose, or null for as soon as the key allows (ISO 8601). */
  effectiveFrom?: string | null;
  reason?: string | null;
}

/** Payload of a `settings.setting.withdraw` request (a SCHEDULED version of a key under maker-checker). */
export interface SettingWithdrawPayload {
  key: string;
  tier: SettingScopeRef["tier"];
  scopeId: string | null;
  versionId: string;
  reason: string;
}

/** A value left out is not a removal: that one is an explicit `null` (R1-D-648). */
const noValue = (def: SettingDef) =>
  new RangeError(`${def.key}: name the value; null removes the stored one`);

/**
 * The approval's action is one that the key names (PR-FBX-1011). The database guard asks the same,
 * but only once its rules are loaded (`infrabyx-migrate --settings`).
 */
async function assertNamedAction(
  tx: Tx,
  def: SettingDef,
  requestId: string,
  also: readonly string[] = [],
): Promise<void> {
  const r = await tx.query<{ action: string }>(
    "select action from tenancy.approval_request where id = $1",
    [requestId],
  );
  const action = r.rows[0]?.action;
  if (action !== undefined && (also.includes(action) || def.approvalActions?.includes(action)))
    return;
  throw new IpbError("IPB-UX-014", {
    detail: `${def.key}: this approval's action is not one that the key names`,
    meta: { key: def.key, request_id: requestId },
  });
}

/** The class of a request for this key; `R2` for one that only a tenant's mark puts under two people. */
const classOf = (def: SettingDef): "R2" | "R4" | "R5" => def.mc || def.mcDeactivate || "R2";

export class SettingsService {
  private readonly o: SettingsServiceOptions;
  private readonly registry: SettingsRegistry;

  constructor(opts: SettingsServiceOptions) {
    this.o = opts;
    this.registry = opts.registry ?? defaultRegistry;
    // A key whose mode needs a calendar is refused unless the product passed one (PR-FBX-15).
    const missing = missingCalendars(this.registry.all(), opts);
    if (missing.length)
      throw new IpbError("IPB-UX-008", {
        detail: `settings need a calendar: ${missing.map((m) => `${m.key} (${m.needs})`).join(", ")}`,
        meta: { missing },
      });
    const offset = opts.utcOffsetMinutes;
    if (offset !== undefined && !(Number.isInteger(offset) && Math.abs(offset) <= 14 * 60))
      throw new RangeError("utcOffsetMinutes is an integer from -840 to 840");
  }

  /** The definition of `key`; a templated one with the key itself, which is what is stored. */
  private defOf(key: string): SettingDef {
    const def = this.registry.require(key, this.now());
    return def.pattern === undefined ? def : { ...def, key };
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  /**
   * Typed read; an unregistered key fails typecheck and throws IPB-UX-007 at runtime. With `asOf`,
   * the value in force at that instant (PR-FBX-15 part (2)), as `explain`.
   */
  async get<K extends SettingKey>(
    ctx: KernelContext,
    key: K,
    scope: ResolutionScope = {},
    opts: { asOf?: Date | string } = {},
  ): Promise<SettingValueMap[K]> {
    return (await this.explain(ctx, key, scope, opts)).value as SettingValueMap[K];
  }

  /**
   * The value in force and where it came from. With `asOf`, the value in force at that instant
   * (PR-FBX-15 part (2)): each scope's version whose `effectiveFrom` is the latest at or before it,
   * whether or not the activation has run. Without it, the stored value now, and a SCHEDULED
   * version already due at a scope wins over its stored value until the activation moves it.
   */
  async explain(
    ctx: KernelContext,
    key: string,
    scope: ResolutionScope = {},
    opts: { asOf?: Date | string } = {},
  ): Promise<Resolution & { def: SettingDef }> {
    if (opts.asOf !== undefined) {
      const at = await this.valueAt(ctx, key, scope, opts.asOf);
      return {
        value: at.value,
        from: at.from,
        ...(at.fromScopeId !== undefined ? { fromScopeId: at.fromScopeId } : {}),
        ignored: at.ignored,
        consulted: this.refsFor(ctx, scope),
        def: at.def,
      };
    }
    const def = this.registry.require(key, this.now());
    const refs = this.refsFor(ctx, scope);
    const versions = this.o.store.versions;
    const rows = await this.o.kernel.read(ctx, async (tx) => {
      const stored = await this.o.store.read(tx, key, refs);
      if (!versions) return stored;
      const due = await versions.scheduledDue(tx, key, refs, this.now());
      const all = def.mcDeactivate
        ? await versions.dueWithin?.(tx, key, "USER", ctx.tenantId, this.now())
        : undefined;
      const inForce: SettingAt[] = [];
      const latestFirst = (all ?? due)
        .filter((d) => refs.some((r) => sameRef(r, d.ref)))
        .sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom));
      for (const d of latestFirst)
        // One that still needs a checker does not count as in force; `activateDue` withdraws it.
        // Then the one due before it does.
        if (
          !inForce.some((f) => sameRef(f.ref, d.ref)) &&
          (d.approvalRequestId !== null ||
            !(await this.needsChecker(tx, ctx, this.defOf(key), d.value, stored, d.ref)))
        )
          inForce.push(d);
      return overlayDue(stored, inForce);
    });
    return { ...resolve(def, inChainOrder(rows, refs)), consulted: refs, def };
  }

  /**
   * The value of `key` in force at `asOf` (PR-FBX-15 part (2); R1-D-500): the version id that
   * supplied it, its `effectiveFrom` and its approval request. Before a scope's first record the
   * running package's default answers, marked `from: "default"` (owner answer #308 (5)).
   */
  async valueAt(
    ctx: KernelContext,
    key: string,
    scope: ResolutionScope,
    asOf: Date | string,
  ): Promise<SettingValueAt> {
    const at = instantOf(asOf, "asOf");
    const def = this.registry.require(key, at);
    const refs = this.refsFor(ctx, scope);
    const versions = this.needVersions();
    const held = await this.o.kernel.read(ctx, (tx) => versions.at(tx, key, refs, at));
    const rows = held
      .filter((h) => h.value !== null)
      .map((h) => ({ key, tier: h.ref.tier, scopeId: h.ref.scopeId, value: h.value, version: 0 }));
    const r = resolve(def, inChainOrder(rows, refs));
    const src = r.from === "default" ? undefined : pickSource(held, r.from, refs);
    return {
      ...r,
      def,
      asOf: at.toISOString(),
      versionId: src?.versionId ?? null,
      effectiveFrom: src?.effectiveFrom ?? null,
      approvalRequestId: src?.approvalRequestId ?? null,
    };
  }

  private refsFor(ctx: KernelContext, scope: ResolutionScope): SettingScopeRef[] {
    const units = unitChain(scope.unitIds ?? ctx.unitIds);
    const productCode = scopeId(scope.productCode, "product code");
    const branchId = scopeId(scope.branchId ?? ctx.branchId, "branch id");
    const clientId = scopeId(scope.clientId, "client id");
    return scopeChain({
      tenantId: ctx.tenantId,
      ...(ctx.entityId ? { entityId: ctx.entityId } : {}),
      ...scope,
      ...(productCode ? { productCode } : {}),
      ...(branchId ? { branchId } : {}),
      ...(clientId ? { clientId } : {}),
      roleIds: roleChain(scope.roleIds),
      unitIds: units,
    });
  }

  private needVersions(): SettingVersionStore {
    const v = this.o.store.versions;
    if (!v) throw new Error("this settings store keeps no setting versions (config/0007)");
    return v;
  }

  /**
   * Each change of `key` at `scope`, newest first and paged (PR-LDC-17, R1-D-82): who, when, the
   * old and new value, the version and the approval request that carried it, each linked to its
   * `settings.setting.change` ledger entry. Read in the caller's context, so RLS keeps it to the
   * caller's tenant (PLATFORM, PLAN and BRAND to a platform context). A USER scope is its owner's
   * alone; TENANT and ENTITY need a role that may change the key, ORG_OWNER, ORG_ADMIN or
   * ORG_AUDITOR_RO; the platform tiers a platform role. Changes are kept from config/0003 on.
   */
  async history(
    ctx: KernelContext,
    key: string,
    scope: SettingScopeRef,
    page: { limit?: number; cursor?: string } = {},
  ): Promise<SettingHistoryPage> {
    const def = this.defOf(key);
    this.assertHistoryReadable(ctx, def, scope);
    const store = this.o.store;
    if (!store.history) throw new Error("this settings store keeps no change history");
    const limit = Math.floor(page.limit ?? 50);
    if (!(limit >= 1 && limit <= MAX_HISTORY_PAGE))
      throw new RangeError(`limit is 1 to ${MAX_HISTORY_PAGE}`);
    historyCursor(page.cursor);
    return this.o.kernel.read(ctx, (tx) =>
      store.history!(tx, {
        key,
        tier: scope.tier,
        scopeId: scope.scopeId,
        limit,
        ...(page.cursor !== undefined ? { cursor: page.cursor } : {}),
      }),
    );
  }

  /**
   * Erase a person's USER settings in the caller's tenant on a DPDP erasure request (OWNER-QUESTIONS
   * #110; R1-D-95): their USER values and their USER change history, in one ledgered transaction
   * whose `settings.user.erase` entry keeps the counts and the request reference, never a value.
   * Called by the product's erasure workflow (a service principal) or an ORG_OWNER or ORG_ADMIN in
   * the tenant; agents, externals and platform contexts are refused. Other tiers are untouched.
   */
  async eraseUser(
    ctx: KernelContext,
    userId: string,
    request: { requestRef: string; reason: string },
  ): Promise<{
    erasureId: string;
    values: number;
    changes: number;
    versions?: number;
    preferences?: number;
  }> {
    const p = ctx.principal;
    const deny = (why: string) =>
      new IpbError("IPB-UX-011", { detail: `erasing USER settings: ${why}` });
    if (p.type === "agent")
      throw new IpbError("IPB-SEC-004", { detail: "an agent cannot erase settings" });
    if (p.type === "external") throw deny("not by an external principal");
    if (ctx.scope === "platform") throw deny("USER settings are erased in the person's tenant");
    if (p.type !== "service" && !USER_ERASURE_ROLES.some((r) => p.roles.includes(r)))
      throw deny(`requires a service principal or one of ${USER_ERASURE_ROLES.join(", ")}`);
    if (typeof userId !== "string" || userId.length < 1 || userId.length > 128)
      throw new RangeError("a user id of 1 to 128 characters");
    if (!ERASURE_REQUEST_REF.test(request.requestRef))
      throw new RangeError("an erasure request reference of 1 to 128 of [A-Za-z0-9_.:-]");
    const reason = request.reason.trim();
    if (reason.length < 10 || reason.length > 500)
      throw new RangeError("a reason of 10 to 500 characters");
    const store = this.o.store;
    if (!store.eraseUser) throw new Error("this settings store cannot erase USER settings");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await store.eraseUser!(tx, {
          tenantId: ctx.tenantId,
          userId,
          requestRef: request.requestRef,
          actorId: p.id,
        });
        await this.o.audit.record(tx, {
          action: SETTING_USER_ERASE_ACTION,
          resourceType: "user_settings",
          resourceId: userId,
          after: {
            erasure_id: r.erasureId,
            request_ref: request.requestRef,
            values: r.values,
            changes: r.changes,
            ...(r.versions === undefined ? {} : { versions: r.versions }),
            ...(r.preferences === undefined ? {} : { preferences: r.preferences }),
          },
        });
        return r;
      },
      { action: SETTING_USER_ERASE_ACTION, reason },
    );
  }

  /** Validate and apply (or route to maker-checker) a change at `target`. */
  async set(
    ctx: KernelContext,
    key: string,
    target: SettingScopeRef,
    value: unknown,
    opts: WriteOptions = {},
  ): Promise<SetResult> {
    const def = this.defOf(key);
    this.assertWritable(ctx, def, target, opts.stepUp);
    assertImmediate(def);
    return this.recordingRefusal(ctx, async () => {
      assertWithin(def, target, value);
      return this.o.kernel.mutate(ctx, (tx) => this.apply(tx, ctx, def, target, value), {
        action: SETTING_CHANGE_ACTION,
      });
    });
  }

  /**
   * Record a change a limit refused (Udofin PR-UDF-143): one ledger entry in a transaction of its
   * own, with the setting, the tier and scope (`resource_id`), who asked (`actor_id`) and the limit
   * (a business id, `limit:<limit>`), never the value. `set`, `propose` and `submit` do it
   * themselves. After `setIn`, `setInitial` or `applyApproved`, whose transaction is the caller's,
   * call it once that transaction has rolled back. Any other error records nothing (false).
   */
  async recordRefusal(ctx: KernelContext, error: unknown): Promise<boolean> {
    const f = error !== null && typeof error === "object" ? limitRefusals.get(error) : undefined;
    if (!f) return false;
    await this.o.kernel.mutate(
      ctx,
      (tx) =>
        this.o.audit.record(tx, {
          action: SETTING_REFUSED_ACTION,
          resourceType: "setting",
          resourceId: `${f.key}@${f.target.tier}:${f.target.scopeId ?? "platform"}`,
          after: { limit: f.limit },
          businessIds: [`limit:${f.limit}`],
        }),
      { action: SETTING_REFUSED_ACTION },
    );
    return true;
  }

  private async recordingRefusal<T>(ctx: KernelContext, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      await this.recordRefusal(ctx, e);
      throw e;
    }
  }

  /**
   * A UNIT, TENANT or own USER write inside the caller's own transaction (LawDocsComply PR-LDC-42, R1-D-121;
   * USER: PR-EQ-046). `null` removes the value at that scope, so the inherited one applies again.
   * so a product changes a setting and its own records atomically. Every check `set` makes applies
   * unchanged: the key is registered, the tier allowed, the principal holds one of the key's
   * registered `change` roles in its own tenant or units (a product's role rules authorise through
   * the roles it registers for its own keys; platform keys keep the platform's), the tighten rule,
   * validation, and the ledger entry and event in this transaction. A key under maker-checker still
   * returns `pending` with an approval request raised in this transaction.
   */
  async setIn(
    tx: Tx,
    key: string,
    target: SettingScopeRef,
    value: unknown,
    opts: WriteOptions = {},
  ): Promise<SetResult> {
    const def = this.defOf(key);
    if (target.tier !== "UNIT" && target.tier !== "TENANT" && target.tier !== "USER")
      throw new IpbError("IPB-UX-008", {
        detail: `${key}: only UNIT, TENANT and USER values are written inside a caller's transaction`,
        meta: { key, tier: target.tier },
      });
    this.assertWritable(tx.ctx, def, target, opts.stepUp);
    assertImmediate(def);
    assertWithin(def, target, value);
    return this.apply(tx, tx.ctx, def, target, value);
  }

  private async apply(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<SetResult> {
    const key = def.key;
    await this.assertTighten(tx, ctx, def, target, value);
    await this.assertShape(tx, def, target, value);
    const riskClass = await this.changeClass(tx, ctx, def, target, value);
    // With a checker the approval decides the version, notice included; without one it would apply now.
    if (!riskClass) assertNoNotice(def);
    const versions = this.o.store.versions;
    // The immediate path keeps one ledger entry, `settings.setting.change`: the version row is its
    // readable side, as the change row is (config/0007, R1-D-503).
    const version = versions
      ? await this.insertVersion(tx, ctx, def, target, value, {
          effectiveFrom: null,
          reason: null,
        })
      : null;
    if (riskClass) {
      if (!this.o.approvals)
        throw new Error(
          `setting ${key} requires maker-checker but no ApprovalGateway is configured`,
        );
      const payload: SettingChangePayload = {
        key,
        tier: target.tier,
        scopeId: target.scopeId,
        value,
        ...(version ? { versionId: version.id, effectiveFrom: null, reason: null } : {}),
      };
      // The checker sees what changes at this scope (IPB-07-15, @IPB-07-AT-06).
      const [cur] = await this.o.store.read(tx, key, [target]);
      const req = await this.o.approvals.request(tx, {
        action: SETTING_CHANGE_ACTION,
        riskClass,
        payload: payload as unknown as Record<string, unknown>,
        summary: `Change ${key} at ${target.tier}`,
        diff: { before: cur ? { [key]: cur.value } : null, after: { [key]: value } },
        ...checkerLevels(def),
      });
      if (versions && version)
        await versions.update(tx, version.id, { status: "PENDING_APPROVAL", mcRequestId: req.id });
      return { status: "pending", requestId: req.id } as const;
    }
    if (versions && version) {
      const now = this.now();
      await this.supersedeActive(tx, ctx, def, target, version.id, now, false);
      await versions.update(tx, version.id, {
        status: "ACTIVE",
        effectiveFrom: now,
        decidedAt: now,
        activatedAt: now,
      });
    }
    const stored = await this.write(tx, ctx, def, target, value, null);
    return { status: "applied", version: stored } as const;
  }

  /** Seed the scope's history (the backfill) if needed, then insert a version. */
  private async insertVersion(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
    v: { effectiveFrom: Date | null; reason: string | null },
  ): Promise<SettingVersion> {
    const versions = this.needVersions();
    await versions.seed(tx, def.key, target, ctx.principal.id);
    return versions.insert(tx, {
      key: def.key,
      tier: target.tier,
      scopeId: target.scopeId,
      tenantId: tenantOfTier(ctx, target.tier),
      value,
      effectiveFrom: v.effectiveFrom,
      status: "DRAFT",
      reason: v.reason,
      createdBy: ctx.principal.id,
    });
  }

  /** Move the scope's ACTIVE version, if any, to SUPERSEDED by `byId`. */
  private async supersedeActive(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    byId: string,
    at: Date,
    ledger: boolean,
  ): Promise<SettingVersion | null> {
    const versions = this.needVersions();
    const prev = await versions.active(tx, def.key, target);
    if (!prev) return null;
    await versions.update(tx, prev.id, {
      status: "SUPERSEDED",
      supersededAt: at,
      supersededBy: byId,
    });
    if (ledger) await this.ledgerVersion(tx, "supersede", prev, { superseded_by: byId });
    return prev;
  }

  private async ledgerVersion(
    tx: Tx,
    action: keyof typeof SETTING_VERSION_ACTIONS,
    v: SettingVersion,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    // The ledger keeps digests of these; the value itself stays in the version row.
    await this.o.audit.record(tx, {
      action: SETTING_VERSION_ACTIONS[action],
      resourceType: "setting_version",
      resourceId: v.id,
      after: {
        key: v.key,
        tier: v.tier,
        scope_id: v.scopeId,
        effective_from: v.effectiveFrom,
        value_digest: canonicalDigest({ value: v.value }),
        mc_request_id: v.approvalRequestId,
        ...extra,
      },
    });
  }

  /**
   * Propose a value of `key` at `target` (PR-FBX-15 part (2); R1-D-500): a DRAFT version, with the
   * instant it takes effect (omitted: as soon as the key allows after approval) and a reason.
   * The instant is checked now against the earliest the key allows and again when it is decided.
   */
  async propose(
    ctx: KernelContext,
    key: string,
    target: SettingScopeRef,
    value: unknown,
    opts: ProposeOptions = {},
  ): Promise<SettingVersion> {
    const def = this.defOf(key);
    this.assertWritable(ctx, def, target, opts.stepUp);
    const reason = checkReason(opts.reason, false);
    const chosen =
      opts.effectiveFrom === undefined ? null : instantOf(opts.effectiveFrom, "effectiveFrom");
    if (chosen && key.startsWith(TWO_PEOPLE_PREFIX))
      throw new RangeError("a mark counts at once: name no day");
    if (chosen) await this.assertInstant(def, ctx.tenantId, chosen, this.now());
    // A day of another year is most often a slip of the pen, and a client's value is written by hand.
    if (target.tier === "CLIENT" && chosen && chosen.getTime() - this.now().getTime() > YEAR_MS)
      throw new RangeError("a value for a client begins at most 366 days from now");
    return this.recordingRefusal(ctx, async () => {
      if (value !== null) assertWithin(def, target, value);
      return this.o.kernel.mutate(
        ctx,
        async (tx) => {
          if (value !== null) await this.assertTighten(tx, ctx, def, target, value);
          await this.assertShape(tx, def, target, value);
          const v = await this.insertVersion(tx, ctx, def, target, value, {
            effectiveFrom: chosen,
            reason,
          });
          await this.ledgerVersion(tx, "propose", v);
          return v;
        },
        { action: SETTING_VERSION_ACTIONS.propose, ...(reason ? { reason } : {}) },
      );
    });
  }

  /**
   * Submit a DRAFT version, by its maker. A key under maker-checker raises an approval request at
   * the key's class with the value, the instant and the reason, so the checker approves the date
   * too (as rule publication's `effectiveFrom`, R1-D-113). Otherwise it is decided now: SCHEDULED
   * for a later instant, applied for one already reached. Never retroactive (IPB-UX-013).
   */
  async submit(
    ctx: KernelContext,
    versionId: string,
    opts: WriteOptions = {},
  ): Promise<SubmitResult> {
    const versions = this.needVersions();
    return this.recordingRefusal(ctx, () =>
      this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const v = await this.lockVersion(tx, versionId, ["DRAFT"]);
          if (v.createdBy !== ctx.principal.id)
            throw new IpbError("IPB-UX-011", {
              detail: `${v.key}: only the version's maker submits it`,
              meta: { key: v.key, version_id: v.id },
            });
          const def = this.defOf(v.key);
          const target = { tier: v.tier, scopeId: v.scopeId };
          this.assertWritable(ctx, def, target, opts.stepUp);
          if (v.value !== null) {
            assertWithin(def, target, v.value);
            await this.assertTighten(tx, ctx, def, target, v.value);
            await this.assertShape(tx, def, target, v.value);
          }
          const riskClass = await this.changeClass(tx, ctx, def, target, v.value);
          if (riskClass) {
            if (!this.o.approvals)
              throw new Error(
                `setting ${def.key} requires maker-checker but no ApprovalGateway is configured`,
              );
            const [cur] = await this.o.store.read(tx, def.key, [target]);
            const payload: SettingChangePayload = {
              key: def.key,
              tier: v.tier,
              scopeId: v.scopeId,
              value: v.value,
              versionId: v.id,
              effectiveFrom: v.effectiveFrom,
              reason: v.reason,
            };
            const when = v.effectiveFrom ?? `as soon as ${effectiveModeOf(def)} allows`;
            const req = await this.o.approvals.request(tx, {
              action: SETTING_CHANGE_ACTION,
              riskClass,
              payload: payload as unknown as Record<string, unknown>,
              summary: `Change ${def.key} at ${v.tier}, effective ${when}`,
              diff: {
                before: cur ? { [def.key]: cur.value } : null,
                after: { [def.key]: v.value, effective_from: v.effectiveFrom },
              },
              ...checkerLevels(def),
            });
            const moved = await versions.update(tx, v.id, {
              status: "PENDING_APPROVAL",
              mcRequestId: req.id,
            });
            await this.ledgerVersion(tx, "submit", moved);
            return { status: "pending", versionId: v.id, requestId: req.id } as const;
          }
          await this.ledgerVersion(tx, "submit", v);
          return this.decide(tx, ctx, def, v, null);
        },
        { action: SETTING_VERSION_ACTIONS.submit },
      ),
    );
  }

  /**
   * Decide a submitted or approved version at the decision instant: its instant (chosen, or the
   * earliest the key allows) must not be before the earliest permitted, else IPB-UX-013 (owner
   * answer #308 (2): refused, never moved forward). Applied when reached, else SCHEDULED.
   */
  private async decide(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    v: SettingVersion,
    requestId: string | null,
  ): Promise<SubmitResult> {
    const versions = this.needVersions();
    const now = this.now();
    const earliest = await earliestEffective(def, ctx.tenantId, now, this.o);
    const chosen = v.effectiveFrom ? new Date(v.effectiveFrom) : earliest;
    if (chosen.getTime() < earliest.getTime()) throw notRetroactive(def, chosen, earliest);
    if (chosen.getTime() > now.getTime()) {
      const taken = await versions.list(tx, {
        key: def.key,
        tier: v.tier,
        scopeId: v.scopeId,
        statuses: ["SCHEDULED"],
        limit: MAX_VERSION_PAGE,
      });
      if (taken.items.some((x) => x.effectiveFrom === chosen.toISOString()))
        throw new IpbError("IPB-UX-014", {
          detail: `${def.key}: another version is already scheduled at ${v.tier} for ${chosen.toISOString()}; withdraw it first`,
          meta: { key: def.key, version_id: v.id, effective_from: chosen.toISOString() },
        });
      const moved = await versions.update(tx, v.id, {
        status: "SCHEDULED",
        effectiveFrom: chosen,
        decidedAt: now,
      });
      await this.ledgerVersion(tx, "schedule", moved);
      await this.o.scheduleActivation?.(tx, v.id, chosen);
      await this.o.versionObserver?.scheduled?.(
        tx,
        this.notice(def, moved, chosen, ctx.principal.id),
      );
      return { status: "scheduled", versionId: v.id, effectiveFrom: chosen.toISOString() } as const;
    }
    const moved = await versions.update(tx, v.id, {
      status: v.status === "DRAFT" || v.status === "PENDING_APPROVAL" ? v.status : "DRAFT",
      effectiveFrom: chosen,
      decidedAt: now,
    });
    const version = await this.activate(tx, ctx, def, moved, requestId ?? v.approvalRequestId);
    return {
      status: "applied",
      versionId: v.id,
      effectiveFrom: chosen.toISOString(),
      version,
    } as const;
  }

  private notice(
    def: SettingDef,
    v: SettingVersion,
    at: Date,
    decidedBy: string | null,
  ): SettingVersionNotice {
    return {
      versionId: v.id,
      key: v.key,
      uiGroup: def.uiGroup ?? v.key.split(".")[0] ?? v.key,
      tier: v.tier,
      scopeId: v.scopeId,
      effectiveFrom: at.toISOString(),
      makerId: v.createdBy,
      decidedBy,
      owner: def.owner ?? null,
    };
  }

  /** Activate a version: supersede the scope's ACTIVE one, update the projection, ledger both. */
  private async activate(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    v: SettingVersion,
    requestId: string | null,
  ): Promise<number> {
    const versions = this.needVersions();
    const target = { tier: v.tier, scopeId: v.scopeId };
    const now = this.now();
    const prev = await versions.active(tx, def.key, target);
    if (prev?.effectiveFrom && v.effectiveFrom && prev.effectiveFrom > v.effectiveFrom) {
      // A later version is already in force: this one's turn passed while it was, so it closes.
      const done = await versions.update(tx, v.id, {
        status: "SUPERSEDED",
        supersededAt: now,
        supersededBy: prev.id,
      });
      await this.ledgerVersion(tx, "supersede", done, { superseded_by: prev.id });
      const [cur] = await this.o.store.read(tx, def.key, [target]);
      return cur?.version ?? 0;
    }
    await this.supersedeActive(tx, ctx, def, target, v.id, now, true);
    const active = await versions.update(tx, v.id, { status: "ACTIVE", activatedAt: now });
    await this.ledgerVersion(tx, "activate", active);
    // The projection, `settings.setting.change` and SettingChanged at activation, not approval.
    return this.write(tx, ctx, def, target, v.value, requestId);
  }

  private async lockVersion(
    tx: Tx,
    versionId: string,
    allowed: readonly SettingVersionStatus[],
  ): Promise<SettingVersion> {
    if (typeof versionId !== "string" || !/^stv_[0-9A-HJKMNP-TV-Z]{26}$/.test(versionId))
      throw new RangeError("not a setting version id");
    const v = await this.needVersions().get(tx, versionId, true);
    if (!v) throw new RangeError(`no setting version ${versionId}`);
    if (!allowed.includes(v.status))
      throw new IpbError("IPB-UX-014", {
        detail: `setting version ${versionId} is ${v.status}, not ${allowed.join(" or ")}`,
        meta: { version_id: versionId, status: v.status },
      });
    return v;
  }

  private async assertInstant(def: SettingDef, tenantId: string, at: Date, now: Date) {
    const earliest = await earliestEffective(def, tenantId, now, this.o);
    if (at.getTime() < earliest.getTime()) throw notRetroactive(def, at, earliest);
    if (!(await isInstantOfMode(def, tenantId, at, this.o)))
      throw new IpbError("IPB-UX-013", {
        detail: `${def.key}: ${at.toISOString()} is not an instant of the ${effectiveModeOf(def)} kind`,
        meta: {
          key: def.key,
          effective_from: at.toISOString(),
          effective_mode: effectiveModeOf(def),
        },
      });
  }

  /**
   * Withdraw a version (PR-FBX-15 part (2)): a DRAFT or PENDING_APPROVAL one by its maker (cancel
   * its approval request through the approvals engine too; an approval of a withdrawn version is
   * refused); a SCHEDULED one by a principal who may change the key, through a checker at the
   * key's class when it has one (owner answer #308 (3)), before its instant.
   */
  async withdraw(
    ctx: KernelContext,
    versionId: string,
    opts: { reason: string } & WriteOptions,
  ): Promise<WithdrawResult> {
    const reason = checkReason(opts.reason, true)!;
    const versions = this.needVersions();
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const v = await this.lockVersion(tx, versionId, ["DRAFT", "PENDING_APPROVAL", "SCHEDULED"]);
        const def = this.defOf(v.key);
        const target = { tier: v.tier, scopeId: v.scopeId };
        if (v.status !== "SCHEDULED") {
          if (v.createdBy !== ctx.principal.id)
            throw new IpbError("IPB-UX-011", {
              detail: `${v.key}: only the version's maker withdraws it before it is scheduled`,
              meta: { key: v.key, version_id: v.id },
            });
          const moved = await versions.update(tx, v.id, {
            status: "WITHDRAWN",
            decidedAt: this.now(),
          });
          await this.ledgerVersion(tx, "withdraw", moved, { reason_given: true });
          return { status: "withdrawn", versionId: v.id } as const;
        }
        this.assertWritable(ctx, def, target, opts.stepUp);
        this.assertNotReached(def, v);
        // A change that needed no checker (a tenant's field without personal data) is taken back alone.
        // Nor is one that a mark (PR-LD-67) came after.
        if (
          (def.mc && !(isCustomFieldsKey(def.key) && v.approvalRequestId === null)) ||
          (v.approvalRequestId !== null && (await this.isMarked(tx, ctx, def, v.tier)))
        ) {
          if (!this.o.approvals)
            throw new Error(
              `setting ${def.key} requires maker-checker but no ApprovalGateway is configured`,
            );
          const payload: SettingWithdrawPayload = {
            key: def.key,
            tier: v.tier,
            scopeId: v.scopeId,
            versionId: v.id,
            reason,
          };
          const req = await this.o.approvals.request(tx, {
            action: SETTING_WITHDRAW_ACTION,
            riskClass: classOf(def),
            payload: payload as unknown as Record<string, unknown>,
            summary: `Withdraw the ${def.key} change scheduled for ${v.effectiveFrom}`,
            diff: { before: { [def.key]: v.value, effective_from: v.effectiveFrom }, after: {} },
          });
          return { status: "pending", requestId: req.id } as const;
        }
        const moved = await versions.update(tx, v.id, {
          status: "WITHDRAWN",
          decidedAt: this.now(),
        });
        await this.ledgerVersion(tx, "withdraw", moved, { reason_given: true });
        return { status: "withdrawn", versionId: v.id } as const;
      },
      { action: SETTING_VERSION_ACTIONS.withdraw, reason },
    );
  }

  private assertNotReached(def: SettingDef, v: SettingVersion): void {
    if (v.effectiveFrom && Date.parse(v.effectiveFrom) <= this.now().getTime())
      throw new IpbError("IPB-UX-013", {
        detail: `${def.key}: the version took effect at ${v.effectiveFrom}; propose a new value instead`,
        meta: { key: def.key, version_id: v.id },
      });
  }

  /** Executor of an approved `settings.setting.withdraw` request, in the approving transaction. */
  async applyApprovedWithdrawal(
    tx: Tx,
    payload: SettingWithdrawPayload,
    requestId: string,
  ): Promise<void> {
    const v = await this.lockVersion(tx, payload.versionId, ["SCHEDULED"]);
    if (v.key !== payload.key || v.tier !== payload.tier || v.scopeId !== payload.scopeId)
      throw new IpbError("IPB-UX-014", {
        detail: "the withdrawal's payload does not match its version",
        meta: { version_id: v.id },
      });
    const def = this.defOf(v.key);
    this.assertNotReached(def, v);
    const moved = await this.needVersions().update(tx, v.id, {
      status: "WITHDRAWN",
      decidedAt: this.now(),
    });
    await this.ledgerVersion(tx, "withdraw", moved, { withdraw_request_id: requestId });
  }

  /**
   * Close the versions an approval request carried when the request is rejected or expires (call
   * it from the product's handling of the approvals engine's rejection and expiry): each
   * PENDING_APPROVAL version becomes REJECTED. Returns how many moved.
   */
  async rejectRequest(tx: Tx, requestId: string): Promise<number> {
    return this.closeRequest(tx, requestId, "rejected");
  }

  /**
   * The same for every way a request ends without being applied (PR-EQ-041): `rejected` and `expired` close its
   * version as REJECTED, `cancelled` as WITHDRAWN. `createWorkflow` calls it by itself when it is given this service
   * as `settings`. Safe to call twice; returns how many moved, 0 in a store that keeps no versions. A PLATFORM, PLAN or
   * BRAND version closes only in a platform context.
   */
  async closeRequest(
    tx: Tx,
    requestId: string,
    outcome: "rejected" | "cancelled" | "expired",
  ): Promise<number> {
    const versions = this.o.store.versions;
    if (!versions) return 0;
    const status = outcome === "cancelled" ? "WITHDRAWN" : "REJECTED";
    let n = 0;
    for (const v of await versions.byRequest(tx, requestId)) {
      if (v.status !== "PENDING_APPROVAL") continue;
      // A PLATFORM, PLAN or BRAND version is changed in a platform context only (config/0007); the expiry timer has
      // none, and must not fail over it. A call in a platform context closes it.
      if (!isTenantScopedTier(v.tier) && tx.ctx.scope !== "platform") continue;
      const moved = await versions.update(tx, v.id, { status, decidedAt: this.now() });
      await this.ledgerVersion(tx, outcome === "cancelled" ? "withdraw" : "reject", moved, {
        request_outcome: outcome,
      });
      n++;
    }
    return n;
  }

  /**
   * What needs action in the caller's tenant, for the settings page's "Needs your attention" block
   * (the owner's addendum of 19 Dec 2026, 05:45 IST; R1-D-509): PENDING_APPROVAL versions counted
   * per `uiGroup` with who may check them, the caller's DRAFT versions, SCHEDULED versions taking
   * effect within `withinDays` (1 to 90, default 7), and the `required` keys with no TENANT-tier
   * value. Read-only, under RLS; keys, ids, instants and counts only, never a value. Another
   * user's USER-tier versions are left out; external principals and agents are refused.
   */
  async attention(
    ctx: KernelContext,
    opts: { withinDays?: number } = {},
  ): Promise<SettingsAttention> {
    const withinDays = opts.withinDays ?? 7;
    if (!(Number.isInteger(withinDays) && withinDays >= 1 && withinDays <= 90))
      throw new RangeError("withinDays is a whole number from 1 to 90");
    const p = ctx.principal;
    if (p.type === "external" || p.type === "agent")
      throw new IpbError("IPB-UX-011", {
        detail: "settings attention: not readable by an external principal or an agent",
        meta: { reason: "principal_type" },
      });
    const versions = this.needVersions();
    const now = this.now();
    const until = now.getTime() + withinDays * 86_400_000;
    const groupOf = (def: SettingDef | undefined, key: string) =>
      def?.uiGroup ?? key.split(".")[0] ?? key;
    return this.o.kernel.read(ctx, async (tx) => {
      const open = await versions.openWork(tx, {
        tenantId: ctx.tenantId,
        statuses: ["DRAFT", "PENDING_APPROVAL", "SCHEDULED"],
        limit: ATTENTION_SCAN_LIMIT,
      });
      const pending = new Map<
        string,
        {
          count: number;
          checkers: Map<string, SettingsAttention["pending"][number]["checkers"][number]>;
        }
      >();
      const myDrafts: SettingsAttention["myDrafts"] = [];
      const scheduledSoon: SettingsAttention["scheduledSoon"] = [];
      for (const v of open) {
        const mine = v.createdBy === p.id;
        if (v.tier === "USER" && !mine) continue;
        const def = this.registry.find(v.key);
        const uiGroup = groupOf(def, v.key);
        if (v.status === "DRAFT") {
          if (mine) myDrafts.push({ versionId: v.id, key: v.key, uiGroup, createdAt: v.createdAt });
        } else if (v.status === "PENDING_APPROVAL") {
          const g = pending.get(uiGroup) ?? { count: 0, checkers: new Map() };
          g.count++;
          // A version that waits has a checker: of its key, or because the tenant marked it.
          if (def) {
            const riskClass = classOf(def);
            const checkerRole = def?.checkerRole ?? null;
            const levels = def?.checkerLevels?.length
              ? def.checkerLevels.map((l) => ({
                  checkerRoles: [...l.checkerRoles],
                  checkers: l.checkers ?? 1,
                }))
              : undefined;
            g.checkers.set(
              `${riskClass}/${checkerRole ?? ""}/${levels ? JSON.stringify(levels) : ""}`,
              {
                riskClass,
                checkerRole,
                ...(levels ? { checkerLevels: levels } : {}),
              },
            );
          }
          pending.set(uiGroup, g);
        } else if (v.effectiveFrom && Date.parse(v.effectiveFrom) <= until) {
          scheduledSoon.push({
            versionId: v.id,
            key: v.key,
            uiGroup,
            effectiveFrom: v.effectiveFrom,
          });
        }
      }
      scheduledSoon.sort((a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom));
      const unset = new Map<string, string[]>();
      const tenantRef: SettingScopeRef = { tier: "TENANT", scopeId: ctx.tenantId };
      for (const def of this.registry.all()) {
        if (!def.required || def.pattern) continue;
        const [row] = await this.o.store.read(tx, def.key, [tenantRef]);
        if (row && row.value !== null) continue;
        const g = groupOf(def, def.key);
        unset.set(g, [...(unset.get(g) ?? []), def.key]);
      }
      return {
        withinDays,
        pending: [...pending].map(([uiGroup, g]) => ({
          uiGroup,
          count: g.count,
          checkers: [...g.checkers.values()],
        })),
        myDrafts,
        scheduledSoon,
        setupIncomplete: [...unset].map(([uiGroup, keys]) => ({ uiGroup, keys })),
      };
    });
  }

  /** The versions of `key` at `target`, newest first and paged, with the same readers as `history`. */
  async versions(
    ctx: KernelContext,
    key: string,
    target: SettingScopeRef,
    page: { status?: readonly SettingVersionStatus[]; limit?: number; cursor?: string } = {},
  ): Promise<SettingVersionPage> {
    const def = this.defOf(key);
    this.assertHistoryReadable(ctx, def, target);
    const versions = this.needVersions();
    const limit = Math.floor(page.limit ?? 50);
    if (!(limit >= 1 && limit <= MAX_VERSION_PAGE))
      throw new RangeError(`limit is 1 to ${MAX_VERSION_PAGE}`);
    historyCursor(page.cursor);
    return this.o.kernel.read(ctx, (tx) =>
      versions.list(tx, {
        key,
        tier: target.tier,
        scopeId: target.scopeId,
        limit,
        ...(page.status ? { statuses: page.status } : {}),
        ...(page.cursor !== undefined ? { cursor: page.cursor } : {}),
      }),
    );
  }

  /**
   * Activate the SCHEDULED versions due at `now` that `ctx` can see (its tenant, or the platform
   * tiers in a platform context), earliest first, each in its own ledgered transaction; idempotent.
   * Call it from the product's sweep or its activation timer, as a service principal. A version that
   * no checker approved, of a key that needs one by then, is withdrawn instead and not returned. A
   * version that fails stays SCHEDULED; the others are still activated, and then its error is thrown.
   */
  async activateDue(
    ctx: KernelContext,
    opts: { limit?: number } = {},
  ): Promise<{ activated: string[] }> {
    if (ctx.principal.type !== "service")
      throw new IpbError("IPB-UX-011", { detail: "activation runs as a service principal" });
    const versions = this.needVersions();
    const limit = Math.floor(opts.limit ?? 100);
    if (!(limit >= 1 && limit <= 1000)) throw new RangeError("limit is 1 to 1000");
    const now = this.now();
    const due = await this.o.kernel.read(ctx, (tx) => versions.due(tx, now, limit));
    const activated: string[] = [];
    const failed: unknown[] = [];
    for (const d of due) {
      const run = this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const v = await versions.get(tx, d.id, true);
          if (!v || v.status !== "SCHEDULED") return false;
          const def = this.defOf(v.key);
          // No checker approved it, and by now the key needs one (its value became true since, or the
          // registry changed): it closes instead of taking effect (config/0010, R1-D-548).
          const ref = { tier: v.tier, scopeId: v.scopeId };
          if (
            v.approvalRequestId === null &&
            (await this.needsChecker(
              tx,
              ctx,
              def,
              v.value,
              await this.o.store.read(tx, def.key, [ref]),
              ref,
            ))
          ) {
            const closed = await versions.update(tx, v.id, { status: "WITHDRAWN", decidedAt: now });
            await this.ledgerVersion(tx, "withdraw", closed, { needs_approval: true });
            return false;
          }
          await this.activate(tx, ctx, def, v, v.approvalRequestId);
          const after = await versions.get(tx, v.id);
          if (after?.status === "ACTIVE" && this.o.versionObserver?.effective)
            await this.o.versionObserver.effective(
              tx,
              this.notice(def, after, new Date(after.effectiveFrom ?? now), null),
            );
          return true;
        },
        { action: SETTING_VERSION_ACTIONS.activate },
      );
      // One version that fails does not keep the later ones from their instant.
      await run.then(
        (done) => done && activated.push(d.id),
        (e: unknown) => failed.push(e),
      );
    }
    if (failed.length === 1) throw failed[0];
    if (failed.length > 1)
      throw new AggregateError(failed, `${failed.length} setting versions were not activated`);
    return { activated };
  }

  /**
   * The backfill (config/0007; IPB-09-29), a batched, idempotent worker job: up to `limit` scopes
   * with a stored value or history but no versions get them (each change but the last SUPERSEDED,
   * the value in force ACTIVE), in the caller's tenant (or the platform tiers in a platform
   * context), in one ledgered transaction. Run until it returns 0. Writing a version seeds its
   * scope the same way, so the job only speeds up past-date reads of untouched scopes.
   */
  async backfillVersions(
    ctx: KernelContext,
    opts: { limit?: number } = {},
  ): Promise<{ scopes: number; versions: number }> {
    if (ctx.principal.type !== "service")
      throw new IpbError("IPB-UX-011", { detail: "the backfill runs as a service principal" });
    const versions = this.needVersions();
    const limit = Math.floor(opts.limit ?? 200);
    if (!(limit >= 1 && limit <= 1000)) throw new RangeError("limit is 1 to 1000");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const scopes = await versions.unseeded(tx, limit, ctx.scope !== "platform");
        let n = 0;
        for (const sc of scopes) n += await versions.seed(tx, sc.key, sc.ref, ctx.principal.id);
        await this.o.audit.record(tx, {
          action: SETTING_VERSION_ACTIONS.backfill,
          resourceType: "setting_version",
          resourceId: ctx.scope === "platform" ? "platform" : ctx.tenantId,
          after: { scopes: scopes.length, versions: n },
        });
        return { scopes: scopes.length, versions: n };
      },
      { action: SETTING_VERSION_ACTIONS.backfill },
    );
  }

  /**
   * A new tenant's initial tenant-tier value, inside `TenantBootstrap`'s transaction (`@infrabyx/
   * tenancy`; PR-LDC-12, R1-D-67): the same validation, tighten check, ledger entry and event as
   * `set`. Only in the platform context of the tenant being created (`tx.ctx.scope` platform, its
   * `tenantId` the new tenant), and refused for a locked setting, one not settable at TENANT, and
   * one whose changes need maker-checker, switching off included (set it through `set` once the tenant exists).
   */
  async setInitial(tx: Tx, key: string, value: unknown): Promise<number> {
    const def = this.defOf(key);
    const ctx = tx.ctx;
    if (ctx.scope !== "platform")
      throw new IpbError("IPB-UX-011", {
        detail: `${key}: initial values are written only while a tenant is created`,
        meta: { key },
      });
    if (def.locked)
      throw new IpbError("IPB-SEC-020", { detail: `${key} is platform-locked`, meta: { key } });
    if (!tierAllowed(def, "TENANT"))
      throw new IpbError("IPB-UX-008", {
        detail: `${key} cannot be set at TENANT`,
        meta: { key, tier: "TENANT" },
      });
    if (
      isCustomFieldsKey(key) &&
      Array.isArray(value) &&
      value.some((f: { pii_class?: unknown } | null) => f?.pii_class !== "none")
    )
      throw new IpbError("IPB-CST-001", {
        detail: `${key}: a field that holds personal data needs a checker; add it after the tenant exists`,
        meta: { key, tier: "TENANT" },
      });
    if (def.mc && !isCustomFieldsKey(key))
      throw new IpbError("IPB-UX-008", {
        detail: `${key} changes under maker-checker; set it after the tenant exists`,
        meta: { key, tier: "TENANT" },
      });
    if (
      await this.deactivationClass(tx, ctx, def, { tier: "TENANT", scopeId: ctx.tenantId }, value)
    )
      throw new IpbError("IPB-UX-008", {
        detail: `${key} is switched off under maker-checker; do it after the tenant exists`,
        meta: { key, tier: "TENANT" },
      });
    assertImmediate(def);
    const target: SettingScopeRef = { tier: "TENANT", scopeId: ctx.tenantId };
    assertWithin(def, target, value);
    await this.assertTighten(tx, ctx, def, target, value);
    await this.assertShape(tx, def, target, value);
    if (this.o.store.versions) {
      const v = await this.insertVersion(tx, ctx, def, target, value, {
        effectiveFrom: null,
        reason: null,
      });
      const now = this.now();
      await this.o.store.versions.update(tx, v.id, {
        status: "ACTIVE",
        effectiveFrom: now,
        decidedAt: now,
        activatedAt: now,
      });
    }
    return this.write(tx, ctx, def, target, value, null);
  }

  /** Executor for an approved change, called by the approvals engine inside its transaction. */
  async applyApproved(tx: Tx, payload: SettingChangePayload, requestId: string): Promise<number> {
    const def = this.defOf(payload.key);
    const target = { tier: payload.tier, scopeId: payload.scopeId };
    if (def.approvalActions?.length) {
      if (payload.value === undefined) throw noValue(def);
      await assertNamedAction(tx, def, requestId, [SETTING_CHANGE_ACTION]);
    }
    if (payload.value !== null) assertWithin(def, target, payload.value);
    if (payload.value !== null) await this.assertTighten(tx, tx.ctx, def, target, payload.value);
    await this.assertShape(tx, def, target, payload.value);
    if (payload.versionId !== undefined) {
      // The version is the record: the payload must be the one the maker submitted.
      const v = await this.lockVersion(tx, payload.versionId, ["PENDING_APPROVAL"]);
      if (
        v.key !== payload.key ||
        v.tier !== payload.tier ||
        v.scopeId !== payload.scopeId ||
        canonicalDigest({ value: v.value }) !== canonicalDigest({ value: payload.value }) ||
        (v.effectiveFrom ?? null) !== (payload.effectiveFrom ?? null) ||
        (v.approvalRequestId !== null && v.approvalRequestId !== requestId)
      )
        throw new IpbError("IPB-UX-014", {
          detail: `${def.key}: the approved payload does not match its version`,
          meta: { key: def.key, version_id: v.id },
        });
      const r = await this.decide(tx, tx.ctx, def, v, requestId);
      if (r.status === "applied") return r.version;
      const [cur] = await this.o.store.read(tx, def.key, [target]);
      return cur?.version ?? 0;
    }
    // A request raised before config/0007: applied on approval, for an immediate key only.
    assertImmediate(def);
    assertNoNotice(def);
    if (this.o.store.versions) {
      const v = await this.insertVersion(tx, tx.ctx, def, target, payload.value, {
        effectiveFrom: null,
        reason: null,
      });
      const now = this.now();
      await this.supersedeActive(tx, tx.ctx, def, target, v.id, now, false);
      await this.o.store.versions.update(tx, v.id, {
        status: "ACTIVE",
        effectiveFrom: now,
        decidedAt: now,
        activatedAt: now,
        mcRequestId: requestId,
      });
    }
    return this.write(
      tx,
      tx.ctx,
      def,
      { tier: payload.tier, scopeId: payload.scopeId },
      payload.value,
      requestId,
    );
  }

  /**
   * Schedule a value that a product's own approved action decided, in that action's transaction
   * (PR-FBX-103): from `effectiveFrom`, or as soon as the key allows, never before the key's notice
   * days and mode (IPB-UX-013). As with `applyApproved`, the caller is the approval's executor.
   *
   * For a key that only the system changes (`change: ["system"]`, no `mc`), so that the product's
   * action is the one way to it, or for a key under maker-checker whose `approvalActions` name the
   * product's action (PR-FBX-1011). Any other key under the platform's maker-checker is refused: its
   * checkers approve the version itself (`propose`, `submit`), as the database guard asks.
   */
  async scheduleApproved(
    tx: Tx,
    change: Pick<SettingChangePayload, "key" | "tier" | "scopeId" | "value"> & {
      effectiveFrom?: Date | string;
      reason?: string;
    },
    requestId: string,
  ): Promise<SubmitResult> {
    const def = this.defOf(change.key);
    const target = { tier: change.tier, scopeId: change.scopeId };
    if (change.value === undefined) throw noValue(def);
    const value = change.value;
    if (tx.ctx.principal.type === "agent" || tx.ctx.principal.type === "external")
      throw new IpbError("IPB-UX-011", {
        detail: `${def.key}: an approved change is applied for a person or a service`,
        meta: { key: def.key },
      });
    if (typeof requestId !== "string" || !requestId.trim())
      throw new RangeError("scheduleApproved needs the approval request's id");
    if (def.locked)
      throw new IpbError("IPB-SEC-020", {
        detail: `${def.key} is platform-locked`,
        meta: { key: def.key },
      });
    const named = (def.approvalActions?.length ?? 0) > 0;
    if (!named && (def.mc || def.mcDeactivate || !def.change.every((c) => c === "system")))
      throw new IpbError("IPB-UX-014", {
        detail: `${def.key}: only a key that the system alone changes, or whose approvalActions name the action, is scheduled by a product's own approval; propose and submit a version`,
        meta: { key: def.key },
      });
    if (named) await assertNamedAction(tx, def, requestId);
    const chosen =
      change.effectiveFrom === undefined ? null : instantOf(change.effectiveFrom, "effectiveFrom");
    if (chosen) await this.assertInstant(def, tx.ctx.tenantId, chosen, this.now());
    const reason = checkReason(change.reason, false);
    if (value !== null) {
      assertWithin(def, target, value);
      await this.assertTighten(tx, tx.ctx, def, target, value);
      await this.assertShape(tx, def, target, value);
    }
    const versions = this.needVersions();
    const draft = await this.insertVersion(tx, tx.ctx, def, target, value, {
      effectiveFrom: chosen,
      reason,
    });
    const v = await versions.update(tx, draft.id, {
      status: "DRAFT",
      mcRequestId: requestId,
    });
    await this.ledgerVersion(tx, "submit", v);
    return this.decide(tx, tx.ctx, def, v, requestId);
  }

  /**
   * The risk class of a change, or false when it needs no checker. Every change of a key that the
   * tenant marked "needs two people" needs one (PR-LD-67). A tenant's own fields otherwise need one
   * only when a field with personal data is added, changed or taken away (owner, #353).
   */
  private async changeClass(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<ReturnType<typeof classOf> | false> {
    if (await this.isMarked(tx, ctx, def, target.tier)) return classOf(def);
    if (!def.mc) return (await this.deactivationClass(tx, ctx, def, target, value)) || false;
    if (!isCustomFieldsKey(def.key)) return def.mc;
    const stored = await this.o.store.read(tx, def.key, [target]);
    return (await this.needsChecker(tx, ctx, def, value, stored, target)) ? def.mc : false;
  }

  /**
   * `mcDeactivate` keys: a false needs a checker whenever the setting is on at this scope, stored or
   * inherited (owner answer #347 (2)), and so does removing a stored true (null) when that would
   * switch the setting off (owner answer #338 (3)).
   */
  private async deactivationClass(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<SettingDef["mcDeactivate"] | false> {
    if (!def.mcDeactivate || (value !== false && value !== null)) return false;
    const stored = await this.o.store.read(tx, def.key, [target]);
    return (await this.switchesOff(tx, ctx, def, value, stored, target)) ? def.mcDeactivate : false;
  }

  /** Whether the tenant marked the key, or the beginning of it, "needs two people" (PR-LD-67). */
  private async isMarked(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    tier: SettingScopeRef["tier"],
  ): Promise<boolean> {
    if (!markedTier(tier) || !markable(def)) return false;
    const at: SettingScopeRef[] = [{ tier: "TENANT", scopeId: ctx.tenantId }];
    for (const mark of marksOf(def.key))
      if ((await this.o.store.read(tx, mark, at))[0]?.value === true) return true;
    return false;
  }

  /** Whether a value with no approval may not take effect at `ref`, given what is stored there. */
  private async needsChecker(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    value: unknown,
    stored: readonly StoredSetting[],
    ref: SettingScopeRef,
  ): Promise<boolean> {
    if (def.locked || (await this.isMarked(tx, ctx, def, ref.tier))) return true;
    if (def.mc)
      return (
        !isCustomFieldsKey(def.key) ||
        customFieldsNeedChecker(stored.find((r) => sameRef(r, ref))?.value, value)
      );
    return !!def.mcDeactivate && (await this.switchesOff(tx, ctx, def, value, stored, ref));
  }

  /** Whether `value` (null: removed) at `ref` switches off a setting that is on there now. */
  private async switchesOff(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    value: unknown,
    stored: readonly StoredSetting[],
    ref: SettingScopeRef,
  ): Promise<boolean> {
    if (value === true) return false;
    const tenantId = tenantOfTier(ctx, ref.tier);
    const due = await this.o.store.versions?.dueWithin?.(
      tx,
      def.key,
      ref.tier,
      tenantId,
      this.now(),
    );
    // A store that cannot say what is due or inherited: ask a checker.
    if (this.o.store.versions && !due) return true;
    // A version that is due counts as in force although the sweep has not moved it yet (`explain`).
    const own = due?.some((d) => sameRef(d.ref, ref) && d.value === true);
    const held = own || (stored.find((r) => sameRef(r, ref))?.value ?? null);
    if ((held === null && value === null) || (held !== null && held !== true)) return false;
    if (held === true && value === false) return true;
    const outer = (await this.o.store.outer?.(tx, def.key, ref.tier, tenantId))?.filter(
      (r) => !sameRef(r, ref),
    );
    if (!outer) return true;
    const wider = (due ?? []).filter(
      (d) => !sameRef(d.ref, ref) && (d.ref.tier !== ref.tier || PEER_TIERS.has(ref.tier)),
    );
    return held === true
      ? !takeoverOn(def, outer) || wider.some((d) => d.value !== true)
      : inheritedOn(def, outer) || wider.some((d) => d.value === true);
  }

  private async write(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
    mcRequestId: string | null,
  ): Promise<number> {
    const key = def.key;
    const tenantId = isTenantScopedTier(target.tier) ? ctx.tenantId : null;
    const { old, version } = await this.o.store.write(tx, {
      key,
      tier: target.tier,
      scopeId: target.scopeId,
      tenantId,
      value,
      actorId: ctx.principal.id,
    });
    const { id: ledgerId } = await this.o.audit.record(tx, {
      action: SETTING_CHANGE_ACTION,
      resourceType: "setting",
      resourceId: `${key}@${target.tier}:${target.scopeId ?? "platform"}`,
      before: { value: old },
      after: { value },
    });
    // The readable side of the ledgered change (PR-LDC-17, R1-D-82): the ledger keeps the digests
    // of { value: old } and { value }, this row the values, linked by the entry's id.
    await this.o.store.appendChange?.(tx, {
      ledgerId,
      key,
      tier: target.tier,
      scopeId: target.scopeId,
      tenantId,
      actorId: ctx.principal.id,
      old,
      new: value,
      version,
      approvalRequestId: mcRequestId,
    });
    if (this.o.outbox) {
      const userTier = target.tier === "USER";
      const envelope = internalEvent({
        product: this.o.product,
        event: userTier ? "UserPreferenceChanged" : "SettingChanged",
        tenantId: ctx.tenantId,
        data: userTier
          ? { user_id: target.scopeId, key, old, new: value }
          : {
              key,
              tier: target.tier,
              scope_id: target.scopeId,
              old,
              new: value,
              actor: ctx.principal.id,
              mc_request_id: mcRequestId,
            },
        actorId: ctx.principal.id,
        ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
        ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
      });
      await this.o.outbox.publish(tx, "config", { envelope });
    }
    return version;
  }

  private assertWritable(
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    stepUp?: SettingStepUp,
  ): void {
    if (def.locked)
      throw new IpbError("IPB-SEC-020", {
        detail: `${def.key} is platform-locked`,
        meta: { key: def.key },
      });
    if (!tierAllowed(def, target.tier)) {
      throw new IpbError("IPB-UX-008", {
        detail: `${def.key} cannot be set at ${target.tier}`,
        meta: { key: def.key, tier: target.tier },
      });
    }
    const p = ctx.principal;
    const roles = new Set(p.roles);
    const deny = (why: string) =>
      new IpbError("IPB-UX-011", {
        detail: `${def.key}: ${why}`,
        meta: { key: def.key, tier: target.tier },
      });
    const change = changeRolesAt(def, target.tier);
    if (change.length === 0) throw deny("no role may change this setting");
    if (def.class === "FIXED" && p.type !== "service")
      throw deny("a FIXED setting is changed only by the deploy pipeline");
    if (def.stepUp && p.type !== "service") this.assertStepUp(def, target, stepUp);
    if (change.every((c) => c === "pipeline" || c === "system")) {
      if (p.type !== "service") throw deny("changed only by the deploy pipeline or system");
      return;
    }
    switch (target.tier) {
      case "USER":
        if (target.scopeId !== p.id) throw deny("users may change only their own preferences");
        if (!change.includes("self")) throw deny("not a self-service setting");
        return;
      case "TENANT":
      case "ENTITY":
      case "PRODUCT":
      case "BRANCH":
      case "ROLE":
      case "UNIT":
      case "CLIENT":
        if (target.tier === "TENANT" && target.scopeId !== ctx.tenantId)
          throw deny("outside the caller's tenant");
        if (target.tier === "ENTITY" && target.scopeId !== ctx.entityId)
          throw deny("outside the caller's legal entity");
        // A BRANCH value only for a branch the caller works in, as a UNIT value only for the
        // caller's own units; a PRODUCT, ROLE or CLIENT value for any of the caller's tenant
        // (the row is the tenant's, under its RLS policy), by a role the key lets change it (R1-D-525).
        if (
          target.tier === "BRANCH" &&
          !(
            isScopeId(target.scopeId) &&
            (ctx.allBranches || ctx.branchIds?.includes(target.scopeId))
          )
        )
          throw deny("outside the caller's branches");
        if (["PRODUCT", "ROLE", "CLIENT"].includes(target.tier) && !isScopeId(target.scopeId))
          throw deny(`a ${target.tier} value names its id, 1 to 64 of [A-Za-z0-9_-]`);
        if (target.tier === "UNIT" && !unitChain(ctx.unitIds).includes(target.scopeId ?? ""))
          throw deny("outside the caller's organisation units");
        break;
      default:
        if (ctx.scope !== "platform" || !p.roles.some(isPlatformRole))
          throw deny(`${target.tier} settings need a platform context`);
    }
    if (!change.some((r) => roles.has(r))) throw deny(`requires one of ${change.join(", ")}`);
  }

  private assertHistoryReadable(ctx: KernelContext, def: SettingDef, scope: SettingScopeRef): void {
    const p = ctx.principal;
    const deny = (why: string) =>
      new IpbError("IPB-UX-011", {
        detail: `${def.key} history: ${why}`,
        meta: { key: def.key, tier: scope.tier },
      });
    if (p.type === "external" || p.type === "agent")
      throw deny("not readable by an external principal or an agent");
    switch (scope.tier) {
      case "USER":
        if (scope.scopeId !== p.id) throw deny("a user reads only their own preferences' history");
        return;
      case "TENANT":
      case "ENTITY":
      case "PRODUCT":
      case "BRANCH":
      case "ROLE":
      case "UNIT":
      case "CLIENT": {
        if (scope.tier === "TENANT" && scope.scopeId !== ctx.tenantId)
          throw deny("outside the caller's tenant");
        if (p.type === "service") return;
        // A role the key names for this tier alone reads the history of the caller's own unit or branch.
        const own =
          (scope.tier !== "UNIT" || unitChain(ctx.unitIds).includes(scope.scopeId ?? "")) &&
          (scope.tier !== "BRANCH" ||
            ctx.allBranches === true ||
            ctx.branchIds?.includes(scope.scopeId ?? "") === true);
        const readers = new Set([
          ...def.change,
          ...(own ? changeRolesAt(def, scope.tier) : []),
          ...HISTORY_READER_ROLES,
        ]);
        if (!p.roles.some((r) => readers.has(r)))
          throw deny(`requires one of ${[...readers].filter((r) => r !== "self").join(", ")}`);
        return;
      }
      default:
        if (ctx.scope !== "platform" || (p.type !== "service" && !p.roles.some(isPlatformRole)))
          throw deny(`${scope.tier} history needs a platform context`);
    }
  }

  /** A `stepUp` key's write needs an MFA step-up within 300 seconds (as an export approval does). */
  private assertStepUp(def: SettingDef, target: SettingScopeRef, stepUp?: SettingStepUp): void {
    const mfaAt = stepUp?.authTime ?? stepUp?.iat ?? Number.NaN;
    // Up to 30 s ahead is the identity provider's clock, not a future step-up.
    const age = this.now().getTime() / 1000 - mfaAt;
    if (stepUp?.mfa !== true || !(age >= -30 && age <= SETTING_STEP_UP_MAX_AGE_SECONDS))
      throw new IpbError("IPB-UX-011", {
        detail: `${def.key}: a change needs an MFA step-up within ${SETTING_STEP_UP_MAX_AGE_SECONDS} seconds`,
        meta: {
          key: def.key,
          tier: target.tier,
          reason: "step_up_required",
          step_up: true,
          required_acr: "mfa",
        },
      });
  }

  /**
   * What is wrong with the tenant's stored list of checkers for an action (`segment`: the `{action}`
   * of `mc.checker_roles.{action}`) when nobody can approve with it, or null while it can be used or
   * none is stored (owner answer #360). In the tenant's own transaction.
   */
  async unusableCheckerList(tx: Tx, segment: string): Promise<CheckerListProblem | null> {
    const problemOf = this.o.approvals?.checkerListProblem?.bind(this.o.approvals);
    if (!problemOf) throw new Error("the approvals gateway has no checkerListProblem");
    const def = this.defOf(`${CHECKER_LIST_PREFIX}${segment}`);
    const target = { tier: "TENANT", scopeId: tx.ctx.tenantId } as const;
    const value = (await this.o.store.read(tx, def.key, [target])).find((r) =>
      sameRef(r, target),
    )?.value;
    if (value === undefined || value === null) return null;
    // A value that is no list at all stops the approval too; an empty list names what is possible.
    return problemOf(segment, typeError(def, value) ? [] : (value as string[]));
  }

  /** The rules of single keys that the registry cannot express. */
  private async assertShape(
    tx: Tx,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<void> {
    if (value === true && def.key.startsWith(TWO_PEOPLE_PREFIX)) assertMark(this.registry, def.key);
    this.assertCheckerList(def, target, value);
    await this.assertCustomFields(tx, def, target, value);
  }

  /**
   * A list of checkers names at least one role that may check its action, or nobody could approve it
   * (OWNER-QUESTIONS #359, R1-D-630). The approvals engine knows the roles; without one that answers,
   * the engine refuses at the approval instead, and the log says that the list was not checked here.
   */
  private assertCheckerList(def: SettingDef, target: SettingScopeRef, value: unknown): void {
    if (value === null || !def.key.startsWith(CHECKER_LIST_PREFIX)) return;
    if (!this.o.approvals?.checkerListProblem)
      process.stderr.write(
        `${JSON.stringify({
          level: "error",
          msg: "a list of checkers was saved unchecked: the approvals gateway has no checkerListProblem",
          key: def.key,
        })}\n`,
      );
    const problem = this.o.approvals?.checkerListProblem?.(
      def.key.slice(CHECKER_LIST_PREFIX.length),
      value as string[],
    );
    if (problem)
      throw new IpbError("IPB-UX-008", {
        detail: `${def.key}: nobody could approve ${problem.action} with this list; name at least one of ${problem.possible.join(", ")}`,
        meta: { key: def.key, tier: target.tier, possible: [...problem.possible] },
      });
  }

  /**
   * A tenant's own fields are never removed, given another type or a lower class while records may
   * hold them (IPB-07-40, PR-LD-07): the change is checked against the value stored at `target`.
   */
  private async assertCustomFields(
    tx: Tx,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<void> {
    if (!isCustomFieldsKey(def.key)) return;
    const before = (await this.o.store.read(tx, def.key, [target])).find((r) =>
      sameRef(r, target),
    )?.value;
    // A value from before the shape was checked has no fields to compare.
    if (before === undefined || before === null || customFieldErrors(before).length) return;
    const [why] = customFieldChangeErrors(
      before as CustomFieldDef[],
      value as CustomFieldDef[] | null,
    );
    if (why)
      throw new IpbError("IPB-UX-008", {
        detail: `${def.key}: ${why}`,
        meta: { key: def.key, tier: target.tier },
      });
  }

  private async assertTighten(
    tx: Tx,
    ctx: KernelContext,
    def: SettingDef,
    target: SettingScopeRef,
    value: unknown,
  ): Promise<void> {
    // The regulatory floor binds every tier, PLATFORM included (PR-FBX-15 part (4), R1-D-509).
    const below = floorError(def, value);
    if (below)
      throw refusedBy(
        def,
        target,
        "regulatory_floor",
        new IpbError("IPB-UX-015", {
          detail: `${def.key}: ${below} (${citationText(def)})`,
          meta: {
            key: def.key,
            tier: target.tier,
            reason: "floor_violation",
            ...(def.citation
              ? { instrument_ref: def.citation.instrumentRef, section: def.citation.section }
              : {}),
          },
        }),
      );
    if (def.tighten === undefined || target.tier === "PLATFORM") return;
    const units = unitChain(ctx.unitIds);
    // A UNIT write inherits from the units outside it (the chain before it), not from itself.
    const outer =
      target.tier === "UNIT" ? units.slice(0, units.indexOf(target.scopeId ?? "")) : units;
    const refs = scopeChain({
      tenantId: ctx.tenantId,
      ...(ctx.entityId ? { entityId: ctx.entityId } : {}),
      unitIds: outer,
      userId: ctx.principal.id,
    });
    const rows = inChainOrder(await this.o.store.read(tx, def.key, refs), refs);
    const inherited =
      target.tier === "UNIT"
        ? resolve(
            def,
            rows.filter((r) => r.tier !== "USER"),
          ).value
        : resolve(def, rows, target.tier).value;
    const why = tightenError(def, inherited, value);
    if (why)
      throw refusedBy(
        def,
        target,
        "tighten",
        new IpbError("IPB-UX-008", {
          detail: `${def.key}: ${why}`,
          meta: { key: def.key, tier: target.tier },
        }),
      );
  }
}

function refusedBy(
  def: SettingDef,
  target: SettingScopeRef,
  limit: SettingLimit,
  e: IpbError,
): IpbError {
  limitRefusals.set(e, {
    key: def.key,
    target: { tier: target.tier, scopeId: target.scopeId },
    limit,
  });
  return e;
}

/** `assertValid`, with a number past `min` or `max` marked as refused by that limit. */
function assertWithin(def: SettingDef, target: SettingScopeRef, value: unknown): void {
  try {
    assertValid(def, value);
  } catch (e) {
    if (e instanceof IpbError && typeof value === "number") {
      if (def.min !== undefined && value < def.min) refusedBy(def, target, "floor", e);
      else if (def.max !== undefined && value > def.max) refusedBy(def, target, "ceiling", e);
    }
    throw e;
  }
}

/**
 * A key's `checkerLevels` (PR-FBX-987), or its `checkerRole` as the request's only level: either narrows the action's
 * checkers, never widens them (the approvals kernel enforces it).
 */
function checkerLevels(def: SettingDef): { levels?: ApprovalLevelInput[] } {
  if (def.checkerLevels?.length)
    return {
      levels: def.checkerLevels.map((l) => ({
        checkerRoles: [...l.checkerRoles],
        ...(l.checkers !== undefined ? { checkers: l.checkers } : {}),
      })),
    };
  return def.checkerRole ? { levels: [{ checkerRoles: [def.checkerRole] }] } : {};
}

/** IPB-UX-014: a key with another effective mode changes only through `propose` and `submit`. */
function assertImmediate(def: SettingDef): void {
  if (effectiveModeOf(def) !== "immediate")
    throw new IpbError("IPB-UX-014", {
      detail: `${def.key} takes effect ${effectiveModeOf(def)}; propose and submit a dated version`,
      meta: { key: def.key, effective_mode: effectiveModeOf(def) },
    });
}

/** A key with days of notice never changes at once (R1-D-608): its new value is a dated version. */
function assertNoNotice(def: SettingDef): void {
  if ((def.minNoticeDays ?? 0) > 0)
    throw new IpbError("IPB-UX-014", {
      detail: `${def.key} needs ${def.minNoticeDays} days' notice; propose and submit a dated version`,
      meta: { key: def.key, min_notice_days: def.minNoticeDays },
    });
}

function tenantOfTier(ctx: KernelContext, tier: SettingScopeRef["tier"]): string | null {
  return isTenantScopedTier(tier) ? ctx.tenantId : null;
}

const sameRef = (a: SettingScopeRef, b: SettingScopeRef) =>
  a.tier === b.tier && a.scopeId === b.scopeId;

/**
 * Whether what takes over from a removed value is certainly on, given the rows of the tiers outside
 * it. The nearest row that applies for certain (the tenant's, else the platform's, else the default)
 * must be on, and no row of a tier in between (a plan, an entity, a branch…), nor another unit for
 * a unit's value or another role for a role's, may be off, because the removal is not told which of
 * those apply. `config.setting_switches_off` (config/0012) is the same rule.
 */
function takeoverOn(def: SettingDef, outer: readonly StoredSetting[]): boolean {
  const { on, between } = inherited(def, outer);
  return on && between.every((r) => r.value === true);
}

/**
 * Whether a scope with no value of its own may be on now: the nearest row that applies for certain
 * is on, or a row in between is. `config.setting_switches_off` (config/0012) is the same rule.
 */
function inheritedOn(def: SettingDef, outer: readonly StoredSetting[]): boolean {
  const { on, between } = inherited(def, outer);
  return on || between.some((r) => r.value === true);
}

function inherited(def: SettingDef, outer: readonly StoredSetting[]) {
  const base =
    outer.find((r) => r.tier === "TENANT") ?? outer.find((r) => r.tier === "PLATFORM") ?? null;
  const from = base ? tierRank(base.tier) : -1;
  return {
    on: (base ? base.value : def.default) === true,
    between: outer.filter((r) => tierRank(r.tier) > from),
  };
}

/** Stored rows with each scope's due SCHEDULED version in place of its stored value. */
function overlayDue(stored: readonly StoredSetting[], due: readonly SettingAt[]): StoredSetting[] {
  if (due.length === 0) return [...stored];
  const out = stored.filter((r) => !due.some((d) => sameRef(r, d.ref)));
  for (const d of due)
    if (d.value !== null)
      out.push({
        key: stored.find((r) => sameRef(r, d.ref))?.key ?? "",
        tier: d.ref.tier,
        scopeId: d.ref.scopeId,
        value: d.value,
        version: stored.find((r) => sameRef(r, d.ref))?.version ?? 0,
      });
  return out;
}

/** The held entry of the scope that supplied a resolved value (the innermost of its tier). */
function pickSource(
  held: readonly SettingAt[],
  tier: SettingScopeRef["tier"],
  refs: readonly SettingScopeRef[],
): SettingAt | undefined {
  const order = (h: SettingAt) => refs.findIndex((r) => sameRef(r, h.ref));
  return held
    .filter((h) => h.ref.tier === tier && h.value !== null)
    .sort((a, b) => order(b) - order(a))[0];
}
