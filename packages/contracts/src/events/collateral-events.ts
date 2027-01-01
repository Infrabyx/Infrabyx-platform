// The collateral domain of Ecosystem Specification §6.5 and its LAS and LAMF lifecycle (Part 7.3):
// the seven unsigned events FinbyxCl asked for (PR-FBX-908), the four signed ones whose names
// `REGULATED_MESSAGE_EVENTS` already held (plan decision 3), and the two synchronous APIs, with an
// OpenAPI 3.1 fragment generated from these schemas so a Pact suite and the producer read one
// source (plan decision 2). R1-D-430, R1-D-432.
//
// The forms are the earlier Ecosystem schemas' (R1-D-414): amounts in integer paise; units, prices,
// weights, haircuts and LTVs as exact decimal strings; references, never names. An ISIN carries its
// check digit; a mutual fund scheme is its AMFI scheme code. No PAN, phone, e-mail or Aadhaar number
// appears anywhere in the data, unknown fields included; the figures (units, prices, weights,
// ratios) are numbers in strings and are not read as text.
import { z } from "zod";
import { domainEventSpec, domainIdempotencyKey, type DomainEventSpec } from "./domain-events.js";
import { riskPersonalDataProblems } from "./risk-events.js";

/** The schema version every type below starts at (the envelope's `schemaver`). */
export const COLLATERAL_SCHEMA_VERSION = "1.0.0";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const code = z.string().regex(/^[A-Z][A-Z0-9_.]{1,63}$/, "a code");
const at = z.iso.datetime({ offset: true });
const date = z.iso.date();
const seq = z.number().int().min(1).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const paiseNonNegative = z.number().int().min(0).max(1e15);
const paisePositive = z.number().int().min(1).max(1e15);

/** An ISIN as India issues them (`IN`, nine characters, a check digit). */
export const ISIN_PATTERN = /^IN[A-Z0-9]{9}[0-9]$/;

/** The ISO 6166 check digit: letters to numbers (A = 10), then the Luhn sum. */
export function isinValid(isin: string): boolean {
  if (!ISIN_PATTERN.test(isin)) return false;
  const digits = [...isin.slice(0, 11)]
    .map((c) => (c >= "A" && c <= "Z" ? String(c.charCodeAt(0) - 55) : c))
    .join("");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(isin[11]);
}

const isin = z.string().refine(isinValid, "an ISIN with its check digit");
/** An AMFI scheme code. */
export const AMFI_SCHEME_CODE = /^[0-9]{3,8}$/;
const schemeCode = z.string().regex(AMFI_SCHEME_CODE, "an AMFI scheme code");
/** A positive quantity: shares, bond units or mutual fund units (up to four decimals). */
const units = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,4})?$/, "units as a decimal, up to four places")
  .refine((v) => Number(v) > 0, "more than zero units");
/** Gold weight in grams, up to three decimals. */
const grams = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,3})?$/, "grams, up to three places")
  .refine((v) => Number(v) > 0, "more than zero grams");
/** A price per unit in rupees, up to four decimals. */
const price = z.string().regex(/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,4})?$/, "a price in rupees");
/** A decimal fraction, 0.5 for 50 % (a haircut, an LTV). */
const ratio = z.string().regex(/^(0|[1-9][0-9]{0,3})(\.[0-9]{1,8})?$/, "a decimal fraction");

/**
 * One security and its quantity: an ISIN (shares, bonds, demat units) or an AMFI scheme code
 * (units held in a statement of account), never both.
 */
export const CollateralSecurity = z
  .object({ isin: isin.optional(), scheme_code: schemeCode.optional(), units })
  .strict()
  .superRefine((s, ctx) => {
    if ((s.isin === undefined) === (s.scheme_code === undefined))
      ctx.addIssue({ code: "custom", message: "an ISIN or a scheme code, exactly one" });
  });
export type CollateralSecurity = z.infer<typeof CollateralSecurity>;

const securities = z
  .array(CollateralSecurity)
  .min(1)
  .max(500)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, s] of list.entries()) {
      const k = s.isin ?? `amfi:${s.scheme_code}`;
      if (seen.has(k)) ctx.addIssue({ code: "custom", path: [i], message: "the security twice" });
      seen.add(k);
    }
  });

/** The figure fields, read as numbers, never as text, by the personal-data check. */
const FIGURES = new Set([
  "units",
  "weight_grams",
  "price",
  "haircut",
  "ltv",
  "post_cure_ltv",
  "permitted_ltv",
]);
function withoutKeys(v: unknown, skip: ReadonlySet<string>): unknown {
  if (Array.isArray(v)) return v.map((x) => withoutKeys(x, skip));
  if (v !== null && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !FIGURES.has(k) && !skip.has(k))
        .map(([k, x]) => [k, withoutKeys(x, skip)]),
    );
  return v;
}

/**
 * The personal data a `collateral` payload may never hold, as a list of problems (empty when
 * clean): an Aadhaar number or VID, a PAN, an e-mail address or a phone number in any string, unknown
 * fields included. The figure fields (units, weights, prices, ratios) are not read, nor the
 * `identifiers` a port names: fields its schema holds to an identifier's exact shape (a 16-digit
 * demat account id holds 12-digit runs a checksum alone cannot tell from an Aadhaar number).
 */
export function collateralPersonalDataProblems(
  data: unknown,
  identifiers: ReadonlySet<string> = new Set(),
): string[] {
  return riskPersonalDataProblems(withoutKeys(data, identifiers)).map((m) =>
    m.replace("in a risk payload, §6.22", "in a collateral payload"),
  );
}
const noPersonalData = (d: unknown, ctx: z.RefinementCtx) => {
  for (const message of collateralPersonalDataProblems(d))
    ctx.addIssue({ code: "custom", message });
};

// ---- Vocabularies --------------------------------------------------------------------------------

/** Where a holdings statement came from (§6.5, Part 7.3 step 1). */
export const HOLDINGS_SOURCES = [
  "CDSL_LAS",
  "NSDL",
  "RTA_CAMS",
  "RTA_KFINTECH",
  "MF_CENTRAL",
] as const;
/**
 * Who holds or confirms an encumbrance (§6.5 "provider"): a depository, an RTA or MF Central, a
 * sealed gold packet, a guarantee scheme, or a deposit set off.
 */
export const COLLATERAL_PROVIDERS = [
  "CDSL",
  "NSDL",
  "RTA_CAMS",
  "RTA_KFINTECH",
  "MF_CENTRAL",
  "GOLD_PACKET",
  "CGTMSE",
  "DEPOSIT",
] as const;
/** The rails a pledge or lien is requested on (Part 7.3 step 4). */
export const PLEDGE_RAILS = ["CDSL", "NSDL", "RTA_CAMS", "RTA_KFINTECH", "MF_CENTRAL"] as const;
/** Part 7.3's pledge failure states. */
export const PLEDGE_FAILURE_STATES = ["REJECTED", "EXPIRED", "FAILED"] as const;
/** §6.5 `CollateralChargeRegistered`. */
export const CHARGE_TYPES = ["MORTGAGE", "HYPOTHECATION", "ASSIGNMENT", "GUARANTEE_COVER"] as const;
export const CHARGE_REGISTRIES = ["CERSAI", "VAHAN", "TREDS", "CGTMSE"] as const;
/** Where a valuation's price came from (Part 7.3 step 6; a gold assay; a valuer's report). */
export const COLLATERAL_PRICE_SOURCES = [
  "EQUITY_BHAVCOPY",
  "MF_NAV",
  "BOND_VALUATION",
  "GOLD_ASSAY",
  "VALUER_REPORT",
] as const;
/** §6.5's cures for a margin call. */
export const CURE_METHODS = ["TOP_UP", "PART_PAYMENT", "SELL_TO_CURE"] as const;
/** §6.5 `CollateralReleased` "release type". */
export const RELEASE_TYPES = [
  "PLEDGE_CLOSED",
  "LIEN_REVOKED",
  "CERSAI_SATISFIED",
  "VAHAN_NOC",
  "GOLD_RETURNED",
  "DOCUMENTS_RETURNED",
] as const;

// ---- The seven unsigned events (PR-FBX-908) ------------------------------------------------------

/** Key (application_id, snapshot_id): holdings fetched with consent, for the indicative value. */
export const CollateralHoldingsSharedData = z
  .object({
    application_id: ref,
    snapshot_id: ref,
    source: z.enum(HOLDINGS_SOURCES),
    as_of: date,
    consent_ref: ref,
    holdings: securities,
  })
  .loose()
  .superRefine((d, ctx) => noPersonalData(d, ctx));

/** Key pledge_request_id: sanction requires a pledge or lien on `rail` to `pledgee_ref`. */
export const CollateralPledgeRequestedData = z
  .object({
    pledge_request_id: ref,
    loan_id: ref.optional(),
    application_id: ref.optional(),
    rail: z.enum(PLEDGE_RAILS),
    securities,
    pledgee_ref: ref,
    agreement_no: ref,
    deadline: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.loan_id === undefined && d.application_id === undefined)
      ctx.addIssue({ code: "custom", path: ["loan_id"], message: "a loan or an application" });
    noPersonalData(d, ctx);
  });

/** Key (pledge_request_id, attempt): a rejection, an OTP failure or an expiry (Part 7.3). */
export const CollateralPledgeFailedData = z
  .object({
    pledge_request_id: ref,
    attempt: seq,
    state: z.enum(PLEDGE_FAILURE_STATES),
    reason: code,
    retry_allowed: z.boolean(),
    failed_at: at,
  })
  .loose()
  .superRefine((d, ctx) => noPersonalData(d, ctx));

/** Key (registry, registry_ref): a charge registered with CERSAI, Vahan, TReDS or CGTMSE. */
export const CollateralChargeRegisteredData = z
  .object({
    registry: z.enum(CHARGE_REGISTRIES),
    registry_ref: ref,
    charge_type: z.enum(CHARGE_TYPES),
    collateral_id: ref,
    loan_id: ref,
    registered_at: at,
  })
  .loose()
  .superRefine((d, ctx) => noPersonalData(d, ctx));

/**
 * Key (loan_id, valuation_run_id). `ltv` is the regulatory LTV (outstanding over market value),
 * tested apart from the drawing power (Part 7.3 step 6); `freeze` is true while drawdowns are
 * frozen (prices more than a business day old, or a breach).
 */
export const CollateralValuationUpdatedData = z
  .object({
    loan_id: ref,
    valuation_run_id: ref,
    value_paise: paiseNonNegative,
    price_source: z.enum(COLLATERAL_PRICE_SOURCES),
    price_as_of: date,
    haircut_version: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/),
    dp_paise: paiseNonNegative,
    ltv: ratio,
    freeze: z.boolean(),
    valued_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.dp_paise > d.value_paise)
      ctx.addIssue({ code: "custom", path: ["dp_paise"], message: "more than the value" });
    noPersonalData(d, ctx);
  });

/** Key margin_call_id: the shortfall cleared. */
export const MarginCallCuredData = z
  .object({
    margin_call_id: ref,
    loan_id: ref,
    method: z.enum(CURE_METHODS),
    cured_at: at,
    post_cure_ltv: ratio,
  })
  .loose()
  .superRefine((d, ctx) => noPersonalData(d, ctx));

/** Key margin_call_id: the deadline passed uncured; the next step is invocation review. */
export const MarginCallLapsedData = z
  .object({
    margin_call_id: ref,
    loan_id: ref,
    shortfall_paise: paisePositive,
    next_step: z.literal("INVOCATION_REVIEW"),
    freeze: z.boolean(),
    lapsed_at: at,
  })
  .loose()
  .superRefine((d, ctx) => noPersonalData(d, ctx));

// ---- The four signed events (plan decision 3) ----------------------------------------------------

/**
 * Key (provider, pledge_ref): the provider confirms the encumbrance (the disbursement gate). A
 * sealed gold packet states its weight; every other provider its securities.
 */
export const CollateralPledgeCreatedData = z
  .object({
    provider: z.enum(COLLATERAL_PROVIDERS),
    pledge_ref: ref,
    pledge_request_id: ref.optional(),
    collateral_id: ref,
    loan_id: ref.optional(),
    /** Before the loan has a number (PR-UDF-1007). */
    application_id: ref.optional(),
    securities: securities.optional(),
    weight_grams: grams.optional(),
    evidence_sha256: sha256,
    confirmed_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.provider === "GOLD_PACKET") {
      if (d.weight_grams === undefined)
        ctx.addIssue({ code: "custom", path: ["weight_grams"], message: "a gold packet's weight" });
      if (d.securities !== undefined)
        ctx.addIssue({ code: "custom", path: ["securities"], message: "a gold packet holds none" });
    } else if (d.securities === undefined)
      ctx.addIssue({ code: "custom", path: ["securities"], message: "the securities pledged" });
    noPersonalData(d, ctx);
  });

/** Key margin_call_id: the LTV is above the permitted level. */
export const MarginCallRaisedData = z
  .object({
    margin_call_id: ref,
    loan_id: ref,
    ltv: ratio,
    permitted_ltv: ratio,
    shortfall_paise: paisePositive,
    cure_options: z.array(z.enum(CURE_METHODS)).min(1).max(CURE_METHODS.length),
    cure_deadline: at,
    /**
     * PR-FBX-978 (7), R1-D-474: the shortfall is due at once, as for one not caused by a fall in price
     * (CF para 106(1) gives it no days). The cure deadline is then the call itself (`raised_at`, the
     * same instant); without the flag the deadline must be after the call.
     */
    due_immediately: z.boolean().optional(),
    /** The rule the call rests on (`CF_106_1`, a Board policy reference). */
    basis: code,
    raised_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (new Set(d.cure_options).size !== d.cure_options.length)
      ctx.addIssue({ code: "custom", path: ["cure_options"], message: "an option twice" });
    if (Number(d.ltv) <= Number(d.permitted_ltv))
      ctx.addIssue({ code: "custom", path: ["ltv"], message: "not above the permitted LTV" });
    if (d.due_immediately === true) {
      if (Date.parse(d.cure_deadline) !== Date.parse(d.raised_at))
        ctx.addIssue({
          code: "custom",
          path: ["cure_deadline"],
          message: "due at once: the deadline is the call",
        });
    } else if (d.cure_deadline <= d.raised_at)
      ctx.addIssue({ code: "custom", path: ["cure_deadline"], message: "not after the call" });
    noPersonalData(d, ctx);
  });

/** Key (provider, invocation_ref): a pledge invoked, a guarantee claimed or a deposit set off. */
export const CollateralInvokedData = z
  .object({
    provider: z.enum(COLLATERAL_PROVIDERS),
    invocation_ref: ref,
    collateral_id: ref,
    loan_id: ref,
    securities: securities.optional(),
    weight_grams: grams.optional(),
    proceeds_paise: paiseNonNegative,
    notice_ref: ref,
    invoked_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.securities !== undefined && d.weight_grams !== undefined)
      ctx.addIssue({ code: "custom", path: ["weight_grams"], message: "securities or a weight" });
    noPersonalData(d, ctx);
  });

/**
 * Key (collateral_id, release_ref). `delay_days` past the release deadline and the
 * `compensation_paise` paid for it (RBC paras 39, 69); no compensation without a delay.
 */
export const CollateralReleasedData = z
  .object({
    collateral_id: ref,
    release_ref: ref,
    release_type: z.enum(RELEASE_TYPES),
    /** So that a borrower's page finds the loan (PR-UDF-1007). */
    loan_id: ref.optional(),
    application_id: ref.optional(),
    registry_ref: ref.optional(),
    delay_days: z.number().int().min(0).max(36_500),
    compensation_paise: paiseNonNegative,
    released_at: at,
  })
  .loose()
  .superRefine((d, ctx) => {
    if (d.delay_days === 0 && d.compensation_paise > 0)
      ctx.addIssue({ code: "custom", path: ["compensation_paise"], message: "no delay" });
    if (
      (d.release_type === "CERSAI_SATISFIED" || d.release_type === "VAHAN_NOC") &&
      d.registry_ref === undefined
    )
      ctx.addIssue({ code: "custom", path: ["registry_ref"], message: "the registry's reference" });
    noPersonalData(d, ctx);
  });

// ---- The registry --------------------------------------------------------------------------------

/** The §6.5 events, by their Specification name, with §6.5's idempotency keys. */
export const COLLATERAL_EVENTS = Object.freeze({
  CollateralHoldingsShared: domainEventSpec(
    "collateral",
    "CollateralHoldingsShared",
    CollateralHoldingsSharedData,
    ["application_id", "snapshot_id"],
  ),
  CollateralPledgeRequested: domainEventSpec(
    "collateral",
    "CollateralPledgeRequested",
    CollateralPledgeRequestedData,
    ["pledge_request_id"],
  ),
  CollateralPledgeCreated: domainEventSpec(
    "collateral",
    "CollateralPledgeCreated",
    CollateralPledgeCreatedData,
    ["provider", "pledge_ref"],
  ),
  CollateralPledgeFailed: domainEventSpec(
    "collateral",
    "CollateralPledgeFailed",
    CollateralPledgeFailedData,
    ["pledge_request_id", "attempt"],
  ),
  CollateralChargeRegistered: domainEventSpec(
    "collateral",
    "CollateralChargeRegistered",
    CollateralChargeRegisteredData,
    ["registry", "registry_ref"],
  ),
  CollateralValuationUpdated: domainEventSpec(
    "collateral",
    "CollateralValuationUpdated",
    CollateralValuationUpdatedData,
    ["loan_id", "valuation_run_id"],
  ),
  MarginCallRaised: domainEventSpec("collateral", "MarginCallRaised", MarginCallRaisedData, [
    "margin_call_id",
  ]),
  MarginCallCured: domainEventSpec("collateral", "MarginCallCured", MarginCallCuredData, [
    "margin_call_id",
  ]),
  MarginCallLapsed: domainEventSpec("collateral", "MarginCallLapsed", MarginCallLapsedData, [
    "margin_call_id",
  ]),
  CollateralInvoked: domainEventSpec("collateral", "CollateralInvoked", CollateralInvokedData, [
    "provider",
    "invocation_ref",
  ]),
  CollateralReleased: domainEventSpec("collateral", "CollateralReleased", CollateralReleasedData, [
    "collateral_id",
    "release_ref",
  ]),
} satisfies Record<string, DomainEventSpec>);
export type CollateralEventName = keyof typeof COLLATERAL_EVENTS;

/** The idempotency key of one event's data, as `field=value` pairs joined by `|`. */
export function collateralIdempotencyKey(
  name: CollateralEventName,
  data: Record<string, unknown>,
): string {
  return domainIdempotencyKey(COLLATERAL_EVENTS[name], data);
}

// ---- The two APIs (§6.5) -------------------------------------------------------------------------

/** `POST`, Udofin to Finbyx; the `Idempotency-Key` header is required. */
export const COLLATERAL_ELIGIBILITY_QUOTE_PATH = "/v1/collateral/eligibility-quotes";
/** `POST`, Udofin to Finbyx; `{id}` is the margin call; the `Idempotency-Key` header is required. */
export const MARGIN_CALL_CURE_INTENT_PATH = "/v1/margin-calls/{id}/cure-intents";
/** §6.5's budget for both calls. */
export const COLLATERAL_API_BUDGET_MS = 2000;

export const EligibilityQuoteRequest = z
  .object({
    application_id: ref.optional(),
    product_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
    snapshot_id: ref.optional(),
    holdings: securities,
  })
  .strict();
export type EligibilityQuoteRequest = z.infer<typeof EligibilityQuoteRequest>;

const QuoteLine = z
  .object({
    isin: isin.optional(),
    scheme_code: schemeCode.optional(),
    units,
    price,
    haircut: ratio,
    eligible_value_paise: paiseNonNegative,
    /** Why a security counts for nothing (an own share, not Group 1, a cap). */
    excluded_reason: code.optional(),
  })
  .strict();

/**
 * Always labelled `indicative: true` (Part 7.3 step 2): the value and DP are Finbyx's estimate on
 * its cached haircuts, not a sanction. `dp_paise` is never more than `eligible_value_paise`.
 */
export const EligibilityQuoteResponse = z
  .object({
    quote_id: ref,
    indicative: z.literal(true),
    eligible_value_paise: paiseNonNegative,
    dp_paise: paiseNonNegative,
    haircut_version: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/),
    price_as_of: date,
    valid_until: at,
    lines: z.array(QuoteLine).max(500).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.dp_paise > d.eligible_value_paise)
      ctx.addIssue({ code: "custom", path: ["dp_paise"], message: "more than the eligible value" });
  });
export type EligibilityQuoteResponse = z.infer<typeof EligibilityQuoteResponse>;

/**
 * A borrower's chosen cure. A part payment states its amount; a top-up the securities offered; a
 * sell-to-cure the securities to sell.
 */
export const CureIntentRequest = z
  .object({
    method: z.enum(CURE_METHODS),
    amount_paise: paisePositive.optional(),
    securities: securities.optional(),
    requested_at: at,
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.method === "PART_PAYMENT") {
      if (d.amount_paise === undefined)
        ctx.addIssue({ code: "custom", path: ["amount_paise"], message: "the amount to pay" });
      if (d.securities !== undefined)
        ctx.addIssue({ code: "custom", path: ["securities"], message: "a payment names none" });
    } else {
      if (d.securities === undefined)
        ctx.addIssue({ code: "custom", path: ["securities"], message: "the securities" });
      if (d.amount_paise !== undefined)
        ctx.addIssue({ code: "custom", path: ["amount_paise"], message: "only a part payment" });
    }
  });
export type CureIntentRequest = z.infer<typeof CureIntentRequest>;

/** Finbyx decides (§6.5): accepted for processing, or rejected with a reason. */
export const CureIntentResponse = z
  .object({
    cure_intent_id: ref,
    margin_call_id: ref,
    status: z.enum(["ACCEPTED", "REJECTED"]),
    reason: code.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.status === "REJECTED" && d.reason === undefined)
      ctx.addIssue({ code: "custom", path: ["reason"], message: "a rejection gives its reason" });
  });
export type CureIntentResponse = z.infer<typeof CureIntentResponse>;

// ---- The OpenAPI fragment ------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

const API_SCHEMAS = {
  EligibilityQuoteRequest,
  EligibilityQuoteResponse,
  CureIntentRequest,
  CureIntentResponse,
} as const;

/**
 * The OpenAPI 3.1 fragment of the two §6.5 APIs (`paths` and `components.schemas`), generated
 * from the zod schemas above (JSON Schema 2020-12, OpenAPI 3.1's dialect). The cross-field rules
 * (one of ISIN or scheme code, DP within the value, a part payment's amount) and the ISIN check
 * digit live in the zod schemas only: a Pact suite checks shapes against this fragment and the
 * rules against the zod schemas.
 */
export function collateralOpenApi(): JsonObject {
  const schemas: JsonObject = {};
  for (const [name, schema] of Object.entries(API_SCHEMAS)) {
    const json = z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any" });
    delete (json as JsonObject)["$schema"];
    schemas[name] = json;
  }
  const idempotencyKey = {
    name: "Idempotency-Key",
    in: "header",
    required: true,
    schema: { type: "string", minLength: 1, maxLength: 255 },
  };
  const body = (name: string) => ({
    required: true,
    content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
  });
  const ok = (name: string, description: string) => ({
    description,
    content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
  });
  const problem = {
    description: "RFC 9457 problem details",
    content: { "application/problem+json": { schema: { type: "object" } } },
  };
  return {
    openapi: "3.1.0",
    info: { title: "Infrabyx Ecosystem §6.5 collateral APIs", version: COLLATERAL_SCHEMA_VERSION },
    paths: {
      [COLLATERAL_ELIGIBILITY_QUOTE_PATH]: {
        post: {
          operationId: "createEligibilityQuote",
          summary: "An indicative eligible value and drawing power (Udofin to Finbyx, ≤ 2 s)",
          parameters: [idempotencyKey],
          requestBody: body("EligibilityQuoteRequest"),
          responses: {
            "200": ok("EligibilityQuoteResponse", "The indicative quote"),
            "400": problem,
            "422": problem,
          },
        },
      },
      [MARGIN_CALL_CURE_INTENT_PATH]: {
        post: {
          operationId: "createCureIntent",
          summary: "A borrower's chosen cure for a margin call (Udofin to Finbyx, ≤ 2 s)",
          parameters: [
            idempotencyKey,
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: body("CureIntentRequest"),
          responses: {
            "200": ok("CureIntentResponse", "Finbyx's decision on the intent"),
            "400": problem,
            "404": problem,
            "422": problem,
          },
        },
      },
    },
    components: { schemas },
  };
}
