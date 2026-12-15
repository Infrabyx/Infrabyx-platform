// PR-FBX-908 (R1-D-430, R1-D-432): the §6.5 collateral events, the two APIs and their OpenAPI 3.1
// fragment. Synthetic references; the ISINs are public listed-share identifiers, not personal data.
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import { isRegulatedMessage } from "./regulated.js";
import {
  COLLATERAL_ELIGIBILITY_QUOTE_PATH,
  COLLATERAL_EVENTS,
  CollateralChargeRegisteredData,
  CollateralHoldingsSharedData,
  CollateralInvokedData,
  CollateralPledgeCreatedData,
  CollateralPledgeFailedData,
  CollateralPledgeRequestedData,
  CollateralReleasedData,
  CollateralValuationUpdatedData,
  collateralIdempotencyKey,
  collateralOpenApi,
  collateralPersonalDataProblems,
  CureIntentRequest,
  CureIntentResponse,
  EligibilityQuoteRequest,
  EligibilityQuoteResponse,
  isinValid,
  MARGIN_CALL_CURE_INTENT_PATH,
  MarginCallCuredData,
  MarginCallLapsedData,
  MarginCallRaisedData,
} from "./collateral-events.js";

const T = "2026-12-12T09:30:00+05:30";
const A = "INE002A01018";
const B = "INE009A01021";
const holdings = [
  { isin: A, units: "120" },
  { scheme_code: "119551", units: "1520.3456" },
];

const examples = {
  CollateralHoldingsShared: {
    application_id: "app_01JA",
    snapshot_id: "snap_01",
    source: "CDSL_LAS",
    as_of: "2026-12-11",
    consent_ref: "cns_01JA",
    holdings,
  },
  CollateralPledgeRequested: {
    pledge_request_id: "plr_01",
    application_id: "app_01JA",
    rail: "CDSL",
    securities: [{ isin: A, units: "100" }],
    pledgee_ref: "dp_pledgee_01",
    agreement_no: "agr_las_01",
    deadline: "2026-12-13T18:00:00+05:30",
  },
  CollateralPledgeCreated: {
    provider: "CDSL",
    pledge_ref: "cdsl_psn_000123",
    pledge_request_id: "plr_01",
    collateral_id: "col_01",
    loan_id: "loan_01",
    securities: [{ isin: A, units: "100" }],
    evidence_sha256: "d".repeat(64),
    confirmed_at: T,
  },
  CollateralPledgeFailed: {
    pledge_request_id: "plr_01",
    attempt: 1,
    state: "REJECTED",
    reason: "DP_REJECTED_INSUFFICIENT_BALANCE",
    retry_allowed: true,
    failed_at: T,
  },
  CollateralChargeRegistered: {
    registry: "CERSAI",
    registry_ref: "cersai_400012345678",
    charge_type: "MORTGAGE",
    collateral_id: "col_02",
    loan_id: "loan_02",
    registered_at: T,
  },
  CollateralValuationUpdated: {
    loan_id: "loan_01",
    valuation_run_id: "val_2026_12_12",
    value_paise: 3_000_000_00,
    price_source: "EQUITY_BHAVCOPY",
    price_as_of: "2026-12-11",
    haircut_version: "hc-2026.12",
    dp_paise: 1_500_000_00,
    ltv: "0.42",
    freeze: false,
    valued_at: T,
  },
  MarginCallRaised: {
    margin_call_id: "mc_01",
    loan_id: "loan_01",
    ltv: "0.56",
    permitted_ltv: "0.5",
    shortfall_paise: 18_000_000,
    cure_options: ["TOP_UP", "PART_PAYMENT", "SELL_TO_CURE"],
    cure_deadline: "2026-12-21T18:00:00+05:30",
    basis: "CF_106_1",
    raised_at: T,
  },
  MarginCallCured: {
    margin_call_id: "mc_01",
    loan_id: "loan_01",
    method: "PART_PAYMENT",
    cured_at: T,
    post_cure_ltv: "0.48",
  },
  MarginCallLapsed: {
    margin_call_id: "mc_02",
    loan_id: "loan_01",
    shortfall_paise: 18_000_000,
    next_step: "INVOCATION_REVIEW",
    freeze: true,
    lapsed_at: T,
  },
  CollateralInvoked: {
    provider: "CDSL",
    invocation_ref: "inv_01",
    collateral_id: "col_01",
    loan_id: "loan_01",
    securities: [{ isin: A, units: "40" }],
    proceeds_paise: 11_000_000,
    notice_ref: "ntc_01",
    invoked_at: T,
  },
  CollateralReleased: {
    collateral_id: "col_01",
    release_ref: "rel_01",
    release_type: "PLEDGE_CLOSED",
    delay_days: 0,
    compensation_paise: 0,
    released_at: T,
  },
} as const;

const SCHEMAS = {
  CollateralHoldingsShared: CollateralHoldingsSharedData,
  CollateralPledgeRequested: CollateralPledgeRequestedData,
  CollateralPledgeCreated: CollateralPledgeCreatedData,
  CollateralPledgeFailed: CollateralPledgeFailedData,
  CollateralChargeRegistered: CollateralChargeRegisteredData,
  CollateralValuationUpdated: CollateralValuationUpdatedData,
  MarginCallRaised: MarginCallRaisedData,
  MarginCallCured: MarginCallCuredData,
  MarginCallLapsed: MarginCallLapsedData,
  CollateralInvoked: CollateralInvokedData,
  CollateralReleased: CollateralReleasedData,
} as const;

const quoteRequest = { product_code: "LAS", application_id: "app_01JA", holdings };
const quoteResponse = {
  quote_id: "qte_01",
  indicative: true,
  eligible_value_paise: 2_000_000_00,
  dp_paise: 1_000_000_00,
  haircut_version: "hc-2026.12",
  price_as_of: "2026-12-11",
  valid_until: "2026-12-12T23:59:59+05:30",
  lines: [
    {
      isin: A,
      units: "120",
      price: "1250.5",
      haircut: "0.5",
      eligible_value_paise: 7_503_000_00,
    },
  ],
};

describe("@IPB-01 §6.5 collateral events (PR-FBX-908)", () => {
  it("registers the eleven §6.5 events with their keys; the four signed ones are regulated", () => {
    expect(Object.keys(COLLATERAL_EVENTS)).toHaveLength(11);
    const signed = [
      "CollateralPledgeCreated",
      "MarginCallRaised",
      "CollateralInvoked",
      "CollateralReleased",
    ];
    for (const [name, spec] of Object.entries(COLLATERAL_EVENTS)) {
      expect(spec.type).toBe(`in.infrabyx.collateral.${name}.v1`);
      expect(spec.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(spec.regulated, name).toBe(signed.includes(name));
      expect(isRegulatedMessage(spec.type)).toBe(signed.includes(name));
      expect(spec.schema).toBe(SCHEMAS[name as keyof typeof SCHEMAS]);
    }
    expect(
      collateralIdempotencyKey("CollateralPledgeCreated", examples.CollateralPledgeCreated),
    ).toBe("provider=CDSL|pledge_ref=cdsl_psn_000123");
    expect(
      collateralIdempotencyKey("CollateralPledgeFailed", examples.CollateralPledgeFailed),
    ).toBe("pledge_request_id=plr_01|attempt=1");
    expect(COLLATERAL_EVENTS.CollateralReleased.idempotency).toEqual([
      "collateral_id",
      "release_ref",
    ]);
  });

  it("every example parses and keeps an unknown field", () => {
    for (const [name, data] of Object.entries(examples)) {
      const schema = SCHEMAS[name as keyof typeof SCHEMAS];
      expect(schema.safeParse(data).success, name).toBe(true);
      expect(schema.parse({ ...data, x_note: "kept" })).toMatchObject({ x_note: "kept" });
    }
  });

  it("checks an ISIN's check digit and refuses a security named twice or both ways", () => {
    expect(isinValid(A)).toBe(true);
    expect(isinValid(B)).toBe(true);
    expect(isinValid("INE002A01019")).toBe(false);
    expect(isinValid("US0378331005")).toBe(false);
    const h = examples.CollateralHoldingsShared;
    const bad = (holdings: unknown) => CollateralHoldingsSharedData.safeParse({ ...h, holdings });
    expect(bad([{ isin: "INE002A01019", units: "1" }]).success).toBe(false);
    expect(
      bad([
        { isin: A, units: "1" },
        { isin: A, units: "2" },
      ]).success,
    ).toBe(false);
    expect(bad([{ isin: A, scheme_code: "119551", units: "1" }]).success).toBe(false);
    expect(bad([{ units: "1" }]).success).toBe(false);
    expect(bad([{ isin: A, units: "-1" }]).success).toBe(false);
    expect(bad([{ isin: A, units: "0" }]).success).toBe(false);
    expect(bad([{ isin: A, units: "1.12345" }]).success).toBe(false);
    expect(bad([{ isin: A, units: "1", folio: "x" }]).success).toBe(false);
    expect(bad([]).success).toBe(false);
  });

  it("a failed pledge is only in a failure state; a pledge request names a loan or an application", () => {
    const f = examples.CollateralPledgeFailed;
    for (const state of ["REJECTED", "EXPIRED", "FAILED"])
      expect(CollateralPledgeFailedData.safeParse({ ...f, state }).success).toBe(true);
    for (const state of ["CONFIRMED", "PENDING_DP_APPROVAL"])
      expect(CollateralPledgeFailedData.safeParse({ ...f, state }).success).toBe(false);
    const { application_id: _, ...noRef } = examples.CollateralPledgeRequested;
    expect(CollateralPledgeRequestedData.safeParse(noRef).success).toBe(false);
    expect(CollateralPledgeRequestedData.safeParse({ ...noRef, loan_id: "loan_01" }).success).toBe(
      true,
    );
  });

  it("a gold packet states its weight; the others their securities", () => {
    const p = examples.CollateralPledgeCreated;
    const { securities: _, ...gold } = { ...p, provider: "GOLD_PACKET", weight_grams: "42.125" };
    expect(CollateralPledgeCreatedData.safeParse(gold).success).toBe(true);
    expect(
      CollateralPledgeCreatedData.safeParse({ ...gold, weight_grams: undefined }).success,
    ).toBe(false);
    expect(CollateralPledgeCreatedData.safeParse({ ...p, provider: "GOLD_PACKET" }).success).toBe(
      false,
    );
    const { securities: _s, ...none } = p;
    expect(CollateralPledgeCreatedData.safeParse(none).success).toBe(false);
  });

  it("valuations, margin calls and releases keep their arithmetic", () => {
    const v = examples.CollateralValuationUpdated;
    expect(
      CollateralValuationUpdatedData.safeParse({ ...v, dp_paise: v.value_paise + 1 }).success,
    ).toBe(false);
    expect(CollateralValuationUpdatedData.safeParse({ ...v, ltv: "42%" }).success).toBe(false);
    const m = examples.MarginCallRaised;
    expect(MarginCallRaisedData.safeParse({ ...m, ltv: "0.5" }).success).toBe(false);
    expect(
      MarginCallRaisedData.safeParse({ ...m, cure_options: ["TOP_UP", "TOP_UP"] }).success,
    ).toBe(false);
    expect(MarginCallRaisedData.safeParse({ ...m, cure_deadline: m.raised_at }).success).toBe(
      false,
    );
    // PR-FBX-978 (7), R1-D-474: a shortfall due at once (CF para 106(1)) has the call as its deadline.
    const now = { ...m, due_immediately: true, cure_deadline: m.raised_at };
    expect(MarginCallRaisedData.safeParse(now).success).toBe(true);
    expect(
      MarginCallRaisedData.safeParse({
        ...now,
        cure_deadline: new Date(Date.parse(m.raised_at)).toISOString(),
      }).success,
    ).toBe(true);
    expect(MarginCallRaisedData.safeParse({ ...m, due_immediately: true }).success).toBe(false);
    expect(MarginCallRaisedData.safeParse({ ...m, due_immediately: false }).success).toBe(true);
    expect(
      MarginCallRaisedData.safeParse({ ...m, due_immediately: false, cure_deadline: m.raised_at })
        .success,
    ).toBe(false);
    expect(MarginCallRaisedData.safeParse({ ...now, due_immediately: "yes" }).success).toBe(false);
    expect(
      MarginCallLapsedData.safeParse({ ...examples.MarginCallLapsed, next_step: "INVOKED" })
        .success,
    ).toBe(false);
    const r = examples.CollateralReleased;
    expect(CollateralReleasedData.safeParse({ ...r, compensation_paise: 500 }).success).toBe(false);
    expect(
      CollateralReleasedData.safeParse({ ...r, delay_days: 2, compensation_paise: 500 }).success,
    ).toBe(true);
    expect(CollateralReleasedData.safeParse({ ...r, release_type: "VAHAN_NOC" }).success).toBe(
      false,
    );
    expect(
      CollateralReleasedData.safeParse({
        ...r,
        release_type: "VAHAN_NOC",
        registry_ref: "vahan_01",
      }).success,
    ).toBe(true);
    const i = examples.CollateralInvoked;
    expect(CollateralInvokedData.safeParse({ ...i, weight_grams: "10" }).success).toBe(false);
  });

  it("refuses raw PII anywhere, unknown fields included; figures are not read", () => {
    for (const bad of ["ABCPE1234F", "someone@example.com", "+91 9876543210"])
      for (const [name, data] of Object.entries(examples))
        expect(
          SCHEMAS[name as keyof typeof SCHEMAS].safeParse({ ...data, x_note: `see ${bad}` })
            .success,
          `${name} ${bad}`,
        ).toBe(false);
    // Ten-digit units starting 9 are a quantity, not a phone number.
    const h = {
      ...examples.CollateralHoldingsShared,
      holdings: [{ isin: A, units: "9876543210" }],
    };
    expect(CollateralHoldingsSharedData.safeParse(h).success).toBe(true);
    expect(collateralPersonalDataProblems({ x: "9876543210" })).toHaveLength(1);
    expect(
      CollateralPledgeFailedData.safeParse({
        ...examples.CollateralPledgeFailed,
        reason: "Ravi Kumar",
      }).success,
    ).toBe(false);
  });
});

describe("@IPB-01 §6.5 collateral APIs and their OpenAPI 3.1 fragment (PR-FBX-908)", () => {
  it("the eligibility quote is indicative, its DP within the eligible value", () => {
    expect(EligibilityQuoteRequest.safeParse(quoteRequest).success).toBe(true);
    expect(EligibilityQuoteResponse.safeParse(quoteResponse).success).toBe(true);
    expect(
      EligibilityQuoteResponse.safeParse({ ...quoteResponse, indicative: false }).success,
    ).toBe(false);
    expect(
      EligibilityQuoteResponse.safeParse({ ...quoteResponse, dp_paise: 2_000_000_01 }).success,
    ).toBe(false);
  });

  it("a cure intent states the amount of a part payment or the securities of the others", () => {
    expect(
      CureIntentRequest.safeParse({
        method: "PART_PAYMENT",
        amount_paise: 18_000_000,
        requested_at: T,
      }).success,
    ).toBe(true);
    expect(CureIntentRequest.safeParse({ method: "PART_PAYMENT", requested_at: T }).success).toBe(
      false,
    );
    const topUp = { method: "TOP_UP", securities: [{ isin: B, units: "10" }], requested_at: T };
    expect(CureIntentRequest.safeParse(topUp).success).toBe(true);
    expect(CureIntentRequest.safeParse({ ...topUp, amount_paise: 1 }).success).toBe(false);
    expect(CureIntentRequest.safeParse({ method: "SELL_TO_CURE", requested_at: T }).success).toBe(
      false,
    );
    const r = { cure_intent_id: "ci_01", margin_call_id: "mc_01", status: "REJECTED" };
    expect(CureIntentResponse.safeParse(r).success).toBe(false);
    expect(CureIntentResponse.safeParse({ ...r, reason: "DEADLINE_PASSED" }).success).toBe(true);
  });

  it("is an OpenAPI 3.1 fragment of both paths, each POST requiring Idempotency-Key", () => {
    const doc = collateralOpenApi() as {
      openapi: string;
      paths: Record<string, { post: { parameters: { name: string; required: boolean }[] } }>;
      components: { schemas: Record<string, unknown> };
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).sort()).toEqual(
      [COLLATERAL_ELIGIBILITY_QUOTE_PATH, MARGIN_CALL_CURE_INTENT_PATH].sort(),
    );
    for (const p of Object.values(doc.paths))
      expect(p.post.parameters).toContainEqual(
        expect.objectContaining({ name: "Idempotency-Key", required: true }),
      );
    const refs = JSON.stringify(doc.paths).match(/#\/components\/schemas\/[A-Za-z]+/g) ?? [];
    for (const r of refs) expect(doc.components.schemas).toHaveProperty(r.split("/").pop()!);
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });

  it("its schemas are valid JSON Schema 2020-12 and agree with zod on the examples' shapes", () => {
    const { components } = collateralOpenApi() as {
      components: { schemas: Record<string, object> };
    };
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    const cases: [string, unknown, boolean][] = [
      ["EligibilityQuoteRequest", quoteRequest, true],
      ["EligibilityQuoteResponse", quoteResponse, true],
      ["CureIntentRequest", { method: "PART_PAYMENT", amount_paise: 1, requested_at: T }, true],
      [
        "CureIntentResponse",
        { cure_intent_id: "ci_01", margin_call_id: "mc_01", status: "ACCEPTED" },
        true,
      ],
      ["EligibilityQuoteRequest", { ...quoteRequest, extra: 1 }, false],
      ["EligibilityQuoteResponse", { ...quoteResponse, indicative: false }, false],
      ["CureIntentRequest", { method: "WAIVE", requested_at: T }, false],
    ];
    for (const [name, data, ok] of cases) {
      const validate = ajv.compile(components.schemas[name]!);
      expect(validate(data), `${name} ${JSON.stringify(validate.errors)}`).toBe(ok);
    }
  });
});
