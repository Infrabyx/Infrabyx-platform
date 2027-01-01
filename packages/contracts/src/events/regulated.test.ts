import { describe, expect, it } from "vitest";
import { REGULATED_MESSAGE_EVENTS, isRegulatedMessage } from "./regulated.js";

/** As it was before the two that are proposed (PR-134), v1.9's two (PR-131) and v1.8's three. */
const UNTIL_V19 = REGULATED_MESSAGE_EVENTS.slice(0, -2);
const UNTIL_V18 = UNTIL_V19.slice(0, -2);
const UNTIL_V17 = UNTIL_V18.slice(0, -3);

describe("regulated messages (Ecosystem Spec §3.6; G5)", () => {
  it("lists the Spec's 19 + 25 + 11 + 2 + 2 + 1 + 1 + 4 + 3 + 3 + 2 + 2 names once each", () => {
    expect(REGULATED_MESSAGE_EVENTS).toHaveLength(75);
    expect(new Set(REGULATED_MESSAGE_EVENTS).size).toBe(75);
  });
  it("R1-D-837 adds a member's yes to stand surety, and the society's answer (PR-134, proposed)", () => {
    expect(REGULATED_MESSAGE_EVENTS.slice(-2)).toEqual(["SuretyOffered", "SuretyAnswered"]);
  });
  it("R1-D-831 adds the question before a lender pays somebody else, and its answer (PR-131)", () => {
    expect(UNTIL_V19.slice(-2)).toEqual([
      "PayeeConfirmationRequested",
      "PayeeConfirmationAnswered",
    ]);
  });
  it("R1-D-820 adds the three of v1.8: a receipt taken back, a loan open again, a notice of sale", () => {
    expect(UNTIL_V18.slice(-3)).toEqual([
      "PaymentReversed",
      "LoanReopened",
      "CollateralSaleNoticeGiven",
    ]);
    expect(isRegulatedMessage("in.infrabyx.payments.PaymentReversed.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.recovery.RecoveryFeedItemSent.v1")).toBe(false);
  });
  it("R1-D-701 adds the two transfer messages and the lender's charge (PR-073, #379)", () => {
    expect(UNTIL_V17.slice(-3)).toEqual(["LoanTransferred", "ServicerChanged", "ChargePosted"]);
    expect(isRegulatedMessage("in.infrabyx.colending.LoanTransferred.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.servicing.PaymentBounced.v1")).toBe(false);
  });
  it("R1-D-697 adds the lender's answers and the data protection request (v1.6, #386)", () => {
    expect(UNTIL_V17.slice(-7, -3)).toEqual([
      "ServiceRequestAnswered",
      "MandateRevocationAnswered",
      "CustomerDueDiligenceCompleted",
      "DataPrincipalRequest",
    ]);
  });
  it("R1-D-694 adds the borrower's answer to an invitation to conciliate (v1.6, PR-086)", () => {
    expect(UNTIL_V17.at(-8)).toBe("ADRInvitationAnswered");
    expect(isRegulatedMessage("in.infrabyx.adr.ADRInvitationAnswered.v1")).toBe(true);
  });
  it("R1-D-350 adds DisbursementFailed (PR-053, owner-approved 29 Nov 2026)", () => {
    expect(UNTIL_V17.at(-9)).toBe("DisbursementFailed");
    expect(isRegulatedMessage("in.infrabyx.servicing.DisbursementFailed.v1")).toBe(true);
  });
  it("R1-D-236 adds v1.6's execution pack and cooling-off exit answer (PR-047, owner-approved)", () => {
    expect(UNTIL_V17.slice(-11, -9)).toEqual(["ExecutionPackIssued", "CoolingOffExitAnswered"]);
    expect(isRegulatedMessage("in.infrabyx.origination.ExecutionPackIssued.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.servicing.CoolingOffExitAnswered.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.servicing.CoolingOffExitRequested.v1")).toBe(false);
  });
  it("R1-D-70 adds v1.3's provisioning request and failure (PR-040, #105)", () => {
    expect(isRegulatedMessage("in.infrabyx.ops.ProvisioningRequested.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.ops.ProvisioningFailed.v1")).toBe(true);
  });
  it("matches an Ecosystem type by its event name only", () => {
    expect(isRegulatedMessage("in.infrabyx.origination.DecisionMade.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.platform.ExportCompleted.v2")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.origination.ApplicationSubmitted.v1")).toBe(false);
    expect(isRegulatedMessage("in.ld.hello.DecisionMade.v1")).toBe(false);
    expect(isRegulatedMessage("DecisionMade")).toBe(false);
  });
});
