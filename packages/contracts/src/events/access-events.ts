// The three external-access events of Ecosystem Specification §6.21 (PR-UDF-164; R1-D-688), in the
// `audit` domain: a regulated entity's grant to an auditor or a supervisor is ready, is used and
// ends (§4.7). `ExternalAccessGranted` and `ExternalAccessRevoked` are regulated messages (§3.6);
// `ExternalAccessUsed` is not. The code tables are §4.7's.
//
// The shapes are strict, and a person appears as a reference only: the names and the e-mail domain
// of the grantee stay in the regulated entity's register. The scope is a list of codes and
// references, not a sentence, because a sentence can carry a name.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version these types start at (the envelope's `schemaver`). */
export const ACCESS_SCHEMA_VERSION = "1.0.0";

/** §4.7 `grantee_type`, in its order. */
export const EXTERNAL_GRANTEE_TYPES = [
  "RBI_SUPERVISOR",
  "RBI_INSPECTION_TEAM",
  "NHB",
  "NABARD",
  "IFSCA",
  "REGISTRAR_INSPECTOR",
  "RE_STATUTORY_AUDITOR",
  "RE_INTERNAL_AUDITOR",
  "RE_CONCURRENT_AUDITOR",
  "RE_IS_AUDITOR",
  "RE_SECRETARIAL_AUDITOR",
  "RE_TAX_AUDITOR",
  "POOLED_AUDIT_FIRM",
  "COOP_AUDITOR",
  "CO_LENDER_OR_INVESTOR_AUDITOR",
  "PROVIDER_ASSURANCE",
] as const;
/** §4.7 `basis_code`, in its order. */
export const EXTERNAL_ACCESS_BASES = [
  "RBI_S45N",
  "RBI_S45NAA",
  "OUT_34_VII",
  "OUT_34_VIII",
  "OUT_34_IX",
  "OUT_74_II",
  "OUT_74_XII",
  "OUT_81",
  "OUT_77_POOLED",
  "CYB_46",
  "CYB_57",
  "CA13_S143_1",
  "CA13_S204",
  "IAF_40",
  "BR_S35",
  "NHB_ACT",
  "NABARD",
  "IFSCA",
  "STATE_COOP_ACT",
  "MSCS",
  "CONTRACT",
] as const;
export const EXTERNAL_PII_LEVELS = ["MASKED", "UNMASK_ON_REQUEST", "FULL"] as const;
export const EXTERNAL_EXPORT_LEVELS = ["NONE", "AGGREGATE", "CAPPED_RECORDS", "FULL"] as const;
export const EXTERNAL_QUERY_LEVELS = ["DASHBOARDS", "REPORT_CATALOGUE", "ADHOC_READONLY"] as const;
/** §6.21's reasons of `ExternalAccessRevoked`. */
export const EXTERNAL_REVOCATION_REASONS = ["EXPIRY", "RE_REVOCATION", "SECURITY_EVENT"] as const;
/** §4.7: a grant lasts at most 90 days and is renewed by a fresh approval. */
export const EXTERNAL_GRANT_MAX_DAYS = 90;

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
/** A dataset or a product as its producer names it: `kfs_events`, `UD`. */
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{1,63}$/, "a code, never a sentence");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const count = z.number().int().min(0).max(1e12);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const once = <T extends z.ZodType<string>>(item: T, min: number, max: number) =>
  z
    .array(item)
    .min(min)
    .max(max)
    .refine((v) => new Set(v).size === v.length, "one of them twice");

const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
};

const ScopeSummary = z
  .object({
    datasets: once(name, 1, 200),
    products: once(name, 1, 20).optional(),
    legal_entity_ids: once(ref, 1, 200).optional(),
    /** The records' period, both days included. */
    period_from: date.optional(),
    period_to: date.optional(),
  })
  .strict()
  .refine(
    (s) => s.period_from === undefined || s.period_to === undefined || s.period_from <= s.period_to,
    "the period ends before it starts",
  );

/**
 * A regulated message: a grant is provisioned or extended. Idempotency key (grant_id,
 * grant_version). `user_refs` are pseudonymous references of the named persons, never a name or an
 * e-mail address.
 */
export const ExternalAccessGrantedData = z
  .object({
    grant_id: ref,
    /** 1 for the first message of a grant, one higher for each extension (PR-087; #377). */
    grant_version: z.number().int().min(1).max(1e6),
    grantee_type: z.enum(EXTERNAL_GRANTEE_TYPES),
    basis_code: z.enum(EXTERNAL_ACCESS_BASES),
    scope_summary: ScopeSummary,
    pii_level: z.enum(EXTERNAL_PII_LEVELS),
    export_level: z.enum(EXTERNAL_EXPORT_LEVELS),
    query_level: z.enum(EXTERNAL_QUERY_LEVELS),
    /** Where the producer sends it, the grant is checked against §4.7's 90 days. */
    valid_from: at.optional(),
    valid_to: at,
    user_refs: once(ref, 1, 500),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.valid_from !== undefined) {
      const ms = Date.parse(d.valid_to) - Date.parse(d.valid_from);
      if (ms <= 0)
        ctx.addIssue({ code: "custom", path: ["valid_to"], message: "ends before it starts" });
      if (ms > EXTERNAL_GRANT_MAX_DAYS * 86_400_000)
        ctx.addIssue({
          code: "custom",
          path: ["valid_to"],
          message: `more than ${EXTERNAL_GRANT_MAX_DAYS} days (§4.7)`,
        });
    }
    noPersonalData(d, ctx);
  });
export type ExternalAccessGrantedData = z.infer<typeof ExternalAccessGrantedData>;

/**
 * What was done under a grant on one day (IST). Idempotency key (grant_id, date, session_id).
 * Without `session_id` it is the total of the day; with it, one session's part of that total. A
 * consumer never adds the two together.
 */
export const ExternalAccessUsedData = z
  .object({
    grant_id: ref,
    date,
    session_id: ref.optional(),
    views: count,
    queries: count,
    rows_viewed: count,
    exports: z
      .object({
        count: z.number().int().min(0).max(2000),
        bytes: count,
        /** One for each export, in the order of the exports. */
        sha256: z.array(sha256).max(2000),
      })
      .strict()
      .refine((e) => e.sha256.length === e.count, "one hash for each export")
      .refine((e) => e.count > 0 || e.bytes === 0, "bytes without an export"),
    unmask_events: count,
    alerts: count,
  })
  .strict()
  // The hashes are not text: a run of digits in one is no person's number.
  .superRefine(({ exports: _e, ...rest }, ctx) => noPersonalData(rest, ctx));
export type ExternalAccessUsedData = z.infer<typeof ExternalAccessUsedData>;

/**
 * A regulated message: a grant has ended. Idempotency key (grant_id). `sessions_terminated_at` is
 * the time from which no session of the grant is open, also when none was open.
 */
export const ExternalAccessRevokedData = z
  .object({
    grant_id: ref,
    reason: z.enum(EXTERNAL_REVOCATION_REASONS),
    sessions_terminated_at: at,
  })
  .strict()
  .superRefine(noPersonalData);
export type ExternalAccessRevokedData = z.infer<typeof ExternalAccessRevokedData>;

/** The §6.21 external-access events, by their Specification name. */
export const ACCESS_EVENTS = Object.freeze({
  ExternalAccessGranted: domainEventSpec(
    "audit",
    "ExternalAccessGranted",
    ExternalAccessGrantedData,
    ["grant_id", "grant_version"],
  ),
  ExternalAccessUsed: domainEventSpec(
    "audit",
    "ExternalAccessUsed",
    ExternalAccessUsedData,
    ["grant_id", "date"],
    ["session_id"],
  ),
  ExternalAccessRevoked: domainEventSpec(
    "audit",
    "ExternalAccessRevoked",
    ExternalAccessRevokedData,
    ["grant_id"],
  ),
} satisfies Record<string, DomainEventSpec>);
export type AccessEventName = keyof typeof ACCESS_EVENTS;

/** The key of one event, e.g. `grant_id=…|date=2026-12-28|session_id=…`. */
export function accessIdempotencyKey(
  eventName: AccessEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(ACCESS_EVENTS[eventName], data);
}
