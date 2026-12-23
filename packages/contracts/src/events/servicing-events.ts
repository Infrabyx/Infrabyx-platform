// `NOCIssued` (Ecosystem Specification §6.3, domain `servicing`; PR-FBX-916, R1-D-456): the lender
// issued the no-objection certificate of a closed loan. It follows `CollateralReleased` (§6.5) and
// `LoanClosed` in Part 7.3 row 10. The key payload fields are §6.3's in snake case: the NOC's
// SHA-256 (`document_sha256`) and the release actions still pending when it was issued. The NOC is
// referenced, never carried, and no personal data travels (the borrower is the loan). Idempotency
// key `loan_id`: one NOC per loan; a reissue is a new version of the same document, sent with the
// same key. Not a regulated message (§3.6). Unknown fields pass through.
import { z } from "zod";
import { RELEASE_TYPES } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version `NOCIssued` starts at (the envelope's `schemaver`). */
export const SERVICING_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const at = z.iso.datetime({ offset: true });
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** One release still to be done when the NOC is issued: the collateral and the kind of release. */
export const PendingReleaseAction = z
  .object({ collateral_id: ref, release_type: z.enum(RELEASE_TYPES) })
  .loose();

/** Key `loan_id`. Pending release actions are each followed by a `CollateralReleased`. */
export const NOCIssuedData = z
  .object({
    loan_id: ref,
    /** The LSP's own application reference, where the loan came through one (PR-UDF-122). */
    lsp_application_ref: ref.optional(),
    /** The NOC's reference in the producer's document store. */
    noc_ref: ref,
    /** SHA-256 of the issued NOC's bytes. */
    document_sha256: sha256,
    issued_at: at,
    pending_release_actions: z.array(PendingReleaseAction).max(100),
  })
  .loose()
  .superRefine((d, ctx) => {
    const seen = new Set<string>();
    d.pending_release_actions.forEach((a, i) => {
      if (seen.has(a.collateral_id))
        ctx.addIssue({
          code: "custom",
          path: ["pending_release_actions", i, "collateral_id"],
          message: "one pending release per collateral",
        });
      seen.add(a.collateral_id);
    });
    for (const message of riskPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
  });
export type NOCIssuedData = z.infer<typeof NOCIssuedData>;

/** The §6.3 events with a published schema here, by their Specification name. */
export const SERVICING_EVENTS = Object.freeze({
  NOCIssued: domainEventSpec("servicing", "NOCIssued", NOCIssuedData, ["loan_id"]),
});
export type ServicingEventName = keyof typeof SERVICING_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function servicingIdempotencyKey(
  name: ServicingEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(SERVICING_EVENTS[name], data);
}
