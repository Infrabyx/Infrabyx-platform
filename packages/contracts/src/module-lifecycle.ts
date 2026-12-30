// Attachable modules: the registry entry, the lifecycle and the entitlement (Ecosystem Spec §11.1;
// Finbyx PR-FBX-43; OWNER-QUESTIONS #123; R1-D-107). Pure: no I/O.
//   * The lifecycle is the Specification's: AVAILABLE → LICENSED → INSTALLED → CONFIGURED
//     (maker-checker) → CERTIFIED → ENABLED → READ_ONLY → DETACHED. AVAILABLE and LICENSED are
//     derived (no stored row: the entitlement decides); the rest are stored by the product.
//     `ModuleAttached` is emitted on ENABLED and `ModuleDetached` on entering READ_ONLY.
//   * An entitlement is the licence of a SKU for a tenant, with its dates, set only by Infrabyx
//     (two different platform people; `@infrabyx/tenancy` `TenantEntitlements`). A lapsed or revoked
//     licence refuses writes and keeps every record readable until the product's detach workflow.
import { z } from "zod";

export const MODULE_STATES = [
  "AVAILABLE",
  "LICENSED",
  "INSTALLED",
  "CONFIGURED",
  "CERTIFIED",
  "ENABLED",
  "READ_ONLY",
  "DETACHED",
] as const;
export type ModuleState = (typeof MODULE_STATES)[number];
/** The states a product stores; AVAILABLE and LICENSED come from the entitlement. */
export type StoredModuleState = Exclude<ModuleState, "AVAILABLE" | "LICENSED">;
/** Read-only states: reads and exports only. */
export const READ_ONLY_MODULE_STATES: readonly StoredModuleState[] = ["READ_ONLY", "DETACHED"];

/** The edges a stored module moves along (a product's trigger should hold the same list). */
export const MODULE_EDGES: readonly (readonly [StoredModuleState, StoredModuleState])[] = [
  ["INSTALLED", "CONFIGURED"],
  ["CONFIGURED", "CERTIFIED"],
  ["CERTIFIED", "ENABLED"],
  // A configuration change sends a configured or certified module back to CONFIGURED.
  ["CONFIGURED", "CONFIGURED"],
  ["CERTIFIED", "CONFIGURED"],
  // Detach: writes stop (READ_ONLY), the export pack is produced, then DETACHED; re-attach configures again.
  ["ENABLED", "READ_ONLY"],
  ["READ_ONLY", "DETACHED"],
  ["READ_ONLY", "CONFIGURED"],
  ["DETACHED", "CONFIGURED"],
];
export const canMoveModule = (from: StoredModuleState, to: StoredModuleState): boolean =>
  MODULE_EDGES.some(([a, b]) => a === from && b === to);

/** What a module guard refuses with (403). */
export const MODULE_GUARD_CODES = [
  "not_entitled",
  "not_enabled",
  "dependency_missing",
  "read_only",
] as const;
export type ModuleGuardCode = (typeof MODULE_GUARD_CODES)[number];

/** A licence SKU, e.g. `RECOVERY_CORE`. */
export const LicenceSku = z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/, "an upper-case SKU");

/** A capability key, `mod.<module>.<capability>`; a hyphen may join two words (PR-UDF-1003). */
export const CapabilityKey = z
  .string()
  .regex(/^mod\.[a-z0-9_]+(?:[.-][a-z0-9_]+)*$/, "a capability key, mod.<module>.<capability>");

const moduleId = z.string().regex(/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/);
const eventNames = z.array(z.string().regex(/^[A-Z][A-Za-z0-9]+$/));
const apiPaths = z.array(z.string().regex(/^\/[a-z0-9/{}_-]+$/));
const permissionKeys = z.array(z.string().regex(/^[a-z][a-z0-9_]*\.[a-z_]+\.[a-z_]+$/));
const uiSlots = z.array(z.string().regex(/^[a-z][a-z0-9_.]+$/));
/** What a manifest lists and a part of it names for itself. */
const PART_LISTS = [
  "capabilities",
  "eventsProduced",
  "eventsConsumed",
  "apis",
  "permissions",
  "uiSlots",
] as const;

/** One part of a module that a tenant may attach alone, with its own licence (PR-UDF-1003). */
export const ModulePart = z
  .object({
    /** Joined to the module's id: `recovery.udofin` with the part `notices` is `recovery.udofin_notices`. */
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    licenceSku: LicenceSku,
    /** Other parts of this module that must be attached first. */
    requires: z.array(z.string()).max(20).default([]),
    capabilities: z.array(CapabilityKey).min(1),
    eventsProduced: eventNames,
    eventsConsumed: eventNames,
    apis: apiPaths,
    permissions: permissionKeys,
    uiSlots,
  })
  .strict();
export type ModulePart = z.infer<typeof ModulePart>;

/** The registry entry of an attachable module (`module.yaml`, Spec §11.1), in camel case. */
export const AttachableModule = z
  .object({
    /** `namespace.module`, e.g. `recovery.r1`. */
    id: moduleId,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    product: z.enum(["FINBYX", "UDOFIN", "EQUATOR", "LAWDOCSCOMPLY", "LAWDOCS", "OPERATIONS_HUB"]),
    /** Other attachable modules (their ids) and the product's core modules it needs live. */
    requires: z
      .object({
        modules: z.array(moduleId).max(20),
        core: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).max(20),
      })
      .strict(),
    capabilities: z.array(CapabilityKey).min(1),
    eventsProduced: eventNames,
    eventsConsumed: eventNames,
    apis: apiPaths,
    permissions: permissionKeys,
    dataCategories: z.array(z.string().regex(/^[A-Z][A-Z_]+$/)).min(1),
    regulatoryRefs: z.array(z.string().min(3).max(200)),
    /** The retention class its records follow (detaching never deletes regulated records). */
    retentionClass: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/),
    licenceSku: LicenceSku,
    uiSlots,
    migrations: z.array(z.string().regex(/^\d{4}_[a-z0-9_]+\.sql$/)).default([]),
    /** Parts that a tenant attaches one by one (`attachableParts`); absent: the module is one piece. */
    parts: z.array(ModulePart).min(1).max(50).optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["parts"], message });
    const ids = new Map((m.parts ?? []).map((p) => [p.id, p]));
    if (ids.size !== (m.parts?.length ?? 0)) bad("a part is there twice");
    const taken = new Set<string>();
    const skus = new Set<string>();
    for (const p of ids.values()) {
      for (const list of PART_LISTS)
        for (const x of p[list])
          if (!(m[list] as string[]).includes(x)) bad(`${p.id}: the module has no ${x} in ${list}`);
      for (const c of p.capabilities) {
        if (taken.has(c)) bad(`${c} is in two parts`);
        taken.add(c);
      }
      if (skus.has(p.licenceSku)) bad(`two parts have the licence ${p.licenceSku}`);
      skus.add(p.licenceSku);
      // Following `requires` from a part must never come back to it.
      const seen = new Set<string>();
      const todo = [...p.requires];
      for (let r = todo.pop(); r !== undefined; r = todo.pop()) {
        if (r === p.id) bad(`${p.id} needs itself`);
        if (!ids.has(r)) bad(`${p.id} needs ${r}, which is no part`);
        if (!seen.has(r)) todo.push(...(ids.get(r)?.requires ?? []));
        seen.add(r);
      }
    }
    if (m.capabilities.some((c) => !taken.has(c)) && skus.has(m.licenceSku))
      bad(`a part has the licence of the module, ${m.licenceSku}`);
  });
export type AttachableModule = z.infer<typeof AttachableModule>;

/**
 * What a tenant can attach, each as a manifest of its own with its own id, licence and state: every
 * part, and first the rest of the module when some capability is in no part. A part gets an id of its
 * own because `ModuleAttached` counts once for each module id and version. A manifest without parts
 * is its own only entry. The records and migrations are the module's: every entry names them.
 */
export function attachableParts(module: AttachableModule): AttachableModule[] {
  const { parts, ...whole } = AttachableModule.parse(module);
  if (!parts) return [whole];
  const inParts = (list: (typeof PART_LISTS)[number]) =>
    new Set<string>(parts.flatMap((p) => p[list]));
  const lists = <T>(of: (list: (typeof PART_LISTS)[number]) => T) =>
    Object.fromEntries(PART_LISTS.map((l) => [l, of(l)])) as Record<(typeof PART_LISTS)[number], T>;
  const rest = {
    ...whole,
    ...lists((l) => (whole[l] as string[]).filter((x) => !inParts(l).has(x))),
  };
  const partId = (id: string) => `${whole.id}_${id}`;
  return [
    ...(rest.capabilities.length > 0 ? [rest] : []),
    ...parts.map((p) => ({
      ...whole,
      ...lists((l) => [...p[l]]),
      id: partId(p.id),
      licenceSku: p.licenceSku,
      requires: {
        core: whole.requires.core,
        modules: [...whole.requires.modules, ...p.requires.map(partId)],
      },
    })),
  ];
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "an ISO date");

/** A licence change raised by a platform person (#123): a grant with its dates, or a revocation. */
export const EntitlementChangeInput = z
  .object({
    sku: LicenceSku,
    kind: z.enum(["GRANT", "REVOKE"]),
    validFrom: isoDate,
    validUntil: isoDate.nullable().optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict()
  .refine((e) => e.kind === "GRANT" || e.validUntil == null, {
    message: "a revocation has no end date",
    path: ["validUntil"],
  })
  .refine((e) => e.validUntil == null || e.validUntil >= e.validFrom, {
    message: "validUntil is on or after validFrom",
    path: ["validUntil"],
  });
export type EntitlementChangeInput = z.infer<typeof EntitlementChangeInput>;

export interface EntitlementVersion {
  id: string;
  sku: string;
  version: number;
  kind: "GRANT" | "REVOKE";
  validFrom: string;
  validUntil: string | null;
  reason: string;
  requestedBy: string;
  approvedBy: string;
  approvalId: string;
  recordedAt: string;
  /**
   * A REVOKE that counts from `validFrom`, and not at once (PR-UDF-177). False or absent: one that was
   * recorded before, or a GRANT.
   */
  fromItsDay?: boolean;
}

/**
 * The version of a SKU that decides on a day, from all of them with the newest first: the latest, but
 * not a REVOKE whose day has not come (PR-UDF-177). Give it to `entitlementStatusOn`.
 */
export function entitlementInForceOn<
  V extends Pick<EntitlementVersion, "kind" | "validFrom" | "fromItsDay">,
>(newestFirst: readonly V[], day: string): V | null {
  return (
    newestFirst.find((v) => !(v.kind === "REVOKE" && v.fromItsDay && day < v.validFrom)) ?? null
  );
}

/**
 * The status of a SKU on a day from the version that decides (`entitlementInForceOn`): ACTIVE (a grant covering the day),
 * NOT_YET (a grant starting later), LAPSED (a grant that ended), REVOKED, or NONE.
 */
export type EntitlementStatus = "ACTIVE" | "NOT_YET" | "LAPSED" | "REVOKED" | "NONE";
export function entitlementStatusOn(
  latest: Pick<EntitlementVersion, "kind" | "validFrom" | "validUntil"> | null,
  day: string,
): EntitlementStatus {
  if (!latest) return "NONE";
  if (latest.kind === "REVOKE") return "REVOKED";
  if (day < latest.validFrom) return "NOT_YET";
  if (latest.validUntil !== null && day > latest.validUntil) return "LAPSED";
  return "ACTIVE";
}

/** What the tenant is told of, and sees on its admin page (#123). */
export const ENTITLEMENT_NOTICE_KINDS = ["GRANT", "REVOKE", "LAPSE"] as const;
export type EntitlementNoticeKind = (typeof ENTITLEMENT_NOTICE_KINDS)[number];
