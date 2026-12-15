// `ReconciliationBreakRaised` (Ecosystem Specification §6.16, domain `platform`; PR-FBX-921,
// R1-D-456): a detector found a reconciliation or ordering break (§2 data ownership: copies are
// reconciled daily and the owner wins; §3 ordering: a gap not replayed within 15 minutes). Any
// product raises it, to the data's owner, the counterpart and LawDocsComply. The key payload fields
// are §6.16's in snake case: the run, the break type, the records, the amount and the owner.
// `records` is a count; up to 100 record references may travel with it. `amount_paise` is the
// signed difference in integer paise (owner's figure less the copy's), as the other Ecosystem
// schemas carry amounts. References and codes only: no personal data (every string is read).
// Idempotency key (recon_run_id, break_id). Not a regulated message (§3.6). Unknown fields pass
// through.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version `ReconciliationBreakRaised` starts at (the envelope's `schemaver`). */
export const RECONCILIATION_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_.]{1,63}$/, "a code");
/** The domain that owns the data, or the counterpart's (`collateral`, `risk`, `billing`, …). */
const domain = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, "a domain");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();

/** Break types every producer may use; a producer's own types are codes of the same form. */
export const RECONCILIATION_BREAK_TYPES = [
  "MISSING_AT_COPY",
  "MISSING_AT_OWNER",
  "VALUE_MISMATCH",
  "COUNT_MISMATCH",
  "HASH_MISMATCH",
  "SEQUENCE_GAP",
] as const;

/** Key (recon_run_id, break_id). */
export const ReconciliationBreakRaisedData = z
  .object({
    recon_run_id: ref,
    break_id: ref,
    break_type: code,
    /** The data's owner (the winner on conflict, §2). */
    owner: domain,
    counterpart: domain.optional(),
    legal_entity_id: ref.optional(),
    as_of: date.optional(),
    detected_at: at.optional(),
    /** How many records the break covers. */
    records: z.number().int().min(1).max(1e9),
    record_refs: z.array(ref).max(100).optional(),
    /** The signed difference in integer paise, owner's figure less the copy's. */
    amount_paise: z.number().int().min(-1e15).max(1e15).optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.record_refs) {
      if (d.record_refs.length > d.records)
        ctx.addIssue({
          code: "custom",
          path: ["record_refs"],
          message: "more references than records",
        });
      if (new Set(d.record_refs).size !== d.record_refs.length)
        ctx.addIssue({ code: "custom", path: ["record_refs"], message: "a reference twice" });
    }
    if (d.counterpart !== undefined && d.counterpart === d.owner)
      ctx.addIssue({ code: "custom", path: ["counterpart"], message: "the owner's counterpart" });
    for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
  });
export type ReconciliationBreakRaisedData = z.infer<typeof ReconciliationBreakRaisedData>;

export const RECONCILIATION_EVENTS = Object.freeze({
  ReconciliationBreakRaised: domainEventSpec(
    "platform",
    "ReconciliationBreakRaised",
    ReconciliationBreakRaisedData,
    ["recon_run_id", "break_id"],
  ),
});

/** The idempotency key `recon_run_id=…|break_id=…`. */
export const reconciliationIdempotencyKey = (data: Readonly<Record<string, unknown>>): string =>
  domainIdempotencyKey(RECONCILIATION_EVENTS.ReconciliationBreakRaised, data);
