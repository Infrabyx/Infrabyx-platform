// The portability and storage domain of Ecosystem Specification §6.26 (PR-FBX-905; R1-D-414): the
// three events that had no schema, `StorageTargetConnected`, `BackupCompleted` and `RestoreTested`,
// beside `ExportRequested` and `ExportCompleted` (`pl3-events.ts`), which `PORTABILITY_EVENTS`
// lists with them. Payloads describe jobs, targets and archives, never their content (§6.26).
// `ExportCompleted` is the only regulated message of the five (§3.6). Unknown fields pass through,
// as for the other Ecosystem schemas.
import { z } from "zod";
import { SpecFieldClass } from "../data-class.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { ExportCompletedData, ExportRequestedData } from "./pl3-events.js";

/** The schema version the three new types start at (the envelope's `schemaver`). */
export const PORTABILITY_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const bytes = z.number().int().min(0).max(1e15);

/**
 * Idempotency key (target_id, version). Published once `verifyResidency()` and `testWrite()` pass
 * (§12.2). `provider` and `key_mode` are codes from the producer's connector list (owner question
 * #260); `region` is the provider's own region name. Wellness data never appears in any archive
 * (§6.26), so a target never allows the `WELLNESS` class.
 */
export const StorageTargetConnectedData = z
  .object({
    target_id: ref,
    version: z.number().int().min(1).max(1e9),
    provider: code,
    region: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/, "the provider's region name"),
    data_classes_allowed: z.array(SpecFieldClass).min(1).max(10),
    key_mode: code,
    write_once: z.boolean(),
    connector_certification_version: z.string().min(1).max(64),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.data_classes_allowed.includes("WELLNESS"))
      ctx.addIssue({
        code: "custom",
        path: ["data_classes_allowed"],
        message: "wellness data never appears in any archive (§6.26)",
      });
    if (new Set(d.data_classes_allowed).size !== d.data_classes_allowed.length)
      ctx.addIssue({ code: "custom", path: ["data_classes_allowed"], message: "a class twice" });
  });
export type StorageTargetConnectedData = z.infer<typeof StorageTargetConnectedData>;

/** §6.26's backup types, in its order (`PLATFORM` is a platform's own backup evidence). */
export const BACKUP_TYPES = [
  "DAILY_INCREMENTAL",
  "WEEKLY",
  "MONTHLY_FULL",
  "FY_FULL",
  "PLATFORM",
] as const;

/** Idempotency key (target_id, archive_id): a customer-held backup delivered and verified. */
export const BackupCompletedData = z
  .object({
    archive_id: ref,
    type: z.enum(BACKUP_TYPES),
    bytes,
    manifest_hash: sha256,
    target_id: ref,
  })
  .loose();
export type BackupCompletedData = z.infer<typeof BackupCompletedData>;

/** §6.26's restore test types, in its order. */
export const RESTORE_TEST_TYPES = ["INTEGRITY", "READABILITY", "REHYDRATION", "DR_DRILL"] as const;
/** The result of a restore test ([ASSUMED – owner review] #260; §6.26 names the field only). */
export const RESTORE_TEST_RESULTS = ["PASS", "FAIL"] as const;

/**
 * Idempotency key `test_id`. A pass has no discrepancies. The approver travels as a role code,
 * never a name.
 */
export const RestoreTestedData = z
  .object({
    test_id: ref,
    type: z.enum(RESTORE_TEST_TYPES),
    archive_id: ref,
    result: z.enum(RESTORE_TEST_RESULTS),
    discrepancy_count: z.number().int().min(0).max(1e12),
    approver_role: code,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.result === "PASS" && d.discrepancy_count > 0)
      ctx.addIssue({ code: "custom", path: ["result"], message: "PASS with discrepancies" });
  });
export type RestoreTestedData = z.infer<typeof RestoreTestedData>;

/** Every §6.26 event, by its Specification name, in its order. */
export const PORTABILITY_EVENTS = Object.freeze({
  ExportRequested: domainEventSpec("portability", "ExportRequested", ExportRequestedData, [
    "job_id",
  ]),
  ExportCompleted: domainEventSpec("portability", "ExportCompleted", ExportCompletedData, [
    "archive_id",
  ]),
  StorageTargetConnected: domainEventSpec(
    "portability",
    "StorageTargetConnected",
    StorageTargetConnectedData,
    ["target_id", "version"],
  ),
  BackupCompleted: domainEventSpec("portability", "BackupCompleted", BackupCompletedData, [
    "target_id",
    "archive_id",
  ]),
  RestoreTested: domainEventSpec("portability", "RestoreTested", RestoreTestedData, ["test_id"]),
} satisfies Record<string, DomainEventSpec>);
export type PortabilityEventName = keyof typeof PORTABILITY_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function portabilityIdempotencyKey(
  name: PortabilityEventName,
  data: Record<string, unknown>,
): string {
  return domainIdempotencyKey(PORTABILITY_EVENTS[name], data);
}
