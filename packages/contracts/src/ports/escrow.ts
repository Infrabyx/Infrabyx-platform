// ESCROW port (Equator PR-EQ-1002; ADR-0022; R1-D-747): money of two sides that a licensed partner
// (a trustee and its bank) holds until a condition is met. It never passes through our account or a
// merchant account. Interface, fake and contract cases only: no adapter exists, no money moves, and
// an adapter needs the owner's word (locked list: money movement). The rules every adapter keeps:
//   * an account has two named sides. A release pays the beneficiary, a return pays the depositor;
//     an instruction names no other receiver and no account number;
//   * an instruction has a number, 1, 2, 3 … in its account. The number is what makes it happen
//     once: the same one again answers what it answered, and with other content it is a conflict;
//   * it carries an approved maker-checker request and the hash of what it rests on (the signed
//     settlement, the evidence), and an agent never gives it (`assertMoneyCall`);
//   * never more than the account holds; nothing on a frozen or closed account;
//   * when the answer to an instruction was lost, ask `findInstruction` with the same number. A new
//     number for the same money would pay twice;
//   * the daily list adds up: opening + in - released - given back = closing.
import { z } from "zod";
import { PortError } from "../errors.js";
import type { AdapterDescriptor, LookupResult, Port, PortCall } from "./common.js";
import { CURRENCY_CODES, assertCurrencyTaken, type CurrencyCode } from "./currency.js";
import { MoneyAuthorisation, assertMoneyCall } from "./money.js";
import { classed } from "./payload-class.js";

const regulated = <T extends z.ZodType>(s: T): T => classed(s, "REGULATED");
const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const ref = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/);
const above0 = z.number().int().positive().refine(Number.isSafeInteger, "a safe integer");

export const EscrowSide = z
  .object({
    /** Our reference of the person or the company. */
    partyRef: regulated(ref),
    /** The name the partner checks and the bank account must carry. */
    name: regulated(z.string().trim().min(2).max(200)),
    /** The product's verified bank account id of this side, where its money goes. */
    bankAccountRef: regulated(ref),
  })
  .strict();
export type EscrowSide = z.infer<typeof EscrowSide>;

export const EscrowAccountSpec = z
  .object({
    /** Ours, one for each account; the same one answers the same account. */
    accountRef: internal(ref),
    depositor: EscrowSide,
    beneficiary: EscrowSide,
    currency: internal(z.enum(CURRENCY_CODES)),
    /** How much is to come in altogether. */
    targetMinor: regulated(above0),
  })
  .strict()
  .refine((a) => a.depositor.partyRef !== a.beneficiary.partyRef, "two different sides");
export type EscrowAccountSpec = z.infer<typeof EscrowAccountSpec>;

/** `checking`: the partner still checks the two sides, and nobody can pay in. */
export const ESCROW_STATES = ["checking", "open", "frozen", "closed"] as const;
export type EscrowState = (typeof ESCROW_STATES)[number];

export interface EscrowAccount {
  accountId: string;
  accountRef: string;
  adapter: string;
  state: EscrowState;
  currency: CurrencyCode;
  targetMinor: number;
  /** What the partner holds now. */
  balanceMinor: number;
  /** Where the depositor pays in; null while the sides are checked. */
  payIn: {
    accountName: string;
    accountNumber: string;
    /** One of the two: a bank in India, or a payment from abroad. */
    ifsc: string | null;
    bic: string | null;
    /** To be written in the transfer, where the partner needs it. */
    reference: string | null;
  } | null;
}

export interface EscrowCredit {
  creditId: string;
  accountId: string;
  utr: string;
  amountMinor: number;
  receivedAt: string;
  /** The name on the sending account, as the bank tells it. */
  fromName: string | null;
  /** False when the partner does not take it for the depositor's money: a person looks at it. */
  fromDepositor: boolean;
}

export const EscrowInstructionSpec = z
  .object({
    accountId: internal(ref),
    /** 1, 2, 3 … in this account. */
    number: internal(z.number().int().min(1).max(9999)),
    /** RELEASE pays the beneficiary, RETURN pays the depositor back. */
    kind: internal(z.enum(["RELEASE", "RETURN"])),
    amountMinor: regulated(above0),
    /** SHA-256 of what it rests on: the signed settlement and the evidence. */
    basisSha256: internal(z.string().regex(/^[0-9a-f]{64}$/)),
    authorisation: MoneyAuthorisation,
  })
  .strict();
export type EscrowInstructionSpec = z.infer<typeof EscrowInstructionSpec>;

export interface EscrowInstruction {
  accountId: string;
  number: number;
  kind: "RELEASE" | "RETURN";
  amountMinor: number;
  /** `failed`: the money is back in the account, and it needs a new number. */
  state: "accepted" | "paid" | "failed";
  utr: string | null;
  paidAt: string | null;
  failure: string | null;
}

/** The idempotency key of an instruction: its account and number, and nothing else. */
export const escrowInstructionKey = (accountId: string, number: number): string =>
  `escrow:${accountId}:${number}`;

/** `meta.reason` of a refused instruction. */
export const ESCROW_REFUSALS = ["not_open", "balance"] as const;

const whole = z.number().int().nonnegative().refine(Number.isSafeInteger, "a safe integer");
/** One account on one day, by the partner's own books. */
export const EscrowDayLine = z
  .object({
    accountId: internal(ref),
    currency: internal(z.enum(CURRENCY_CODES)),
    openingMinor: regulated(whole),
    inMinor: regulated(whole),
    releasedMinor: regulated(whole),
    returnedMinor: regulated(whole),
    closingMinor: regulated(whole),
    creditIds: internal(z.array(z.string().min(1).max(120))),
    /** The numbers of the instructions that were paid on this day. */
    instructions: internal(z.array(z.number().int().min(1))),
  })
  .strict()
  .refine(
    (l) => l.closingMinor === l.openingMinor + l.inMinor - l.releasedMinor - l.returnedMinor,
    "opening + in - released - returned = closing",
  );
export type EscrowDayLine = z.infer<typeof EscrowDayLine>;

/** Every adapter's first step of `openAccount`: the shape, and a currency that it takes. */
export function prepareEscrowAccount(d: AdapterDescriptor, spec: unknown): EscrowAccountSpec {
  const s = EscrowAccountSpec.parse(spec);
  assertCurrencyTaken(d, s.currency);
  return s;
}

/** Every adapter's first step of `instruct`: who may give it, then its shape. */
export function prepareEscrowInstruction(spec: unknown): EscrowInstructionSpec {
  const raw = spec as Partial<EscrowInstructionSpec> | null;
  assertMoneyCall(
    "ESCROW",
    raw?.authorisation,
    escrowInstructionKey(String(raw?.accountId), Number(raw?.number)),
  );
  return EscrowInstructionSpec.parse(spec);
}

/** Refuses what the account cannot pay: not open, or more than it holds. */
export function assertEscrowCanPay(
  d: AdapterDescriptor,
  account: Pick<EscrowAccount, "state" | "balanceMinor">,
  amountMinor: number,
): void {
  const reason =
    account.state !== "open" ? "not_open" : amountMinor > account.balanceMinor ? "balance" : null;
  if (reason)
    throw new PortError("IPB-PORT-001", "ESCROW", {
      adapter: d.adapter,
      detail:
        reason === "balance" ? "more than the account holds" : `the account is ${account.state}`,
      meta: { reason, definite: true },
    });
}

export interface EscrowPort extends Port {
  /** The same `accountRef` answers the same account; with other content it is a conflict. */
  openAccount(spec: EscrowAccountSpec, call?: PortCall): Promise<EscrowAccount>;
  account(accountId: string): Promise<EscrowAccount>;
  /** What came in, oldest first. */
  credits(accountId: string): Promise<EscrowCredit[]>;
  /** The money leaves the account. Read `state`: `accepted` is not `paid`. */
  instruct(spec: EscrowInstructionSpec, call?: PortCall): Promise<EscrowInstruction>;
  /** The state of an instruction, also when the answer to `instruct` was lost. */
  findInstruction(accountId: string, number: number): Promise<LookupResult<EscrowInstruction>>;
  /** Every account that had money or movements on one day (India's date). */
  dailyList(day: string): Promise<EscrowDayLine[]>;
}
