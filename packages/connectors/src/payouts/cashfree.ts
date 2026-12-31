// PAYOUTS adapter `cashfree-payouts` (R1-D-782; step 1 of docs/connections/bank-payouts-plan.md): money
// out of a lender's or a company's own account at Cashfree Payouts, over the egress client. India (IN).
// Off behind `int.payouts.cashfree.enabled` (default false), `unproven`, and never called live.
//
// Vendor facts are from the pages Cashfree publishes for version 2 of Payouts (read on 30 Dec 2026):
// - hosts `api.cashfree.com` and `sandbox.cashfree.com`, both under `/payout`; headers `x-client-id`,
//   `x-client-secret`, `x-api-version: 2024-01-01`. Calls come from listed addresses only; the
//   signature that Cashfree offers in place of the list is not built;
// - `POST /beneficiary`, `GET /beneficiary?bank_account_number=&bank_ifsc=`; one account is one
//   beneficiary: a second one is a 409 `beneficiary_already_exists`;
// - `POST /transfers` with our own `transfer_id` (40 letters, digits and `_` at most) and an amount in
//   rupees of at least 1.00; `GET /transfers?transfer_id=`, a 404 `transfer_id_not_found` when unknown;
// - a second `POST` with the same number is answered with 200, `REJECTED` and `DUPLICATE_TRANSFER`: "already
//   present or processed". So that is no failed payout: the first one may be paid;
// - `SUCCESS` with `SENT_TO_BENEFICIARY` is on its way; `SUCCESS` with `COMPLETED` has arrived; a success
//   can still become `REVERSED`;
// - a notice carries `x-webhook-signature`, the base64 HMAC-SHA256 of the time stamp and the raw body.
//
// The adapter asks first, sends once, and after a lost answer asks again. A payout counts as refused only
// after an answer that the pages list as a refusal; anything else is open, for a person.
//
// What the pages do not say is not guessed. (1) For how long Cashfree knows a number: so once it knew
// one, "not known" is never believed. (2) How the token for the balance is given: so `balance` is
// unsupported. (3) The value date: null until the statement tells it. (4) The mode in an answer reads
// `BANK` in every example: so the mode is the one in our own record. The check of an account is another
// service with a contract of its own: it is asked at the KYC adapter that the product has, or it is
// unsupported.
import type { AppEnv } from "@infrabyx/contracts/env";
import { PortError } from "@infrabyx/contracts/errors";
import {
  AccountValidation,
  BeneficiarySpec,
  PAYOUT_ACTION,
  PayoutSpec,
  assertMoneyCall,
  decimalToMinor,
  minorToDecimal,
  payoutApprovalPayload,
  type AccountValidationResult,
  type AdapterDescriptor,
  type KycPort,
  type LookupResult,
  type Payout,
  type PayoutAsked,
  type PayoutMode,
  type PayoutState,
  type PayoutsPort,
  type PortCall,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { newId, sha256Hex, verifyCashfreeSignature } from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import { header, parseJson, vendorError, webhookRefused } from "../messaging/common.js";
import {
  assertCredentialMode,
  assertMoneyApproved,
  type RefundApprovals,
} from "../payments/common.js";
import { bankNameMatch } from "../kyc/bank-account.js";
import { assertSamePayout, type KeptPayoutRecord, type PayoutRecordStore } from "./records.js";
import {
  NO_PAYOUTS,
  PAYOUT_RECEIVER_WAIT_HOURS,
  payoutLimits,
  type PayoutAccount,
  type PayoutLimits,
} from "./rules.js";

const PORT = "PAYOUTS";
const ADAPTER = "cashfree-payouts";
const HOSTS = { sandbox: "sandbox.cashfree.com", production: "api.cashfree.com" } as const;
/** The version of the interface that this adapter was written for. */
export const CASHFREE_PAYOUTS_API_VERSION = "2024-01-01";
/** Cashfree's smallest transfer: one rupee. */
const LEAST_MINOR = 100;
/** How long after a send "not there" is not believed: the request may still be on its way. */
export const CASHFREE_PAYOUT_SETTLE_MS = 15 * 60_000;
const OURS = /^ipbp_[0-9a-f]{32}$/;
/** The answers by which the pages say "refused, nothing happened"; each has a code. */
const REFUSALS = new Set([400, 401, 403, 404, 422]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Cashfree or the bank has seen this payment before: it may be paid. Never "failed". */
const SEEN_BEFORE = new Set(["DUPLICATE_TRANSFER", "DUPLICATE_FAILED"]);

export interface CashfreePayoutsOptions {
  env: AppEnv;
  /** `sandbox` everywhere; `production` is refused outside prod and dr. */
  environment: keyof typeof HOSTS;
  /** `int.payouts.cashfree.enabled`, read before a receiver, a check or a payout. */
  enabled: () => Promise<boolean> | boolean;
  /** `kill.payouts`: stops new payouts; asking how a payout stands goes on. */
  killed: () => Promise<boolean> | boolean;
  /** `secrets/<env>/payouts/cashfree/client_id` and `client_secret`; the secret also signs notices. */
  clientId: () => Promise<string> | string;
  clientSecret: () => Promise<string> | string;
  /**
   * The one account that pays: Cashfree's fund source, and the workspace whose own account it is. A
   * call for another workspace is refused, so nobody pays out of an account that is not theirs.
   */
  account: { fundSourceId: string; tenantId: string };
  currentTenant: () => string | undefined;
  /** The approvals engine: without it no payout leaves. */
  approvals: RefundApprovals;
  records: PayoutRecordStore;
  /**
   * `int.payouts.max_per_payout_minor`, `.max_per_day_minor` and `.max_per_receiver_day_minor`. Without
   * them nothing is paid.
   */
  limits?: (() => Promise<PayoutLimits> | PayoutLimits) | undefined;
  /** `int.payouts.receiver_wait_hours`: how long a changed account waits; 24 at least. */
  receiverWaitHours?: () => Promise<number> | number;
  /** Tests against the stand-in only: the hard ceilings. Elsewhere they are `PAYOUT_CEILINGS`. */
  ceilings?: PayoutLimits | undefined;
  /**
   * The KYC adapter that checks an account (`bankAccountVerify`). Without it the check is unsupported,
   * and no receiver can be added.
   */
  accountCheck?: Pick<KycPort, "bankAccountVerify"> | undefined;
  healthProbe?: boolean;
  /** Tests only: the stand-in. */
  baseUrl?: string | undefined;
  allowLoopbackHttp?: boolean;
  now?: () => number;
}

type BeneficiaryAsked = ReturnType<typeof BeneficiarySpec.parse>;

const refused = (detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-001", PORT, {
    adapter: ADAPTER,
    detail,
    meta: { reason, definite: true },
  });

/** Never definite: money may be on its way, so nothing is sent again and a person looks. */
const unresolved = (detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-002", PORT, { adapter: ADAPTER, detail, meta: { reason } });

/** The state of a transfer. Only `COMPLETED` with the bank's reference is paid. */
export function mapCashfreePayoutState(
  status: unknown,
  code: unknown,
  utr: string | null,
): PayoutState {
  if (status === "REVERSED") return "reversed";
  if (status === "FAILED" || status === "REJECTED") return "failed";
  if (status === "RECEIVED") return "accepted";
  // Also for a word we do not know: not paid, and not failed either.
  return status === "SUCCESS" && code === "COMPLETED" && utr !== null ? "settled" : "processing";
}

/** Cashfree takes letters and spaces only. A name in another script has none, and is refused. */
export function cashfreeBeneficiaryName(name: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z]+/g, " ")
    .trim()
    .slice(0, 100)
    .trim();
  if (
    !plain ||
    /\p{L}/u.test(
      name
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .replace(/[A-Za-z]/g, ""),
    )
  )
    throw refused("the receiver's name needs Latin letters", "beneficiary_name");
  return plain;
}

interface CfTransfer {
  transfer_id?: unknown;
  cf_transfer_id?: unknown;
  status?: unknown;
  status_code?: unknown;
  beneficiary_details?: { beneficiary_id?: unknown };
  transfer_amount?: unknown;
  transfer_utr?: unknown;
  fundsource_id?: unknown;
}

const codeOf = (r: EgressResponse): string => {
  try {
    const c = r.json<{ code?: unknown }>()?.code;
    return typeof c === "string" ? c.replace(/[^A-Za-z0-9_.[\]]/g, "").slice(0, 120) : "";
  } catch {
    return "";
  }
};
const text = (v: unknown): string | null =>
  (typeof v === "string" && v !== "") || typeof v === "number" ? String(v).slice(0, 100) : null;

function minorOf(v: unknown): number | undefined {
  if (typeof v !== "number" && typeof v !== "string") return undefined;
  const s = typeof v === "number" ? v.toFixed(2) : v;
  if (typeof v === "number" && Number(s) !== v) return undefined;
  try {
    return decimalToMinor(s);
  } catch {
    return undefined;
  }
}

export class CashfreePayouts implements PayoutsPort {
  readonly descriptor: AdapterDescriptor;
  private readonly egress;
  private readonly base: string;
  private readonly now: () => number;

  constructor(private readonly o: CashfreePayoutsOptions) {
    this.descriptor = {
      port: PORT,
      adapter: ADAPTER,
      residency: "IN",
      maxDataClass: "REGULATED",
      capabilities: {
        balance: "unsupported",
        validateAccount: o.accountCheck ? "emulated" : "unsupported",
      },
    };
    assertCredentialMode(this.descriptor, o.env, o.environment === "production" ? "live" : "test", {
      healthProbe: o.healthProbe === true,
    });
    if (!o.account.fundSourceId || !o.account.tenantId)
      throw new PortError("IPB-PORT-005", PORT, {
        adapter: ADAPTER,
        detail: "a payout needs the account that pays and the workspace that owns it",
      });
    payoutLimits(o.env, NO_PAYOUTS, o.ceilings);
    if (o.ceilings && !LOOPBACK.has(new URL(o.baseUrl ?? "https://none.invalid").hostname))
      throw new PortError("IPB-PORT-005", PORT, {
        adapter: ADAPTER,
        detail: "own ceilings are for the stand-in on this machine only",
      });
    this.now = o.now ?? Date.now;
    this.base = (o.baseUrl ?? `https://${HOSTS[o.environment]}/payout`).replace(/\/$/, "");
    this.egress = createEgress({
      port: PORT,
      adapter: ADAPTER,
      allow: [HOSTS[o.environment]],
      maxBytes: 1024 * 1024,
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
  }

  private async guard(call?: PortCall): Promise<void> {
    if (!(await this.o.enabled()))
      throw refused("Cashfree Payouts is off (int.payouts.cashfree.enabled)", "adapter_disabled");
    this.owner(call);
  }

  private owner(call?: PortCall): void {
    const { tenantId } = this.o.account;
    const now = this.o.currentTenant();
    if (now !== tenantId || (call?.tenantId !== undefined && call.tenantId !== tenantId))
      throw refused("the account that pays belongs to another workspace", "not_the_owner");
  }

  private async keys(): Promise<Record<string, string>> {
    return {
      "x-client-id": await this.o.clientId(),
      "x-client-secret": await this.o.clientSecret(),
    };
  }

  private async call(
    method: "GET" | "POST",
    path: string,
    body?: string,
    keys?: Record<string, string>,
  ): Promise<EgressResponse> {
    return this.egress(`${this.base}${path}`, {
      method,
      headers: {
        ...(keys ?? (await this.keys())),
        "x-api-version": CASHFREE_PAYOUTS_API_VERSION,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body }),
    });
  }

  async createBeneficiary(
    spec: Parameters<PayoutsPort["createBeneficiary"]>[0],
    call?: PortCall,
  ): Promise<{ beneficiaryId: string }> {
    const s = BeneficiarySpec.parse(spec);
    await this.guard(call);
    const name = cashfreeBeneficiaryName(s.name);
    const checkRef = await this.checked(s, call);
    const beneficiaryId = await this.atCashfree(s, name);
    const hours = (await this.o.receiverWaitHours?.()) ?? PAYOUT_RECEIVER_WAIT_HOURS;
    await this.o.records.addReceiver(
      { ...this.payer(), beneficiaryRef: s.beneficiaryRef, beneficiaryId, checkRef },
      // What is no number of hours, or fewer, is the least.
      hours > PAYOUT_RECEIVER_WAIT_HOURS ? Math.ceil(hours) : PAYOUT_RECEIVER_WAIT_HOURS,
      new Date(this.now()),
    );
    return { beneficiaryId };
  }

  private payer(): PayoutAccount {
    const { tenantId, fundSourceId } = this.o.account;
    return { tenantId, adapter: ADAPTER, accountRef: fundSourceId };
  }

  /** Nobody is paid whose name the bank did not confirm for this account. */
  private async checked(s: BeneficiaryAsked, call?: PortCall): Promise<string> {
    if (!this.o.accountCheck || !s.account || !s.ifsc)
      throw refused(
        "only a bank account whose name was checked is paid, and no check is here for this one",
        "receiver_not_checked",
      );
    const a = await this.o.accountCheck.bankAccountVerify(
      { ifsc: s.ifsc, accountNumber: s.account },
      { ...call, idempotencyKey: newId("pck") },
    );
    if (a.status !== "valid" || !a.nameAtBank)
      throw refused("the bank did not confirm this account", "receiver_not_checked");
    if (bankNameMatch(s.name, a.nameAtBank) !== "match")
      throw refused("the account belongs to another name at the bank", "receiver_name_differs");
    return a.vendorRef.slice(0, 200) || a.adapter;
  }

  private async atCashfree(s: BeneficiaryAsked, name: string): Promise<string> {
    // A new number each time: a changed account is a new receiver, and no hash of an account number
    // is ever in a number that goes into logs. An account that is there already keeps its number.
    const beneficiaryId = newId("bnf").replace(/[^A-Za-z0-9]/g, "");
    const r = await this.call(
      "POST",
      "/beneficiary",
      JSON.stringify({
        beneficiary_id: beneficiaryId,
        beneficiary_name: name,
        beneficiary_instrument_details: s.account
          ? { bank_account_number: s.account, bank_ifsc: s.ifsc }
          : { vpa: s.vpa },
      }),
    );
    if (r.status < 300) return this.receiver(r, beneficiaryId);
    if (r.status === 409 && codeOf(r) === "beneficiary_already_exists" && s.account) {
      const q = new URLSearchParams({ bank_account_number: s.account, bank_ifsc: s.ifsc! });
      const there = await this.call("GET", `/beneficiary?${q}`);
      if (there.status === 200) {
        const b = there.json<{ beneficiary_instrument_details?: Record<string, unknown> }>();
        const i = b?.beneficiary_instrument_details;
        if (i?.["bank_account_number"] !== s.account || i["bank_ifsc"] !== s.ifsc)
          throw unresolved("Cashfree named another account for this one", "beneficiary_mismatch");
        return this.receiver(there);
      }
      throw vendorError(PORT, ADAPTER, there.status, "createBeneficiary");
    }
    throw this.refusal(r, "createBeneficiary");
  }

  private receiver(r: EgressResponse, ours?: string): string {
    const b = r.json<{ beneficiary_id?: unknown; beneficiary_status?: unknown }>();
    const id = text(b?.beneficiary_id);
    if (!id || (ours && id !== ours))
      throw unresolved("an answer about another receiver", "beneficiary_mismatch");
    // Only a checked receiver: whatever is not VERIFIED cannot be paid at Cashfree either.
    if (b.beneficiary_status !== "VERIFIED")
      throw refused("Cashfree has not verified this receiver", "beneficiary_not_verified");
    return id;
  }

  /** Asked at the product's KYC adapter, which keeps the key; the name comes from the bank. */
  async validateAccount(
    req: Parameters<PayoutsPort["validateAccount"]>[0],
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<AccountValidationResult> {
    const r = AccountValidation.parse(req);
    await this.guard(call);
    if (!this.o.accountCheck)
      throw refused("no KYC adapter checks the account here", "unsupported");
    const a = await this.o.accountCheck.bankAccountVerify(
      { ifsc: r.ifsc, accountNumber: r.account },
      { ...call, idempotencyKey },
    );
    return {
      valid: a.status === "valid",
      holderName: a.nameAtBank ?? null,
      vendorRef: a.vendorRef,
      adapter: a.adapter,
      checkedAt: a.checkedAt,
    };
  }

  /** Our number of the transfer: the same key is the same transfer. */
  private idOf(idempotencyKey: string): string {
    const { tenantId } = this.o.account;
    return `ipbp_${sha256Hex(`ipb/payouts/${tenantId}\n${idempotencyKey}`).slice(0, 32)}`;
  }

  async payout(
    spec: Parameters<PayoutsPort["payout"]>[0],
    idempotencyKey: string,
    call?: PortCall,
  ): Promise<Payout> {
    assertMoneyCall(
      PORT,
      (spec as { authorisation?: unknown } | undefined)?.authorisation,
      idempotencyKey,
    );
    const { authorisation, ...s } = PayoutSpec.parse(spec);
    this.owner(call);
    const account = { adapter: ADAPTER, accountRef: this.o.account.fundSourceId };
    const asked = {
      payoutId: this.idOf(idempotencyKey),
      tenantId: this.o.account.tenantId,
      ...account,
      approvalRef: authorisation.approvalRef,
      ...s,
    };
    // One that may have left already is asked for first: no switch and no approval turns it into "not
    // paid".
    const before = await this.o.records.get(asked.tenantId, asked.payoutId);
    if (before?.sentAt || before?.knownAt) {
      assertSamePayout(before, asked);
      const there = await this.find(before);
      if (there) return there;
      if (this.mayStillArrive(before)) throw this.stillOpen();
    }
    let record: KeptPayoutRecord;
    let at: Date;
    let keys: Record<string, string>;
    try {
      await this.allowed(s, authorisation.approvalRef, idempotencyKey, account, call);
      record = await this.o.records.keep(asked);
      const there = await this.find(record);
      if (there) return there;
      if (this.mayStillArrive(record)) throw this.stillOpen();
      // Read before the right to send is taken, so that nothing slow stands between it and the sending.
      keys = await this.keys();
      at = new Date(this.now());
      const set = (await this.o.limits?.()) ?? NO_PAYOUTS;
      const limits = payoutLimits(this.o.env, set, this.o.ceilings);
      const { tenantId, payoutId, sentAt } = record;
      if (!(await this.o.records.claimSend(tenantId, payoutId, sentAt, at, limits)))
        throw this.stillOpen();
    } catch (e) {
      throw (await this.mayHaveLeft(asked, e))
        ? unresolved(
            `another request of this payout is open, and this one is refused: ${(e as Error).message}`,
            "pending_unresolved",
          )
        : e;
    }
    return this.send({ ...record, sentAt: at }, record.sentAt === null, keys);
  }

  /** The switches, the least amount and the two people. */
  private async allowed(
    s: PayoutAsked,
    approvalRef: string,
    idempotencyKey: string,
    account: { adapter: string; accountRef: string },
    call?: PortCall,
  ): Promise<void> {
    await this.guard(call);
    if (await this.o.killed())
      throw new PortError("IPB-PORT-002", PORT, {
        adapter: ADAPTER,
        detail: "payouts are stopped (kill.payouts)",
        meta: { reason: "kill_switch", maintenance: true, definite: true },
      });
    if (s.amountMinor < LEAST_MINOR)
      throw refused("Cashfree pays one rupee at least", "amount_too_small");
    await assertMoneyApproved(this.descriptor, this.o.approvals, {
      what: "payout",
      action: PAYOUT_ACTION,
      approvalRef,
      payload: payoutApprovalPayload(s, idempotencyKey, account),
      now: this.now,
    });
  }

  /**
   * This request is refused, but an earlier one, or another caller's a moment ago, may have paid. Read
   * again, because what was read at the start may be old; when it cannot be read, nobody knows.
   */
  private async mayHaveLeft(r: { tenantId: string; payoutId: string }, e: unknown) {
    const open =
      e instanceof PortError &&
      e.code === "IPB-PORT-002" &&
      (e.meta as { definite?: unknown } | undefined)?.definite !== true;
    if (open) return false;
    try {
      const now = await this.o.records.get(r.tenantId, r.payoutId);
      return !!(now?.sentAt || now?.knownAt);
    } catch {
      return true;
    }
  }

  private mayStillArrive(r: KeptPayoutRecord): boolean {
    return (
      r.knownAt !== null ||
      (r.sentAt !== null && this.now() - r.sentAt.getTime() < CASHFREE_PAYOUT_SETTLE_MS)
    );
  }

  private stillOpen(): PortError {
    return unresolved(
      "this payout has left, and Cashfree does not say how it stands; it is not sent again",
      "pending_unresolved",
    );
  }

  private async send(
    record: KeptPayoutRecord,
    first: boolean,
    keys: Record<string, string>,
  ): Promise<Payout> {
    // The amount is written as its exact text, never through a floating point number.
    const body = JSON.stringify({
      transfer_id: record.payoutId,
      transfer_amount: "\u0000",
      transfer_currency: "INR",
      transfer_mode: record.mode.toLowerCase(),
      beneficiary_details: { beneficiary_id: record.beneficiaryId },
      transfer_remarks: record.payoutId.replace(/[^A-Za-z0-9]/g, ""),
      fundsource_id: record.accountRef,
    }).replace('"\\u0000"', minorToDecimal(record.amountMinor));
    // From here on the money may be on its way. So whatever is thrown says "open", also what the client
    // refuses about the answer, except a refusal of the first request that the pages list.
    let r: EgressResponse;
    let answer: CfTransfer | undefined;
    try {
      r = await this.call("POST", "/transfers", body, keys);
      if (r.status < 300) answer = r.json<CfTransfer>();
    } catch {
      throw unresolved("the payout was sent and its answer was lost", "answer_lost");
    }
    if (answer && !(answer.status === "REJECTED" && SEEN_BEFORE.has(String(answer.status_code))))
      return this.payoutOf(record, answer);
    if (answer)
      await this.o.records.markKnown(record.tenantId, record.payoutId, new Date(this.now()));
    const there = await this.find(record);
    if (there) return there;
    if (!answer && first && REFUSALS.has(r.status) && codeOf(r)) throw this.refusal(r, "payout");
    throw answer
      ? unresolved("Cashfree has seen this payout before and does not show it", "seen_before")
      : unresolved(`Cashfree's answer to the payout is unclear (${r.status})`, "answer_unclear");
  }

  private refusal(r: EgressResponse, what: string): PortError {
    const e = vendorError(PORT, ADAPTER, r.status, what);
    const code = codeOf(r);
    return code
      ? new PortError("IPB-PORT-001", PORT, {
          adapter: ADAPTER,
          detail: `${what}: Cashfree refused it (${code})`,
          meta: { ...e.meta, vendorCode: code },
        })
      : e;
  }

  /** The transfer at Cashfree; undefined only when Cashfree says that it does not know the number. */
  private async find(record: KeptPayoutRecord): Promise<Payout | undefined> {
    const left = record.sentAt !== null || record.knownAt !== null;
    let r: EgressResponse;
    try {
      r = await this.call("GET", `/transfers?transfer_id=${record.payoutId}`);
    } catch (e) {
      throw left ? unresolved("Cashfree could not be asked", "status_unknown") : e;
    }
    if (r.status === 200) return this.payoutOf(record, r.json<CfTransfer>());
    if (r.status === 404 && codeOf(r) === "transfer_id_not_found") return undefined;
    throw left
      ? unresolved(`Cashfree did not say how the payout stands (${r.status})`, "status_unknown")
      : vendorError(PORT, ADAPTER, r.status, "getStatus");
  }

  /** Every answer is compared with what was approved. */
  private async payoutOf(record: KeptPayoutRecord, t: CfTransfer | null): Promise<Payout> {
    if (!record.knownAt && t?.transfer_id === record.payoutId)
      await this.o.records.markKnown(record.tenantId, record.payoutId, new Date(this.now()));
    const paid = minorOf(t?.transfer_amount);
    const source = text(t?.fundsource_id);
    if (
      t?.transfer_id !== record.payoutId ||
      paid !== record.amountMinor ||
      t.beneficiary_details?.beneficiary_id !== record.beneficiaryId ||
      (source !== null && source !== record.accountRef)
    )
      throw unresolved(
        "Cashfree's transfer is not the one that was approved: a person must look at it",
        "payout_mismatch",
      );
    if (
      SEEN_BEFORE.has(String(t.status_code)) &&
      (t.status === "REJECTED" || t.status === "FAILED")
    )
      throw unresolved(
        "Cashfree or the bank takes this for a repeated payment: a person must look at it",
        "seen_before",
      );
    const utr = text(t.transfer_utr);
    const state = mapCashfreePayoutState(t.status, t.status_code, utr);
    const why = state === "failed" || state === "reversed" ? text(t.status_code) : null;
    return {
      payoutId: record.payoutId,
      beneficiaryId: record.beneficiaryId,
      amountMinor: record.amountMinor,
      mode: record.mode satisfies PayoutMode,
      state,
      utr,
      valueDate: null,
      failureReason:
        state === "failed" || state === "reversed"
          ? (why?.replace(/[^A-Za-z0-9_]/g, "") ?? "not_named")
          : null,
      vendorRef: text(t.cf_transfer_id) ?? record.payoutId,
      adapter: ADAPTER,
    };
  }

  private async known(payoutId: string): Promise<KeptPayoutRecord> {
    this.owner();
    const r = OURS.test(payoutId)
      ? await this.o.records.get(this.o.account.tenantId, payoutId)
      : undefined;
    if (!r) throw refused("unknown payout", "not_found");
    return r;
  }

  /** Also while the adapter is off or payouts are stopped: money that left is still followed. */
  async getStatus(payoutId: string): Promise<Payout> {
    const record = await this.known(payoutId);
    const p = await this.find(record);
    if (p) return p;
    throw record.sentAt || record.knownAt
      ? this.stillOpen()
      : refused("this payout was never sent to Cashfree", "not_sent");
  }

  /** "Absent" only when it never left, or long enough ago that it cannot still arrive. */
  async lookup(operation: string, idempotencyKey: string): Promise<LookupResult<Payout>> {
    if (operation !== "payout") return { status: "unknown", reason: "only payouts are looked up" };
    this.owner();
    const record = await this.o.records.get(this.o.account.tenantId, this.idOf(idempotencyKey));
    if (!record) return { status: "absent" };
    let p: Payout | undefined;
    try {
      p = await this.find(record);
    } catch {
      return { status: "unknown", reason: "Cashfree did not say how the payout stands" };
    }
    if (p) return { status: "found", result: p };
    return this.mayStillArrive(record)
      ? { status: "unknown", reason: "it has left, and Cashfree does not say how it stands" }
      : { status: "absent" };
  }

  /**
   * The notice only says which payout to ask for; the state comes from Cashfree's own answer. Cashfree
   * switches an address off that does not answer 200 to every signed notice, its test with
   * `LOW_BALANCE_ALERT` included: the reasons `ignored_event` and `not_found` are answered with 200 too.
   */
  async handleWebhook(
    rawBody: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<Payout> {
    const ok = verifyCashfreeSignature(
      await this.o.clientSecret(),
      rawBody,
      header(headers, "x-webhook-timestamp") ?? "",
      header(headers, "x-webhook-signature") ?? "",
      { now: this.now() },
    );
    if (!ok) throw webhookRefused(PORT, ADAPTER, "x-webhook-signature does not verify");
    const b = parseJson(PORT, ADAPTER, rawBody) as {
      type?: unknown;
      data?: { transfer_id?: unknown } | null;
    } | null;
    const id = b?.data?.transfer_id;
    if (typeof b?.type !== "string" || !b.type.startsWith("TRANSFER_") || typeof id !== "string")
      throw refused("a notice about something other than a payout", "ignored_event");
    return this.getStatus(id);
  }

  async balance(): Promise<never> {
    throw refused("Cashfree does not publish how its balance is asked for", "unsupported");
  }

  async health(): Promise<PortHealth> {
    const t0 = this.now();
    const done = (status: PortHealth["status"]): PortHealth => ({
      status,
      latency_ms: this.now() - t0,
      checked_at: new Date(this.now()).toISOString(),
    });
    if (!(await this.o.enabled())) return done("down");
    try {
      const r = await this.call("GET", "/transfers?transfer_id=ipbp_health");
      return done(r.status === 404 && codeOf(r) === "transfer_id_not_found" ? "up" : "down");
    } catch {
      return done("down");
    }
  }
}
