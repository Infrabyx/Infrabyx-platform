// The grievance domain of Ecosystem Specification §6.12 (PR-FBX-902; R1-D-414): `GrievanceRaised`,
// `GrievanceUpdated`, `GrievanceEscalated` and the N11 events `OmbudsmanReferralRecorded`,
// `GrievanceReopened` and `GrievanceRated`, with §6.12's key payload fields (snake case) and
// idempotency keys. None is a regulated message (§3.6). Unknown fields pass through, as for the
// other Ecosystem schemas.
//
// These events travel between the borrower's product and the grievance host and carry the
// complaint itself (its description, the borrower's reason or rating text), so unlike the `risk`
// and `grc` payloads they are not refused for personal data: the host treats them as the
// complaint record it is. Where §6.12 gives a closed list (forum, stage, rating 1 to 5) it is
// enforced; where it names a field without its values (channel, category, status, level) the
// value is a code from the host's published list (R1-D-414, owner question #260).
import { z } from "zod";
import { indiaDate } from "../ports/pledge-dep.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const GRIEVANCE_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const seq = z.number().int().min(1).max(1e9);
const text = (max: number) => z.string().trim().min(1).max(max);

/** An attachment by reference and SHA-256, never its bytes. */
export const GrievanceAttachment = z
  .object({
    document_id: ref.optional(),
    uri: z
      .string()
      .max(2048)
      .regex(/^(https:\/\/|storage:)/, "an https URI or a storage: key"),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    media_type: z
      .string()
      .regex(/^[a-z]+\/[a-z0-9.+-]+$/)
      .optional(),
  })
  .strict();

/** Idempotency key `grievance_id`. Acknowledged the same day (§6.12). */
export const GrievanceRaisedData = z
  .object({
    grievance_id: ref,
    channel: code,
    category: code,
    description: text(8000),
    attachments: z.array(GrievanceAttachment).max(20),
    raised_at: at.optional(),
  })
  .loose();
export type GrievanceRaisedData = z.infer<typeof GrievanceRaisedData>;

/** Why no Internal Ombudsman reviewed an answer. `NOT_REQUIRED`: the lender has none at all. */
export const NO_INTERNAL_OMBUDSMAN = ["STAFF", "COURT", "CREDIT_BUREAU", "NOT_REQUIRED"] as const;

const REVIEW = ["reviewed_by_role", "reviewed_at", "internal_ombudsman"] as const;

/**
 * Idempotency key (grievance_id, seq): one update per status or response. The three fields of a
 * review at the lender (v1.8, PR-104) come all or none; without them nothing is known about a review.
 */
export const GrievanceUpdatedData = z
  .object({
    grievance_id: ref,
    seq,
    status: code,
    response: text(8000).optional(),
    /** The lender's code for the role that read the answer, never a name. */
    reviewed_by_role: code.optional(),
    reviewed_at: at.optional(),
    internal_ombudsman: z
      .union([
        z.object({ reviewed_on: z.iso.date() }).strict(),
        z.object({ not_applicable: z.enum(NO_INTERNAL_OMBUDSMAN) }).strict(),
      ])
      .optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    const missing = REVIEW.filter((k) => d[k] === undefined);
    if (missing.length > 0 && missing.length < REVIEW.length)
      for (const k of missing)
        ctx.addIssue({ code: "custom", path: [k], message: "a review has all three fields" });
  });
export type GrievanceUpdatedData = z.infer<typeof GrievanceUpdatedData>;

/**
 * Why a review cannot be true beside the envelope's `time`, or null (§6.12): nobody reviewed the
 * answer after it was sent. A message without a review has no problem.
 */
export function grievanceReviewProblem(d: GrievanceUpdatedData, time: string): string | null {
  if (d.reviewed_at !== undefined && Date.parse(d.reviewed_at) > Date.parse(time))
    return "reviewed_at is after the message";
  const io = d.internal_ombudsman;
  return io && "reviewed_on" in io && io.reviewed_on > indiaDate(new Date(time))
    ? "reviewed_on is after the day of the message"
    : null;
}

/**
 * Idempotency key (grievance_id, level). `adr_suggested` is a suggestion only: only the RE refers
 * a grievance to ADR (§6.12).
 */
export const GrievanceEscalatedData = z
  .object({
    grievance_id: ref,
    level: code,
    reason: text(2000),
    adr_suggested: z.boolean(),
  })
  .loose();
export type GrievanceEscalatedData = z.infer<typeof GrievanceEscalatedData>;

/** §6.12's forums, in its order. */
export const OMBUDSMAN_FORUMS = [
  "RBIOS_2026",
  "COOP_OMBUDSMAN",
  "REGISTRAR",
  "CONSUMER_COMMISSION",
  "OTHER",
] as const;
/** §6.12's stages, in its order: the borrower declares the filing; the RE reports later stages. */
export const OMBUDSMAN_STAGES = [
  "FILED",
  "FACILITATION",
  "CONCILIATION",
  "ADVISORY",
  "AWARD",
  "CLOSED",
] as const;

/**
 * Idempotency key (grievance_id, forum, external_ref, stage). The borrower files with the forum,
 * never a product; the record says that a filing was declared or a stage reported.
 */
export const OmbudsmanReferralRecordedData = z
  .object({
    grievance_id: ref,
    forum: z.enum(OMBUDSMAN_FORUMS),
    external_ref: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[\x21-\x7e]+( [\x21-\x7e]+)*$/, "printable, single spaces"),
    declared_at: at,
    stage: z.enum(OMBUDSMAN_STAGES),
  })
  .loose();
export type OmbudsmanReferralRecordedData = z.infer<typeof OmbudsmanReferralRecordedData>;

/** Idempotency key (grievance_id, reopen_seq). The RE treats a reopening as a fresh receipt. */
export const GrievanceReopenedData = z
  .object({
    grievance_id: ref,
    reopen_seq: seq,
    reason: text(2000),
    reopened_at: at,
  })
  .loose();
export type GrievanceReopenedData = z.infer<typeof GrievanceReopenedData>;

/**
 * Idempotency key (grievance_id, rating_seq). Never shown to the handling agent before closure; a
 * low rating offers escalation, never a retention offer (§6.12; the host's rules, not the schema's).
 */
export const GrievanceRatedData = z
  .object({
    grievance_id: ref,
    rating_seq: seq,
    rating: z.number().int().min(1).max(5),
    text: text(2000).optional(),
  })
  .loose();
export type GrievanceRatedData = z.infer<typeof GrievanceRatedData>;

/** Every §6.12 event, by its Specification name, in its order. */
export const GRIEVANCE_EVENTS = Object.freeze({
  GrievanceRaised: domainEventSpec("grievance", "GrievanceRaised", GrievanceRaisedData, [
    "grievance_id",
  ]),
  GrievanceUpdated: domainEventSpec("grievance", "GrievanceUpdated", GrievanceUpdatedData, [
    "grievance_id",
    "seq",
  ]),
  GrievanceEscalated: domainEventSpec("grievance", "GrievanceEscalated", GrievanceEscalatedData, [
    "grievance_id",
    "level",
  ]),
  OmbudsmanReferralRecorded: domainEventSpec(
    "grievance",
    "OmbudsmanReferralRecorded",
    OmbudsmanReferralRecordedData,
    ["grievance_id", "forum", "external_ref", "stage"],
  ),
  GrievanceReopened: domainEventSpec("grievance", "GrievanceReopened", GrievanceReopenedData, [
    "grievance_id",
    "reopen_seq",
  ]),
  GrievanceRated: domainEventSpec("grievance", "GrievanceRated", GrievanceRatedData, [
    "grievance_id",
    "rating_seq",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type GrievanceEventName = keyof typeof GRIEVANCE_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function grievanceIdempotencyKey(
  name: GrievanceEventName,
  data: Record<string, unknown>,
): string {
  return domainIdempotencyKey(GRIEVANCE_EVENTS[name], data);
}

// ---- The published code list (Udofin PR-UDF-145; R1-D-602) ----------------------------------------
//
// §6.12 names channel, category, status and level without their values. These are the values that
// every product uses for the same thing. The schemas stay open, because the host may know one more:
// a reader shows an unknown code as "other" (`grievanceCodeKnown`) and never refuses the complaint.

/** Where the complaint came in. */
export const GRIEVANCE_CHANNEL_CODES = [
  "WEB",
  "APP",
  "EMAIL",
  "PHONE",
  "LETTER",
  "BRANCH",
  "OTHER",
] as const;
/** What it is about. All but the last two are the lender's to answer. */
export const GRIEVANCE_CATEGORY_CODES = [
  "CHARGES",
  "PAYMENT",
  "DISBURSAL",
  "DECISION",
  "DOCUMENTS",
  "RECOVERY",
  "CREDIT_INFORMATION",
  "FRAUD",
  "DISPUTE_PROCESS",
  "LENDER_OTHER",
  "LSP_SERVICE",
  "LSP_DATA",
] as const;
/** Where it stands. The last three are the lender's answer. */
export const GRIEVANCE_STATUS_CODES = [
  "ACKNOWLEDGED",
  "IN_PROGRESS",
  "RESOLVED",
  "PARTLY_RESOLVED",
  "REJECTED",
] as const;
/** The statuses that are an answer, so that the borrower may accept it or go on. */
export const GRIEVANCE_ANSWER_CODES = ["RESOLVED", "PARTLY_RESOLVED", "REJECTED"] as const;
/** Who at the lender now looks at it, from the first to the last. */
export const GRIEVANCE_LEVEL_CODES = [
  "GRIEVANCE_OFFICER",
  "NODAL_OFFICER",
  "INTERNAL_OMBUDSMAN",
] as const;

export const GRIEVANCE_CODES = Object.freeze({
  channel: GRIEVANCE_CHANNEL_CODES,
  category: GRIEVANCE_CATEGORY_CODES,
  status: GRIEVANCE_STATUS_CODES,
  level: GRIEVANCE_LEVEL_CODES,
});
export type GrievanceCodeField = keyof typeof GRIEVANCE_CODES;

/** Whether a value is on the published list of its field. */
export const grievanceCodeKnown = (field: GrievanceCodeField, value: string): boolean =>
  (GRIEVANCE_CODES[field] as readonly string[]).includes(value);
