// Settings tiers (IPB-07-38, amended by the owner for PR-042 on 4 Nov 2026: UNIT, an organisation
// unit, department or function, between ENTITY and USER; and for PR-FBX-15 part (1), owner answer #320
// of 22 Dec 2026: PRODUCT, BRANCH and ROLE between ENTITY and UNIT; and for common part C6, the owner's
// order of 29 Dec 2026: CLIENT, one client, customer or lender of the tenant, between UNIT and USER) and action risk classes (IPB-02
// §02.4.6.1).
import { z } from "zod";

/** Registry tiers in precedence order: earlier tiers set floors/ceilings, later tiers override within them. */
export const SETTING_TIERS = [
  "PLATFORM",
  "PLAN",
  "BRAND",
  "TENANT",
  "ENTITY",
  "PRODUCT",
  "BRANCH",
  "ROLE",
  "UNIT",
  "CLIENT",
  "USER",
] as const;
export const SettingTier = z.enum(SETTING_TIERS);
export type SettingTier = z.infer<typeof SettingTier>;

export const tierRank = (t: SettingTier): number => SETTING_TIERS.indexOf(t);

/**
 * Tiers whose values belong to one tenant (stored with its `tenant_id`, under its RLS policy): TENANT,
 * ENTITY, PRODUCT (a lender's product code), BRANCH (a branch of the entity), ROLE (one of a person's
 * roles), UNIT, CLIENT (one client, customer or lender of the tenant) and USER.
 */
export const TENANT_SCOPED_TIERS = [
  "TENANT",
  "ENTITY",
  "PRODUCT",
  "BRANCH",
  "ROLE",
  "UNIT",
  "CLIENT",
  "USER",
] as const satisfies readonly SettingTier[];
export const isTenantScopedTier = (t: SettingTier): boolean =>
  (TENANT_SCOPED_TIERS as readonly SettingTier[]).includes(t);

/**
 * Effective-dated setting versions (config/0007; Finbyx PR-FBX-15 part (2), R1-D-500, R1-D-503). A
 * proposed value moves DRAFT → PENDING_APPROVAL (a key under maker-checker) → SCHEDULED → ACTIVE →
 * SUPERSEDED; REJECTED when its checker refuses or its request expires, WITHDRAWN when its maker
 * takes it back (a SCHEDULED one with a checker at the key's class). Never retroactive.
 */
export const SETTING_VERSION_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "SCHEDULED",
  "ACTIVE",
  "SUPERSEDED",
  "REJECTED",
  "WITHDRAWN",
] as const;
export const SettingVersionStatus = z.enum(SETTING_VERSION_STATUSES);
export type SettingVersionStatus = z.infer<typeof SettingVersionStatus>;

/** Statuses whose value is, was or will be in force at its `effectiveFrom`. */
export const IN_FORCE_VERSION_STATUSES = ["SCHEDULED", "ACTIVE", "SUPERSEDED"] as const;

/**
 * The earliest instant a key's new value may take effect (`effective_mode` in settings-tree.yaml):
 * `immediate` from the approval instant (the default), `next_business_date` from 00:00 in the
 * tenant's zone of the first business date after it, `next_open_period` from the start of the next
 * open accounting period. The maker may choose a later instant of the same kind.
 */
export const EFFECTIVE_MODES = ["immediate", "next_business_date", "next_open_period"] as const;
export const EffectiveMode = z.enum(EFFECTIVE_MODES);
export type EffectiveMode = z.infer<typeof EffectiveMode>;

/**
 * What a setting is (PR-FBX-15 part (3), R1-D-509): `REGULATORY_FLOOR`, a regulator's limit that no
 * tier may relax (`IPB-UX-015`); `COMMERCIAL`, a business choice (the default); `FIXED`, changed only
 * by the deploy pipeline.
 */
export const SETTING_CLASSES = ["REGULATORY_FLOOR", "COMMERCIAL", "FIXED"] as const;
export const SettingClass = z.enum(SETTING_CLASSES);
export type SettingClass = z.infer<typeof SettingClass>;

/** Where a setting's rule comes from (the shape schedules use, R1-D-175): an instrument and section. */
export const SettingCitation = z
  .object({
    instrumentRef: z.string().min(1).max(200),
    section: z.string().min(1).max(200),
    url: z
      .string()
      .url()
      .max(500)
      .refine((u) => u.startsWith("https://"), "https only")
      .optional(),
  })
  .strict();
export type SettingCitation = z.infer<typeof SettingCitation>;

/**
 * What needs action in the caller's tenant (`SettingsService.attention`, R1-D-509; the owner's
 * addendum of 19 Dec 2026, 05:45 IST). Keys and counts only: no value of any setting.
 */
export interface SettingsAttention {
  /** The window `scheduledSoon` covers, in days (1 to 90). */
  withinDays: number;
  /** PENDING_APPROVAL versions per `uiGroup`, with who may check them (role names, never people). */
  pending: Array<{
    uiGroup: string;
    count: number;
    checkers: Array<{
      riskClass: "R2" | "R4" | "R5";
      checkerRole: string | null;
      /** The key's `checkerLevels` in order, when it has them (PR-FBX-987). */
      checkerLevels?: Array<{ checkerRoles: string[]; checkers: number }>;
    }>;
  }>;
  /** The caller's own DRAFT versions, newest first. */
  myDrafts: Array<{ versionId: string; key: string; uiGroup: string; createdAt: string }>;
  /** SCHEDULED versions taking effect within `withinDays`, earliest first. */
  scheduledSoon: Array<{ versionId: string; key: string; uiGroup: string; effectiveFrom: string }>;
  /** Per `uiGroup`, the `required` keys with no TENANT-tier value. */
  setupIncomplete: Array<{ uiGroup: string; keys: string[] }>;
}

/** One proposed value of a setting at one scope (config/0007). */
export interface SettingVersion {
  /** `stv_…` */
  id: string;
  key: string;
  tier: SettingTier;
  scopeId: string | null;
  /** The value from `effectiveFrom`; null clears the value at this scope. */
  value: unknown;
  /** ISO 8601 UTC; null until approval for a version that takes effect as soon as it may. */
  effectiveFrom: string | null;
  status: SettingVersionStatus;
  /** Why the change is made (1 to 500 characters), when given. */
  reason: string | null;
  /** The approval request that carries it, for a key under maker-checker. */
  approvalRequestId: string | null;
  createdBy: string;
  createdAt: string;
  decidedAt: string | null;
  activatedAt: string | null;
  supersededAt: string | null;
  supersededBy: string | null;
  /** Written by config/0007's backfill from the value or history kept before versions existed. */
  backfilled: boolean;
}

/** Display tiers used by the Settings tree (IPB-07 §07.4.2): USER / ORG / PLATFORM. */
export const DISPLAY_TIERS = ["USER", "ORG", "PLATFORM"] as const;
export type DisplayTier = (typeof DISPLAY_TIERS)[number];

export function displayTier(t: SettingTier): DisplayTier {
  if (t === "USER") return "USER";
  if (t === "PLATFORM" || t === "PLAN" || t === "BRAND") return "PLATFORM";
  return "ORG";
}

/** Action risk classes (IPB-02 §02.4.6.1). */
export const RISK_CLASSES = ["R0", "R1", "R2", "R3", "R4", "R5"] as const;
export const RiskClass = z.enum(RISK_CLASSES);
export type RiskClass = z.infer<typeof RiskClass>;

export interface RiskPolicy {
  /** Maker-checker requirement. `configurable` = tenant may require it (R2 publish). */
  makerChecker: "no" | "configurable" | "locked";
  /** Default delay between approval and execution, in minutes (0 = none). */
  defaultDelayMinutes: number;
  /** Minimum delay a tenant may set, in minutes. */
  minDelayMinutes: number;
  /** Whether an agent (AGT_*) may be the maker. */
  agentMayMake: boolean;
  /** Number of distinct checkers required. */
  checkers: number;
}

export const RISK_POLICY: Readonly<Record<RiskClass, RiskPolicy>> = Object.freeze({
  R0: {
    makerChecker: "no",
    defaultDelayMinutes: 0,
    minDelayMinutes: 0,
    agentMayMake: true,
    checkers: 0,
  },
  R1: {
    makerChecker: "no",
    defaultDelayMinutes: 0,
    minDelayMinutes: 0,
    agentMayMake: true,
    checkers: 0,
  },
  R2: {
    makerChecker: "configurable",
    defaultDelayMinutes: 0,
    minDelayMinutes: 0,
    agentMayMake: true,
    checkers: 1,
  },
  R3: {
    makerChecker: "locked",
    defaultDelayMinutes: 0,
    minDelayMinutes: 0,
    agentMayMake: true,
    checkers: 1,
  },
  R4: {
    makerChecker: "locked",
    defaultDelayMinutes: 60,
    minDelayMinutes: 60,
    agentMayMake: false,
    checkers: 1,
  },
  R5: {
    makerChecker: "locked",
    defaultDelayMinutes: 72 * 60,
    minDelayMinutes: 72 * 60,
    agentMayMake: false,
    checkers: 1,
  },
});

/** Tenant deletion: two checkers and a locked 7-day delay (IPB-02-80, §02.4.6.1). */
export const TENANT_DELETE_POLICY: RiskPolicy = Object.freeze({
  makerChecker: "locked",
  defaultDelayMinutes: 7 * 24 * 60,
  minDelayMinutes: 7 * 24 * 60,
  agentMayMake: false,
  checkers: 2,
});
export const TENANT_DELETE_ACTION = "tenancy.tenant.delete";
