// Regulated messages (Ecosystem Spec v1.2 §3.6): events that carry RFC 9421 in transit and a
// detached JWS over the CloudEvent, stored with it (`signRegulatedMessage` in @infrabyx/crypto,
// G5, R1-D-08). The names are the Spec's, in its order: v1.0, then v1.1, v1.2 and v1.3, the two
// of v1.6 the owner approved in PR-047 (20 Nov 2026), signed from the next contracts minor while
// the owner's process publishes the Specification text (R1-D-236), and `DisbursementFailed`, which
// the owner approved in PR-053 (29 Nov 2026; R1-D-347 (5)), signed from contracts 1.60.0. The three
// of PR-073 were approved on 28 Dec 2026 (#379; R1-D-701); they go into the Specification's next text.
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";

export const REGULATED_MESSAGE_EVENTS = Object.freeze([
  "DecisionMade",
  "KFSIssued",
  "SanctionLetterIssued",
  "ESignCompleted",
  "EStampCompleted",
  "LoanDisbursed",
  "CollateralPledgeCreated",
  "MarginCallRaised",
  "CollateralInvoked",
  "CollateralReleased",
  "ClassificationSynced",
  "SettlementApproved",
  "SettlementOfferIssued",
  "LegalNoticeIssued",
  "ADRReferralCreated",
  "ADRConsentRecorded",
  "ADROutcomeRecorded",
  "OrderRecorded",
  "RecoveryReceiptPosted",
  // v1.1
  "ReturnApproved",
  "ReturnFiled",
  "BureauFileSubmitted",
  "FinancialStatementsApproved",
  "InterestCertificateIssued",
  "CapitalRatioComputed",
  "LimitBreached",
  "ExternalAccessGranted",
  "ExternalAccessRevoked",
  "ResolutionPassed",
  "ShareCapitalPosted",
  "GroupCollectionPosted",
  "AssetAcquired",
  "SecurityReceiptIssued",
  "ServicerRemittanceMade",
  "ExportCompleted",
  "EntitlementChanged",
  "InvoiceIssued",
  "SubscriptionPaymentReceived",
  "LenderDealApproved",
  "LenderDealActivated",
  "LenderDealSuspended",
  "LenderDealTerminated",
  "TenantProvisioned",
  "PolicyIssued",
  // v1.2
  "AgreementExecuted",
  "CourtOrderRecorded",
  "SigningRequestCompleted",
  "StampInstrumentVerified",
  "SystemOfRecordSwitched",
  "TenantRegistered",
  "MarketplacePayoutSettled",
  "MarketplaceTransferInstructed",
  "ServiceCreditIssued",
  "WhiteLabelTenantProvisioned",
  "WhiteLabelTenantExited",
  // v1.3 (PR-040, OWNER-QUESTIONS #105; R1-D-70)
  "ProvisioningRequested",
  "ProvisioningFailed",
  // v1.6 (PR-047, owner-approved 20 Nov 2026; R1-D-233)
  "ExecutionPackIssued",
  "CoolingOffExitAnswered",
  // PR-053 (owner-approved 29 Nov 2026; R1-D-347 (5), R1-D-350)
  "DisbursementFailed",
  // v1.6 §6.9 (PR-086, filed on the owner's order of 28 Dec 2026; R1-D-694)
  "ADRInvitationAnswered",
  // v1.6 §6.2, §6.3, §6.4 and §6.14 (PR-068 to PR-070, PR-072; owner, 28 Dec 2026, #386; R1-D-697)
  "ServiceRequestAnswered",
  "MandateRevocationAnswered",
  "CustomerDueDiligenceCompleted",
  "DataPrincipalRequest",
  // PR-073 (owner-approved 28 Dec 2026, #379; R1-D-701)
  "LoanTransferred",
  "ServicerChanged",
  "ChargePosted",
  // v1.8 (owner, 31 Dec 2026; R1-D-815, R1-D-820)
  "PaymentReversed",
  "LoanReopened",
  "CollateralSaleNoticeGiven",
  // v1.9 (owner, 1 Jan 2027; PR-131): the question before a lender pays somebody else, and the borrower's answer
  "PayeeConfirmationRequested",
  "PayeeConfirmationAnswered",
  // Proposed (PR-134, question #434): a member stands surety for another, and the society's answer
  "SuretyOffered",
  "SuretyAnswered",
] as const);
export type RegulatedMessageEvent = (typeof REGULATED_MESSAGE_EVENTS)[number];

const NAMES: ReadonlySet<string> = new Set(REGULATED_MESSAGE_EVENTS);

/** True when an Ecosystem `type` (`in.infrabyx.<domain>.<Event>.v<n>`) names a regulated message. */
export function isRegulatedMessage(type: string): boolean {
  if (!ECOSYSTEM_TYPE_REGEX.test(type)) return false;
  return NAMES.has(type.split(".")[3] as string);
}
