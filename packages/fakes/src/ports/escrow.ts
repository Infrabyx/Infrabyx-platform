// ESCROW fake (Equator PR-EQ-1002; ADR-0022; R1-D-747): a partner in memory. No money moves. A test
// lets the depositor pay in (`payIn`), the partner pay an instruction (`settle`) or freeze an account.
import { PortError } from "@infrabyx/contracts/errors";
import {
  CURRENCY_CODES,
  EscrowDayLine,
  assertEscrowCanPay,
  prepareEscrowAccount,
  prepareEscrowInstruction,
  type AdapterDescriptor,
  type EscrowAccount,
  type EscrowAccountSpec,
  type EscrowCredit,
  type EscrowInstruction,
  type EscrowInstructionSpec,
  type EscrowPort,
  type EscrowState,
  type LookupResult,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { canonicalDigest, sha256Hex } from "@infrabyx/crypto";

interface Held {
  account: EscrowAccount;
  spec: EscrowAccountSpec;
  credits: EscrowCredit[];
  instructions: Map<number, { digest: string; result: EscrowInstruction }>;
  /** Every movement of money, signed, with India's day. */
  moves: Array<{ day: string; amountMinor: number; creditId?: string; number?: number }>;
}

const indiaDay = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);

export class FakeEscrow implements EscrowPort {
  readonly descriptor: AdapterDescriptor = {
    port: "ESCROW",
    adapter: "fake-escrow",
    residency: "IN",
    maxDataClass: "REGULATED",
    currencies: CURRENCY_CODES,
  };
  private readonly accounts = new Map<string, Held>();
  private seq = 0;

  constructor(private readonly o: { now?: () => number } = {}) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }
  private held(accountId: string): Held {
    const h = this.accounts.get(accountId);
    if (!h) throw new PortError("IPB-PORT-005", "ESCROW", { detail: "no such account" });
    return h;
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date(this.now()).toISOString() };
  }

  async openAccount(raw: EscrowAccountSpec): Promise<EscrowAccount> {
    const spec = prepareEscrowAccount(this.descriptor, raw);
    const accountId = `esc_fake_${sha256Hex(spec.accountRef).slice(0, 16)}`;
    const seen = this.accounts.get(accountId);
    if (seen) {
      if (canonicalDigest(seen.spec) !== canonicalDigest(spec))
        throw new PortError("IPB-PORT-004", "ESCROW", { adapter: "fake-escrow" });
      return structuredClone(seen.account);
    }
    const inr = spec.currency === "INR";
    const account: EscrowAccount = {
      accountId,
      accountRef: spec.accountRef,
      adapter: "fake-escrow",
      state: "open",
      currency: spec.currency,
      targetMinor: spec.targetMinor,
      balanceMinor: 0,
      payIn: {
        accountName: "Stand-in trustee",
        accountNumber: `FAKE${accountId.slice(-8).toUpperCase()}`,
        ifsc: inr ? "FAKE0000001" : null,
        bic: inr ? null : "FAKEINBB",
        reference: spec.accountRef,
      },
    };
    this.accounts.set(accountId, {
      account,
      spec,
      credits: [],
      instructions: new Map(),
      moves: [],
    });
    return structuredClone(account);
  }

  async account(accountId: string): Promise<EscrowAccount> {
    return structuredClone(this.held(accountId).account);
  }

  async credits(accountId: string): Promise<EscrowCredit[]> {
    return structuredClone(this.held(accountId).credits);
  }

  async instruct(raw: EscrowInstructionSpec): Promise<EscrowInstruction> {
    const spec = prepareEscrowInstruction(raw);
    const h = this.held(spec.accountId);
    const { authorisation: _a, ...content } = spec;
    const digest = canonicalDigest(content);
    const seen = h.instructions.get(spec.number);
    if (seen) {
      if (seen.digest !== digest)
        throw new PortError("IPB-PORT-004", "ESCROW", {
          adapter: "fake-escrow",
          detail: "this number was used for another instruction",
        });
      return { ...seen.result };
    }
    assertEscrowCanPay(this.descriptor, h.account, spec.amountMinor);
    h.account.balanceMinor -= spec.amountMinor;
    const result: EscrowInstruction = {
      accountId: spec.accountId,
      number: spec.number,
      kind: spec.kind,
      amountMinor: spec.amountMinor,
      state: "accepted",
      utr: null,
      paidAt: null,
      failure: null,
    };
    h.instructions.set(spec.number, { digest, result });
    return { ...result };
  }

  async findInstruction(
    accountId: string,
    number: number,
  ): Promise<LookupResult<EscrowInstruction>> {
    const i = this.held(accountId).instructions.get(number);
    return i ? { status: "found", result: { ...i.result } } : { status: "absent" };
  }

  async dailyList(day: string): Promise<EscrowDayLine[]> {
    const lines: EscrowDayLine[] = [];
    for (const { account, moves, instructions } of this.accounts.values()) {
      const openingMinor = moves.filter((m) => m.day < day).reduce((n, m) => n + m.amountMinor, 0);
      const today = moves.filter((m) => m.day === day);
      if (openingMinor === 0 && today.length === 0) continue;
      const paid = (kind: "RELEASE" | "RETURN") =>
        today
          .filter((m) => m.number !== undefined && instructions.get(m.number)?.result.kind === kind)
          .reduce((n, m) => n - m.amountMinor, 0);
      const inMinor = today
        .filter((m) => m.creditId !== undefined)
        .reduce((n, m) => n + m.amountMinor, 0);
      lines.push(
        EscrowDayLine.parse({
          accountId: account.accountId,
          currency: account.currency,
          openingMinor,
          inMinor,
          releasedMinor: paid("RELEASE"),
          returnedMinor: paid("RETURN"),
          closingMinor: openingMinor + inMinor - paid("RELEASE") - paid("RETURN"),
          creditIds: today.flatMap((m) => m.creditId ?? []),
          instructions: today.flatMap((m) => m.number ?? []),
        }),
      );
    }
    return lines;
  }

  /** Test control: somebody pays in. Money from another name is marked, not refused. */
  payIn(accountId: string, amountMinor: number, fromName?: string): EscrowCredit {
    const h = this.held(accountId);
    if (h.account.state === "checking" || h.account.state === "closed")
      throw new PortError("IPB-PORT-001", "ESCROW", { detail: "the account takes no money" });
    const name = fromName ?? h.spec.depositor.name;
    const credit: EscrowCredit = {
      creditId: `cr_fake_${++this.seq}`,
      accountId,
      utr: `FAKEUTR${String(this.seq).padStart(9, "0")}`,
      amountMinor,
      receivedAt: new Date(this.now()).toISOString(),
      fromName: name,
      fromDepositor: name === h.spec.depositor.name,
    };
    h.credits.push(credit);
    h.account.balanceMinor += amountMinor;
    h.moves.push({ day: indiaDay(this.now()), amountMinor, creditId: credit.creditId });
    return { ...credit };
  }

  /** Test control: the partner's bank pays an accepted instruction, or it fails. */
  settle(accountId: string, number: number, failure?: string): void {
    const h = this.held(accountId);
    const i = h.instructions.get(number)?.result;
    if (i?.state !== "accepted")
      throw new PortError("IPB-PORT-005", "ESCROW", { detail: "no such accepted instruction" });
    if (failure) {
      h.account.balanceMinor += i.amountMinor;
      Object.assign(i, { state: "failed", failure });
      return;
    }
    h.moves.push({ day: indiaDay(this.now()), amountMinor: -i.amountMinor, number });
    Object.assign(i, {
      state: "paid",
      utr: `FAKEUTR${String(++this.seq).padStart(9, "0")}`,
      paidAt: new Date(this.now()).toISOString(),
    });
  }

  /** Test control: e.g. a court's order freezes the account. */
  setState(accountId: string, state: EscrowState): void {
    this.held(accountId).account.state = state;
  }
}
