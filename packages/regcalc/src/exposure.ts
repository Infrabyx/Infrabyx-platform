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
  /**
   * `exposureMonitorDirections` only, and only for an Upper Layer IFC (owner #259; R1-D-417): off
   * unless `true`. On, the second provisos to CON 34 and 35 give an Upper Layer IFC their
   * infrastructure room, as their text reads ("an NBFC may exceed the exposure limit by five per
   * cent of its Tier 1 capital for exposure to a single counterparty, if the additional exposure is
   * on account of infrastructure 'loan and / or investment'. However, single counterparty limit
   * shall not exceed 25 per cent in any case for NBFC (other than IFC) and 30 per cent for
   * NBFC-IFC", para 34; "by 10 per cent of its Tier 1 capital for exposure to a group of connected
   * counterparties", para 35): 5 points for a single counterparty within a 30 per cent cap, and 10
   * points for a group, on the infrastructure part only `[OWNER-DECIDED 30 Dec 2026, on research]`. Off, an IFC has none,
   * as the para 39 table shows. It changes nothing for a Middle Layer IFC (CON 14 has no proviso)
   * or for any other company.
   */
  upperLayerIfcInfrastructureRoom?: boolean | undefined;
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
  /**
   * `exposureMonitorDirections` only: the part of the total on account of infrastructure (0 to
   * the total). Blank: all of it when `infrastructure` is true, else none.
   */
  infrastructureAmount?: DecimalInput | undefined;
  /** A loan for an initial public offer, in `units`. */
  ipoLoan?: DecimalInput | undefined;
  /** Left out: not answered (counted neither secured nor unsecured). */
  secured?: boolean | undefined;
}

/** EXP-M01 Portfolio Input: the groups, sectors and states, and the sensitive-sector exposures. */
export interface ExposurePortfolio {
  groups?:
    | ReadonlyArray<{
        name: string;
        infrastructure?: boolean | undefined;
        /**
         * `exposureMonitorDirections` only: the group's infrastructure part. Blank: the whole
         * total when `infrastructure` is true, else the sum of its borrowers' parts.
         */
        infrastructureAmount?: DecimalInput | undefined;
      }>
    | undefined;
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
/** `exposureMonitorDirections`: a whole book (input sanity only). */
const NB_BOOK = 1_000_000;
const NG_BOOK = 100_000;
const NSEC = 20;
const NSTA = 15;
const MONEY_HI = "1e15";

/** A result against a Board setting the Directions leave to the Board and the Board left blank. */
export type ExposureDirectionsRag = ExposureRag | "NOT_SET";

export interface ExposureDirectionsBorrowerResult extends Omit<
  ExposureBorrowerResult,
  "limit" | "trigger" | "result"
> {
  /** The limit for the total: the base, plus the room up to the infrastructure part, within the cap. */
  limit: Dec | null;
  trigger: Dec | null;
  result: ExposureDirectionsRag | null;
  infrastructureAmount: Dec;
  /** (Total − the infrastructure part) over Tier 1; null when Tier 1 is 0. */
  nonInfrastructureShare: Dec | null;
}

export interface ExposureDirectionsGroupResult extends Omit<
  ExposureGroupResult,
  "limit" | "trigger" | "result"
> {
  limit: Dec | null;
  trigger: Dec | null;
  result: ExposureDirectionsRag | null;
  infrastructureAmount: Dec;
  nonInfrastructureShare: Dec | null;
}

export interface ExposureDirectionsAreaResult extends Omit<ExposureAreaResult, "result"> {
  result: ExposureDirectionsRag | null;
}

export interface ExposureDirectionsSensitiveResult extends Omit<
  ExposureSensitiveResult,
  "limit" | "result"
> {
  limit: Dec | null;
  result: ExposureDirectionsRag | null;
}

type DashboardDirections = {
  [K in keyof ExposureReport["dashboard"]]: K extends `${string}Result`
    ? ExposureReport["dashboard"][K] | "NOT_SET"
    : ExposureReport["dashboard"][K];
};

/** `exposureMonitorDirections`'s report: EXP-M01's, with a limit not set said so. */
export interface ExposureDirectionsReport extends Omit<
  ExposureReport,
  | "singlePartyLimit"
  | "groupLimit"
  | "borrowers"
  | "groups"
  | "sectors"
  | "states"
  | "sensitive"
  | "top20"
  | "dashboard"
> {
  reading: "directions";
  /** Null for a Base Layer Board that has not set it. */
  singlePartyLimit: Dec | null;
  groupLimit: Dec | null;
  borrowers: ExposureDirectionsBorrowerResult[];
  groups: ExposureDirectionsGroupResult[];
  sectors: ExposureDirectionsAreaResult[];
  states: ExposureDirectionsAreaResult[];
  sensitive: ExposureDirectionsSensitiveResult[];
  top20: Omit<ExposureReport["top20"], "result"> & { result: ExposureDirectionsRag | null };
  dashboard: DashboardDirections;
  /** The settings left blank that the Directions leave to the Board (`setup.trigger`, ...). */
  notSet: string[];
  /** Whether an Upper Layer IFC was given the infrastructure room (`setup.upperLayerIfcInfrastructureRoom`). */
  upperLayerIfcInfrastructureRoom: boolean;
}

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
  return monitor(input, false) as unknown as ExposureReport;
}

/**
 * The Concentration Directions read in place of the workbook's defaults (PR-FBX-85; R1-D-411):
 * a Board setting left blank is not set (no default; `NOT_SET`, listed in `notSet`), a Base Layer
 * Board fixes its own single and group limits, the infrastructure room applies only to the
 * infrastructure part and never to an IFC, the Upper Layer limits of paras 33 to 35 and 39, and
 * a whole book in one call. `exposureMonitor` (the workbook) is unchanged.
 */
export function exposureMonitorDirections(input: ExposureInput): ExposureDirectionsReport {
  return monitor(input, true);
}

function monitor(input: ExposureInput, dir: boolean): ExposureDirectionsReport {
  const st = input.setup;
  if (!st || typeof st !== "object") throw RegcalcError.input("setup", "required");
  const company = name(st.company, "setup.company", 200);
  const heading = ddMmmYyyy(st.positionOn, "setup.positionOn");
  if (!["₹ crore", "₹ lakh", "₹"].includes(st.units))
    throw RegcalcError.input("setup.units", "₹ crore, ₹ lakh or ₹");
  if (!["Base Layer", "Middle Layer", "Upper Layer"].includes(st.layer))
    throw RegcalcError.input("setup.layer", "Base Layer, Middle Layer or Upper Layer");
  const upper = st.layer === "Upper Layer";
  const baseLayer = st.layer === "Base Layer";
  const ifc = st.infrastructureFinanceCompany === true;
  const ifcRoomIn = st.upperLayerIfcInfrastructureRoom;
  if (ifcRoomIn !== undefined && typeof ifcRoomIn !== "boolean")
    throw RegcalcError.input("setup.upperLayerIfcInfrastructureRoom", "true or false");
  // Owner #259 (R1-D-417): the second provisos to CON 34 and 35 for an Upper Layer IFC, off by default.
  const ifcRoom = dir && upper && ifc && ifcRoomIn === true;
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  const money = (v: DecimalInput | undefined, f: string) =>
    blank(v) ? new D(0) : decIn(v, f, "0", MONEY_HI);
  const share = (v: DecimalInput | null | undefined, f: string, dflt: string, hi = "10") =>
    blank(v) ? new D(dflt) : decIn(v, f, "0", hi);
  // A Board's own setting. The workbook takes its default; the Directions have none (CON 6, 8,
  // 9, 12; owner #359 in FinbyxCl): left blank, it is not set and listed as such.
  const notSet: string[] = [];
  const board = (v: DecimalInput | null | undefined, f: string, dflt: string, hi = "10") => {
    if (!dir || !blank(v)) return share(v, f, dflt, hi);
    notSet.push(f);
    return null;
  };
  const T1 = money(st.tier1, "setup.tier1");
  const OF = money(st.ownedFund, "setup.ownedFund");
  const NW = money(st.netWorth, "setup.netWorth");
  const BOOK = money(st.book, "setup.book");

  let L1: Dec | null;
  let LG: Dec | null;
  let infra1: Dec;
  let infraG: Dec;
  /** The single party limit with any room never exceeds this (the second proviso to para 34). */
  let cap1: Dec | null = null;
  if (!dir) {
    // Setup C14, C15: the Directions' limits by layer and type, or the company's (never looser:
    // the Upper Layer's Board may allow 25 per cent under para 34).
    const singleDefault = upper ? "0.20" : ifc ? "0.30" : "0.25";
    const singleMax = upper ? "0.25" : singleDefault;
    const groupDefault = ifc ? "0.50" : "0.40";
    L1 = share(st.singlePartyLimit, "setup.singlePartyLimit", singleDefault, singleMax);
    LG = share(st.groupLimit, "setup.groupLimit", groupDefault, groupDefault);
    infra1 = share(st.infraSingleRoom, "setup.infraSingleRoom", "0.05", "0.05");
    infraG = share(st.infraGroupRoom, "setup.infraGroupRoom", "0.10", "0.10");
  } else if (baseLayer) {
    // CON 6, 8: the Board fixes both limits, with no regulatory figure; any room is its own.
    L1 = board(st.singlePartyLimit, "setup.singlePartyLimit", "0", "1");
    LG = board(st.groupLimit, "setup.groupLimit", "0", "1");
    infra1 = share(st.infraSingleRoom, "setup.infraSingleRoom", "0", "1");
    infraG = share(st.infraGroupRoom, "setup.infraGroupRoom", "0", "1");
  } else {
    // Middle Layer CON 13, 14: 25 and 40 per cent (IFC 30 and 50). Upper Layer CON 33 to 35 and
    // the para 39 table: 20 per cent, the Board may allow 5 more (IFC 25, Board 30); groups 25
    // per cent (IFC 45, the Third Amendment of 24 Jun 2026). Never looser; stricter is taken.
    const single = upper ? (ifc ? "0.25" : "0.20") : ifc ? "0.30" : "0.25";
    const singleMax = upper ? (ifc ? "0.30" : "0.25") : single;
    const group = upper ? (ifc ? "0.45" : "0.25") : ifc ? "0.50" : "0.40";
    L1 = share(st.singlePartyLimit, "setup.singlePartyLimit", single, singleMax);
    LG = share(st.groupLimit, "setup.groupLimit", group, group);
    // The infrastructure room (proviso to CON 13; second provisos to 34 and 35): 5 and 10
    // points. None for an IFC by default: CON 14 has no proviso, and the para 39 table gives an
    // IFC none (owner #353 (a) in FinbyxCl). An Upper Layer IFC gets the second provisos' room
    // only with `setup.upperLayerIfcInfrastructureRoom` (owner #259): CON 34's second proviso caps
    // its single counterparty limit at 30 per cent; CON 35's names no cap `[OWNER-DECIDED 30 Dec 2026, on research]`.
    const noRoom = ifc && !ifcRoom;
    infra1 = share(
      st.infraSingleRoom,
      "setup.infraSingleRoom",
      noRoom ? "0" : "0.05",
      noRoom ? "0" : "0.05",
    );
    infraG = share(
      st.infraGroupRoom,
      "setup.infraGroupRoom",
      noRoom ? "0" : "0.10",
      noRoom ? "0" : "0.10",
    );
    if (upper) cap1 = new D(ifc ? "0.30" : "0.25");
  }
  const TRG = board(st.trigger, "setup.trigger", "0.85", "1");
  const ipoCeiling =
    st.ipoCeilingCrore === undefined || st.ipoCeilingCrore === null || st.ipoCeilingCrore === ""
      ? new D(1)
      : decIn(st.ipoCeilingCrore, "setup.ipoCeilingCrore", "0", "1");
  const limTop20 = board(st.top20Limit, "setup.top20Limit", "0.25");
  const limUnsec = board(st.unsecuredLimit, "setup.unsecuredLimit", "1.0");
  const limCme = board(st.capitalMarketLimit, "setup.capitalMarketLimit", "0.40");
  const limCre = board(st.commercialRealEstateLimit, "setup.commercialRealEstateLimit", "0.15");
  const limGrp = board(st.groupCompaniesLimit, "setup.groupCompaniesLimit", "0.10");
  const CRU = new D(st.units === "₹ crore" ? 1 : st.units === "₹ lakh" ? 100 : 10_000_000);

  const pf = input.portfolio ?? {};
  const nb = dir ? NB_BOOK : NB;
  const ng = dir ? NG_BOOK : NG;
  if (!Array.isArray(input.borrowers) || input.borrowers.length > nb)
    throw RegcalcError.input("borrowers", `a list of at most ${nb}`);
  const groupsIn = pf.groups ?? [];
  const sectorsIn = pf.sectors ?? [];
  const statesIn = pf.states ?? [];
  if (groupsIn.length > ng) throw RegcalcError.input("portfolio.groups", `at most ${ng}`);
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
    const total = funded.plus(nonFunded).plus(money(b.investment, `${f}.investment`));
    const group = optName(b.group, `${f}.group`);
    const sector = name(b.sector, `${f}.sector`);
    const state = optName(b.state, `${f}.state`);
    return {
      name: n,
      group,
      sector,
      state,
      groupKey: group.toLowerCase(),
      sectorKey: sector.toLowerCase(),
      stateKey: state.toLowerCase(),
      funded,
      nonFunded,
      total,
      infrastructure: b.infrastructure === true,
      infrastructureAmount: dir
        ? infraPart(
            b.infrastructureAmount,
            b.infrastructure === true,
            total,
            `${f}.infrastructureAmount`,
          )
        : new D(0),
      ipo: money(b.ipoLoan, `${f}.ipoLoan`),
      secured: b.secured,
    };
  });

  const rag = (v: Dec, limit: Dec, trig: Dec): ExposureRag =>
    v.gt(limit) ? "RED" : v.gt(trig) ? "AMBER" : "GREEN";
  const test = (v: Dec, limit: Dec | null, trig: Dec | null): ExposureDirectionsRag =>
    limit === null
      ? "NOT_SET"
      : v.gt(limit)
        ? "RED"
        : trig !== null && v.gt(trig)
          ? "AMBER"
          : "GREEN";
  const trig = (limit: Dec | null) => (limit === null || TRG === null ? null : limit.times(TRG));
  // The Directions: base + the room, the room no larger than the infrastructure part (a breach
  // where the total exceeds base + room or the rest exceeds base), within the cap.
  const limitFor = (base: Dec | null, room: Dec, part: Dec, cap: Dec | null): Dec | null => {
    if (base === null) return null;
    const l = T1.isZero() ? base : base.plus(D.min(room, part.div(T1)));
    return cap !== null && l.gt(cap) ? D.max(base, cap) : l;
  };
  const nonInfra = (total: Dec, part: Dec) => (T1.isZero() ? null : total.minus(part).div(T1));

  // Ranks: the larger total first, ties in the order entered.
  const order = rows
    .map((_, i) => i)
    .sort((a, b) => rows[b]!.total.comparedTo(rows[a]!.total) || a - b);
  const rankOf = new Array<number>(rows.length);
  order.forEach((i, k) => (rankOf[i] = k + 1));

  const borrowers = rows.map((r, i): ExposureDirectionsBorrowerResult => {
    const pct = T1.isZero() ? null : r.total.div(T1);
    const limit = dir
      ? limitFor(L1, infra1, r.infrastructureAmount, cap1)
      : L1!.plus(r.infrastructure && !upper ? infra1 : 0);
    const trigger = dir ? trig(limit) : limit!.times(TRG!);
    return {
      name: r.name,
      group: r.group,
      total: r.total,
      shareOfTier1: pct,
      limit,
      trigger,
      result: pct === null ? null : dir ? test(pct, limit, trigger) : rag(pct, limit!, trigger!),
      room: pct === null || limit === null ? null : limit.times(T1).minus(r.total),
      ipoResult: r.ipo.isZero() ? null : r.ipo.div(CRU).gt(ipoCeiling) ? "RED" : "GREEN",
      rank: rankOf[i]!,
      ...(dir
        ? {
            infrastructureAmount: r.infrastructureAmount,
            nonInfrastructureShare: nonInfra(r.total, r.infrastructureAmount),
          }
        : {}),
    } as ExposureDirectionsBorrowerResult;
  });

  const byGroup = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.group === "") continue;
    const xs = byGroup.get(r.groupKey);
    if (xs) xs.push(r);
    else byGroup.set(r.groupKey, [r]);
  }
  const groups = groupsIn.map((g, i): ExposureDirectionsGroupResult => {
    const f = `portfolio.groups[${i}]`;
    const n = name(g.name, `${f}.name`);
    const members = byGroup.get(n.toLowerCase()) ?? [];
    const total = members.reduce((a, r) => a.plus(r.total), new D(0));
    const pct = T1.isZero() ? null : total.div(T1);
    const part = dir
      ? blank(g.infrastructureAmount) && g.infrastructure !== true
        ? members.reduce((a, r) => a.plus(r.infrastructureAmount), new D(0))
        : infraPart(
            g.infrastructureAmount,
            g.infrastructure === true,
            total,
            `${f}.infrastructureAmount`,
          )
      : new D(0);
    const limit = dir
      ? limitFor(LG, infraG, part, null)
      : LG!.plus(g.infrastructure === true && !upper ? infraG : 0);
    const trigger = dir ? trig(limit) : limit!.times(TRG!);
    return {
      name: n,
      borrowers: members.length,
      total,
      shareOfTier1: pct,
      limit,
      trigger,
      result: pct === null ? null : dir ? test(pct, limit, trigger) : rag(pct, limit!, trigger!),
      room: pct === null || limit === null ? null : limit.times(T1).minus(total),
      ...(dir ? { infrastructureAmount: part, nonInfrastructureShare: nonInfra(total, part) } : {}),
    } as ExposureDirectionsGroupResult;
  });

  const sumBy = (key: "sectorKey" | "stateKey") => {
    const m = new Map<string, Dec>();
    for (const r of rows)
      if (r[key] !== "") m.set(r[key], (m.get(r[key]) ?? new D(0)).plus(r.total));
    return m;
  };
  const area = (
    xs: NonNullable<ExposurePortfolio["sectors"]>,
    sums: Map<string, Dec>,
    field: string,
  ): ExposureDirectionsAreaResult[] =>
    xs.map((x, i) => {
      const n = name(x.name, `${field}[${i}].name`);
      const large = sums.get(n.toLowerCase()) ?? new D(0);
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
      if (dir && limit === null) notSet.push(`${field}[${i}].limit`);
      return {
        name: n,
        large,
        retail,
        total,
        shareOfBook: pct,
        limit,
        result: BOOK.isZero()
          ? null
          : limit === null
            ? dir
              ? "NOT_SET"
              : null
            : rag(pct, limit, limit.times(TRG ?? 1)),
      };
    });
  const sectors = area(sectorsIn, sumBy("sectorKey"), "portfolio.sectors");
  const states = area(statesIn, sumBy("stateKey"), "portfolio.states");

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
  ).map(([n, amount, base, limit]): ExposureDirectionsSensitiveResult => {
    const ratio = div(amount, base);
    return {
      name: n,
      amount,
      base,
      ratio,
      limit,
      result: base.isZero() ? null : test(ratio, limit, trig(limit)),
    };
  });
  // The other sensitive-sector inputs are carried, not tested (as in the model).
  money(pf.loansAgainstShares, "portfolio.loansAgainstShares");
  money(pf.loansAgainstGold, "portfolio.loansAgainstGold");
  money(pf.unsecuredRetail, "portfolio.unsecuredRetail");

  const zero = new D(0);
  const largest = Array.from({ length: 20 }, (_, k) => {
    const j = order[k];
    const b = j === undefined ? undefined : borrowers[j];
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
    result: BOOK.isZero() ? null : test(top20ShareBook, limTop20, trig(limTop20)),
  };
  const sumsq = (xs: readonly Dec[]) => xs.reduce((a, x) => a.plus(x.times(x)), new D(0));
  const sumOf = (xs: readonly Dec[]) => xs.reduce((a, x) => a.plus(x), new D(0));
  const maxOf = (xs: readonly Dec[]) => xs.reduce((a, x) => (x.gt(a) ? x : a), zero);
  const concentration = {
    borrower: div(sumsq(rows.map((r) => r.total)), BOOK.times(BOOK)),
    sector: div(sumsq(sectors.map((x) => x.total)), sumOf(sectors.map((x) => x.total)).pow(2)),
    state: div(sumsq(states.map((x) => x.total)), sumOf(states.map((x) => x.total)).pow(2)),
  };

  const keys = (xs: readonly { name: string }[]) =>
    new Set(xs.filter((x) => x.name !== "").map((x) => x.name.toLowerCase()));
  const groupKeys = keys(groups);
  const sectorKeys = keys(sectors);
  const stateKeys = keys(states);
  const checks = [
    { name: "Tier 1 capital and the book are entered", ok: T1.gt(0) && BOOK.gt(0) },
    { name: "At least one borrower is entered", ok: rows.length > 0 },
    {
      name: "Every group named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => r.group === "" || groupKeys.has(r.groupKey)),
    },
    {
      name: "Every sector named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => sectorKeys.has(r.sectorKey)),
    },
    {
      name: "Every state named on Borrower Input is listed on Portfolio Input",
      ok: rows.every((r) => r.state === "" || stateKeys.has(r.stateKey)),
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
  const count = (xs: readonly { result: string | null }[], r: string) =>
    xs.filter((x) => x.result === r).length;
  const singleRed = count(borrowers, "RED");
  const singleAmber = count(borrowers, "AMBER");
  const groupShares = groups.flatMap((g) => (g.shareOfTier1 === null ? [] : [g.shareOfTier1]));
  const largestGroup = maxOf(groupShares);
  const groupRed = count(groups, "RED");
  const ipoRed = borrowers.filter((b) => b.ipoResult === "RED").length;
  const sectorRed = count(sectors, "RED");
  const stateRed = count(states, "RED");
  const largestSingle = largest[0]!.shareOfTier1;
  const redOr = (n: number) => t1Guard(n > 0 ? ("RED" as const) : ("GREEN" as const));
  // Under the Directions a count against a limit that is not set says so, never GREEN.
  const set = <T>(limit: Dec | null, v: T) => (limit === null ? t1Guard("NOT_SET" as const) : v);
  const dashboard: ExposureDirectionsReport["dashboard"] = {
    largestSingle,
    largestSingleResult: t1Guard(
      largestSingle.isZero()
        ? null
        : L1 === null
          ? "NOT_SET"
          : singleRed > 0
            ? "RED"
            : singleAmber > 0
              ? "AMBER"
              : "GREEN",
    ),
    singleRed,
    singleRedResult: set(L1, redOr(singleRed)),
    singleAmber,
    singleAmberResult: set(
      L1 === null || TRG === null ? null : L1,
      t1Guard(singleAmber > 0 ? "AMBER" : "GREEN"),
    ),
    largestGroup,
    largestGroupResult: t1Guard(
      largestGroup.isZero()
        ? null
        : LG === null
          ? "NOT_SET"
          : groupRed > 0
            ? "RED"
            : groups.some((g) => g.result === "AMBER")
              ? "AMBER"
              : "GREEN",
    ),
    groupRed,
    groupRedResult: set(LG, redOr(groupRed)),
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
    ...(dir ? { reading: "directions" as const } : {}),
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
      largestGroup: maxOf(groupTotals),
      top20: top20Total,
    },
    checks,
    openChecks,
    ...(dir ? { notSet, upperLayerIfcInfrastructureRoom: ifcRoom } : {}),
    basis: basis(
      dir
        ? `${CONCENTRATION_DIRECTIONS}, paras 6, 8, 9, 11, 12, 13, 14, 33 to 35 and 39`
        : `${CONCENTRATION_DIRECTIONS}, paras 11, 13, 14, 33 and 34`,
      "EXP-M01",
    ),
  } as ExposureDirectionsReport;
}

/** The infrastructure part of an exposure: as entered (0 to the total), or all of it when flagged. */
function infraPart(v: DecimalInput | undefined, flagged: boolean, total: Dec, field: string): Dec {
  if (v === undefined || v === null || v === "")
    return flagged && total.isPositive() ? total : new D(0);
  const d = decIn(v, field, "0", MONEY_HI);
  if (d.gt(D.max(total, 0))) throw RegcalcError.range(field, "must be at most the total exposure");
  return d;
}
