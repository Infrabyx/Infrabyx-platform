// #386 (R1-D-697): what a borrower asks through an LSP and the lender's answers. Synthetic values.
import { describe, expect, it } from "vitest";
import {
  DataPrincipalRequestData,
  isDataPrincipalAnswer,
  isRegulatedMessage,
  mandateRevocationAllows,
  REQUEST_EVENTS,
  requestIdempotencyKey,
  requestSubject,
  type RequestEventName,
} from "./index.js";

const T = "2026-12-28T09:30:00+05:30";
const LATER = "2026-12-31T18:00:00+05:30";
const samples = {
  ServiceRequestRaised: {
    request_id: "srq_1",
    loan_id: "loan_1",
    type: "REFUND",
    requested_at: T,
    // A 12-digit bank reference is no Aadhaar number.
    input: { reason: "DUPLICATE_PAYMENT", utr: "234123412346", amount_paise: 45_000 },
    respond_by: LATER,
  },
  ServiceRequestAnswered: {
    request_id: "srq_1",
    outcome: "ANSWERED",
    message: "We pay it back to the account it came from, in five working days.",
    document_ids: ["doc_1"],
    answered_at: LATER,
  },
  MandateRevocationRequested: { lsp_mandate_ref: "mnd_1", loan_id: "loan_1", requested_at: T },
  MandateRevocationAnswered: {
    lsp_mandate_ref: "mnd_1",
    requested_at: T,
    outcome: "CANCEL",
    answered_at: LATER,
  },
  CustomerDueDiligenceCompleted: {
    customer_ref: "cus_1",
    kyc_level: "FULL_CDD",
    method: "V_CIP",
    completed_at: T,
  },
  DataPrincipalRequest: {
    request_id: "dpr_1",
    type: "CORRECTION",
    party_ref: "pty_1",
    scope: ["CONTACT_DETAILS"],
    received_at: T,
    forwarded_at: LATER,
    due: "2027-01-27",
  },
  GrievanceBorrowerResponded: {
    grievance_id: "grv_1",
    seq: 2,
    kind: "MESSAGE",
    // The complaint record holds the borrower's own words, numbers included.
    text: "Please call me on 9876543210.",
    at: T,
  },
} satisfies Record<RequestEventName, Record<string, unknown>>;
const ok = (n: RequestEventName, over: Record<string, unknown> = {}) =>
  REQUEST_EVENTS[n].schema.safeParse({ ...samples[n], ...over }).success;

describe("@IPB-01 a borrower's requests and the lender's answers (Ecosystem Spec v1.6; #386)", () => {
  it("each event has its type, its key, its subject and its signature as the Specification says", () => {
    const seen = Object.fromEntries(
      (Object.keys(REQUEST_EVENTS) as RequestEventName[]).map((n) => {
        expect(ok(n), n).toBe(true);
        const { type, regulated, direction } = REQUEST_EVENTS[n];
        expect(isRegulatedMessage(type), n).toBe(regulated);
        const d = samples[n];
        return [
          type,
          [direction, regulated ? "signed" : "", requestSubject(d), requestIdempotencyKey(n, d)],
        ];
      }),
    );
    expect(seen).toEqual({
      "in.infrabyx.servicing.ServiceRequestRaised.v1": [
        "LSP_TO_LENDER",
        "",
        "srq_1",
        "request_id=srq_1",
      ],
      "in.infrabyx.servicing.ServiceRequestAnswered.v1": [
        "LENDER_TO_LSP",
        "signed",
        "srq_1",
        "request_id=srq_1|outcome=ANSWERED",
      ],
      "in.infrabyx.payments.MandateRevocationRequested.v1": [
        "LSP_TO_LENDER",
        "",
        "mnd_1",
        `lsp_mandate_ref=mnd_1|requested_at=${T}`,
      ],
      "in.infrabyx.payments.MandateRevocationAnswered.v1": [
        "LENDER_TO_LSP",
        "signed",
        "mnd_1",
        `lsp_mandate_ref=mnd_1|requested_at=${T}|outcome=CANCEL`,
      ],
      "in.infrabyx.origination.CustomerDueDiligenceCompleted.v1": [
        "LENDER_TO_LSP",
        "signed",
        "cus_1",
        `completed_at=${T}|customer_ref=cus_1`,
      ],
      "in.infrabyx.privacy.DataPrincipalRequest.v1": [
        "BOTH",
        "signed",
        "dpr_1",
        "request_id=dpr_1",
      ],
      "in.infrabyx.grievance.GrievanceBorrowerResponded.v1": [
        "LSP_TO_LENDER",
        "",
        "grv_1",
        "grievance_id=grv_1|seq=2",
      ],
    });
    expect(() => requestSubject({ loan_id: "loan_1" })).toThrow(RangeError);
  });

  it("no personal data in a request, and no link in the lender's words", () => {
    const input = (v: Record<string, unknown>) => ok("ServiceRequestRaised", { input: v });
    expect(input({})).toBe(true);
    expect(input({ new_mobile: "9876543210" })).toBe(false);
    expect(input({ note: "write to someone@example.test" })).toBe(false);
    expect(input({ nested: { a: 1 } })).toBe(false);
    expect(input({ "New Mobile": "x" })).toBe(false);
    expect(ok("ServiceRequestRaised", { respond_by: "2026-12-27T00:00:00Z" })).toBe(false);
    for (const message of ["Pay at https://pay.example.test/x", "upi:pay?pa=x", ""])
      expect(ok("ServiceRequestAnswered", { message }), message).toBe(false);
    expect(ok("GrievanceBorrowerResponded", { text: undefined })).toBe(false);
    expect(ok("GrievanceBorrowerResponded", { text: undefined, kind: "WITHDRAWN" })).toBe(true);
  });

  it("a mandate is cancelled on CANCEL for that very request only", () => {
    const { schema } = REQUEST_EVENTS.MandateRevocationAnswered;
    const ask = samples.MandateRevocationRequested;
    const may = (over: Record<string, unknown> = {}) =>
      mandateRevocationAllows(
        ask,
        schema.parse({ ...samples.MandateRevocationAnswered, ...over }) as never,
      );
    expect(may()).toBe(true);
    expect(may({ requested_at: "2026-12-28T04:00:00Z" })).toBe(true); // the same moment
    expect(may({ requested_at: "2026-12-27T04:00:00Z" })).toBe(false);
    expect(may({ lsp_mandate_ref: "mnd_2" })).toBe(false);
    expect(may({ outcome: "REPLACE_FIRST" })).toBe(false);
    expect(may({ outcome: "KEEP", reason: "An instalment is due tomorrow." })).toBe(false);
    expect(ok("MandateRevocationAnswered", { outcome: "KEEP" })).toBe(false);
    expect(ok("MandateRevocationAnswered", { outcome: "CANCELLED" })).toBe(false);
  });

  it("completed due diligence carries one reference and no KYC data", () => {
    const n = "CustomerDueDiligenceCompleted";
    expect(ok(n, { application_id: "app_1" })).toBe(false);
    expect(ok(n, { customer_ref: undefined })).toBe(false);
    expect(ok(n, { customer_ref: undefined, application_id: "app_1" })).toBe(true);
    expect(ok(n, { kyc_identifier: "KIN_1" })).toBe(false);
    expect(ok(n, { method: "OTP_EKYC" })).toBe(false);
  });

  it("one event name asks and answers a data protection request", () => {
    const ask = DataPrincipalRequestData.parse(samples.DataPrincipalRequest);
    expect(isDataPrincipalAnswer(ask)).toBe(false);
    const answer = {
      request_id: "dpr_1",
      status: "REFUSED",
      reason: "We must keep it.",
      at: LATER,
    };
    const read = DataPrincipalRequestData.parse(answer);
    expect(isDataPrincipalAnswer(read)).toBe(true);
    expect(requestIdempotencyKey("DataPrincipalRequest", read)).toBe(
      "request_id=dpr_1|status=REFUSED",
    );
    const n = "DataPrincipalRequest";
    // Neither a request nor an answer.
    expect(ok(n, { status: "LATER" })).toBe(false);
    expect(REQUEST_EVENTS[n].schema.safeParse({ request_id: "dpr_1", at: T }).success).toBe(false);
    expect(ok(n, { scope: [] })).toBe(false);
    expect(ok(n, { due: "2026-12-27" })).toBe(false);
    expect(ok(n, { forwarded_at: "2026-12-28T03:00:00Z" })).toBe(false);
    expect(ok(n, { new_value: "someone@example.test" })).toBe(false);
  });
});
