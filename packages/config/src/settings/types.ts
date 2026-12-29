// Settings registry types (IPB-07 §07.3.3, §07.5).
import type {
  EffectiveMode,
  SettingCitation,
  SettingClass,
  SettingTier,
} from "@infrabyx/contracts/tiers";

export type SettingType =
  | "bool"
  | "int"
  | "decimal"
  | "string"
  | "enum"
  | "string[]"
  | "enum[]"
  | "cidr[]"
  | "json"
  | "locale"
  | "route"
  | "time"
  | "range"
  | "date";

export type Tighten = "min" | "max" | "superset" | "subset" | true | false;

/** One approval level of a key's `checkerLevels` (PR-FBX-987). */
export interface SettingCheckerLevel {
  /** Roles that may decide at this level (any one); 1 to 16 role names. */
  checkerRoles: readonly string[];
  /** Distinct checkers needed at this level, 1 to 3 (default 1). */
  checkers?: number;
}

/** One line of `lawLines`: from this day on the law asks for this value. */
export interface SettingLawLine {
  /** `YYYY-MM-DD`, in India. */
  from: string;
  value: number;
  citation: SettingCitation;
}

export interface SettingDef {
  key: string;
  tier: SettingTier;
  type: SettingType;
  default: unknown;
  values?: readonly string[];
  min?: number;
  max?: number;
  /**
   * List types only (`string[]`, `enum[]`, `cidr[]`; PR-LDC-56): the fewest and most items a value
   * may have, and whether its items must all differ ("at least two different approvers" is
   * `minItems: 2, uniqueItems: true`). Checked on every write path and at registration.
   */
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  locked: boolean;
  tighten?: Tighten;
  userOverride: boolean;
  /**
   * The key may be set per organisation unit, department or function (UNIT, between ENTITY and
   * USER; PR-042). Declared per key (`unit_override` in settings-tree.yaml); off by default.
   */
  unitOverride?: boolean;
  /**
   * The key may be set per lender product (PRODUCT, a product code), per branch (BRANCH) and per role
   * (ROLE), between ENTITY and UNIT (PR-FBX-15 part (1), owner answer #320). Declared per key
   * (`product_override`, `branch_override`, `role_override` in settings-tree.yaml); off by default.
   */
  productOverride?: boolean;
  branchOverride?: boolean;
  roleOverride?: boolean;
  /**
   * The key may have a value of its own for one client, customer or lender of the tenant (CLIENT, between UNIT and
   * USER; common part C6). Declared per key (`client_override` in settings-tree.yaml); off by default. Only for a key
   * with a range that no tier can pass (a number with `min` and `max`, an enum or a bool) and with maker-checker
   * (`mc`), so that two people agree to each value.
   */
  clientOverride?: boolean;
  /** Roles that may change; "self" = the owning user; "pipeline"/"system" = no human writes. */
  change: readonly string[];
  /**
   * Other roles for a tier (PR-EQ-039): at a tier named here its list replaces `change`, so a unit's head may set
   * the unit's value and not the tenant's. The context rules stay: a UNIT or BRANCH value only for the caller's own
   * units or branches, a USER value (`["self"]`, the only entry there) only for the caller. Maker-checker, `tighten`,
   * the floor and `stepUp` apply as at any tier. Not for a key only the pipeline or system changes.
   */
  changeAt?: Partial<Record<SettingTier, readonly string[]>>;
  mc: false | "R2" | "R4" | "R5";
  /**
   * Bool keys only: switching the setting off needs maker-checker at this class whenever it is on at
   * that moment, stored or by default (owner answer #347 (2)), while every other change applies
   * directly (kill switches: activate at once, deactivate with a checker; IPB-03-48, PL4 plan §3.5).
   */
  mcDeactivate?: "R2" | "R4";
  /**
   * The earliest instant a new value may take effect (`effective_mode`; PR-FBX-15 part (2),
   * R1-D-500, R1-D-503): `immediate` (the default, today's behaviour), `next_business_date` or
   * `next_open_period`. A key with another mode changes only through `propose` and `submit`; `set`
   * refuses it (IPB-UX-014), so a loan-term key is never applied on approval by mistake.
   */
  effectiveMode?: EffectiveMode;
  /**
   * Whole days of notice (`min_notice_days`, 0 to 366): the earliest instant is also at least this
   * many days after approval, before the mode's rule applies (owner answer #308 (4)). 0 unless set.
   */
  minNoticeDays?: number;
  /**
   * What the key is (`class`; PR-FBX-15 part (3), R1-D-509): `REGULATORY_FLOOR` (no tier may relax it
   * past `floor`, `IPB-UX-015`; needs `tighten` and `citation`), `COMMERCIAL` (the default) or
   * `FIXED` (only the deploy pipeline writes it; `change` is pipeline or system only).
   */
  class?: SettingClass;
  /** The rule behind the key: instrument, section and an optional https link. */
  citation?: SettingCitation;
  /**
   * `REGULATORY_FLOOR` only: the loosest value any tier may hold, in `tighten`'s direction; the
   * registered `default` unless set. Moving it is a registry change, never a settings write.
   */
  floor?: unknown;
  /**
   * `REGULATORY_FLOOR` numbers only: the periods a law has set, oldest first, each with its first day
   * (India) and its source (owner answer #395). The registry hands out the line in force as `default`
   * and `citation`; before the first day of all, the first line. A change of the law is one more line.
   */
  lawLines?: readonly SettingLawLine[];
  /** The function that answers for the key, such as `FN:CCO` (shown, and told of changes). */
  owner?: string;
  /**
   * Keys under maker-checker only: the role that must check a change, passed to the approval request
   * as its first level, so it narrows the action's checkers and never widens them.
   */
  checkerRole?: string;
  /**
   * Keys under maker-checker only, in place of `checkerRole` (PR-FBX-987): the approval request's levels, decided in
   * order. 1 to 10 levels, each with 1 to 16 roles (any one of them decides) and 1 to 3 distinct checkers. Like
   * `checkerRole`, they narrow the action's checkers and never widen them: the approvals kernel refuses a level 1 whose
   * roles are not among the action's checker roles or that needs fewer checkers than the risk class asks for.
   */
  checkerLevels?: readonly SettingCheckerLevel[];
  /**
   * Keys that are not locked (PR-FBX-1011; PR-LD-67): 1 to 8 further approval actions, such as
   * `com.policy.loosen`, whose approved request may carry this key's value beside
   * `settings.setting.change`. The product's executor stores it with `applyApproved` or
   * `scheduleApproved`. The request's payload holds `key`, `tier`, `scopeId` and `value` at its top
   * level and is not sealed: the database guard compares all four.
   */
  approvalActions?: readonly string[];
  /** The settings page's section, a lowercase slug (default: the key's first segment). */
  uiGroup?: string;
  /** The tiers it may be set at, narrowing what `tier` and the `…Override` flags allow. */
  levelsAllowed?: readonly SettingTier[];
  /** Every write needs an MFA step-up of at most 300 seconds, passed by the caller. */
  stepUp?: boolean;
  /** TENANT-settable keys only: no safe default for a tenant; set before go-live (`attention`). */
  required?: boolean;
  help?: string;
  /** Present for templated keys such as int.{port}.primary. */
  pattern?: string;
  source: string;
  note?: string;
}

/**
 * Where a stored value applies. `scopeId` is the plan, brand, tenant, entity, product code, branch,
 * role, unit or user id; null for PLATFORM.
 */
export interface SettingScopeRef {
  tier: SettingTier;
  scopeId: string | null;
}

/** The chain of scopes a read resolves through. */
export interface ResolutionScope {
  planId?: string;
  brandId?: string;
  tenantId?: string;
  entityId?: string;
  /** The lender product the read is for (a product code); PRODUCT values apply only when given. */
  productCode?: string;
  /** The branch the read is for (default: the context's `branchId`); BRANCH values apply only then. */
  branchId?: string;
  /**
   * The person's roles, least to most specific; ROLE values apply only for the roles given, in this
   * order: for a tighten-only key no role may loosen another, so the strictest permitted value wins;
   * for any other key the last role given with a value wins. At most 8.
   */
  roleIds?: readonly string[];
  /** Organisation units, outermost first; an inner unit overrides an outer one. */
  unitIds?: readonly string[];
  /** The client, customer or lender the read is for, by id; CLIENT values apply only when given. */
  clientId?: string;
  userId?: string;
}

/** One change of a setting at one scope (config/0003; PR-LDC-17, R1-D-82). */
export interface SettingChange {
  id: string;
  /** The `settings.setting.change` ledger entry written in the same transaction. */
  ledgerId: string;
  key: string;
  tier: SettingTier;
  scopeId: string | null;
  /** Who made the change (the principal of the transaction that applied it). */
  actorId: string;
  /** When it was applied (ISO 8601, UTC). */
  at: string;
  /** The value at this scope before, or null when none was set there. */
  old: unknown;
  /** The value after, or null when the value at this scope was cleared. */
  new: unknown;
  /** The stored row's version after the change. */
  version: number;
  /** The approval request that carried it, when it was applied through maker-checker. */
  approvalRequestId: string | null;
}

export interface SettingHistoryPage {
  /** Newest first. */
  items: SettingChange[];
  /** Pass as `cursor` for the next (older) page; null when there is none. */
  nextCursor: string | null;
}

export interface StoredSetting {
  key: string;
  tier: SettingTier;
  scopeId: string | null;
  value: unknown;
  version: number;
}
