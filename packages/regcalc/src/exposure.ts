// `exposure`: EXP-M01's exposure and concentration monitor (PR-FBX-71). The single party and group
// tests against Tier 1 capital (Concentration Risk Management Directions, 2025, paras 11, 13, 14,
// 33 and 34), the Board's sector, state and sensitive-sector limits, the twenty largest borrowers
// and the concentration indices. Oracle: EXP-M01's worked example, every formula cell of Setup,
// Borrower Limits, Group Limits, Sector and State, Largest Borrowers, Dashboard, Handover, Checks.
//
// Names (groups, sectors, states) match without case, as Excel's COUNTIF and SUMIF do (the owner's
// reading for the rule language, #234 (3)). Excel's wildcard reading of `*`, `?` and `~` in a name
// is not followed: a name matches only itself.
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

export const CONCENTRATION_DIRECTIONS =
  "RBI (NBFCs – Concentration Risk Management) Directions, 2025";

export type ExposureLayer = "Base Layer" | "Middle Layer" | "Upper Layer";
export type ExposureUnits = "₹ crore" | "₹ lakh" | "₹";
export type ExposureRag = "GREEN" | "AMBER" | "RED";

/** EXP-M01 Setup. Amounts in `units`; shares as decimal fractions (0.25 for 25 per cent). */
export interface ExposureSetup {
  company: string;
  /** `YYYY-MM-DD`. */
  positionOn: string;
  units: ExposureUnits;
  layer: ExposureLayer;
  infrastructureFinanceCompany?: boolean | undefined;
  /** Tier 1 capital (the eligible capital base for the Upper Layer). */
  tier1: DecimalInput;
  ownedFund: DecimalInput;
  netWorth: DecimalInput;
  /** Gross loans and investments, the whole book. */
  book: DecimalInput;
  /** Blank: the Directions' limit for the layer (25 %; IFC 30 %; Upper Layer 20 %). */
  singlePartyLimit?: DecimalInput | null | undefined;
  /** Blank: 40 % (IFC 50 %). */
  groupLimit?: DecimalInput | null | undefined;
  /** Additional room for infrastructure, percentage points (proviso to para 13): 0.05 and 0.10. */
  infraSingleRoom?: DecimalInput | undefined;
  infraGroupRoom?: DecimalInput | undefined;
  /** The internal trigger as a share of each limit (0.85). */
  trigger?: DecimalInput | undefined;
  /** The ceiling per borrower for financing an initial public offer, in ₹ crore (para 11): 1. */
  ipoCeilingCrore?: DecimalInput | undefined;
  /** The Board's internal limits (the model's defaults). */
  top20Limit?: DecimalInput | undefined;
  unsecuredLimit?: DecimalInput | undefined;
  capitalMarketLimit?: DecimalInput | undefined;
  commercialRealEstateLimit?: DecimalInput | undefined;
  groupCompaniesLimit?: DecimalInput | undefined;
}

/** One large borrower (EXP-M01 Borrower Input). */
export interface ExposureBorrower {
  name: string;
  group?: string | undefined;
  sector: string;
  state?: string | undefined;
  funded: DecimalInput;
  nonFunded?: DecimalInput | undefined;
  investment?: DecimalInput | undefined;
  infrastructure?: boolean | undefined;
  /** A loan for an initial public offer, in `units`. */
  ipoLoan?: DecimalInput | undefined;
  /** Left out: not answered (counted neither secured nor unsecured). */
  secured?: boolean | undefined;
}

/** EXP-M01 Portfolio Input: the groups, sectors and states, and the sensitive-sector exposures. */
export interface ExposurePortfolio {
  groups?: ReadonlyArray<{ name: string; infrastructure?: boolean | undefined }> | undefined;
  sectors?:
    | ReadonlyArray<{
        name: string;
        retail?: DecimalInput | undefined;
        limit?: DecimalInput | null | undefined;
      }>
    | undefined;
  states?:
    | ReadonlyArray<{
        name: string;
        retail?: DecimalInput | undefined;
        limit?: DecimalInput | null | undefined;
      }>
    | undefined;
  capitalMarket?: DecimalInput | undefined;
  commercialRealEstate?: DecimalInput | undefined;
  groupCompanies?: DecimalInput | undefined;
  loansAgainstShares?: DecimalInput | undefined;
  loansAgainstGold?: DecimalInput | undefined;
  unsecuredRetail?: DecimalInput | undefined;
}

export interface ExposureInput {
  setup: ExposureSetup;
  borrowers: readonly ExposureBorrower[];
  portfolio?: ExposurePortfolio | undefined;
}

export interface ExposureBorrowerResult {
  name: string;
  group: string;
  total: Dec;
  /** Total over Tier 1; null when Tier 1 is 0. */
  shareOfTier1: Dec | null;
  limit: Dec;
  trigger: Dec;
  result: ExposureRag | null;
  room: Dec | null;
  /** RED above the IPO ceiling; null when the borrower has no IPO loan. */
  ipoResult: "GREEN" | "RED" | null;
  rank: number;
}

export interface ExposureGroupResult {
  name: string;
  borrowers: number;
  total: Dec;
  shareOfTier1: Dec | null;
  limit: Dec;
  trigger: Dec;
  result: ExposureRag | null;
  room: Dec | null;
}

export interface ExposureAreaResult {
  name: string;
  large: Dec;
  retail: Dec;
  total: Dec;
  /** Total over the book; 0 when the book is 0 (the model's `div`). */
  shareOfBook: Dec;
  limit: Dec | null;
  result: ExposureRag | null;
}

export interface ExposureSensitiveResult {
  name: string;
  amount: Dec;
  base: Dec;
  ratio: Dec;
  limit: Dec;
  result: ExposureRag | null;
}

export interface ExposureReport {
  heading: string;
  singlePartyLimit: Dec;
  groupLimit: Dec;
  croreFactor: Dec;
  borrowers: ExposureBorrowerResult[];
  groups: ExposureGroupResult[];
  sectors: ExposureAreaResult[];
  states: ExposureAreaResult[];
  /** Capital market / net worth; CRE / book; group companies / owned fund; unsecured / Tier 1. */
  sensitive: ExposureSensitiveResult[];
  largest: Array<{
    rank: number;
    name: string;
    group: string;
    total: Dec;
    shareOfTier1: Dec;
    shareOfBook: Dec;
  }>;
  top20: {
    total: Dec;
    shareOfTier1: Dec;
    shareOfBook: Dec;
    result: ExposureRag | null;
  };
  /** Sums of squared shares (the Herfindahl index); 0 when the base is 0. */
  concentration: { borrower: Dec; sector: Dec; state: Dec };
  dashboard: {
    largestSingle: Dec;
    largestSingleResult: ExposureRag | null;
    singleRed: number;
    singleRedResult: "GREEN" | "RED" | null;
    singleAmber: number;
    singleAmberResult: "GREEN" | "AMBER" | null;
    largestGroup: Dec;
    largestGroupResult: ExposureRag | null;
    groupRed: number;
    groupRedResult: "GREEN" | "RED" | null;
    ipoRed: number;
    ipoRedResult: "GREEN" | "RED" | null;
    top20Share: Dec;
    top20Result: ExposureRag | null;
    sectorRed: number;
    sectorRedResult: "GREEN" | "RED" | null;
    stateRed: number;
    stateRedResult: "GREEN" | "RED" | null;
    capitalMarket: Dec;
    capitalMarketResult: ExposureRag | null;
    commercialRealEstate: Dec;
    commercialRealEstateResult: ExposureRag | null;
    groupCompanies: Dec;
    groupCompaniesResult: ExposureRag | null;
    openChecks: number;
    openChecksResult: "OK" | "CHECK" | null;
  };
  /** For the Stress Testing, ICAAP and Ratio models (Handover). */
  handover: {
    largest: Array<{ rank: number; name: string; total: Dec }>;
    sectors: Array<{ name: string; total: Dec }>;
    states: Array<{ name: string; total: Dec }>;
    largestSingle: Dec;
    largestGroup: Dec;
    top20: Dec;
  };
  checks: Array<{ name: string; ok: boolean }>;
  openChecks: number;
  basis: Basis;
}

const NB = 300;
const NG = 40;
const NSEC = 20;
const NSTA = 15;
const MONEY_HI = "1e15";

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function ddMmmYyyy(iso: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)))
    throw RegcalcError.input(field, "not a date (YYYY-MM-DD)");
  return `${iso.slice(8, 10)}-${MONTH[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
}

/** Excel's TEXT(x, "#,##0.00"): two decimals, half away from zero, thousands by three. */
export function excelThousands(x: Dec): string {
  const s = x.abs().toFixed(2, D.ROUND_HALF_UP);
  const [i, f] = s.split(".");
  const grouped = i!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${x.isNegative() && !x.isZero() ? "-" : ""}${grouped}.${f}`;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const div = (a: Dec, b: Dec) => (b.isZero() ? new D(0) : a.div(b));
const name = (v: unknown, field: string, max = 120): string => {
  if (typeof v !== "string" || v.trim() === "" || v.length > max)
    throw RegcalcError.input(field, `text of 1 to ${max} characters`);
  return v;
};
const optName = (v: unknown, field: string): string =>
  v === undefined || v === null || v === "" ? "" : name(v, field);

/** EXP-M01: every borrower and group against its limit, sectors, states, the largest twenty. */
export function exposureMonitor(input: ExposureInput): ExposureReport {
  const st = input.setup;
  if (!st || typeof st !== "object") throw RegcalcError.input("setup", "required");
  const company = name(st.company, "setup.company", 200);
  const heading = ddMmmYyyy(st.positionOn, "setup.positionOn");
  if (!["₹ crore", "₹ lakh", "₹"].includes(st.units))
    throw RegcalcError.input("setup.units", "₹ crore, ₹ lakh or ₹");
  if (!["Base Layer", "Middle Layer", "Upper Layer"].includes(st.layer))
    throw RegcalcError.input("setup.layer", "Base Layer, Middle Layer or Upper Layer");
  const upper = st.layer === "Upper Layer";
  const ifc = st.infrastructureFinanceCompany === true;
  const money = (v: DecimalInput | undefined, f: string) =>
    v === undefined || v === null || v === "" ? new D(0) : decIn(v, f, "0", MONEY_HI);
  const share = (v: DecimalInput | null | undefined, f: string, dflt: string, hi = "10") =>
    v === undefined || v === null || v === "" ? new D(dflt) : decIn(v, f, "0", hi);
  const T1 = money(st.tier1, "setup.tier1");
  const OF = money(st.ownedFund, "setup.ownedFund");
  const NW = money(st.netWorth, "setup.netWorth");
  const BOOK = money(st.book, "setup.book");

  // Setup C14, C15: the Directions' limits by layer and type, or the company's (never looser:
  // the Upper Layer's Board may allow 25 per cent under para 34).
  const singleDefault = upper ? "0.20" : ifc ? "0.30" : "0.25";
  const singleMax = upper ? "0.25" : singleDefault;
  const groupDefault = ifc ? "0.50" : "0.40";
  const L1 = share(st.singlePartyLimit, "setup.singlePartyLimit", singleDefault, singleMax);
  const LG = share(st.groupLimit, "setup.groupLimit", groupDefault, groupDefault);
  const infra1 = share(st.infraSingleRoom, "setup.infraSingleRoom", "0.05", "0.05");
  const infraG = share(st.infraGroupRoom, "setup.infraGroupRoom", "0.10", "0.10");
  const TRG = share(st.trigger, "setup.trigger", "0.85", "1");
  const ipoCeiling =
    st.ipoCeilingCrore === undefined || st.ipoCeilingCrore === null || st.ipoCeilingCrore === ""
      ? new D(1)
      : decIn(st.ipoCeilingCrore, "setup.ipoCeilingCrore", "0", "1");
  const limTop20 = share(st.top20Limit, "setup.top20Limit", "0.25");
  const limUnsec = share(st.unsecuredLimit, "setup.unsecuredLimit", "1.0");
  const limCme = share(st.capitalMarketLimit, "setup.capitalMarketLimit", "0.40");
  const limCre = share(st.commercialRealEstateLimit, "setup.commercialRealEstateLimit", "0.15");
  const limGrp = share(st.groupCompaniesLimit, "setup.groupCompaniesLimit", "0.10");
  const CRU = new D(st.units === "₹ crore" ? 1 : st.units === "₹ lakh" ? 100 : 10_000_000);

  const pf = input.portfolio ?? {};
  if (!Array.isArray(input.borrowers) || input.borrowers.length > NB)
    throw RegcalcError.input("borrowers", `a list of at most ${NB}`);
  const groupsIn = pf.groups ?? [];
  const sectorsIn = pf.sectors ?? [];
  const statesIn = pf.states ?? [];
  if (groupsIn.length > NG) throw RegcalcError.input("portfolio.groups", `at most ${NG}`);
  if (sectorsIn.length > NSEC) throw RegcalcError.input("portfolio.sectors", `at most ${NSEC}`);
  if (statesIn.length > NSTA) throw RegcalcError.input("portfolio.states", `at most ${NSTA}`);

  const rows = input.borrowers.map((b, i) => {
    const f = `borrowers[${i}]`;
    const n = name(b.name, `${f}.name`);
    const funded = decIn(b.funded, `${f}.funded`, "-1e15", MONEY_HI);
    const nonFunded =
      b.nonFunded === undefined
        ? new D(0)
        : decIn(b.nonFunded, `${f}.nonFunded`, "-1e15", MONEY_HI);
    return {
      name: n,
      group: optName(b.group, `${f}.group`),
      sector: name(b.sector, `${f}.sector`),
      state: optName(b.state, `${f}.state`),
      funded,
      nonFunded,
      total: funded.plus(nonFunded).plus(money(b.investment, `${f}.investment`)),
      infrastructure: b.infrastructure === true,
      ipo: money(b.ipoLoan, `${f}.ipoLoan`),
      secured: b.secured,
    };
  });

  const rag = (v: Dec, limit: Dec, trig: Dec): ExposureRag =>
    v.gt(limit) ? "RED" : v.gt(trig) ? "AMBER" : "GREEN";
  const borrowers = rows.map((r, i): ExposureBorrowerResult => {
    const pct = T1.isZero() ? null : r.total.div(T1);
    const limit = L1.plus(r.infrastructure && !upper ? infra1 : 0);
    const trigger = limit.times(TRG);
    const higher = rows.filter((x) => x.total.gt(r.total)).length;
    const earlierEqual = rows.slice(0, i).filter((x) => x.total.eq(r.total)).length;
    return {
      name: r.name,
      group: r.group,
      total: r.total,
      shareOfTier1: pct,
      limit,
      trigger,
      result: pct === null ? null : rag(pct, limit, trigger),
      room: pct === null ? null : limit.times(T1).minus(r.total),
      ipoResult: r.ipo.isZero() ? null : r.ipo.div(CRU).gt(ipoCeiling) ? "RED" : "GREEN",
      rank: 1 + higher + earlierEqual,
    };
  });

  const groups = groupsIn.map((g, i): ExposureGroupResult => {
    const n = name(g.name, `portfolio.groups[${i}].name`);
    const members = rows.filter((r) => r.group !== "" && same(r.group, n));
    const total = members.reduce((a, r) => a.plus(r.total), new D(0));
    const pct = T1.isZero() ? null : total.div(T1);
    const limit = LG.plus(g.infrastructure === true && !upper ? infraG : 0);
    const trigger = limit.times(TRG);
    return {
      name: n,
      borrowers: members.length,
      total,
      shareOfTier1: pct,
      limit,
      trigger,
      result: pct === null ? null : rag(pct, limit, trigger),
      room: pct === null ? null : limit.times(T1).minus(total),
    };
  });

  const area = (
    xs: NonNullable<ExposurePortfolio["sectors"]>,
    key: "sector" | "state",
    field: string,
  ): ExposureAreaResult[] =>
    xs.map((x, i) => {
      const n = name(x.name, `${field}[${i}].name`);
      const large = rows
        .filter((r) => r[key] !== "" && same(r[key], n))
        .reduce((a, r) => a.plus(r.total), new D(0));
      const retail =
        x.retail === undefined || x.retail === null || (x.retail as unknown) === ""
          ? new D(0)
          : decIn(x.retail, `${field}[${i}].retail`, "-1e15", MONEY_HI);
      const total = large.plus(retail);
      const pct = div(total, BOOK);
      const limit =
        x.limit === undefined || x.limit === null || (x.limit as unknown) === ""
          ? null
          : decIn(x.limit, `${field}[${i}].limit`, "0", "10");
      return {
        name: n,
        large,
        retail,
        total,
        shareOfBook: pct,
        limit,
        result: limit === null || BOOK.isZero() ? null : rag(pct, limit, limit.times(TRG)),
      };
    });
  const sectors = area(sectorsIn, "sector", "portfolio.sectors");
  const states = area(statesIn, "state", "portfolio.states");

  const unsecured = rows
    .filter((r) => r.secured === false)
    .reduce((a, r) => a.plus(r.total), new D(0));
  const sensitive = (
    [
      [
        "Capital market exposure to net worth",
        money(pf.capitalMarket, "portfolio.capitalMarket"),
        NW,
        limCme,
      ],
      [
        "Commercial real estate exposure to the book",
        money(pf.commercialRealEstate, "portfolio.commercialRealEstate"),
        BOOK,
        limCre,
      ],
      [
        "Exposure to group companies to owned fund",
        money(pf.groupCompanies, "portfolio.groupCompanies"),
        OF,
        limGrp,
      ],
      ["Unsecured exposure among large borrowers to Tier 1", unsecured, T1, limUnsec],
    ] as const
  ).map(([n, amount, base, limit]): ExposureSensitiveResult => {
    const ratio = div(amount, base);
    return {
      name: n,
      amount,
      base,
      ratio,
      limit,
      result: base.isZero() ? null : rag(ratio, limit, limit.times(TRG)),
    };
  });
  // The other sensitive-sector inputs are carried, not tested (as in the model).
  money(pf.loansAgainstShares, "portfolio.loansAgainstShares");
  money(pf.loansAgainstGold, "portfolio.loansAgainstGold");
  money(pf.unsecuredRetail, "portfolio.unsecuredRetail");

  const zero = new D(0);
  const largest = Array.from({ length: 20 }, (_, k) => {
    const b = borrowers.find((x) => x.rank === k + 1);
    const total = b?.total ?? zero;
    return {
      rank: k + 1,
      name: b?.name ?? "",
      group: b?.group ?? "",
      total,
      shareOfTier1: div(total, T1),
      shareOfBook: div(total, BOOK),
    };
  });
  const top20Total = largest.reduce((a, x) => a.plus(x.total), new D(0));
  const top20ShareBook = div(top20Total, BOOK);
  const top20 = {
    total: top20Total,
    shareOfTier1: div(top20Total, T1),
    shareOfBook: top20ShareBook,
    result: BOOK.isZero() ? null : rag(top20ShareBook, limTop20, limTop20.times(TRG)),
  };
  const sumsq = (xs: readonly Dec[]) => xs.reduce((a, x) => a.plus(x.times(x)), new D(0));
  const sumOf = (xs: readonly Dec[]) => xs.reduce((a, x) => a.plus(x), new D(0));
  const concentration = {
    borrower: div(sumsq(rows.map((r) => r.total)), BOOK.times(BOOK)),
    sector: div(sumsq(sectors.map((x) => x.total)), sumOf(sectors.map((x) => x.total)).pow(2)),
    state: div(sumsq(states.map((x) => x.total)), sumOf(states.map((x) => x.total)).pow(2)),
  };

  const listed = (xs: readonly { name: string }[], v: string) =>
    xs.some((x) => x.name !== "" && same(x.name, v));
  const checks = [
    { name: "Tier 1 capital and the book are entered", ok: T1.gt(0) && BOOK.gt(0) },
    { name: "At least one borrower is entered", ok: rows.length > 0 },
    {
      name: "Every group named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => r.group === "" || listed(groups, r.group)),
    },
    {
      name: "Every sector named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => listed(sectors, r.sector)),
    },
    {
      name: "Every state named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => r.state === "" || listed(states, r.state)),
    },
    {
      name: "Sector totals do not exceed the book",
      ok: sumOf(sectors.map((x) => x.total)).lte(BOOK.plus("0.5")),
    },
    {
      name: "No negative exposure",
      ok: rows.every((r) => !r.funded.isNegative() && !r.nonFunded.isNegative()),
    },
  ];
  const openChecks = checks.filter((c) => !c.ok).length;

  const t1Guard = <T>(v: T): T | null => (T1.isZero() ? null : v);
  const count = <K extends string>(xs: readonly { result: K | null }[], r: K) =>
    xs.filter((x) => x.result === r).length;
  const singleRed = borrowers.filter((b) => b.result === "RED").length;
  const singleAmber = borrowers.filter((b) => b.result === "AMBER").length;
  const groupShares = groups.flatMap((g) => (g.shareOfTier1 === null ? [] : [g.shareOfTier1]));
  const largestGroup = D.max(zero, ...groupShares);
  const groupRed = count(groups, "RED");
  const ipoRed = borrowers.filter((b) => b.ipoResult === "RED").length;
  const sectorRed = count(sectors, "RED");
  const stateRed = count(states, "RED");
  const largestSingle = largest[0]!.shareOfTier1;
  const redOr = (n: number) => t1Guard(n > 0 ? ("RED" as const) : ("GREEN" as const));
  const dashboard: ExposureReport["dashboard"] = {
    largestSingle,
    largestSingleResult: t1Guard(
      largestSingle.isZero() ? null : singleRed > 0 ? "RED" : singleAmber > 0 ? "AMBER" : "GREEN",
    ),
    singleRed,
    singleRedResult: redOr(singleRed),
    singleAmber,
    singleAmberResult: t1Guard(singleAmber > 0 ? "AMBER" : "GREEN"),
    largestGroup,
    largestGroupResult: t1Guard(
      largestGroup.isZero()
        ? null
        : groupRed > 0
          ? "RED"
          : groups.some((g) => g.result === "AMBER")
            ? "AMBER"
            : "GREEN",
    ),
    groupRed,
    groupRedResult: redOr(groupRed),
    ipoRed,
    ipoRedResult: redOr(ipoRed),
    top20Share: top20ShareBook,
    top20Result: top20.result,
    sectorRed,
    sectorRedResult: redOr(sectorRed),
    stateRed,
    stateRedResult: redOr(stateRed),
    capitalMarket: sensitive[0]!.ratio,
    capitalMarketResult: sensitive[0]!.result,
    commercialRealEstate: sensitive[1]!.ratio,
    commercialRealEstateResult: sensitive[1]!.result,
    groupCompanies: sensitive[2]!.ratio,
    groupCompaniesResult: sensitive[2]!.result,
    openChecks,
    openChecksResult: t1Guard(openChecks === 0 ? "OK" : "CHECK"),
  };

  const groupTotals = groups.map((g) => g.total);
  return {
    heading: `Company: ${company}   |   As on: ${heading}   |   ${st.layer}   |   Tier 1 capital ${excelThousands(T1)}`,
    singlePartyLimit: L1,
    groupLimit: LG,
    croreFactor: CRU,
    borrowers,
    groups,
    sectors,
    states,
    sensitive,
    largest,
    top20,
    concentration,
    dashboard,
    handover: {
      largest: largest.map((x) => ({ rank: x.rank, name: x.name, total: x.total })),
      sectors: sectors.slice(0, 10).map((x) => ({ name: x.name, total: x.total })),
      states: states.slice(0, 10).map((x) => ({ name: x.name, total: x.total })),
      largestSingle: largest[0]!.total,
      largestGroup: D.max(zero, ...groupTotals),
      top20: top20Total,
    },
    checks,
    openChecks,
    basis: basis(`${CONCENTRATION_DIRECTIONS}, paras 11, 13, 14, 33 and 34`, "EXP-M01"),
  };
}
