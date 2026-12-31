// What stands between two people's approval and the money (step 2 of the plan; R1-D-783): the limits,
// the checked receiver with its waiting time, and the stop that one person presses and two release.
// They are checked where the right to send is taken, in one transaction, so no caller can pass them by.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { AppEnv } from "@infrabyx/contracts/env";
import type { AdapterDescriptor } from "@infrabyx/contracts/ports";
import { assertMoneyApproved, type RefundApprovals } from "../payments/common.js";
import type { PayoutRecordStore } from "./records.js";

/** In paise. Zero lets nothing through. */
export interface PayoutLimits {
  /** One payout. */
  perPayoutMinor: number;
  /** All payouts of the account in one day, from midnight to midnight in India. */
  perDayMinor: number;
  /** The same for one receiver, over all bank accounts that this receiver ever had here. */
  perReceiverDayMinor: number;
}

export const NO_PAYOUTS: PayoutLimits = Object.freeze({
  perPayoutMinor: 0,
  perDayMinor: 0,
  perReceiverDayMinor: 0,
});

/**
 * The hard ceilings, which no setting passes. They are zero until the owner names them, before step 5
 * of the plan (#402): until then no payout leaves, whatever is turned on.
 */
export const PAYOUT_CEILINGS: PayoutLimits = NO_PAYOUTS;

const LIMITS = ["perPayoutMinor", "perDayMinor", "perReceiverDayMinor"] as const;
/** Where a test may bring its own ceilings; the adapter takes them for a stand-in only. */
const OWN_CEILINGS: readonly AppEnv[] = ["local", "dev", "test"];

/** What counts: the smaller of the setting and the ceiling. What is no amount counts as zero. */
export function payoutLimits(
  env: AppEnv,
  set: PayoutLimits,
  ceilings: PayoutLimits = PAYOUT_CEILINGS,
): PayoutLimits {
  if (ceilings !== PAYOUT_CEILINGS && !OWN_CEILINGS.includes(env))
    throw new PortError("IPB-PORT-005", "PAYOUTS", {
      detail: `the ceilings for payouts are fixed in ${env}`,
    });
  const of = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0);
  return Object.fromEntries(
    LIMITS.map((k) => [k, Math.min(of(set[k]), of(ceilings[k]))]),
  ) as unknown as PayoutLimits;
}

/** How long a changed account waits. A product may make it longer, never shorter. */
export const PAYOUT_RECEIVER_WAIT_HOURS = 24;

const IST = 330 * 60_000;
const DAY = 86_400_000;
/** The midnight in India before `at`. */
export const payoutDayStart = (at: Date): Date =>
  new Date(Math.floor((at.getTime() + IST) / DAY) * DAY - IST);

/** What the store found when somebody asks to send. */
export interface PayoutSituation {
  stopped: boolean;
  /** For each person this account is active for: from when it may be paid. */
  receivers: readonly Date[];
  /** Sent today, without this payout, in paise. A failed one counts too. */
  sentToday: bigint;
  sentTodayToReceiver: bigint;
}

/** The refusals of `claimSend`, the same for every store. */
export function assertMaySend(
  r: { adapter: string; amountMinor: number },
  s: PayoutSituation,
  limits: PayoutLimits,
  at: Date,
): void {
  const refuse = (detail: string, reason: string) =>
    new PortError("IPB-PORT-001", "PAYOUTS", {
      adapter: r.adapter,
      detail,
      meta: { reason, definite: true },
    });
  if (s.stopped) throw refuse("payouts of this account are stopped", "stopped");
  if (!s.receivers.length)
    throw refuse("this receiver was not checked here, or has another account now", "receiver");
  if (s.receivers.some((from) => from.getTime() > at.getTime()))
    throw refuse(
      "the receiver's account was changed: it waits before it is paid",
      "receiver_waits",
    );
  const amount = BigInt(r.amountMinor);
  if (amount > BigInt(limits.perPayoutMinor))
    throw refuse("more than one payout may have", "over_payout_limit");
  if (s.sentToday + amount > BigInt(limits.perDayMinor))
    throw refuse("more than the account may pay in a day", "over_day_limit");
  if (s.sentTodayToReceiver + amount > BigInt(limits.perReceiverDayMinor))
    throw refuse("more than one receiver may get in a day", "over_receiver_limit");
}

/** The account that pays. */
export interface PayoutAccount {
  tenantId: string;
  adapter: string;
  accountRef: string;
}

export interface PayoutStopState {
  stopId: string;
  by: string;
  at: Date;
}

/** The action of the request by which two people release a stop (R3). */
export const PAYOUT_RELEASE_ACTION = "payments.payout.release";
/** What they approve: this stop and no later one. */
export const payoutReleasePayload = (a: PayoutAccount, stopId: string) => ({
  stop_id: stopId,
  adapter: a.adapter,
  account_ref: a.accountRef,
});

export interface PayoutStopOptions {
  account: PayoutAccount;
  records: PayoutRecordStore;
  approvals: RefundApprovals;
  /** Who is at the button. The product's own rights decide who sees it. */
  person: () => { id: string; type: string };
  now?: () => number;
}

/**
 * The stop button of one account. One person presses it, and from then on nobody gets the right to send,
 * also not for what was approved before. A payout that had it a moment earlier may still leave. Two people release it. How a payout stands is still asked for.
 */
export class PayoutStop {
  constructor(private readonly o: PayoutStopOptions) {}

  private by(): string {
    const p = this.o.person();
    if (p.type !== "user" || !p.id)
      throw new IpbError("IPB-SEC-004", { detail: "a person does this" });
    return p.id;
  }

  state(): Promise<PayoutStopState | undefined> {
    return this.o.records.stopped(this.o.account);
  }

  /** Pressed twice, it is the first stop. */
  press(): Promise<PayoutStopState> {
    return this.o.records.stop(this.o.account, this.by(), new Date((this.o.now ?? Date.now)()));
  }

  async release(stopId: string, approvalRef: string): Promise<void> {
    const by = this.by();
    const { account } = this.o;
    const d: AdapterDescriptor = {
      port: "PAYOUTS",
      adapter: account.adapter,
      residency: "IN",
      maxDataClass: "REGULATED",
    };
    await assertMoneyApproved(d, this.o.approvals, {
      what: "release",
      action: PAYOUT_RELEASE_ACTION,
      approvalRef,
      payload: payoutReleasePayload(account, stopId),
      ...(this.o.now ? { now: this.o.now } : {}),
    });
    await this.o.records.release(account, stopId, approvalRef, by);
  }
}
