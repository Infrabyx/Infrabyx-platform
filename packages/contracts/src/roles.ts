// Role enum: the platform floor (PL1-D-05, "brief §3"). Products extend with their own prefixes.
import { z } from "zod";
import { IpbError } from "./errors.js";

export const PLATFORM_ROLES = [
  "PLT_SUPER_ADMIN",
  "PLT_SECURITY_OFFICER",
  "PLT_RELEASE_MANAGER",
  "PLT_CONTENT_EDITOR",
  "PLT_LEGAL_REVIEWER",
  "PLT_DPO",
  "PLT_GRIEVANCE_OFFICER",
  "PLT_AUDITOR_RO",
  "PLT_ACCESSIBILITY_LEAD",
  // Tenant-consented support access (LawDocsComply PR-LDC-08 (a), PR-LDC-20; owner answer #104;
  // R1-D-76): sees a tenant only under that tenant's live consent (`SupportAccess` in
  // `@infrabyx/tenancy`), never in a platform context. Products map their own support role onto it.
  "PLT_SUPPORT",
  // Commercial changes: raises a tenant's licence (entitlement) change, which a different
  // PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER approves; never an approver (OWNER-QUESTIONS #123; R1-D-107).
  "PLT_FINANCE",
] as const;

/** The support role of tenant-consented support access (R1-D-76). */
export const SUPPORT_ROLE = "PLT_SUPPORT" as const;

export const TENANT_ROLES = [
  "ORG_OWNER",
  "ORG_ADMIN",
  "ORG_MAKER",
  "ORG_CHECKER",
  "ORG_MEMBER",
  "ORG_AUDITOR_RO",
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];
export type TenantRole = (typeof TENANT_ROLES)[number];

/** Group-operations staff roles; specific names come from product packs (e.g. OPS_SUPPORT). */
export const OPS_ROLE_REGEX = /^OPS_[A-Z][A-Z0-9_]*$/;
/** AI agents: makers only, never checker, approver or signer (IPB-02-10). */
export const AGENT_ROLE_REGEX = /^AGT_[A-Z][A-Z0-9_]*$/;
/** Service accounts (IPB-11 §11.4.6, e.g. SVC_BILLING). */
export const SERVICE_ROLE_REGEX = /^SVC_[A-Z][A-Z0-9_]*$/;
/**
 * Cross-tenant background readers (OWNER-QUESTIONS #22, PL3-D-21). A worker that must find due
 * work across tenants reads in a platform context as one of these roles, never as `PLT_AUDITOR_RO`
 * (a role for people). Each reads only the columns its database role is granted (`dbRole`, created
 * by the owning package's migration), may not write, impersonate or approve, and every read is
 * ledgered per tenant (`ServiceReader` in `@infrabyx/tenancy`). Contexts carrying them are built
 * in-process only; a token that claims one is refused.
 */
export const SERVICE_READER_ROLES = {
  SVC_SCHEDULER: { dbRole: "svc_scheduler", tables: ["workflow.timer"] },
  SVC_NOTIFY_DISPATCH: {
    dbRole: "svc_notify_dispatch",
    tables: ["notify.delivery", "notify.waiting_secret"],
  },
  /** The unauthenticated one-click unsubscribe link finds its token by hash (RFC 8058). */
  SVC_NOTIFY_UNSUBSCRIBE: {
    dbRole: "svc_notify_unsubscribe",
    tables: ["notify.unsubscribe_token"],
  },
  /** The inbound reply route finds a reply token's tenant by its hash (PR-LDC-50; R1-D-177). */
  SVC_NOTIFY_REPLY: { dbRole: "svc_notify_reply", tables: ["notify.reply_token"] },
  /** Finds approved export jobs to run and expired archives to delete (OWNER-QUESTIONS #24). */
  SVC_EXPORT_SWEEP: {
    dbRole: "svc_export_sweep",
    tables: ["export.export_job", "export.archive", "export.archive_part"],
  },
  /** Finds tenants with AI runs past the retention floor (OWNER-QUESTIONS #30). */
  SVC_AI_RUN_SWEEP: { dbRole: "svc_ai_run_sweep", tables: ["ai.run"] },
  /** Finds retired retrieval index versions past 30 days (OWNER-QUESTIONS #34). */
  SVC_AI_INDEX_SWEEP: { dbRole: "svc_ai_index_sweep", tables: ["ai.retrieval_index"] },
  /** Finds tenants with consent records or subject status rows past the retention rules (#48, #57). */
  SVC_CONSENT_SWEEP: {
    dbRole: "svc_consent_sweep",
    tables: ["consent.record", "consent.subject_status"],
  },
  /** Finds accessibility SLA timers due, hand-offs pending and items to purge (IPB-06-62; #48). */
  SVC_FEEDBACK_SLA: { dbRole: "svc_feedback_sla", tables: ["feedback.item"] },
  /** Finds document requests past their SLA and acknowledgements to purge (IPB-08-17; #48). */
  SVC_TRUST_SWEEP: {
    dbRole: "svc_trust_sweep",
    tables: ["trust.acknowledgement", "trust.request"],
  },
  /** Finds due Vidhi schedules across tenants (IPB-03-64; PL4 plan §8.6). */
  SVC_VIDHI_SCHED: { dbRole: "svc_vidhi_sched", tables: ["vidhi.schedule"] },
  /**
   * Relays module outboxes to the QUEUE (owner answer #74(e), R1-D-01). Its tables are the
   * `<schema>.outbox` tables registered with `tenancy.register_outbox()` (the database grants are
   * the registry), so the list here is empty. It is the one reader that also writes: in a tenant
   * context it may mark that tenant's outbox rows dispatched (`<schema>.outbox.dispatch`, nothing
   * else), with the batch's ledger entry in the same transaction.
   */
  SVC_OUTBOX_RELAY: { dbRole: "svc_outbox_relay", tables: [] },
  /**
   * Lists the tenants for a product's scheduled per-tenant jobs (audit-chain verification, daily
   * anchors; PR-UDF-013, R1-D-12): `id` and `status` of `tenancy.tenant`, nothing else. Each job
   * then runs in each tenant's own context under its RLS.
   */
  SVC_TENANT_SWEEP: { dbRole: "svc_tenant_sweep", tables: ["tenancy.tenant"] },
} as const satisfies Record<string, { dbRole: string; tables: readonly string[] }>;
export type ServiceReaderRole = keyof typeof SERVICE_READER_ROLES;
/** The only writes `SVC_OUTBOX_RELAY` may make: marking one module outbox's rows dispatched. */
export const OUTBOX_DISPATCH_ACTION = /^[a-z][a-z0-9_]*\.outbox\.dispatch$/;
export const isServiceReaderRole = (r: string): r is ServiceReaderRole =>
  Object.prototype.hasOwnProperty.call(SERVICE_READER_ROLES, r);

/** Product-defined roles extend the floor with their own upper-case prefix (e.g. FBX_CREDIT_HEAD). */
export const PRODUCT_ROLE_REGEX = /^[A-Z]{2,4}_[A-Z][A-Z0-9_]*$/;

/**
 * A named tenant function a person holds in their own right (Finbyx PR-FBX-20, R1-D-39): assigned
 * by the tenant under maker-checker and added to the session's roles by `TenantFunctions`.
 */
export const FUNCTION_ROLE_REGEX = /^FN:[A-Z][A-Z0-9_]{1,31}$/;
/**
 * The platform's regulated functions; products add their own (`FN:PRINCIPAL_OFFICER`, …). The
 * Board-designated whole-time director (Companies Act, 2013, s. 2(94)) and the managing director
 * or chief executive officer joined in PR-FBX-77 (R1-D-413).
 */
export const PLATFORM_FUNCTIONS = [
  "FN:CRO",
  "FN:CCO",
  "FN:COMPLIANCE_OFFICER",
  "FN:WHOLE_TIME_DIRECTOR",
  "FN:MD_CEO",
] as const;
export const isFunctionRole = (r: string): boolean => FUNCTION_ROLE_REGEX.test(r);

export type Role =
  PlatformRole | TenantRole | `OPS_${string}` | `AGT_${string}` | `SVC_${string}` | (string & {});

export const RoleSchema = z
  .string()
  .refine(
    (r) =>
      (PLATFORM_ROLES as readonly string[]).includes(r) ||
      (TENANT_ROLES as readonly string[]).includes(r) ||
      OPS_ROLE_REGEX.test(r) ||
      AGENT_ROLE_REGEX.test(r) ||
      SERVICE_ROLE_REGEX.test(r) ||
      PRODUCT_ROLE_REGEX.test(r) ||
      FUNCTION_ROLE_REGEX.test(r),
    { message: "unknown role format" },
  );

export const isPlatformRole = (r: string): r is PlatformRole =>
  (PLATFORM_ROLES as readonly string[]).includes(r);
export const isTenantRole = (r: string): r is TenantRole =>
  (TENANT_ROLES as readonly string[]).includes(r);
export const isAgentRole = (r: string): boolean => AGENT_ROLE_REGEX.test(r);
export const isServiceRole = (r: string): boolean => SERVICE_ROLE_REGEX.test(r);
export const isOpsRole = (r: string): boolean => OPS_ROLE_REGEX.test(r);

/** Principal kinds (IPB-02 §02.2, §02.4.7.1 `actor_type`). */
/**
 * `external`: a named external grantee (statutory auditor, inspector) reading one tenant under one
 * active `tenancy.external_grant` (Finbyx PR-FBX-10 item 5; R1-D-29). It only reads, as the
 * SELECT-only `app_external` role, and every read is ledgered.
 */
export const PRINCIPAL_TYPES = ["user", "service", "agent", "breakglass", "external"] as const;
export const PrincipalType = z.enum(PRINCIPAL_TYPES);
export type PrincipalType = z.infer<typeof PrincipalType>;

/** Verbs an agent may never perform regardless of grants (IPB-02-10). */
/** The Vidhi agent role (IPB-03 §03.2): a maker only, never a checker, approver or signer. */
export const VIDHI_AGENT_ROLE = "AGT_VIDHI" as const;

export const AGENT_FORBIDDEN_VERBS = ["approve", "sign", "disburse", "delete", "grant"] as const;
export type AgentForbiddenVerb = (typeof AGENT_FORBIDDEN_VERBS)[number];

/** Roles that must use MFA (IPB-02-02 floor; tenants may add). */
export const MFA_REQUIRED_ROLE_FLOOR: readonly string[] = [
  ...PLATFORM_ROLES,
  "ORG_OWNER",
  "ORG_ADMIN",
  "ORG_CHECKER",
];
export const mfaRequired = (roles: readonly string[]): boolean =>
  roles.some((r) => MFA_REQUIRED_ROLE_FLOOR.includes(r) || isOpsRole(r));

/**
 * A product's MFA floor (LawDocsComply PR-LDC-55, Finbyx PR-FBX-12 item 2; R1-D-127, R1-D-135):
 * the platform floor plus the product's own roles, and the roles for which SMS does not count as
 * a second factor. Built only by `mfaFloor`, which can add roles and never remove one.
 */
export interface MfaFloor {
  readonly roles: readonly string[];
  readonly smsExcludedRoles: readonly string[];
  /**
   * Every `OPS_*` role is SMS-excluded by pattern, including one added later (OperationsHub
   * PR-OH-20; R1-D-386). `OPS_*` roles are on the platform floor already. Read it through
   * `smsExcludedBy`.
   */
  readonly smsExcludeOps?: boolean;
}

/** The platform's floor, as `mfaRequired` applies it. */
export const PLATFORM_MFA_FLOOR: MfaFloor = Object.freeze({
  roles: Object.freeze([...MFA_REQUIRED_ROLE_FLOOR]),
  smsExcludedRoles: Object.freeze([]) as readonly string[],
});

/**
 * Tighten the floor: `roles` join the platform's (which always stay), and every role in
 * `smsExcludedRoles` must be on the resulting floor (or an OPS role). Refuses (`TypeError`) a
 * name that is not a role (`RoleSchema`), so a typo fails at boot instead of silently leaving a role unguarded.
 */
export function mfaFloor(
  o: {
    roles?: readonly string[];
    smsExcludedRoles?: readonly string[];
    /** SMS-exclude every `OPS_*` role by pattern (PR-OH-20). */
    smsExcludeOps?: boolean;
  } = {},
): MfaFloor {
  const check = (r: unknown, what: string): string => {
    if (typeof r !== "string" || !RoleSchema.safeParse(r).success)
      throw new TypeError(`mfaFloor: ${what} ${JSON.stringify(r)} is not a role name`);
    return r;
  };
  const roles = [
    ...new Set([...MFA_REQUIRED_ROLE_FLOOR, ...(o.roles ?? []).map((r) => check(r, "role"))]),
  ];
  const sms = [...new Set((o.smsExcludedRoles ?? []).map((r) => check(r, "SMS-excluded role")))];
  for (const r of sms)
    if (!roles.includes(r) && !isOpsRole(r))
      throw new TypeError(`mfaFloor: SMS-excluded role ${r} is not on the floor; add it to roles`);
  if (o.smsExcludeOps !== undefined && typeof o.smsExcludeOps !== "boolean")
    throw new TypeError("mfaFloor: smsExcludeOps must be a boolean");
  return Object.freeze({
    roles: Object.freeze(roles),
    smsExcludedRoles: Object.freeze(sms),
    ...(o.smsExcludeOps ? { smsExcludeOps: true } : {}),
  });
}

/**
 * Whether SMS does not count as the second factor for someone holding `roles` under `floor`: one
 * of them is listed in `smsExcludedRoles`, or is an `OPS_*` role and `smsExcludeOps` is set.
 */
export const smsExcludedBy = (floor: MfaFloor, roles: readonly string[]): boolean =>
  roles.some(
    (r) => floor.smsExcludedRoles.includes(r) || (floor.smsExcludeOps === true && isOpsRole(r)),
  );

/** Whether `roles` need MFA under `floor`; the platform floor applies whatever `floor` holds. */
export const mfaRequiredBy = (floor: MfaFloor, roles: readonly string[]): boolean =>
  mfaRequired(roles) || roles.some((r) => floor.roles.includes(r));

// ---- Product role catalogue (Finbyx PR-FBX-945; R1-D-463, owner answer #292) ------------------

/**
 * The `ORG_*` role a product role sits on (R1-D-463 §3.2). A product role adds to its floor and
 * never stands in for it: whoever holds the product role must also hold the floor role, and
 * platform controls keep naming `ORG_*` roles and functions. `ORG_OWNER` and `ORG_ADMIN` are never
 * a floor, so a product role cannot ride on a tenant manager's role.
 */
export const PRODUCT_ROLE_FLOORS = ["ORG_MEMBER", "ORG_MAKER", "ORG_CHECKER"] as const;
export type ProductRoleFloor = (typeof PRODUCT_ROLE_FLOORS)[number];

/** Prefixes that belong to the platform, never to a product's catalogue. */
export const RESERVED_ROLE_PREFIXES = ["PLT", "ORG", "OPS", "AGT", "SVC"] as const;
/** The most roles one catalogue declares. */
export const MAX_CATALOGUE_ROLES = 64;
/** A workspace id: a `NavGroup` id of the product's navigation tree (`NavTree` id form). */
export const WORKSPACE_ID_REGEX = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** The most workspaces one role opens. */
export const MAX_ROLE_WORKSPACES = 16;

/** One declared product role, as the product writes it. */
export interface ProductRoleSpec {
  /** What people see, 2 to 60 characters. */
  label: string;
  /** The workspaces (`NavGroup` ids) the role opens; may be empty. */
  workspaces: readonly string[];
  /** The `ORG_*` role every holder must also hold. */
  floor: ProductRoleFloor;
  /** Required, and `true`, when the floor is `ORG_CHECKER` (IPB-02-02 names `ORG_CHECKER`). */
  mfa?: boolean;
}

/** One declared product role as the catalogue keeps it. */
export interface ProductRoleEntry extends Readonly<ProductRoleSpec> {
  readonly workspaces: readonly string[];
  /** Whether the role needs MFA: set by the product, or by an `ORG_CHECKER` floor. */
  readonly mfa: boolean;
  /** The product's help key for the label: `hlp.<prefix>.role.<role>`, lower case. */
  readonly helpKey: string;
}

/** A product's declared roles (`defineProductRoles`): frozen, and checked when it is built. */
export interface ProductRoleCatalogue<R extends string = string> {
  readonly prefix: string;
  readonly roles: Readonly<Record<R, ProductRoleEntry>>;
  /** The role names in the order declared. */
  readonly names: readonly R[];
}

const PREFIX_REGEX = /^[A-Z]{2,4}$/;

/**
 * Declare a product's roles (Finbyx PR-FBX-945; R1-D-463). Refuses (`TypeError`) a prefix that is
 * not 2 to 4 capitals or is the platform's, a name that is not `<prefix>_<NAME>` in
 * `PRODUCT_ROLE_REGEX`'s form (at most 128 characters), more than `MAX_CATALOGUE_ROLES` roles, a
 * label outside 2 to 60 characters, a workspace id not in the `NavTree` id form or repeated, a floor
 * other than `ORG_MEMBER`, `ORG_MAKER` or `ORG_CHECKER`, and an `ORG_CHECKER` floor without
 * `mfa: true`, so a mistake fails at boot.
 */
export function defineProductRoles<const T extends Record<string, ProductRoleSpec>>(
  prefix: string,
  roles: T,
): ProductRoleCatalogue<keyof T & string> {
  const fail = (m: string): never => {
    throw new TypeError(`defineProductRoles: ${m}`);
  };
  if (typeof prefix !== "string" || !PREFIX_REGEX.test(prefix))
    fail(`prefix ${JSON.stringify(prefix)} is not 2 to 4 capitals`);
  if ((RESERVED_ROLE_PREFIXES as readonly string[]).includes(prefix))
    fail(`prefix ${prefix} is the platform's`);
  if (roles === null || typeof roles !== "object") fail("roles must be an object");
  const names = Object.keys(roles) as (keyof T & string)[];
  if (names.length === 0) fail("declare at least one role");
  if (names.length > MAX_CATALOGUE_ROLES) fail(`at most ${MAX_CATALOGUE_ROLES} roles`);
  const out: Record<string, ProductRoleEntry> = {};
  for (const name of names) {
    if (!name.startsWith(`${prefix}_`) || !PRODUCT_ROLE_REGEX.test(name) || name.length > 128)
      fail(`${JSON.stringify(name)} is not a ${prefix}_ role name`);
    const r = roles[name] as ProductRoleSpec;
    if (r === null || typeof r !== "object") fail(`${name} has no declaration`);
    if (typeof r.label !== "string" || r.label.trim().length < 2 || r.label.length > 60)
      fail(`${name}: a label has 2 to 60 characters`);
    if (!Array.isArray(r.workspaces) || r.workspaces.length > MAX_ROLE_WORKSPACES)
      fail(`${name}: 0 to ${MAX_ROLE_WORKSPACES} workspaces`);
    for (const w of r.workspaces)
      if (typeof w !== "string" || !WORKSPACE_ID_REGEX.test(w))
        fail(`${name}: workspace ${JSON.stringify(w)} is not a navigation group id`);
    if (new Set(r.workspaces).size !== r.workspaces.length)
      fail(`${name}: a workspace is listed twice`);
    if (!(PRODUCT_ROLE_FLOORS as readonly string[]).includes(r.floor))
      fail(`${name}: floor ${JSON.stringify(r.floor)} is not ${PRODUCT_ROLE_FLOORS.join(", ")}`);
    if (r.mfa !== undefined && typeof r.mfa !== "boolean") fail(`${name}: mfa is a boolean`);
    if (r.floor === "ORG_CHECKER" && r.mfa !== true)
      fail(`${name}: a role on ORG_CHECKER needs mfa: true (IPB-02-02)`);
    out[name] = Object.freeze({
      label: r.label,
      workspaces: Object.freeze([...r.workspaces]),
      floor: r.floor,
      mfa: r.mfa === true,
      helpKey: `hlp.${prefix.toLowerCase()}.role.${name.toLowerCase()}`,
    });
  }
  return Object.freeze({
    prefix,
    roles: Object.freeze(out) as Readonly<Record<keyof T & string, ProductRoleEntry>>,
    names: Object.freeze([...names]),
  });
}

/** Whether `role` is declared in `catalogue`. */
export const isCatalogueRole = (catalogue: ProductRoleCatalogue, role: string): boolean =>
  Object.prototype.hasOwnProperty.call(catalogue.roles, role);

/**
 * Each declared product role in `roles` whose floor is missing from `roles`, with that floor. A
 * floor is met only by the named `ORG_*` role itself: no role implies another (R1-D-468).
 */
export function missingProductRoleFloors(
  roles: readonly string[],
  catalogues: ProductRoleCatalogue | readonly ProductRoleCatalogue[],
): { role: string; floor: ProductRoleFloor }[] {
  const list = (Array.isArray(catalogues) ? catalogues : [catalogues]) as ProductRoleCatalogue[];
  const out: { role: string; floor: ProductRoleFloor }[] = [];
  for (const role of new Set(roles))
    for (const c of list)
      if (isCatalogueRole(c, role)) {
        const floor = c.roles[role]!.floor;
        if (!roles.includes(floor)) out.push({ role, floor });
      }
  return out;
}

/**
 * Refuses (`IPB-UX-011`, 403) roles holding a declared product role without its floor role
 * (R1-D-463 §3.2): a product role never stands in for its `ORG_*` role.
 */
export function assertProductRoleFloors(
  roles: readonly string[],
  catalogues: ProductRoleCatalogue | readonly ProductRoleCatalogue[],
): void {
  const missing = missingProductRoleFloors(roles, catalogues);
  if (missing.length)
    throw new IpbError("IPB-UX-011", {
      detail: `a product role needs its floor role: ${missing
        .map((m) => `${m.role} needs ${m.floor}`)
        .join("; ")}`,
      meta: { missing },
    });
}

/** The catalogue's roles that need MFA. */
export const productRolesNeedingMfa = (catalogue: ProductRoleCatalogue): string[] =>
  catalogue.names.filter((n) => catalogue.roles[n]!.mfa);

/**
 * `floor` (default the platform's) with every `mfa` role of `catalogue` added (R1-D-463 §3.3): the
 * floor a realm applied with the catalogue, and the identity adapter that checks it, both use.
 * Tightens only, as `mfaFloor` does.
 */
export function productRoleMfaFloor(
  catalogue: ProductRoleCatalogue,
  floor: MfaFloor = PLATFORM_MFA_FLOOR,
): MfaFloor {
  return mfaFloor({
    roles: [...floor.roles, ...productRolesNeedingMfa(catalogue)],
    smsExcludedRoles: floor.smsExcludedRoles,
    ...(floor.smsExcludeOps ? { smsExcludeOps: true } : {}),
  });
}

/** Every workspace some role of `catalogue` opens. */
export const catalogueWorkspaces = (catalogue: ProductRoleCatalogue): Set<string> =>
  new Set(catalogue.names.flatMap((n) => catalogue.roles[n]!.workspaces));

/**
 * The workspaces `roles` open under `catalogue`: those of each declared role held whose floor is
 * also held. A product role without its floor opens nothing.
 */
export function workspacesForRoles(
  roles: readonly string[],
  catalogue: ProductRoleCatalogue,
): Set<string> {
  const out = new Set<string>();
  for (const r of roles)
    if (isCatalogueRole(catalogue, r) && roles.includes(catalogue.roles[r]!.floor))
      for (const w of catalogue.roles[r]!.workspaces) out.add(w);
  return out;
}
