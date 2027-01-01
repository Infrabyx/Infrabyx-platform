// The six messages about a default loss guarantee (Ecosystem Specification §6.11; Udofin
// PR-UDF-1006; R1-D-829). The Specification tells their fields in words; the names here are those of
// the published schemas (§6.1, v1.9). A registry of its own, so older registries stay complete.
//
// Money is integer paise, a percentage is text ("4.50"), as in every message. A schema checks form and
// order. It never refuses because a cap, a day count or a sum is outside the law: such a message has
// to reach a person. The law's limits are `dlgMonitor` of `@infrabyx/regcalc`.
import { z } from "zod";
import { collateralPersonalDataProblems } from "./collateral-events.js";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const DLG_EVENTS_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a month");
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
const percent = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,2})(\.[0-9]{1,4})?$/, 'a percentage such as "4.50"')
  .refine((v) => Number(v) <= 100, "at most 100");
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((v) => {
    const u = URL.canParse(v) ? new URL(v) : undefined;
    return u !== undefined && !u.username && !u.password;
  }, "an https address without a user name");

/** References of a party, a loan or a bank: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "dlg_id",
  "dlg_set_id",
  "loan_ids",
  "loan_id",
  "invocation_id",
  "receipt_ref",
  "lsp_id",
  "utr",
  "settlement_ref",
  "contract_ref",
  "contract_sha256",
  "certificate_ref",
  "certificate_sha256",
  "loans_sha256",
  "document_sha256",
  "url",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({ code: "custom", message: m.replace("in a collateral payload", "in a message") });
};

/** The three forms a guarantee may have (CF para 23). */
export const DLG_FORMS = ["CASH", "FIXED_DEPOSIT", "BANK_GUARANTEE"] as const;
/** What the cap is a share of (Part 5.2): CF para 24, or for co-lending TDCR para 123. */
export const DLG_CAP_BASES = ["AMOUNT_DISBURSED", "CLA_OUTSTANDING"] as const;
export const DLG_ARRANGEMENT_REASONS = ["ENTERED", "RENEWED"] as const;

/**
 * Key (dlg_id, version). Entered or renewed; a renewal is a higher version. The lender counts on no
 * guarantee before it has this message. The set is fixed: its loans never change.
 */
export const DlgArrangementRegisteredData = z
  .object({
    dlg_id: ref,
    version: z.number().int().min(1).max(1e6),
    reason: z.enum(DLG_ARRANGEMENT_REASONS),
    forms: z
      .array(
        z
          .object({
            form: z.enum(DLG_FORMS),
            amount_paise: paisePositive,
            /** The last day of the deposit or of the bank's guarantee. */
            ends_on: date.optional(),
          })
          .loose(),
      )
      .min(1)
      .max(20),
    dlg_set_id: ref,
    loan_count: z.number().int().min(1).max(1e7),
    /** SHA-256 over the loans' ids, sorted by code unit and joined with a line feed. */
    loans_sha256: sha256,
    /** The loans themselves where the set is small; otherwise the two sides compare the hash. */
    loan_ids: z.array(ref).min(1).max(5000).optional(),
    cap_base: z.enum(DLG_CAP_BASES),
    cap_pct: percent,
    /** An implicit guarantee counts towards the cap too. */
    implicit_pct: percent.optional(),
    cap_paise: paisePositive,
    starts_on: date,
    ends_on: date,
    /** The day by which the lender calls, counted from the first overdue day. */
    call_within_days: z.number().int().min(1).max(9999).optional(),
    recovery_share_pct: percent.optional(),
    contract_ref: ref.optional(),
    contract_sha256: sha256.optional(),
    /** What the provider declares before each guarantee, certified by its statutory auditor. */
    auditor_declaration: z
      .object({
        as_of: date,
        certified_on: date,
        certificate_ref: ref,
        certificate_sha256: sha256,
      })
      .loose(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.ends_on <= d.starts_on)
      ctx.addIssue({ code: "custom", path: ["ends_on"], message: "not after starts_on" });
    if (d.auditor_declaration.certified_on < d.auditor_declaration.as_of)
      ctx.addIssue({
        code: "custom",
        path: ["auditor_declaration", "certified_on"],
        message: "before as_of",
      });
    if (d.loan_ids && new Set(d.loan_ids).size !== d.loan_ids.length)
      ctx.addIssue({ code: "custom", path: ["loan_ids"], message: "one of them twice" });
    if (d.loan_ids && d.loan_ids.length !== d.loan_count)
      ctx.addIssue({ code: "custom", path: ["loan_ids"], message: "not loan_count loans" });
  })
  .superRefine(noPersonalData);
export type DlgArrangementRegisteredData = z.infer<typeof DlgArrangementRegisteredData>;

/** Key `invocation_id`. The lender calls the guarantee. */
export const DlgInvocationRaisedData = z
  .object({
    invocation_id: ref,
    dlg_id: ref,
    loans: z
      .array(
        z
          .object({
            loan_id: ref,
            amount_paise: paisePositive,
            overdue_days: z.number().int().min(0).max(99_999),
          })
          .loose(),
      )
      .min(1)
      .max(5000)
      .refine((l) => new Set(l.map((x) => x.loan_id)).size === l.length, "a loan twice"),
    /** The total that is called. */
    amount_paise: paisePositive,
    invoked_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type DlgInvocationRaisedData = z.infer<typeof DlgInvocationRaisedData>;

/** Key `invocation_id`. The cover was taken. It moves no money and proves no payment by itself. */
export const DlgInvocationSettledData = z
  .object({
    invocation_id: ref,
    dlg_id: ref.optional(),
    amount_paise: paisePositive,
    /** The form that paid. */
    method: z.enum(DLG_FORMS),
    settled_on: date,
    utr: z
      .string()
      .regex(/^[A-Za-z0-9]{6,35}$/, "a bank reference")
      .optional(),
    settlement_ref: ref.optional(),
  })
  .loose()
  .superRefine(noPersonalData);
export type DlgInvocationSettledData = z.infer<typeof DlgInvocationSettledData>;

/** Key (dlg_set_id, month). The lender's figures at the end of a month. */
export const DlgPortfolioCoverageData = z
  .object({
    dlg_set_id: ref,
    dlg_id: ref.optional(),
    month,
    disbursed_paise: paise,
    cap_paise: paise,
    cover_paise: paise,
    invoked_paise: paise,
    remaining_paise: paise,
  })
  .loose()
  .superRefine(noPersonalData);
export type DlgPortfolioCoverageData = z.infer<typeof DlgPortfolioCoverageData>;

/** Key (lsp_id, month). The provider published its monthly disclosure. `month` is the month told. */
export const DlgDisclosurePublishedData = z
  .object({
    lsp_id: ref,
    month,
    url: httpsUrl,
    document_sha256: sha256,
    published_at: at,
  })
  .loose()
  .superRefine(noPersonalData);
export type DlgDisclosurePublishedData = z.infer<typeof DlgDisclosurePublishedData>;

/**
 * Key (dlg_id, receipt_ref). What the lender recovered after a call, and the provider's share. The
 * guarantee's money is never credited to the loan: show the borrower nothing of it.
 */
export const DlgRecoverySharedData = z
  .object({
    dlg_id: ref,
    invocation_id: ref.optional(),
    loan_id: ref,
    receipt_ref: ref,
    recovered_paise: paisePositive.optional(),
    share_paise: paise,
    shared_on: date,
  })
  .loose()
  .superRefine(noPersonalData);
export type DlgRecoverySharedData = z.infer<typeof DlgRecoverySharedData>;

export const DLG_EVENTS = Object.freeze({
  DLGArrangementRegistered: domainEventSpec(
    "dlg",
    "DLGArrangementRegistered",
    DlgArrangementRegisteredData,
    ["dlg_id", "version"],
  ),
  DLGInvocationRaised: domainEventSpec("dlg", "DLGInvocationRaised", DlgInvocationRaisedData, [
    "invocation_id",
  ]),
  DLGInvocationSettled: domainEventSpec("dlg", "DLGInvocationSettled", DlgInvocationSettledData, [
    "invocation_id",
  ]),
  DLGPortfolioCoverage: domainEventSpec("dlg", "DLGPortfolioCoverage", DlgPortfolioCoverageData, [
    "dlg_set_id",
    "month",
  ]),
  DLGDisclosurePublished: domainEventSpec(
    "dlg",
    "DLGDisclosurePublished",
    DlgDisclosurePublishedData,
    ["lsp_id", "month"],
  ),
  DLGRecoveryShared: domainEventSpec("dlg", "DLGRecoveryShared", DlgRecoverySharedData, [
    "dlg_id",
    "receipt_ref",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type DlgEventName = keyof typeof DLG_EVENTS;

/** The key of one event, as `field=value` pairs joined by `|`. */
export const dlgIdempotencyKey = (
  name: DlgEventName,
  data: Readonly<Record<string, unknown>>,
): string => domainIdempotencyKey(DLG_EVENTS[name], data);

/** What `loans_sha256` is taken over: both sides hash this text, so the order does not matter. */
export const dlgLoanSetText = (loanIds: readonly string[]): string =>
  [...new Set(loanIds)].sort().join("\n");
