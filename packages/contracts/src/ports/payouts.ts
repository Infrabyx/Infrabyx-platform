// PAYOUTS port (IPB-01 PAYOUTS; Finbyx PR-FBX-29, R1-D-52). Disbursement to customers and vendors.
// The first adapter is Cashfree Payouts (R1-D-782), off and tried against a stand-in only: money
// movement is on the locked list, and each live payout waits for the owner. Every `payout` carries an idempotency key, an amount in integer paise, the
// approved maker-checker request and a user or service initiator, never an agent
// (`assertMoneyCall`). "accepted" is never final: only `settled` (with the UTR and value date),
// `failed` or `reversed` are. Payouts never fail over automatically (IPB-01).
import { z } from "zod";
import type { IdempotencyLookup, Port, PortCall, WebhookRequestMeta } from "./common.js";
import { IFSC } from "./kyc.js";
import { MoneyAuthorisation } from "./money.js";
import { AmountMinor } from "./payments.js";
import { classed } from "./payload-class.js";

const regulated = <T extends z.ZodType>(s: T): T => classed(s, "REGULATED");
const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");

export const PAYOUT_MODES = ["IMPS", "NEFT", "RTGS", "UPI"] as const;
export type PayoutMode = (typeof PAYOUT_MODES)[number];

export const AccountValidation = z
  .object({
    ifsc: regulated(z.string().regex(IFSC)),
    account: regulated(z.string().regex(/^[0-9]{6,18}$/)),
  })
  .strict();

export const BeneficiarySpec = z
  .object({
    /** The product's reference for the beneficiary (a customer or vendor id). */
    beneficiaryRef: regulated(z.string().min(1).max(120)),
    name: regulated(z.string().min(1).max(200)),
    ifsc: regulated(z.string().regex(IFSC)).optional(),
    account: regulated(z.string().regex(/^[0-9]{6,18}$/)).optional(),
    vpa: regulated(z.string().regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$/)).optional(),
  })
  .strict()
  .refine((b) => (b.ifsc && b.account) || b.vpa, "a bank account (IFSC and number) or a VPA");

export const PayoutSpec = z
  .object({
    beneficiaryId: internal(z.string().min(1).max(120)),
    amountMinor: regulated(AmountMinor),
    mode: internal(z.enum(PAYOUT_MODES)),
    /** What the payout is for, e.g. the loan or invoice reference. */
    purposeRef: internal(z.string().min(1).max(120)),
    authorisation: MoneyAuthorisation,
  })
  .strict();

/** The action of the maker-checker request that a payout needs (R3; IPB-02-83 names the class). */
export const PAYOUT_ACTION = "payments.payout";

/** A payout as it is asked for, before two people have approved it. */
export type PayoutAsked = Omit<z.infer<typeof PayoutSpec>, "authorisation">;

/**
 * What the two people approve (R1-D-782): the account that pays, the receiver, the amount, the way and
 * the purpose, and the one idempotency key it is good for. So one approval pays once, and a payout
 * that fails at one vendor cannot be sent through another without two people looking at it again.
 */
export function payoutApprovalPayload(
  spec: PayoutAsked,
  idempotencyKey: string,
  account: { adapter: string; accountRef: string },
): Record<string, string | number> {
  return {
    adapter: account.adapter,
    accountRef: account.accountRef,
    beneficiaryId: spec.beneficiaryId,
    amountMinor: spec.amountMinor,
    mode: spec.mode,
    purposeRef: spec.purposeRef,
    idempotencyKey,
  };
}

export interface AccountValidationResult {
  valid: boolean;
  /** The account holder's name as the bank returns it (penny drop). */
  holderName: string | null;
  vendorRef: string;
  adapter: string;
  checkedAt: string;
}

export type PayoutState = "accepted" | "processing" | "settled" | "failed" | "reversed";
export const FINAL_PAYOUT_STATES: readonly PayoutState[] = ["settled", "failed", "reversed"];

/** What the daily comparison of the payouts with the bank's statement can find (R1-D-784). */
export const PAYOUT_DIFFERENCES = [
  /** Money left the account, and no payout explains it: also a charge that names one. */
  "unknown_debit",
  /** The amount of one payout left more than once. */
  "paid_twice",
  /** The first debit that names a payout, long after it was sent: an earlier one may have named nothing. */
  "late_debit",
  "amount_differs",
  /** The vendor says "failed", and the bank shows the debit and no return. */
  "failed_but_paid",
  /** The vendor says "paid", and the bank shows nothing. */
  "paid_but_missing",
  /** The vendor says that it came back, and the money is not there. */
  "return_missing",
  /** The money came back, and the vendor does not say so. */
  "returned_unnoticed",
  /** Open for longer than a payment takes. */
  "open_too_long",
  /** It was sent, and neither the vendor nor the bank shows it: nobody was paid. */
  "never_left",
  /** The vendor never said anything about it. */
  "no_answer",
  /** The vendor shows another receiver, amount or account than was approved. */
  "vendor_mismatch",
  /** The vendor or the bank takes it for a repeated payment. */
  "seen_before",
] as const;
export type PayoutDifferenceKind = (typeof PAYOUT_DIFFERENCES)[number];

/** Why a person closes a difference. A closed list, so that no name gets into it. */
export const PAYOUT_CLOSINGS = ["explained", "corrected", "returned", "bank_error"] as const;
export type PayoutClosing = (typeof PAYOUT_CLOSINGS)[number];

export interface Payout {
  payoutId: string;
  beneficiaryId: string;
  amountMinor: number;
  mode: PayoutMode;
  state: PayoutState;
  /** The bank's unique transaction reference, once settled. */
  utr: string | null;
  /** The bank's value date, where the vendor names it; else null until the statement tells it. */
  valueDate: string | null;
  failureReason: string | null;
  vendorRef: string;
  adapter: string;
}

export interface PayoutsPort extends Port, IdempotencyLookup {
  createBeneficiary(
    spec: z.infer<typeof BeneficiarySpec>,
    call?: PortCall,
  ): Promise<{ beneficiaryId: string }>;
  /** Penny drop: the bank's account-holder name for the account. */
  validateAccount(
    req: z.infer<typeof AccountValidation>,
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<AccountValidationResult>;
  /** Money-moving (`assertMoneyCall` first). The result is never final at "accepted". */
  payout(
    spec: z.infer<typeof PayoutSpec>,
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<Payout>;
  getStatus(payoutId: string): Promise<Payout>;
  /** Settlement, failure and reversal events; parsed, then read back with `getStatus`. */
  handleWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
    meta?: WebhookRequestMeta,
  ): Promise<Payout>;
  /**
   * The disbursement account's balance in paise. A vendor that does not publish how to ask for it says
   * `capabilities.balance: "unsupported"` and is refused with `IPB-PORT-001`.
   */
  balance(): Promise<{ availableMinor: number; asOf: string }>;
}
