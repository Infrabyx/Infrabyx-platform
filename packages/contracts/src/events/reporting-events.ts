// The return lifecycle events of Ecosystem Specification §6.18 (domain `reporting`; Finbyx
// PR-FBX-112 (2); R1-D-649): `ReturnDue`, `ReturnGenerated`, `ReturnValidated` and `ReturnRevised`.
// `ReturnStatusUpdated` (§6.15, `grc-events.ts`) still goes out on every transition. The fields are
// §6.18's key payload fields in snake case. A return's values, its package and any borrower's data
// never travel: only codes, dates, counts and hashes. Unknown fields pass through.
// `ReturnApproved` and `ReturnFiled` are regulated messages and are not described here.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey } from "./domain-events.js";
import { RETURN_PERIOD } from "./grc-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version these events start at (the envelope's `schemaver`). */
export const REPORTING_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const version = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const count = z.number().int().min(0).max(1e9);
const runNo = z.number().int().min(1).max(10_000);

const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
};

/** §6.18's alert stages. A tenant may add stages of its own, so `alert_stage` is a code. */
export const RETURN_ALERT_STAGES = ["T-7", "T-3", "T-1", "BREACH"] as const;

/** Key (instance_id, alert_stage): one event at each stage of a due return. */
export const ReturnDueData = z
  .object({
    instance_id: ref,
    /** The regulator the return goes to, such as `RBI`, `NHB` or `REGISTRAR`. */
    regulator: code,
    /** The portal it is filed on, such as `CIMS`; never a portal user or a credential. */
    portal: code,
    return_code: z.string().regex(/^[A-Z0-9][A-Z0-9_.-]{1,63}$/),
    legal_entity_id: ref,
    period: z.string().regex(RETURN_PERIOD, "a reporting period (see RETURN_PERIOD)"),
    due_at: z.iso.datetime({ offset: true }),
    /** One of `RETURN_ALERT_STAGES`, or the tenant's own, such as `ESC_CCO` or `T-14`. */
    alert_stage: z.string().regex(/^[A-Z][A-Z0-9_-]{1,31}$/),
    /** The rule behind the due date, such as `SR para 21 item 4`. */
    basis_citation: z.string().trim().min(3).max(300),
  })
  .loose()
  .superRefine(noPersonalData);
export type ReturnDueData = z.infer<typeof ReturnDueData>;

/** Key (instance_id, run_no): the template was filled from a frozen snapshot. */
export const ReturnGeneratedData = z
  .object({
    instance_id: ref,
    run_no: runNo,
    template_version: version,
    template_hash: sha256,
    cell_map_version: version,
    snapshot_hash: sha256,
    file_hash: sha256,
  })
  .loose()
  .superRefine(noPersonalData);
export type ReturnGeneratedData = z.infer<typeof ReturnGeneratedData>;

/** Key (instance_id, run_no): validation and the trial-balance reconciliation passed. */
export const ReturnValidatedData = z
  .object({
    instance_id: ref,
    run_no: runNo,
    rule_pack_version: version,
    warnings_accepted_count: count,
    reconciliation_hash: sha256,
    explained_variance_count: count,
  })
  .loose()
  .superRefine(noPersonalData);
export type ReturnValidatedData = z.infer<typeof ReturnValidatedData>;

/** §6.18: why a return was filed again. */
export const RETURN_REVISION_REASONS = [
  "RBI_QUERY",
  "INTERNAL_ERROR",
  "AUDIT_ADJUSTMENT",
  "LATE_POSTING",
  "FORMAT_CHANGE",
] as const;

/** Key (instance_id, run_no): the revised run was acknowledged. `run_no` is the new run's. */
export const ReturnRevisedData = z
  .object({
    instance_id: ref,
    run_no: runNo,
    prior_run_no: runNo,
    reason: z.enum(RETURN_REVISION_REASONS),
    /** What led to the revision, by reference: the query, the journal or the audit. */
    trigger_ref: z.string().regex(/^[A-Za-z0-9_.:/-]{3,128}$/, "a reference, never a name"),
    /** SHA-256 of the cell-by-cell difference; the difference itself never travels. */
    diff_hash: sha256,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.prior_run_no >= d.run_no)
      ctx.addIssue({
        code: "custom",
        path: ["prior_run_no"],
        message: "the prior run is before this one",
      });
    noPersonalData(d, ctx);
  });
export type ReturnRevisedData = z.infer<typeof ReturnRevisedData>;

const spec = domainEventSpec.bind(null, "reporting");
/** The §6.18 events with a schema here, by their Specification name. */
export const REPORTING_EVENTS = Object.freeze({
  ReturnDue: spec("ReturnDue", ReturnDueData, ["instance_id", "alert_stage"]),
  ReturnGenerated: spec("ReturnGenerated", ReturnGeneratedData, ["instance_id", "run_no"]),
  ReturnValidated: spec("ReturnValidated", ReturnValidatedData, ["instance_id", "run_no"]),
  ReturnRevised: spec("ReturnRevised", ReturnRevisedData, ["instance_id", "run_no"]),
});
export type ReportingEventName = keyof typeof REPORTING_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function reportingIdempotencyKey(
  name: ReportingEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(REPORTING_EVENTS[name], data);
}
