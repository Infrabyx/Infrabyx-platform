// The credit bureau events of Ecosystem Specification §6.19 (domain `bureau`; Finbyx PR-FBX-114 (1);
// R1-D-649): `BureauFileGenerated`, `BureauFileSubmitted`, `BureauRejectionReceived`,
// `BureauCorrectionRequested` and `BureauCorrectionCompleted`. They carry counts, codes, dates,
// hashes and pseudonymous references. The bureau file goes to the credit information company alone;
// an account number, a name or any other borrower field is refused here, an unknown field with such
// a name included. `BureauFileSubmitted` is a regulated message (§3.6). Other unknown fields pass.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version these events start at (the envelope's `schemaver`). */
export const BUREAU_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const count = z.number().int().min(0).max(1e9);
const seq = z.number().int().min(1).max(1e6);

/** The four credit information companies (§6.19). */
export const BUREAUS = ["CIBIL", "CRIF", "EXPERIAN", "EQUIFAX"] as const;
/** The layouts of §6.19. A later layout is data, so `layout` takes any name of this form. */
export const BUREAU_LAYOUTS = [
  "bureau_consumer_v374",
  "bureau_commercial_v310",
  "bureau_mfi_v331",
] as const;
/** §6.19's reporting cycles: daily, the three weekly ones, month end, corrections, ad hoc and rerun. */
export const BUREAU_CYCLES = ["DL", "W1", "W2", "W3", "ME", "DC", "AH", "RR"] as const;
export const BUREAU_CORRECTION_SOURCES = [
  "BORROWER_DISPUTE",
  "CIC_REQUEST",
  "INTERNAL_DQ",
] as const;

const cic = z.enum(BUREAUS);
const layout = z.string().regex(/^bureau_[a-z][a-z0-9_]{1,30}_v[0-9]{1,5}$/, "a layout name");
const cycle = z.enum(BUREAU_CYCLES);

/** Counts by a code, such as `{ "0": 120, "1-30": 8 }`. A code never holds six digits in a row. */
const countsBy = z
  .record(
    z
      .string()
      .regex(/^(?!.*[0-9]{6})[<>]?[A-Za-z0-9][A-Za-z0-9_+.-]{0,31}$/, "a code, never an account"),
    count,
  )
  .refine((r) => Object.keys(r).length <= 200, "at most 200 codes");
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

/** Field names that say an account number or a person's data, whatever they hold; in snake case. */
const PERSONAL_FIELD =
  /^(?!(?:file|layout|product|lender|bureau|cic)_name$)(?:.*_)?(?:account_?(?:no|num|number)|name|dob|date_of_birth|address|(?:pan|aadhaar|uid|voter_?id|passport|mobile|phone|e?mail)(?:_?(?:no|num|number|id))?)$/;
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

function personalFields(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) for (const x of v) personalFields(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      if (PERSONAL_FIELD.test(snake(k)) || riskPersonalDataProblems({ k }).length) out.add(k);
      personalFields(x, out);
    }
  return out;
}

/**
 * What a bureau event may never hold (§6.19), as a list of problems (empty when clean): a field named
 * for an account number or a person's data, or an Aadhaar-like number, a PAN, an e-mail address or a
 * phone number in any text.
 */
export function bureauPersonalDataProblems(data: unknown): string[] {
  return [
    ...[...personalFields(data)].map((f) => `${f}: not in a bureau event (counts and references)`),
    ...riskPersonalDataProblems(data),
  ];
}
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of bureauPersonalDataProblems(d)) ctx.addIssue({ code: "custom", message });
};

/** Key (cic, layout, cycle, reference_date, file_seq): built, validated and approved. */
export const BureauFileGeneratedData = z
  .object({
    cic,
    layout,
    cycle,
    reference_date: date,
    file_seq: seq,
    record_count: count,
    counts_by_segment: countsBy,
    counts_by_status: countsBy,
    counts_by_dpd_bucket: countsBy,
    /** Accounts kept out of the file, for example for an open data-quality finding. */
    held_back_count: count,
    file_hash: sha256,
  })
  .loose()
  .superRefine((d, ctx) => {
    for (const f of ["counts_by_segment", "counts_by_status", "counts_by_dpd_bucket"] as const)
      if (sum(d[f]) > d.record_count)
        ctx.addIssue({ code: "custom", path: [f], message: "more than record_count" });
    noPersonalData(d, ctx);
  });
export type BureauFileGeneratedData = z.infer<typeof BureauFileGeneratedData>;

/** How the file reached the bureau. */
export const BUREAU_CHANNELS = ["SFTP", "MANUAL_UPLOAD"] as const;

/** Key (cic, file_hash): the bureau's server acknowledged the file. A regulated message (§3.6). */
export const BureauFileSubmittedData = z
  .object({
    cic,
    /** SHA-256 of the file as generated, before encryption: `BureauFileGenerated.file_hash`. */
    file_hash: sha256,
    transmitted_at: at,
    channel: z.enum(BUREAU_CHANNELS).optional(),
    /** The host that sent it: the tenant's own or its on-premises agent, never a shared one. */
    host_attestation: z
      .object({ kind: z.enum(["TENANT_HOST", "AGENT"]), host_ref: ref, sha256: sha256.optional() })
      .loose(),
    /** The server's acknowledgement, by reference. */
    server_ack_ref: ref,
    /** How the file was encrypted, such as `OPENPGP`; `NONE` where the bureau asks for none. */
    encryption_mode: z.string().regex(/^[A-Z][A-Z0-9_]{2,31}$/),
  })
  .loose()
  .superRefine(noPersonalData);
export type BureauFileSubmittedData = z.infer<typeof BureauFileSubmittedData>;

/** Key (cic, cycle, reference_date, report_seq): a rejection report or a data-quality index. */
export const BureauRejectionReceivedData = z
  .object({
    cic,
    cycle,
    reference_date: date,
    report_seq: seq,
    rejected_count: count,
    /** By the bureaus' uniform reason code. One account may be counted under several codes. */
    rejected_by_reason: countsBy,
    /** The file-level data-quality index, as the bureau gives it (0 to 100). */
    dqi_score: z.number().min(0).max(100).optional(),
    /** The corrected data goes with or before the next reference-date file. */
    resubmission_due_on: date.optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    const reasons = Object.values(d.rejected_by_reason);
    if (reasons.some((n) => n > d.rejected_count) || sum(d.rejected_by_reason) < d.rejected_count)
      ctx.addIssue({
        code: "custom",
        path: ["rejected_by_reason"],
        message: "every rejected account has a reason, and no reason has more than rejected_count",
      });
    if (d.rejected_count > 0 && d.resubmission_due_on === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["resubmission_due_on"],
        message: "rejected data has a due date",
      });
    noPersonalData(d, ctx);
  });
export type BureauRejectionReceivedData = z.infer<typeof BureauRejectionReceivedData>;

const cics = z
  .array(cic)
  .min(1)
  .max(BUREAUS.length)
  .refine((l) => new Set(l).size === l.length, "each bureau once");

/** Key correction_id: an account's data needs a correction. */
export const BureauCorrectionRequestedData = z
  .object({
    correction_id: ref,
    cics,
    /** The borrower by the product's pseudonymous reference; never the account number. */
    party_ref: ref,
    source: z.enum(BUREAU_CORRECTION_SOURCES),
    received_at: at,
    /** The clocks that run from `received_at`, such as `{ days: 30, due_on: "2026-12-30" }`. */
    clocks: z
      .array(z.object({ days: z.number().int().min(1).max(365), due_on: date }).strict())
      .max(5),
  })
  .loose()
  .superRefine(noPersonalData);
export type BureauCorrectionRequestedData = z.infer<typeof BureauCorrectionRequestedData>;

/** Key correction_id: every bureau concerned confirmed the correction. */
export const BureauCorrectionCompletedData = z
  .object({
    correction_id: ref,
    cics,
    completed_at: at,
    compensation_due: z.boolean(),
    /** In whole paise, with `compensation_due` alone. Udofin gets the status without it (§6.19). */
    compensation_paise: z.number().int().min(1).max(1e12).optional(),
    evidence_hash: sha256,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.compensation_paise !== undefined && !d.compensation_due)
      ctx.addIssue({
        code: "custom",
        path: ["compensation_paise"],
        message: "an amount only when compensation is due",
      });
    noPersonalData(d, ctx);
  });
export type BureauCorrectionCompletedData = z.infer<typeof BureauCorrectionCompletedData>;

const spec = domainEventSpec.bind(null, "bureau");
/** The §6.19 events, by their Specification name. */
export const BUREAU_EVENTS = Object.freeze({
  BureauFileGenerated: spec("BureauFileGenerated", BureauFileGeneratedData, [
    "cic",
    "layout",
    "cycle",
    "reference_date",
    "file_seq",
  ]),
  BureauFileSubmitted: spec("BureauFileSubmitted", BureauFileSubmittedData, ["cic", "file_hash"]),
  BureauRejectionReceived: spec("BureauRejectionReceived", BureauRejectionReceivedData, [
    "cic",
    "cycle",
    "reference_date",
    "report_seq",
  ]),
  BureauCorrectionRequested: spec("BureauCorrectionRequested", BureauCorrectionRequestedData, [
    "correction_id",
  ]),
  BureauCorrectionCompleted: spec("BureauCorrectionCompleted", BureauCorrectionCompletedData, [
    "correction_id",
  ]),
});
export type BureauEventName = keyof typeof BUREAU_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function bureauIdempotencyKey(
  name: BureauEventName,
  data: Readonly<Record<string, unknown>>,
): string {
  return domainIdempotencyKey(BUREAU_EVENTS[name], data);
}
