// The calls of Ecosystem Specification v1.8 that had no schema yet, with the names of v1.9
// (PR-130, approved by the owner on 1 January 2027; R1-D-828): the lender's list of securities
// (§6.2), the signed picture of a loan, a drawdown, and the figures of a facility (§6.3).
//
// Schemas and paths only: nothing here calls a lender. The picture and the list travel with a
// detached JWS (§3.6) in `X-Infrabyx-JWS`; refuse one without it before you parse it.
//
// Money is integer paise. A percentage is a decimal string, "50.00", as in the Specification's
// sample. What the lender states is checked for form, order and uniqueness, never added up. What a
// lender sends may have more fields; what an LSP asks may not.
import { z } from "zod";
import {
  AMFI_SCHEME_CODE,
  collateralPersonalDataProblems,
  isinValid,
} from "./collateral-events.js";
import {
  BorrowerWording,
  ChargePostedData,
  LoanPosition,
  ScheduleChangedData,
  ScheduleIssuedData,
} from "./loan-events.js";
import { LOAN_DISBURSEMENT_KINDS } from "./origination.js";

/** `GET`, LSP to lender, `?min_seq=`. A `409` says that the lender has not come that far: ask later. */
export const LOAN_PICTURE_PATH = "/v1/loans/{loan_id}";
/** `POST`, LSP to lender (FAPI 2.0); the `Idempotency-Key` header is required. */
export const DRAWDOWN_PATH = "/v1/facilities/{loan_id}/drawdowns";
/** `GET`, LSP to lender. */
export const FACILITY_SUMMARY_PATH = "/v1/facilities/{loan_id}/summary";
/** `GET`, LSP to lender. Nothing changes under the same version, so it can be kept. */
export const SECURITIES_LIST_PATH = "/v1/securities-lists/{version}";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "an upper-case code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const paise = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);
/** As in `LoanDisbursed`. */
const utr = z.string().regex(/^[A-Z0-9]{12,22}$/, "a bank reference");
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const version = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, "a version");
const workingDays = z.number().int().min(0).max(365);
const percent = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,2})(\.[0-9]{1,4})?$/, 'a percentage such as "50.00"')
  .refine((v) => Number(v) <= 100, "at most 100");
const units = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,4})?$/, "units as a decimal, up to four places")
  .refine((v) => Number(v) > 0, "more than zero units");
const unique =
  <T>(key: (x: T) => string) =>
  (xs: readonly T[]) =>
    new Set(xs.map(key)).size === xs.length;

/** References of a bank or the lender: not searched for personal data. */
const IDENTIFIERS: ReadonlySet<string> = new Set([
  "loan_id",
  "application_id",
  "lsp_application_ref",
  "utr",
  "charge_id",
  "kfs_charge_ref",
  "notice_ref",
  "wording_ref",
  "document_id",
  "document_sha256",
  "drawdown_id",
]);
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const m of collateralPersonalDataProblems(d, IDENTIFIERS))
    ctx.addIssue({
      code: "custom",
      message: m.replace("in a collateral payload", "in an answer about a loan"),
    });
};

// ---- §6.3 The signed picture of a loan -----------------------------------------------------------

/** Spellings for `status`, which is open. */
export const LOAN_PICTURE_STATUSES = ["ACTIVE", "CLOSED", "CANCELLED"] as const;

/**
 * What the lender's messages about one loan have told up to `seq`, for an LSP that missed some. It
 * says nothing new: a field that no message told is not in it. Take it, drop the waiting messages
 * with a `seq` up to this one, go on with the next; refuse a picture older than what you have.
 */
export const LoanPicture = z
  .object({
    loan_id: ref,
    /** Where the lender sent it with `LoanDisbursed`. */
    application_id: ref.optional(),
    /** The number of the last message of this loan that the picture holds. */
    seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    as_of: at,
    status: code,
    disbursements: z
      .array(
        z
          .object({
            utr,
            amount_paise: paisePositive,
            value_date: date,
            kind: z.enum(LOAN_DISBURSEMENT_KINDS),
            cooling_off_end: at,
            /** If it came back. */
            returned_at: at.optional(),
          })
          .loose(),
      )
      .max(1000)
      .refine(
        unique<{ utr: string }>((x) => x.utr),
        "each payout once",
      )
      .optional(),
    /** The one that counts, whole, with its `schedule_version`. */
    schedule: z.union([ScheduleIssuedData, ScheduleChangedData]).optional(),
    position: LoanPosition.optional(),
    dpd: z
      .object({ days: z.number().int().min(0).max(36_500), as_of: date })
      .loose()
      .optional(),
    classification: z
      .object({ asset_class: code, as_of: date, borrower_wording: BorrowerWording.optional() })
      .loose()
      .optional(),
    /** The highest version of each. */
    charges: z
      .array(ChargePostedData)
      .max(5000)
      .refine(
        unique<{ charge_id: string }>((x) => x.charge_id),
        "only the highest version of each charge",
      )
      .optional(),
    closed_on: date.optional(),
    noc_document: z.object({ document_id: ref, document_sha256: sha256 }).loose().optional(),
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.schedule && d.schedule.loan_id !== d.loan_id)
      ctx.addIssue({ code: "custom", path: ["schedule"], message: "of another loan" });
    if (d.charges?.some((c) => c.loan_id !== d.loan_id))
      ctx.addIssue({ code: "custom", path: ["charges"], message: "of another loan" });
  })
  .superRefine(noPersonalData);
export type LoanPicture = z.infer<typeof LoanPicture>;

// ---- §6.3 A drawdown, and the figures of the facility ----------------------------------------------

/** The lender pays to the verified account that it holds, so a request that names one is refused. */
export const DrawdownRequest = z
  .object({
    amount_paise: paisePositive,
    requested_at: at,
    /** How, and when, the borrower signed in for this request. */
    acr: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[\x21-\x7e]+$/, "an acr value"),
    /** Seconds since 1970, as in the ID token. */
    auth_time: z.number().int().positive(),
  })
  .strict();
export type DrawdownRequest = z.infer<typeof DrawdownRequest>;

export const DRAWDOWN_REJECTIONS = [
  "ABOVE_AVAILABLE",
  "FROZEN",
  "PRICES_TOO_OLD",
  "NOT_ACTIVE",
  "OTHER",
] as const;

/** `ACCEPTED` is no payout: `LoanDisbursed` with `kind` `DRAWDOWN` and this `drawdown_id` tells it. */
export const DrawdownAnswer = z
  .object({
    drawdown_id: ref,
    decision: z.enum(["ACCEPTED", "REJECTED"]),
    reason_code: z.enum(DRAWDOWN_REJECTIONS).optional(),
    decided_at: at,
  })
  .loose()
  .refine((d) => (d.decision === "REJECTED") === (d.reason_code !== undefined), {
    path: ["reason_code"],
    message: "a rejection gives its reason, and only a rejection",
  })
  .superRefine(noPersonalData);
export type DrawdownAnswer = z.infer<typeof DrawdownAnswer>;

/** Show `available_paise` as it is, and work out none of your own. */
export const FacilitySummary = z
  .object({
    loan_id: ref,
    limit_paise: paise,
    utilised_paise: paise,
    drawing_power_paise: paise,
    available_paise: paise,
    frozen: z.boolean(),
    freeze_reason: code.optional(),
    prices_as_of: z.union([at, date]),
    as_of: at,
  })
  .loose()
  .refine((d) => d.frozen === (d.freeze_reason !== undefined), {
    path: ["freeze_reason"],
    message: "a frozen facility gives its reason, and only a frozen one",
  })
  .superRefine(noPersonalData);
export type FacilitySummary = z.infer<typeof FacilitySummary>;

// ---- §6.2 The lender's list of securities ----------------------------------------------------------

export const SecuritiesList = z
  .object({
    /** The version that `ProductCatalogPublished` names. */
    haircut_table_version: version,
    effective_from: date,
    items: z
      .array(
        z
          .object({
            isin: z.string().refine(isinValid, "an ISIN with its check digit").optional(),
            scheme_code: z.string().regex(AMFI_SCHEME_CODE, "an AMFI scheme code").optional(),
            group: code,
            haircut_pct: percent,
            max_units: units.optional(),
            max_value_paise: paisePositive.optional(),
          })
          .loose()
          .refine(
            (x) => (x.isin === undefined) !== (x.scheme_code === undefined),
            "an ISIN or a scheme code, one of them",
          )
          .refine(
            (x) => x.max_units === undefined || x.max_value_paise === undefined,
            "a limit in units or in money, not both",
          ),
      )
      .min(1)
      .max(20_000)
      .refine(
        unique<{ isin?: string | undefined; scheme_code?: string | undefined }>(
          (x) => x.isin ?? `s:${x.scheme_code}`,
        ),
        "each security once",
      ),
    limits: z
      .object({
        minimum_loan_paise: paise,
        maximum_loan_paise: paisePositive,
        /** Of one security in the pledge. */
        maximum_share_pct: percent,
      })
      .loose()
      .refine((l) => l.minimum_loan_paise <= l.maximum_loan_paise, "the smallest is the larger"),
    margin: z
      .object({
        permitted_ltv_pct: percent,
        call_at_ltv_pct: percent,
        cure_working_days: workingDays,
      })
      .loose(),
    /** From when on a price is too old for a drawdown. */
    price_max_age_working_days: workingDays,
  })
  .loose();
export type SecuritiesList = z.infer<typeof SecuritiesList>;
