import { describe, expect, it } from "vitest";
import { REGULATED_MESSAGE_EVENTS, isRegulatedMessage } from "./regulated.js";

describe("regulated messages (Ecosystem Spec §3.6; G5)", () => {
  it("lists the Spec's 19 + 25 + 11 + 2 + 2 + 1 + 1 + 4 + 3 names once each", () => {
    expect(REGULATED_MESSAGE_EVENTS).toHaveLength(68);
    expect(new Set(REGULATED_MESSAGE_EVENTS).size).toBe(68);
  });
  it("R1-D-701 adds the two transfer messages and the lender's charge (PR-073, #379)", () => {
    expect(REGULATED_MESSAGE_EVENTS.slice(-3)).toEqual([
      "LoanTransferred",
      "ServicerChanged",
      "ChargePosted",
    ]);
    expect(isRegulatedMessage("in.infrabyx.colending.LoanTransferred.v1")).toBe(true);
    expect(isRegulatedMessage("in.infrabyx.servicing.PaymentBounced.v1")).toBe(false);
  });
  it("R1-D-697 adds the lender's answers and the data protection request (v1.6, #386)", () => {
    expect(REGULATED_MESSAGE_EVENTS.slice(-7, -3)).toEqual([
      "ServiceRequestAnswered",
      "MandateRevocationAnswered",
      "CustomerDueDiligenceCompleted",
      "DataPrincipalRequest",
    ]);
  });
  it("R1-D-694 adds the borrower's answer to an invitation to conciliate (v1.6, PR-086)", () => {
    expect(REGULATED_MESSAGE_EVENTS.at(-8)).toBe("ADRInvitationAnswered");
    expect(isRegulatedMessage("in.infrabyx.adr.ADRInvitationAnswered.v1")).toBe(true);
  });
  it("R1-D-350 adds DisbursementFailed (PR-053, owner-approved 29 Nov 2026)", () => {
    expect(REGULATED_MESSAGE_EVENTS.at(-9)).toBe("DisbursementFailed");
    expect(isRegulatedMessage("in.infrabyx.servicing.DisbursementFailed.v1")).toBe(true);
  });
  it("R1-D-236 adds v1.6's execution pack and cooling-off exit answer (PR-047, owner-approved)", () => {
    expect(REGULATED_MESSAGE_EVENTS.slice(-11, -9)).toEqual([
      "ExecutionPackIssued",
      "CoolingOffExitAnswered",
    ]);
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
