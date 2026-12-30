// PLEDGE_DEP, LIEN_RTA and PRICE_FEED fakes (Finbyx PR-FBX-909, R1-D-433, ADR-0019): an in-memory
// depository, fund registrar and price-file source, the CI-green alternatives to the stub-shaped
// adapters. They keep the ports' rules as every adapter must: the class and no PAN or Aadhaar before
// anything is taken; a request keyed by its id (the same id and body answer the same record, the id
// with another body `IPB-PORT-004`); a state moved only along the port's arrows; an accepted pledge
// not cancellable by the pledgor; a price snapshot with its file's hash and own date, never a price
// the fake was not given. Scripted outcomes (OTP failure, DP rejection with a reason, expiry) are
// driven through `advance`, with an injectable clock. The pledgee's and lienee's statements
// (PR-FBX-928, R1-D-460) replay each record's dated moves to the end of the day asked (India), so a
// pledge confirmed today is not on yesterday's statement.
import {
  FolioStatementQuery,
  HoldingsStatementQuery,
  LIEN_IN_FORCE,
  LIEN_TRANSITIONS,
  LienActionRequest,
  LienRequest,
  PLEDGE_CANCELLABLE,
  PLEDGE_IN_FORCE,
  PLEDGE_TRANSITIONS,
  PledgeActionRequest,
  PledgeRequest,
  PriceSnapshotSchema,
  assertLieneeStatementSize,
  assertPledgeeStatementSize,
  indiaDate,
  lienRtaRefusal,
  pledgeDepRefusal,
  preparePledgeDep,
  preparePledgeRef,
  prepareLienRef,
  prepareLienRta,
  prepareLieneeStatementQuery,
  preparePledgeeStatementQuery,
  preparePriceQuery,
  priceFeedRefusal,
  type AdapterDescriptor,
  type FolioStatement,
  type HoldingsStatement,
  type LienRecord,
  type LieneeStatement,
  type LieneeStatementQuery,
  type LienRtaPort,
  type LienState,
  type PledgeDepPort,
  type PledgeRecord,
  type PledgeState,
  type PledgeeStatement,
  type PledgeeStatementQuery,
  type PortCall,
  type PortHealth,
  type PriceFeedPort,
  type PriceKind,
  type PriceSnapshot,
} from "@infrabyx/contracts/ports";
import { canonicalize, sha256Hex, ulid } from "@infrabyx/crypto";

const PLEDGE_ADAPTER = "fake-pledge-dep";
const LIEN_ADAPTER = "fake-lien-rta";
const PRICE_ADAPTER = "fake-price-feed";

// ---- units: exact decimals to four places ------------------------------------------------------

const SCALE = 10_000n;
const toUnits = (s: string): bigint => {
  const [whole = "0", frac = ""] = s.split(".");
  return BigInt(whole) * SCALE + BigInt((frac + "0000").slice(0, 4));
};
const fromUnits = (n: bigint): string => {
  const whole = n / SCALE;
  const frac = (n % SCALE).toString().padStart(4, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
};

const health = (now: () => Date): PortHealth => ({
  status: "up",
  latency_ms: 0,
  checked_at: now().toISOString(),
});
const bodyHash = (v: unknown): string => sha256Hex(canonicalize(v));

/** A record's state at the end of a day in India, from its dated moves; none before its first. */
function stateOn<S>(history: ReadonlyArray<{ at: Date; state: S }>, asOf: string): S | undefined {
  let state: S | undefined;
  for (const h of history) if (indiaDate(h.at) <= asOf) state = h.state;
  return state;
}
/**
 * The fake's own statement reference: the same account (or lienee) and date give the same
 * reference; a lienee reference too long to fit is shortened to its hash.
 */
const statementRef = (who: string, asOf: string): string => {
  const r = `fake-stmt-${who}-${asOf}`;
  return r.length <= 128 ? r : `fake-stmt-${sha256Hex(who).slice(0, 32)}-${asOf}`;
};

// ---- PLEDGE_DEP --------------------------------------------------------------------------------

/** Inputs a PLEDGE_DEP adapter's contract run needs. */
export interface PledgeDepFixtures<P extends PledgeDepPort = PledgeDepPort> {
  /** The depository moves a pledge (the borrower's OTP, the DP's decision, expiry, a result). */
  advance(p: P, pledgeRequestId: string, to: PledgeState, reason?: string): Promise<void> | void;
  /** The account's free holdings at the depository, by ISIN. */
  seedHoldings(p: P, account: string, holdings: Record<string, string>): Promise<void> | void;
}

export const pledgeDepFakeFixtures: PledgeDepFixtures<PledgeDepPort> = {
  advance: (p, id, to, reason) => (p as FakePledgeDepository).advance(id, to, reason),
  seedHoldings: (p, a, h) => (p as FakePledgeDepository).seedHoldings(a, h),
};

/** The states in which a pledge encumbers the pledgor's units. */
const PLEDGE_ENCUMBERS: readonly PledgeState[] = [
  "ACCEPTED",
  "CONFIRMED",
  "CLOSURE_REQUESTED",
  "INVOCATION_REQUESTED",
];

interface PledgeEntry {
  body: string;
  agreementNo: string;
  pledgorAccount: string;
  pledgeeAccount: string;
  record: PledgeRecord;
  /** Each state the pledge took and when, for the pledgee's statement as of a date. */
  history: Array<{ at: Date; state: PledgeState }>;
  actions: Map<string, string>;
}

/** The page of the stand-in where a borrower would enter the code; it is nowhere (PR-UDF-1005 (2)). */
const borrowerStepAt = (at: Date) => ({
  url: `https://step.example.invalid/${ulid().toLowerCase()}`,
  expiresAt: new Date(at.getTime() + 15 * 60_000).toISOString(),
});

export class FakePledgeDepository implements PledgeDepPort {
  readonly descriptor: AdapterDescriptor = {
    port: "PLEDGE_DEP",
    adapter: PLEDGE_ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  /** Requests the depository has taken; a keyed resend never adds one. */
  accepted = 0;
  private readonly pledges = new Map<string, PledgeEntry>();
  private readonly byRef = new Map<string, string>();
  private readonly holdings = new Map<string, Map<string, bigint>>();
  private readonly now: () => Date;

  constructor(o: { now?: () => Date } = {}) {
    this.now = o.now ?? (() => new Date());
  }

  seedHoldings(account: string, h: Record<string, string>): void {
    this.holdings.set(account, new Map(Object.entries(h).map(([k, v]) => [k, toUnits(v)])));
  }

  /** Test hook: the depository moves a pledge along Part 7.3's arrows. */
  advance(id: string, to: PledgeState, reason?: string): void {
    const e = this.pledges.get(id);
    if (!e) throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "not_found", "no such pledge");
    this.move(e, to, reason);
  }

  private move(e: PledgeEntry, to: PledgeState, reason?: string): void {
    if (!PLEDGE_TRANSITIONS[e.record.state].includes(to))
      throw pledgeDepRefusal(
        "IPB-PORT-001",
        PLEDGE_ADAPTER,
        "invalid_state",
        `no arrow from ${e.record.state} to ${to}`,
      );
    const at = this.now();
    e.record = {
      ...e.record,
      state: to,
      updatedAt: at.toISOString(),
      ...(reason ? { reason } : {}),
    };
    delete e.record.borrowerStep;
    if (to === "PENDING_BORROWER_OTP") e.record.borrowerStep = borrowerStepAt(at);
    e.history.push({ at, state: to });
  }

  private pledged(account: string, isin: string): bigint {
    let n = 0n;
    for (const e of this.pledges.values())
      if (e.pledgorAccount === account && PLEDGE_ENCUMBERS.includes(e.record.state))
        for (const s of e.record.securities) if (s.isin === isin) n += toUnits(s.units);
    return n;
  }

  async health(): Promise<PortHealth> {
    return health(this.now);
  }

  async requestPledge(raw: PledgeRequest, call?: PortCall): Promise<PledgeRecord> {
    const r = preparePledgeDep(PLEDGE_ADAPTER, PledgeRequest, raw, call);
    const body = bodyHash(r);
    const prior = this.pledges.get(r.pledgeRequestId);
    if (prior) {
      if (prior.body !== body)
        throw pledgeDepRefusal(
          "IPB-PORT-004",
          PLEDGE_ADAPTER,
          "idempotency_conflict",
          "this request id was taken with another body",
        );
      return structuredClone(prior.record);
    }
    const ref = `fake-psn-${ulid().toLowerCase()}`;
    const at = this.now();
    const e: PledgeEntry = {
      body,
      agreementNo: r.agreementNo,
      pledgorAccount: r.pledgorAccount,
      pledgeeAccount: r.pledgeeAccount,
      actions: new Map(),
      history: [{ at, state: "REQUESTED" }],
      record: {
        pledgeRequestId: r.pledgeRequestId,
        pledgeRef: ref,
        state: "REQUESTED",
        securities: r.securities,
        updatedAt: at.toISOString(),
        adapter: PLEDGE_ADAPTER,
      },
    };
    this.pledges.set(r.pledgeRequestId, e);
    this.byRef.set(ref, r.pledgeRequestId);
    this.accepted++;
    const free = this.holdings.get(r.pledgorAccount);
    if (free) {
      const short = r.securities.some(
        (s) =>
          (free.get(s.isin ?? "") ?? 0n) - this.pledged(r.pledgorAccount, s.isin ?? "") <
          toUnits(s.units),
      );
      if (short) {
        this.move(e, "REJECTED", "INSUFFICIENT_FREE_BALANCE");
        return structuredClone(e.record);
      }
    }
    this.move(e, "PENDING_BORROWER_OTP");
    return structuredClone(e.record);
  }

  async pledgeStatus(id: string, call?: PortCall): Promise<PledgeRecord> {
    const key = preparePledgeRef(PLEDGE_ADAPTER, id, call);
    const e = this.pledges.get(key);
    if (!e) throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "not_found", "no such pledge");
    return structuredClone(e.record);
  }

  async cancelPledge(id: string, call?: PortCall): Promise<PledgeRecord> {
    const key = preparePledgeRef(PLEDGE_ADAPTER, id, call);
    const e = this.pledges.get(key);
    if (!e) throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "not_found", "no such pledge");
    if (e.record.state === "REJECTED" && e.record.reason === "CANCELLED_BY_PLEDGOR")
      return structuredClone(e.record);
    if (!PLEDGE_CANCELLABLE.includes(e.record.state))
      throw pledgeDepRefusal(
        "IPB-PORT-001",
        PLEDGE_ADAPTER,
        PLEDGE_TRANSITIONS[e.record.state].length === 0 ? "invalid_state" : "not_cancellable",
        `a pledge in ${e.record.state} cannot be cancelled by the pledgor`,
      );
    this.move(e, "REJECTED", "CANCELLED_BY_PLEDGOR");
    return structuredClone(e.record);
  }

  private async action(
    kind: "CLOSURE_REQUESTED" | "INVOCATION_REQUESTED",
    pledgeRef: string,
    raw: PledgeActionRequest,
    call?: PortCall,
  ): Promise<PledgeRecord> {
    const ref = preparePledgeRef(PLEDGE_ADAPTER, pledgeRef, call);
    const a = preparePledgeDep(PLEDGE_ADAPTER, PledgeActionRequest, raw, call);
    const id = this.byRef.get(ref);
    const e = id === undefined ? undefined : this.pledges.get(id);
    if (!e) throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "not_found", "no such pledge");
    const body = bodyHash({ kind, a });
    const prior = e.actions.get(a.requestId);
    if (prior !== undefined) {
      if (prior !== body)
        throw pledgeDepRefusal(
          "IPB-PORT-004",
          PLEDGE_ADAPTER,
          "idempotency_conflict",
          "this request id was taken with another body",
        );
      return structuredClone(e.record);
    }
    if (kind === "CLOSURE_REQUESTED" && a.securities)
      throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "unsupported", "a closure takes all");
    for (const s of a.securities ?? []) {
      const held = e.record.securities.find((x) => x.isin === s.isin);
      if (!held || toUnits(s.units) > toUnits(held.units))
        throw pledgeDepRefusal(
          "IPB-PORT-001",
          PLEDGE_ADAPTER,
          "invalid_state",
          "more than the pledge holds",
        );
    }
    this.move(e, kind);
    // PR-FBX-978 (1): the record echoes the action the lender lodged, with its request id.
    e.record = {
      ...e.record,
      lastAction: {
        kind: kind === "CLOSURE_REQUESTED" ? "CLOSURE" : "INVOCATION",
        requestId: a.requestId,
      },
    };
    e.actions.set(a.requestId, body);
    return structuredClone(e.record);
  }

  requestClosure(pledgeRef: string, a: PledgeActionRequest, call?: PortCall) {
    return this.action("CLOSURE_REQUESTED", pledgeRef, a, call);
  }
  invokePledge(pledgeRef: string, a: PledgeActionRequest, call?: PortCall) {
    return this.action("INVOCATION_REQUESTED", pledgeRef, a, call);
  }

  async holdingsStatement(
    raw: HoldingsStatementQuery,
    call?: PortCall,
  ): Promise<HoldingsStatement> {
    const q = preparePledgeDep(PLEDGE_ADAPTER, HoldingsStatementQuery, raw, call);
    const free = this.holdings.get(q.account);
    if (!free)
      throw pledgeDepRefusal("IPB-PORT-001", PLEDGE_ADAPTER, "not_found", "no such account");
    return {
      account: q.account,
      asOf: q.asOf,
      holdings: [...free.entries()].map(([isin, units]) => ({
        isin,
        units: fromUnits(units),
        pledgedUnits: fromUnits(this.pledged(q.account, isin)),
      })),
      adapter: PLEDGE_ADAPTER,
    };
  }

  /** Every pledge in force in the pledgee's name at the end of `asOf`, by PSN then ISIN. */
  async pledgeeStatement(raw: PledgeeStatementQuery, call?: PortCall): Promise<PledgeeStatement> {
    const q = preparePledgeeStatementQuery(PLEDGE_ADAPTER, raw, this.now(), call);
    const entries: PledgeeStatement["entries"] = [];
    for (const e of this.pledges.values()) {
      if (e.pledgeeAccount !== q.pledgeeAccount) continue;
      const state = stateOn(e.history, q.asOf);
      if (!state || !(PLEDGE_IN_FORCE as readonly PledgeState[]).includes(state)) continue;
      for (const s of e.record.securities)
        entries.push({
          pledgeRef: e.record.pledgeRef as string,
          pledgeRequestId: e.record.pledgeRequestId,
          agreementNo: e.agreementNo,
          pledgorAccount: e.pledgorAccount,
          isin: s.isin as string,
          units: s.units,
          state: state as (typeof PLEDGE_IN_FORCE)[number],
        });
    }
    assertPledgeeStatementSize(PLEDGE_ADAPTER, entries.length);
    entries.sort((a, b) =>
      a.pledgeRef === b.pledgeRef
        ? a.isin.localeCompare(b.isin)
        : a.pledgeRef.localeCompare(b.pledgeRef),
    );
    return {
      pledgeeAccount: q.pledgeeAccount,
      asOf: q.asOf,
      statementRef: statementRef(q.pledgeeAccount, q.asOf),
      entries,
      adapter: PLEDGE_ADAPTER,
    };
  }
}

// ---- LIEN_RTA ----------------------------------------------------------------------------------

/** Inputs a LIEN_RTA adapter's contract run needs. */
export interface LienRtaFixtures<P extends LienRtaPort = LienRtaPort> {
  advance(p: P, lienRequestId: string, to: LienState, reason?: string): Promise<void> | void;
  /** The folio's units at the registrar, by scheme code. */
  seedFolio(p: P, folio: string, units: Record<string, string>): Promise<void> | void;
}

export const lienRtaFakeFixtures: LienRtaFixtures<LienRtaPort> = {
  advance: (p, id, to, reason) => (p as FakeLienRta).advance(id, to, reason),
  seedFolio: (p, f, u) => (p as FakeLienRta).seedFolio(f, u),
};

const LIEN_ENCUMBERS: readonly LienState[] = [
  "MARKED",
  "REVOCATION_REQUESTED",
  "INVOCATION_REQUESTED",
];

interface LienEntry {
  body: string;
  agreementNo: string;
  folio: string;
  lieneeRef: string;
  record: LienRecord;
  /** Each state the lien took and when, for the lienee's statement as of a date. */
  history: Array<{ at: Date; state: LienState }>;
  actions: Map<string, string>;
}

export class FakeLienRta implements LienRtaPort {
  readonly descriptor: AdapterDescriptor = {
    port: "LIEN_RTA",
    adapter: LIEN_ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  accepted = 0;
  private readonly liens = new Map<string, LienEntry>();
  private readonly byRef = new Map<string, string>();
  private readonly folios = new Map<string, Map<string, bigint>>();
  private readonly now: () => Date;

  constructor(o: { now?: () => Date } = {}) {
    this.now = o.now ?? (() => new Date());
  }

  seedFolio(folio: string, units: Record<string, string>): void {
    this.folios.set(folio, new Map(Object.entries(units).map(([k, v]) => [k, toUnits(v)])));
  }

  advance(id: string, to: LienState, reason?: string): void {
    const e = this.liens.get(id);
    if (!e) throw lienRtaRefusal("IPB-PORT-001", LIEN_ADAPTER, "not_found", "no such lien");
    this.move(e, to, reason);
  }

  private move(e: LienEntry, to: LienState, reason?: string): void {
    if (!LIEN_TRANSITIONS[e.record.state].includes(to))
      throw lienRtaRefusal(
        "IPB-PORT-001",
        LIEN_ADAPTER,
        "invalid_state",
        `no arrow from ${e.record.state} to ${to}`,
      );
    const at = this.now();
    e.record = {
      ...e.record,
      state: to,
      updatedAt: at.toISOString(),
      ...(reason ? { reason } : {}),
    };
    delete e.record.borrowerStep;
    if (to === "PENDING_INVESTOR_OTP") e.record.borrowerStep = borrowerStepAt(at);
    e.history.push({ at, state: to });
  }

  private liened(folio: string, scheme: string): bigint {
    let n = 0n;
    for (const e of this.liens.values())
      if (e.folio === folio && LIEN_ENCUMBERS.includes(e.record.state))
        for (const s of e.record.units) if (s.scheme_code === scheme) n += toUnits(s.units);
    return n;
  }

  async health(): Promise<PortHealth> {
    return health(this.now);
  }

  async markLien(raw: LienRequest, call?: PortCall): Promise<LienRecord> {
    const r = prepareLienRta(LIEN_ADAPTER, LienRequest, raw, call);
    const body = bodyHash(r);
    const prior = this.liens.get(r.lienRequestId);
    if (prior) {
      if (prior.body !== body)
        throw lienRtaRefusal(
          "IPB-PORT-004",
          LIEN_ADAPTER,
          "idempotency_conflict",
          "this request id was taken with another body",
        );
      return structuredClone(prior.record);
    }
    const ref = `fake-lien-${ulid().toLowerCase()}`;
    const at = this.now();
    const e: LienEntry = {
      body,
      agreementNo: r.agreementNo,
      folio: r.folio,
      lieneeRef: r.lieneeRef,
      actions: new Map(),
      history: [{ at, state: "REQUESTED" }],
      record: {
        lienRequestId: r.lienRequestId,
        lienRef: ref,
        state: "REQUESTED",
        units: r.units,
        updatedAt: at.toISOString(),
        adapter: LIEN_ADAPTER,
      },
    };
    this.liens.set(r.lienRequestId, e);
    this.byRef.set(ref, r.lienRequestId);
    this.accepted++;
    const free = this.folios.get(r.folio);
    if (
      free &&
      r.units.some(
        (s) =>
          (free.get(s.scheme_code ?? "") ?? 0n) - this.liened(r.folio, s.scheme_code ?? "") <
          toUnits(s.units),
      )
    ) {
      this.move(e, "REJECTED", "INSUFFICIENT_FREE_UNITS");
      return structuredClone(e.record);
    }
    this.move(e, "PENDING_INVESTOR_OTP");
    return structuredClone(e.record);
  }

  async lienStatus(id: string, call?: PortCall): Promise<LienRecord> {
    const key = prepareLienRef(LIEN_ADAPTER, id, call);
    const e = this.liens.get(key);
    if (!e) throw lienRtaRefusal("IPB-PORT-001", LIEN_ADAPTER, "not_found", "no such lien");
    return structuredClone(e.record);
  }

  private async action(
    kind: "REVOCATION_REQUESTED" | "INVOCATION_REQUESTED",
    lienRef: string,
    raw: LienActionRequest,
    call?: PortCall,
  ): Promise<LienRecord> {
    const ref = prepareLienRef(LIEN_ADAPTER, lienRef, call);
    const a = prepareLienRta(LIEN_ADAPTER, LienActionRequest, raw, call);
    const id = this.byRef.get(ref);
    const e = id === undefined ? undefined : this.liens.get(id);
    if (!e) throw lienRtaRefusal("IPB-PORT-001", LIEN_ADAPTER, "not_found", "no such lien");
    const body = bodyHash({ kind, a });
    const prior = e.actions.get(a.requestId);
    if (prior !== undefined) {
      if (prior !== body)
        throw lienRtaRefusal(
          "IPB-PORT-004",
          LIEN_ADAPTER,
          "idempotency_conflict",
          "this request id was taken with another body",
        );
      return structuredClone(e.record);
    }
    if (kind === "REVOCATION_REQUESTED" && a.units)
      throw lienRtaRefusal("IPB-PORT-001", LIEN_ADAPTER, "unsupported", "a revocation takes all");
    for (const s of a.units ?? []) {
      const held = e.record.units.find((x) => x.scheme_code === s.scheme_code);
      if (!held || toUnits(s.units) > toUnits(held.units))
        throw lienRtaRefusal(
          "IPB-PORT-001",
          LIEN_ADAPTER,
          "invalid_state",
          "more than the lien holds",
        );
    }
    this.move(e, kind);
    // PR-FBX-978 (1): the record echoes the action the lender lodged, with its request id.
    e.record = {
      ...e.record,
      lastAction: {
        kind: kind === "REVOCATION_REQUESTED" ? "REVOCATION" : "INVOCATION",
        requestId: a.requestId,
      },
    };
    e.actions.set(a.requestId, body);
    return structuredClone(e.record);
  }

  revokeLien(lienRef: string, a: LienActionRequest, call?: PortCall) {
    return this.action("REVOCATION_REQUESTED", lienRef, a, call);
  }
  invokeByRedemption(lienRef: string, a: LienActionRequest, call?: PortCall) {
    return this.action("INVOCATION_REQUESTED", lienRef, a, call);
  }

  async statement(raw: FolioStatementQuery, call?: PortCall): Promise<FolioStatement> {
    const q = prepareLienRta(LIEN_ADAPTER, FolioStatementQuery, raw, call);
    const units = this.folios.get(q.folio);
    if (!units) throw lienRtaRefusal("IPB-PORT-001", LIEN_ADAPTER, "not_found", "no such folio");
    return {
      folio: q.folio,
      asOf: q.asOf,
      holdings: [...units.entries()].map(([scheme_code, n]) => ({
        scheme_code,
        units: fromUnits(n),
        lienUnits: fromUnits(this.liened(q.folio, scheme_code)),
      })),
      adapter: LIEN_ADAPTER,
    };
  }

  /** Every lien in force in the lienee's name at the end of `asOf`, by lien reference then scheme. */
  async lieneeStatement(raw: LieneeStatementQuery, call?: PortCall): Promise<LieneeStatement> {
    const q = prepareLieneeStatementQuery(LIEN_ADAPTER, raw, this.now(), call);
    const entries: LieneeStatement["entries"] = [];
    for (const e of this.liens.values()) {
      if (e.lieneeRef !== q.lieneeRef) continue;
      const state = stateOn(e.history, q.asOf);
      if (!state || !(LIEN_IN_FORCE as readonly LienState[]).includes(state)) continue;
      for (const s of e.record.units)
        entries.push({
          lienRef: e.record.lienRef as string,
          lienRequestId: e.record.lienRequestId,
          agreementNo: e.agreementNo,
          folio: e.folio,
          scheme_code: s.scheme_code as string,
          units: s.units,
          state: state as (typeof LIEN_IN_FORCE)[number],
        });
    }
    assertLieneeStatementSize(LIEN_ADAPTER, entries.length);
    entries.sort((a, b) =>
      a.lienRef === b.lienRef
        ? a.scheme_code.localeCompare(b.scheme_code)
        : a.lienRef.localeCompare(b.lienRef),
    );
    return {
      lieneeRef: q.lieneeRef,
      asOf: q.asOf,
      statementRef: statementRef(q.lieneeRef, q.asOf),
      entries,
      adapter: LIEN_ADAPTER,
    };
  }
}

// ---- PRICE_FEED --------------------------------------------------------------------------------

/** One price file: its own date and its prices; the fake hashes its canonical form. */
export interface FakePriceFile {
  kind: PriceKind;
  fileAsOf: string;
  prices: PriceSnapshot["prices"];
}

/** Inputs a PRICE_FEED adapter's contract run needs. */
export interface PriceFeedFixtures<P extends PriceFeedPort = PriceFeedPort> {
  /** The kinds the adapter serves (an exchange file, a NAV report or a valuer each serve one). */
  kinds: readonly PriceKind[];
  /** Puts a file at the source. */
  seedFile(p: P, file: FakePriceFile): Promise<void> | void;
}

export const priceFeedFakeFixtures: PriceFeedFixtures<PriceFeedPort> = {
  kinds: ["EQUITY_BHAVCOPY", "MF_NAV", "BOND_VALUATION"],
  seedFile: (p, f) => (p as FakePriceFeed).seedFile(f),
};

export class FakePriceFeed implements PriceFeedPort {
  readonly descriptor: AdapterDescriptor = {
    port: "PRICE_FEED",
    adapter: PRICE_ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private readonly files = new Map<PriceKind, Array<FakePriceFile & { sha256: string }>>();
  private readonly now: () => Date;

  constructor(o: { now?: () => Date; files?: FakePriceFile[] } = {}) {
    this.now = o.now ?? (() => new Date());
    for (const f of o.files ?? []) this.seedFile(f);
  }

  /** Test hook: a file at the source; its hash is fixed by its content. */
  seedFile(f: FakePriceFile): void {
    const list = (this.files.get(f.kind) ?? []).filter((x) => x.fileAsOf !== f.fileAsOf);
    list.push({ ...structuredClone(f), sha256: bodyHash(f) });
    list.sort((a, b) => a.fileAsOf.localeCompare(b.fileAsOf));
    this.files.set(f.kind, list);
  }

  async health(): Promise<PortHealth> {
    return health(this.now);
  }

  async snapshot(kind: PriceKind, asOf: string, call?: PortCall): Promise<PriceSnapshot> {
    const q = preparePriceQuery(PRICE_ADAPTER, kind, asOf, call);
    const file = (this.files.get(q.kind) ?? []).filter((f) => f.fileAsOf <= q.asOf).at(-1);
    if (!file)
      throw priceFeedRefusal(
        "IPB-PORT-001",
        PRICE_ADAPTER,
        "not_found",
        `no ${q.kind} file on or before ${q.asOf}`,
      );
    const s = PriceSnapshotSchema.safeParse({
      kind: q.kind,
      asOf: q.asOf,
      fileAsOf: file.fileAsOf,
      sourceFileSha256: file.sha256,
      fetchedAt: this.now().toISOString(),
      prices: file.prices,
      adapter: PRICE_ADAPTER,
    });
    if (!s.success)
      throw priceFeedRefusal("IPB-PORT-001", PRICE_ADAPTER, "file_invalid", s.error.message);
    return structuredClone(s.data);
  }
}
