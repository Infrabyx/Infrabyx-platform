// `capital`: CAP 18's risk weights and SEC-ERBA (PR-FBX-87; R1-D-420; plan
// docs/phases/R1-fbx-87-plan.md, approved by the owner on 10 Dec 2026 with its eight defaults). The
// text read is the RBI (Non-Banking Financial Companies – Prudential Norms on Capital Adequacy)
// Directions, 2025, RBI/DOR/2025-26/345 ("CAP"), as amended by the Amendment Directions of
// 1 Jan 2026 (rows 18(1) 2(e), from 1 Apr 2026) and the Third Amendment Directions of 16 Jun 2026
// (18(2)(iv)(f), ECLGS 5.0), in FinbyxCl's filed copy (SHA-256 2083b2cc…f450, read-only).
//
// Two parts, both pure (no I/O, no clock: `asOf` is an input; ADR-0015):
// - **SEC-ERBA (paras 29 to 51)** on FinbyxCl's interface (`domain-kernel/src/capital/sec-erba.ts`),
//   so its kernel can be swapped for this one: the same names and fields, its tests ported. The
//   figures are exact `Dec`s; the product rounds for display (owner decision 1). Para 47's senior
//   floor is applied to STC as well (owner decision 3) `[OWNER-DECIDED 30 Dec 2026, on research]`.
// - **CAP 18's risk-weighted assets** over a book's lines: on-balance rows (18(1), 18(2)(i) to
//   (iii)), credit-guarantee cover (18(2)(iv)), non-market off-balance items (18(3) to (5)) and the
//   current exposure method (18(7) to (9)). The product supplies a scheme's maximum permissible
//   claim and any first-loss part (owner decision 4); CDS (18(11)), partial credit enhancement
//   (18(6)), repo in corporate debt (18(10)) and securities posted with CCPs (18(7)(vi)) are not
//   modelled and are refused by name (owner decision 6).
//
// The masters are a versioned pack a tenant may tighten, never loosen (owner decision 5): a weight,
// a CCF, an add-on factor or a floor may rise; a lower figure is refused with its path named.
import { D, count, dec, decIn, sum, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

export const CAPITAL_DIRECTIONS =
  "RBI (Non-Banking Financial Companies – Prudential Norms on Capital Adequacy) Directions, 2025 (RBI/DOR/2025-26/345)";
export const SEC_ERBA_SOURCE = `${CAPITAL_DIRECTIONS}, paras 29 to 51`;

// ---------------------------------------------------------------------------------------------
// The masters
// ---------------------------------------------------------------------------------------------

/** Long-term rating grades of CAP 44 and 50 (the CCC row covers CCC+, CCC and CCC−). */
export const ERBA_LONG_GRADES = [
  "AAA",
  "AA+",
  "AA",
  "AA-",
  "A+",
  "A",
  "A-",
  "BBB+",
  "BBB",
  "BBB-",
  "BB+",
  "BB",
  "BB-",
  "B+",
  "B",
  "B-",
  "CCC+",
  "CCC",
  "CCC-",
  "BELOW_CCC-",
] as const;
export type ErbaLongGrade = (typeof ERBA_LONG_GRADES)[number];

/** Short-term rating grades of CAP 42 and 49 (`OTHER`: "All other ratings"). */
export const ERBA_SHORT_GRADES = ["A1+", "A1", "A2", "A3", "OTHER"] as const;
export type ErbaShortGrade = (typeof ERBA_SHORT_GRADES)[number];

/** One long-term row, in per cent: senior at one and five years, non-senior at one and five. */
export interface ErbaLongRow {
  readonly senior1: string;
  readonly senior5: string;
  readonly nonSenior1: string;
  readonly nonSenior5: string;
}

/** The ERBA tables, floors and maturity bounds, in per cent and years; each carries its paragraph. */
export interface ErbaTables {
  readonly source: string;
  readonly short: {
    readonly citation: "CAP 42";
    readonly weights: Readonly<Record<ErbaShortGrade, string>>;
  };
  readonly long: {
    readonly citation: "CAP 44";
    readonly weights: Readonly<Record<ErbaLongGrade, ErbaLongRow>>;
  };
  readonly stcShort: {
    readonly citation: "CAP 49";
    readonly weights: Readonly<Record<ErbaShortGrade, string>>;
  };
  readonly stcLong: {
    readonly citation: "CAP 50";
    readonly weights: Readonly<Record<ErbaLongGrade, ErbaLongRow>>;
  };
  /** CAP 47 (15 %) and, for STC, CAP 51 (10 % senior, 15 % non-senior). */
  readonly floors: {
    readonly nonStc: string;
    readonly stcSenior: string;
    readonly stcNonSenior: string;
    readonly citation: string;
  };
  /** CAP 38: the tranche maturity's floor and cap in years, and 38(ii)'s factor. */
  readonly maturity: {
    readonly floorYears: string;
    readonly capYears: string;
    readonly legalFactor: string;
    readonly citation: string;
  };
  /** CAP 45(ii): the cap on T in the thickness adjustment. */
  readonly thicknessCap: string;
}

const row = (senior1: string, senior5: string, nonSenior1: string, nonSenior5: string) => ({
  senior1,
  senior5,
  nonSenior1,
  nonSenior5,
});
const ccc = (r: ErbaLongRow) => ({ "CCC+": r, CCC: r, "CCC-": r });
const BELOW = row("1250", "1250", "1250", "1250");

const ERBA: ErbaTables = {
  source: SEC_ERBA_SOURCE,
  short: {
    citation: "CAP 42",
    weights: { "A1+": "15", A1: "15", A2: "50", A3: "100", OTHER: "1250" },
  },
  long: {
    citation: "CAP 44",
    weights: {
      AAA: row("15", "20", "15", "70"),
      "AA+": row("15", "30", "15", "90"),
      AA: row("25", "40", "30", "120"),
      "AA-": row("30", "45", "40", "140"),
      "A+": row("40", "50", "60", "160"),
      A: row("50", "65", "80", "180"),
      "A-": row("60", "70", "120", "210"),
      "BBB+": row("75", "90", "170", "260"),
      BBB: row("90", "105", "220", "310"),
      "BBB-": row("120", "140", "330", "420"),
      "BB+": row("140", "160", "470", "580"),
      BB: row("160", "180", "620", "760"),
      "BB-": row("200", "225", "750", "860"),
      "B+": row("250", "280", "900", "950"),
      B: row("310", "340", "1050", "1050"),
      "B-": row("380", "420", "1130", "1130"),
      ...ccc(row("460", "505", "1250", "1250")),
      "BELOW_CCC-": BELOW,
    },
  },
  stcShort: {
    citation: "CAP 49",
    weights: { "A1+": "10", A1: "10", A2: "30", A3: "60", OTHER: "1250" },
  },
  stcLong: {
    citation: "CAP 50",
    weights: {
      AAA: row("10", "10", "15", "40"),
      "AA+": row("10", "15", "15", "55"),
      AA: row("15", "20", "15", "70"),
      "AA-": row("15", "25", "25", "80"),
      "A+": row("20", "30", "35", "95"),
      A: row("30", "40", "60", "135"),
      "A-": row("35", "40", "95", "170"),
      "BBB+": row("45", "55", "150", "225"),
      BBB: row("55", "65", "180", "255"),
      "BBB-": row("70", "85", "270", "345"),
      "BB+": row("120", "135", "405", "500"),
      BB: row("135", "155", "535", "655"),
      "BB-": row("170", "195", "645", "740"),
      "B+": row("225", "250", "810", "855"),
      B: row("280", "305", "945", "945"),
      "B-": row("340", "380", "1015", "1015"),
      ...ccc(row("415", "455", "1250", "1250")),
      "BELOW_CCC-": BELOW,
    },
  },
  floors: { nonStc: "15", stcSenior: "10", stcNonSenior: "15", citation: "CAP 47, 51" },
  maturity: { floorYears: "1", capYears: "5", legalFactor: "0.8", citation: "CAP 38" },
  thicknessCap: "0.5",
};

const ob = (weightPct: string, label: string) => ({ weightPct, label });

/** CAP 18(1)'s on-balance rows by their serial number, with the weight in per cent. */
const ON_BALANCE = {
  "1": ob(
    "0",
    "Cash and bank balances including fixed deposits and certificates of deposits with banks",
  ),
  "2(a)": ob("0", "Approved securities (except 2(c))"),
  "2(b)": ob("20", "Bonds of public sector banks"),
  "2(c)": ob(
    "100",
    "Fixed deposits, certificates of deposits and bonds of public financial institutions",
  ),
  "2(d)": ob(
    "100",
    "Shares, debentures, bonds and commercial papers of all companies; units of all mutual funds",
  ),
  "2(e)(i)": ob(
    "75",
    "Loans to high-quality infrastructure projects, at least 2 % of the sanctioned project debt repaid",
  ),
  "2(e)(ii)": ob(
    "50",
    "Loans to high-quality infrastructure projects, at least 5 % of the sanctioned project debt repaid",
  ),
  "3(a)": ob("100", "Stock on hire (net book value)"),
  "3(b)": ob("100", "Inter corporate loans and deposits"),
  "3(c)": ob("0", "Loans and advances fully secured against deposits held"),
  "3(d)": ob("0", "Loans to staff"),
  "3(e)": ob("100", "Other secured loans and advances considered good (except row 6)"),
  "3(e)(i)": ob(
    "125",
    "Consumer credit categorised as retail loans, excluding housing, educational, vehicle, gold jewellery and microfinance or SHG loans",
  ),
  "3(e)(ii)": ob("125", "Credit card receivables"),
  "3(f)": ob("100", "Bills purchased or discounted"),
  "3(g)": ob("100", "Other current assets or financial assets (to be specified)"),
  "4(a)": ob("100", "Assets leased out (net book value)"),
  "4(b)": ob("100", "Premises"),
  "4(c)": ob("100", "Furniture and fixtures"),
  "5(a)": ob("0", "Income tax deducted at source (net of provision)"),
  "5(b)": ob("0", "Advance tax paid (net of provision)"),
  "5(c)": ob("0", "Interest due on Government securities"),
  "5(d)": ob("100", "Other assets (to be specified), including right-of-use assets"),
  "6(a)": ob("0", "Fund-based claims on the Central Government"),
  "6(b)": ob(
    "0",
    "Direct loan, credit or overdraft exposure and investment in State Government securities",
  ),
  "6(c)": ob("0", "Central Government guaranteed claims"),
  "6(d)": ob(
    "20",
    "State Government guaranteed claims not in default, or in default for 90 days or less",
  ),
  "6(e)": ob("100", "State Government guaranteed claims in default for more than 90 days"),
} as const;
export type CapOnBalanceRow = keyof typeof ON_BALANCE;
export const CAP_ON_BALANCE_ROWS = Object.keys(ON_BALANCE) as readonly CapOnBalanceRow[];

const cf = (ccfPct: string, label: string) => ({ ccfPct, label });

/** CAP 18(4)'s credit conversion factors for non-market off-balance items, in per cent. */
const CCF = {
  "1": cf("100", "Financial and other guarantees"),
  "2": cf("50", "Share or debenture underwriting obligations"),
  "3": cf("100", "Partly paid shares or debentures"),
  "4": cf("100", "Bills discounted or rediscounted"),
  "5": cf("100", "Lease contracts entered into but yet to be executed"),
  "6": cf(
    "100",
    "Sale and repurchase agreements and asset sales with recourse, where the credit risk remains with the NBFC",
  ),
  "7": cf(
    "100",
    "Forward asset purchases, forward deposits and partly paid shares and securities (commitments with certain drawdown)",
  ),
  "8": cf(
    "100",
    "Lending of NBFC securities or posting of securities as collateral, including repo style transactions",
  ),
  "9(i)": cf(
    "20",
    "Other commitments (standby facilities, credit lines), original maturity up to one year",
  ),
  "9(ii)": cf(
    "50",
    "Other commitments (standby facilities, credit lines), original maturity over one year",
  ),
  "10": cf(
    "0",
    "Commitments unconditionally cancellable at any time without prior notice, or cancelled automatically on a borrower's deterioration",
  ),
  "11(a)": cf("100", "Unconditional take-out finance, in the books of the taking-over institution"),
  "11(b)": cf("50", "Conditional take-out finance, in the books of the taking-over institution"),
  "12": cf(
    "100",
    "Commitment to provide a liquidity facility for securitisation of standard asset transactions",
  ),
  "13": cf(
    "100",
    "Second loss credit enhancement for securitisation of standard asset transactions provided by a third party",
  ),
  "14": cf("50", "Other contingent liabilities (to be specified)"),
} as const;
export type CapCcfRow = keyof typeof CCF;
export const CAP_CCF_ROWS = Object.keys(CCF) as readonly CapCcfRow[];

/** CAP 18(3)(ii): the counterparty's weight for an off-balance credit equivalent. */
export const CAP_COUNTERPARTIES = ["GOVERNMENT", "BANK", "OTHER"] as const;
export type CapCounterparty = (typeof CAP_COUNTERPARTIES)[number];

/** CAP 18(7)(iii)'s contract kinds the current exposure method covers here (CDS are refused). */
export const CEM_CONTRACT_TYPES = ["INTEREST_RATE", "FX_GOLD"] as const;
export type CemContractType = (typeof CEM_CONTRACT_TYPES)[number];

/** Lines the module does not model (owner decision 6); refused by name. */
export const CAPITAL_NOT_MODELLED = {
  CDS: "CAP 18(11) credit default swaps",
  PCE: "CAP 18(6) partial credit enhancement",
  REPO_CORPORATE_DEBT: "CAP 18(10) repo in corporate debt securities",
  CCP_COLLATERAL: "CAP 18(7)(vi) securities posted as collateral with a CCP",
} as const;

/** The masters as one versioned pack. */
export interface CapitalPack {
  readonly id: string;
  readonly version: string;
  /** `YYYY-MM-DD`: the pack is not in force before it. */
  readonly effectiveFrom: string;
  readonly source: string;
  readonly onBalance: Readonly<
    Record<CapOnBalanceRow, { readonly weightPct: string; readonly label: string }>
  >;
  /** 18(1) 2(e), third proviso: the extant lower weight runs to the next review or renewal, or this date, whichever is earlier. */
  readonly hqInfraExtantUntil: string;
  readonly ccf: Readonly<Record<CapCcfRow, { readonly ccfPct: string; readonly label: string }>>;
  /** 18(3)(ii), in per cent. */
  readonly counterpartyWeights: Readonly<Record<CapCounterparty, string>>;
  /** 18(8)(iii)'s add-on factors in per cent: one year or less, over one to five, over five. */
  readonly addOns: Readonly<
    Record<
      CemContractType,
      { readonly upTo1: string; readonly upTo5: string; readonly over5: string }
    >
  >;
  /** 18(8)(iv)(b): an interest rate contract reset to zero with more than a year to run. */
  readonly resetFloorPct: string;
  readonly erba: ErbaTables;
  /** The figures a tenant raised (`tightenCapitalPack`), by path; empty for the Directions' own. */
  readonly overridden: readonly string[];
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** The Directions' own figures, in force from 1 Apr 2026 (the Amendment Directions of 1 Jan 2026). */
export const CAP_RW_PACK: CapitalPack = deepFreeze({
  id: "rbi-cap-18-rw",
  version: "1.0.0",
  effectiveFrom: "2026-04-01",
  source: CAPITAL_DIRECTIONS,
  onBalance: ON_BALANCE,
  hqInfraExtantUntil: "2027-03-31",
  ccf: CCF,
  counterpartyWeights: { GOVERNMENT: "0", BANK: "20", OTHER: "100" },
  addOns: {
    INTEREST_RATE: { upTo1: "0.5", upTo5: "1", over5: "3" },
    FX_GOLD: { upTo1: "2", upTo5: "10", over5: "15" },
  },
  resetFloorPct: "1",
  erba: ERBA,
  overridden: [],
});

/** The ERBA tables as filed (`CAP_RW_PACK.erba`). */
export const ERBA_TABLES: ErbaTables = CAP_RW_PACK.erba;

// ---------------------------------------------------------------------------------------------
// Tightening: a tenant may raise a figure, never lower one (owner decision 5)
// ---------------------------------------------------------------------------------------------

const TIGHTENABLE: readonly RegExp[] = [
  /^onBalance\.[^.]+\.weightPct$/,
  /^ccf\.[^.]+\.ccfPct$/,
  /^counterpartyWeights\.[A-Z]+$/,
  /^addOns\.[A-Z_]+\.(upTo1|upTo5|over5)$/,
  /^resetFloorPct$/,
  /^erba\.(short|stcShort)\.weights\.[^.]+$/,
  /^erba\.(long|stcLong)\.weights\.[^.]+\.(senior1|senior5|nonSenior1|nonSenior5)$/,
  /^erba\.floors\.(nonStc|stcSenior|stcNonSenior)$/,
];
const tightenable = (path: string) => TIGHTENABLE.some((r) => r.test(path));
const HEADER = new Set(["id", "version", "effectiveFrom", "overridden"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: unknown): s is string =>
  typeof s === "string" && ISO_DATE.test(s) && Number.isFinite(Date.parse(s));

/** Every leaf of a plain object by its dotted path (header fields left out). */
function leaves(o: unknown, prefix = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const walk = (x: unknown, p: string) => {
    if (x !== null && typeof x === "object" && !Array.isArray(x)) {
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
        if (p === "" && HEADER.has(k)) continue;
        walk(v, p === "" ? k : `${p}.${k}`);
      }
    } else out.set(p, x);
  };
  walk(o, prefix);
  return out;
}

function setPath(o: Record<string, unknown>, path: string, v: unknown): void {
  const ks = path.split(".");
  let cur = o;
  for (const k of ks.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  cur[ks[ks.length - 1]!] = v;
}

const looser = (path: string, than: string) =>
  new RegcalcError("rule_pack_invalid", `looser than ${than}`, `pack.${path}`);

function header(raw: Record<string, unknown>): void {
  if (typeof raw.id !== "string" || raw.id.length < 1 || raw.id.length > 64)
    throw new RegcalcError("rule_pack_invalid", "1 to 64 characters", "pack.id");
  if (typeof raw.version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(raw.version))
    throw new RegcalcError("rule_pack_invalid", "a semantic version", "pack.version");
  if (!isDate(raw.effectiveFrom))
    throw new RegcalcError("rule_pack_invalid", "not a date (YYYY-MM-DD)", "pack.effectiveFrom");
  if (raw.effectiveFrom < CAP_RW_PACK.effectiveFrom)
    throw new RegcalcError(
      "rule_pack_invalid",
      `before the Directions' figures came into force (${CAP_RW_PACK.effectiveFrom})`,
      "pack.effectiveFrom",
    );
  const ov = raw.overridden;
  if (!Array.isArray(ov) || ov.some((p) => typeof p !== "string" || !tightenable(p)))
    throw new RegcalcError("rule_pack_invalid", "a list of tightened figures", "pack.overridden");
}

const packsChecked = new WeakSet<object>();

/**
 * The pack, checked against the Directions' own (`CAP_RW_PACK`): the same rows and fields; a
 * weight, CCF, add-on factor or floor at or above the Directions' figure; every other field as
 * filed. A lower figure is refused with its path (`rule_pack_invalid`).
 */
export function capitalPack(raw: unknown = CAP_RW_PACK): CapitalPack {
  if (raw === CAP_RW_PACK) return CAP_RW_PACK;
  if (raw !== null && typeof raw === "object" && packsChecked.has(raw)) return raw as CapitalPack;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new RegcalcError("rule_pack_invalid", "an object", "pack");
  header(raw as Record<string, unknown>);
  const want = leaves(CAP_RW_PACK);
  const got = leaves(raw);
  for (const p of got.keys())
    if (!want.has(p))
      throw new RegcalcError("rule_pack_invalid", "not a field of the pack", `pack.${p}`);
  for (const [p, w] of want) {
    if (!got.has(p)) throw new RegcalcError("rule_pack_invalid", "required", `pack.${p}`);
    const g = got.get(p);
    if (tightenable(p)) {
      const d = decIn(g, `pack.${p}`, "0", "100000");
      if (d.lt(w as string)) throw looser(p, "the Directions");
    } else if (g !== w)
      throw new RegcalcError("rule_pack_invalid", "fixed by the Directions", `pack.${p}`);
  }
  const p = deepFreeze(JSON.parse(JSON.stringify(raw)) as CapitalPack);
  packsChecked.add(p);
  return p;
}

type FigureTree<T> = { [K in keyof T]?: T[K] extends string ? string : FigureTree<T[K]> };

/** The figures a tenant raises, by the pack's own shape; and the tightened pack's header. */
export type CapitalOverrides = FigureTree<
  Pick<
    CapitalPack,
    "onBalance" | "ccf" | "counterpartyWeights" | "addOns" | "resetFloorPct" | "erba"
  >
> & { id?: string; version?: string; effectiveFrom?: string };

/**
 * `base` with the tenant's figures raised. Each overridden figure must be one a tenant may set
 * (a weight, CCF, add-on factor or floor) and at or above `base`'s; a lower one is refused, as is
 * any other field. The paths raised are listed in `overridden`.
 */
export function tightenCapitalPack(base: CapitalPack, overrides: CapitalOverrides): CapitalPack {
  const b = capitalPack(base);
  if (overrides === null || typeof overrides !== "object")
    throw new RegcalcError("rule_pack_invalid", "an object", "overrides");
  const was = leaves(b);
  const next = JSON.parse(JSON.stringify(b)) as Record<string, unknown>;
  const raised = new Set(b.overridden);
  for (const [p, v] of leaves(overrides)) {
    if (!was.has(p) || !tightenable(p))
      throw new RegcalcError("rule_pack_invalid", "not a figure a tenant may set", `pack.${p}`);
    const d = decIn(v, `pack.${p}`, "0", "100000");
    if (d.lt(was.get(p) as string)) throw looser(p, "the pack it tightens");
    setPath(next, p, d.toString());
    raised.add(p);
  }
  for (const k of ["id", "version", "effectiveFrom"] as const)
    if (overrides[k] !== undefined) next[k] = overrides[k];
  next.overridden = [...raised].sort();
  return capitalPack(next);
}

// ---------------------------------------------------------------------------------------------
// SEC-ERBA (paras 29 to 51), on FinbyxCl's interface
// ---------------------------------------------------------------------------------------------

export type ErbaRating =
  { term: "LONG"; grade: ErbaLongGrade } | { term: "SHORT"; grade: ErbaShortGrade };

export interface ErbaInput {
  /** The securitisation exposure amount. */
  exposure: DecimalInput;
  /** The eligible external rating (41); null: unrated (29). */
  rating: ErbaRating | null;
  senior: boolean;
  /** A and D (33, 34), decimals from zero to one. */
  attachment: DecimalInput;
  detachment: DecimalInput;
  /** MT in years before the floor and cap (38); `trancheMaturity` computes it. */
  maturityYears: DecimalInput;
  /** A simple, transparent and comparable securitisation (49 to 51). */
  stc?: boolean;
}

export interface ErbaResult {
  method: "SEC_ERBA" | "UNRATED";
  /** The table read; null when unrated. */
  table: "CAP 42" | "CAP 44" | "CAP 49" | "CAP 50" | null;
  /** MT after the floor and cap (38). */
  maturityYears: Dec;
  /** T = D − A. */
  thickness: Dec;
  /** The table's weight at MT (45(i)), in per cent; for a short-term rating, the table's weight. */
  maturityAdjustedPct: Dec | null;
  /** After the thickness adjustment (45(ii)); the same as above for a senior or short-term exposure. */
  thicknessAdjustedPct: Dec | null;
  /** The final weight after the floors (47, 51), exact; null when unrated. */
  riskWeightPct: Dec | null;
  /** Exposure × weight, exact; null when unrated (the capital is the exposure, 29). */
  rwa: Dec | null;
  /** The paragraphs applied. */
  citations: string[];
}

const ZERO = new D(0);
const ONE = new D(1);
const HUNDRED = new D(100);
const maxOf = (a: Dec, b: Dec) => (a.gt(b) ? a : b);
const minOf = (a: Dec, b: Dec) => (a.lt(b) ? a : b);

function packFor(pack: CapitalPack | undefined): CapitalPack {
  return pack === undefined ? CAP_RW_PACK : capitalPack(pack);
}

/** CAP 38: MT floored at one year and capped at five. */
export function boundedMaturity(years: DecimalInput, pack?: CapitalPack): Dec {
  const m = dec(years, "maturityYears");
  if (!m.gt(ZERO)) throw RegcalcError.range("maturityYears", "must be above 0");
  const { floorYears, capYears } = packFor(pack).erba.maturity;
  return minOf(maxOf(m, new D(floorYears)), new D(capYears));
}

/**
 * CAP 38: the tranche maturity in years before the floor and cap. (i) The rupee-weighted average
 * maturity of the contractual cash flows (principal, interest and fees): Σ t × CFt ÷ Σ CFt; (ii) on
 * the final legal maturity ML: 1 + 0.8 × (ML − 1).
 */
export function trancheMaturity(
  basis:
    | { flows: readonly { years: DecimalInput; amount: DecimalInput }[] }
    | { finalLegalYears: DecimalInput },
): Dec {
  if ("flows" in basis) {
    if (!Array.isArray(basis.flows) || basis.flows.length === 0)
      throw RegcalcError.range("flows", "at least one contractual cash flow");
    if (basis.flows.length > 100_000) throw RegcalcError.range("flows", "at most 100,000");
    let weighted = ZERO;
    let total = ZERO;
    basis.flows.forEach((f, i) => {
      const t = decIn(f.years, `flows[${i}].years`, "0", "1000");
      const c = decIn(f.amount, `flows[${i}].amount`, "0", "1e15");
      weighted = weighted.plus(t.times(c));
      total = total.plus(c);
    });
    if (total.isZero()) throw RegcalcError.range("flows", "the cash flows sum to 0");
    return weighted.div(total);
  }
  const ml = dec(basis.finalLegalYears, "finalLegalYears");
  if (!ml.gt(ZERO)) throw RegcalcError.range("finalLegalYears", "must be above 0");
  return ONE.plus(new D(ERBA.maturity.legalFactor).times(ml.minus(ONE)));
}

/**
 * CAP 33 and 34: A = max(0, (pool − the tranches senior or pari passu to it, itself included) ÷
 * pool) and D = max(0, (pool − the tranches senior to it) ÷ pool), over the outstanding balances;
 * over-collateralisation and the loss-absorbing part of funded reserves count (35), unfunded
 * reserves not (36).
 */
export function tranchePoints(
  pool: DecimalInput,
  seniorOrPariIncludingItself: DecimalInput,
  senior: DecimalInput,
): { attachment: Dec; detachment: Dec } {
  const p = dec(pool, "pool");
  if (!p.gt(ZERO)) throw RegcalcError.range("pool", "must be above 0");
  const withItself = decIn(seniorOrPariIncludingItself, "seniorOrPariIncludingItself", "0");
  const above = decIn(senior, "senior", "0");
  if (above.gt(withItself))
    throw RegcalcError.range("senior", "cannot exceed the tranches including the tranche itself");
  const point = (x: Dec) => maxOf(ZERO, p.minus(x).div(p));
  return { attachment: point(withItself), detachment: point(above) };
}

/** CAP 45(i): the weight at MT by linear interpolation between the one- and five-year weights. */
function interpolate(w1: string, w5: string, mt: Dec, m: ErbaTables["maturity"]): Dec {
  const a = new D(w1);
  const span = new D(m.capYears).minus(m.floorYears);
  return a.plus(mt.minus(m.floorYears).times(new D(w5).minus(a)).div(span));
}

function rating(r: unknown): ErbaRating | null {
  if (r === null) return null;
  const x = r as { term?: unknown; grade?: unknown };
  if (x?.term === "LONG" && (ERBA_LONG_GRADES as readonly unknown[]).includes(x.grade))
    return x as ErbaRating;
  if (x?.term === "SHORT" && (ERBA_SHORT_GRADES as readonly unknown[]).includes(x.grade))
    return x as ErbaRating;
  throw RegcalcError.input("rating", "a CAP 42 or 44 grade, or null when unrated");
}

/** The risk weight and RWA of one securitisation exposure under SEC-ERBA (CAP 29, 33 to 51). */
export function secErba(i: ErbaInput, pack?: CapitalPack): ErbaResult {
  const e = packFor(pack).erba;
  const exposure = decIn(i.exposure, "exposure", "0", "1e15");
  const a = dec(i.attachment, "attachment");
  const d = dec(i.detachment, "detachment");
  if (a.lt(ZERO) || d.gt(ONE) || !d.gt(a))
    throw RegcalcError.range("attachment", "0 ≤ A < D ≤ 1 (CAP 33, 34)");
  if (typeof i.senior !== "boolean") throw RegcalcError.input("senior", "true or false");
  const r = rating(i.rating);
  const t = d.minus(a);
  const mt = boundedMaturity(i.maturityYears, pack);
  if (r === null)
    return {
      method: "UNRATED",
      table: null,
      maturityYears: mt,
      thickness: t,
      maturityAdjustedPct: null,
      thicknessAdjustedPct: null,
      riskWeightPct: null,
      rwa: null,
      citations: ["CAP 29"],
    };
  const stc = i.stc === true;
  const f = e.floors;
  const floor = new D(stc ? (i.senior ? f.stcSenior : f.stcNonSenior) : f.nonStc);
  const citations = [stc ? "CAP 51" : "CAP 47"];
  let table: ErbaResult["table"];
  let adjusted: Dec;
  let thick: Dec;
  let seniorFloor = ZERO;
  if (r.term === "SHORT") {
    const tab = stc ? e.stcShort : e.short;
    table = tab.citation;
    adjusted = new D(tab.weights[r.grade]);
    thick = adjusted;
  } else {
    const tab = stc ? e.stcLong : e.long;
    table = tab.citation;
    const w = tab.weights[r.grade];
    const senior = interpolate(w.senior1, w.senior5, mt, e.maturity);
    citations.unshift("CAP 45(i)");
    if (i.senior) {
      adjusted = senior;
      thick = senior;
    } else {
      adjusted = interpolate(w.nonSenior1, w.nonSenior5, mt, e.maturity);
      thick = adjusted.times(ONE.minus(minOf(t, new D(e.thicknessCap))));
      // CAP 47: never below the senior tranche of the same securitisation with the same rating and
      // maturity; applied to STC as well (owner decision 3) [OWNER-DECIDED 30 Dec 2026, on research].
      seniorFloor = senior;
      citations.splice(1, 0, "CAP 45(ii)");
    }
  }
  const weight = maxOf(maxOf(thick, floor), seniorFloor);
  return {
    method: "SEC_ERBA",
    table,
    maturityYears: mt,
    thickness: t,
    maturityAdjustedPct: adjusted,
    thicknessAdjustedPct: thick,
    riskWeightPct: weight,
    rwa: exposure.times(weight).div(HUNDRED),
    citations: [table, ...citations],
  };
}

/** The RWA of several exposures: the sum of each one's (an unrated one has none). */
export function erbaTotal(results: readonly ErbaResult[]): Dec {
  return sum(results.flatMap((r) => (r.rwa === null ? [] : [r.rwa])));
}

export interface SecuritisationCapital {
  /** Each position's capital: RWA × the minimum CRAR, at most its exposure (30); the exposure when unrated (29). */
  positions: Dec[];
  total: Dec;
  /** Which of 31 and 32 moved the total. */
  bound: "NONE" | "CAP 31" | "CAP 32";
}

/**
 * The capital on securitisation positions (CAP 29 to 32): each rated position's RWA × the minimum
 * CRAR (a percentage, the entity's in force), capped at its exposure (30); an unrated position's
 * capital is its exposure (29). An originator's total is capped at the charge on the underlying
 * pool had it not been securitised (31); with implicit support it is at least that charge (32), and
 * no gain on sale is recognised (the capital run's concern).
 */
export function securitisationCapital(
  positions: readonly { exposure: DecimalInput; result: ErbaResult }[],
  crarMinPct: DecimalInput,
  opts: { originatorPoolCharge?: DecimalInput; implicitSupportPoolCharge?: DecimalInput } = {},
): SecuritisationCapital {
  const crar = dec(crarMinPct, "crarMinPct");
  if (!crar.gt(ZERO) || crar.gt(HUNDRED))
    throw RegcalcError.range("crarMinPct", "must be above 0 and at most 100");
  const each = positions.map((p, i) => {
    const exposure = decIn(p.exposure, `positions[${i}].exposure`, "0", "1e15");
    if (p.result.rwa === null) return exposure;
    return minOf(new D(p.result.rwa).times(crar).div(HUNDRED), exposure);
  });
  let total = sum(each);
  let bound: SecuritisationCapital["bound"] = "NONE";
  if (opts.originatorPoolCharge !== undefined) {
    const cap = decIn(opts.originatorPoolCharge, "originatorPoolCharge", "0", "1e15");
    if (total.gt(cap)) {
      total = cap;
      bound = "CAP 31";
    }
  }
  if (opts.implicitSupportPoolCharge !== undefined) {
    const floor = decIn(opts.implicitSupportPoolCharge, "implicitSupportPoolCharge", "0", "1e15");
    if (floor.gt(total)) {
      total = floor;
      bound = "CAP 32";
    }
  }
  return { positions: each, total, bound };
}

// ---------------------------------------------------------------------------------------------
// CAP 18: risk-weighted assets over a book's lines
// ---------------------------------------------------------------------------------------------

/**
 * 18(2)(iv): cover under a CGTMSE, CRGFTLIH or NCGTC scheme (or ECLGS 5.0, (f)). The product works
 * out the scheme's figures (owner decision 4): CAP's examples in (e) are tests, not formulas.
 */
export interface CapitalGuarantee {
  /** (b): the most the scheme pays, after coverage, first loss and the payout cap; 0 % up to it. */
  maxPermissibleClaim: DecimalInput;
  /** (c): the part subject to first-loss absorption by the lender, deducted from capital in full. */
  firstLoss?: DecimalInput;
  /** The scheme's name, a label only (at most 64 characters). */
  scheme?: string;
}

export interface CapitalOnBalanceLine {
  kind: "ON_BALANCE";
  id: string;
  row: CapOnBalanceRow;
  amount: DecimalInput;
  /** 18(2)(i): provisions for depreciation or bad and doubtful debts made against the asset. */
  provisions?: DecimalInput;
  /** 18(2)(iii): cash margin, caution money or security deposits held with a right of set-off. */
  setOff?: DecimalInput;
  /** 18(2)(ii): the asset has been deducted from owned fund (0 %). */
  deductedFromOwnedFund?: boolean;
  /**
   * 18(1) 2(e), third proviso: the lower weight the exposure carried under the guidelines in force
   * to 31 Mar 2026, kept until its next review or renewal, or `pack.hqInfraExtantUntil`, whichever
   * is earlier. Rows 2(e)(i) and (ii) only; refused once that date has passed.
   */
  extant?: { weightPct: DecimalInput; nextReviewOn: string };
  guarantee?: CapitalGuarantee;
}

export interface CapitalOffBalanceLine {
  kind: "OFF_BALANCE";
  id: string;
  /** 18(4)'s serial number. */
  instrument: CapCcfRow;
  /** The contracted amount; for an undrawn facility, the most that could still be drawn (18(5)(ii)). */
  amount: DecimalInput;
  /** 18(5)(i): cash margins or deposits, deducted before the CCF. */
  cashMargin?: DecimalInput;
  counterparty: CapCounterparty;
}

export interface CemContract {
  id?: string;
  type: CemContractType;
  /** The effective notional (18(8)(iv)(d)); for netted forward FX, the net receipts (18(8)(v)(c)). */
  notional: DecimalInput;
  /** The mark-to-market value, signed. */
  markToMarket: DecimalInput;
  /** The residual maturity in years. */
  residualYears: DecimalInput;
  /** 18(8)(iv)(a): the remaining payments of a contract with multiple exchanges of principal. */
  remainingPayments?: number;
  /** 18(8)(iv)(b): the years to the next reset of a contract reset to zero market value. */
  nextResetYears?: DecimalInput;
  /** 18(8)(iv)(c): a single currency floating / floating interest rate swap (no PFE). */
  floatingFloating?: boolean;
  /** 18(7)(iv): traded on an exchange with daily mark-to-market and margin (exempt). */
  exchangeTraded?: boolean;
}

export interface CapitalMarketLine {
  kind: "MARKET";
  /** One counterparty (or one netting set with it). */
  id: string;
  counterparty: CapCounterparty;
  /** 18(7)(v): a central counterparty; zero exposure value. */
  centralCounterparty?: boolean;
  /** 18(8)(v): an effective bilateral netting contract meeting 18(9). */
  netting?: boolean;
  contracts: readonly CemContract[];
}

export type CapitalLine = CapitalOnBalanceLine | CapitalOffBalanceLine | CapitalMarketLine;

export interface CapitalInput {
  /** `YYYY-MM-DD`: the date the book is measured on. */
  asOf: string;
  /** The minimum CRAR in per cent; required only where a guarantee has a first-loss part (18(2)(iv)(c)'s cap). */
  crarMinPct?: DecimalInput;
  lines: readonly CapitalLine[];
}

export interface CapitalLineResult {
  id: string;
  kind: CapitalLine["kind"];
  /**
   * On-balance: the amount after provisions and set-off; off-balance: the credit equivalent
   * (amount less cash margin, × CCF); market: the CEM credit equivalent.
   */
  exposure: Dec;
  /** The weight applied, in per cent (on-balance: the row's, the extant one, or 0; else the counterparty's). */
  weightPct: Dec;
  /** Off-balance only. */
  ccfPct: Dec | null;
  rwa: Dec;
  /** The amount deducted from capital (a guarantee's first-loss part). */
  deduction: Dec;
  guarantee: {
    covered: Dec;
    residual: Dec;
    firstLoss: Dec;
    /** (c): the charge was above the unguaranteed one, so the line is taken as unguaranteed. */
    capped: boolean;
  } | null;
  cem: {
    currentExposure: Dec;
    grossReplacementCost: Dec;
    addOnGross: Dec;
    /** Net over gross replacement cost; null without netting. */
    ngr: Dec | null;
    addOn: Dec;
  } | null;
  citations: string[];
}

export interface CapitalReport {
  pack: { id: string; version: string; overridden: readonly string[] };
  asOf: string;
  lines: CapitalLineResult[];
  rwa: { onBalance: Dec; offBalance: Dec; market: Dec; total: Dec };
  /** The deductions from capital the lines give rise to. */
  deductions: Dec;
}

const MAX_LINES = 1_000_000;
const MAX_CONTRACTS = 100_000;
/** 18(8)(v)(b): ANet = 0.4 × AGross + 0.6 × NGR × AGross. */
const NET_GROSS = new D("0.4");
const NET_NGR = new D("0.6");

const opt = (v: DecimalInput | undefined, f: string) =>
  v === undefined ? ZERO : decIn(v, f, "0", "1e15");

function onBalance(
  l: CapitalOnBalanceLine,
  f: string,
  pack: CapitalPack,
  asOf: string,
  crar: Dec | null,
): CapitalLineResult {
  if (!Object.hasOwn(pack.onBalance, l.row))
    throw RegcalcError.input(`${f}.row`, "a CAP 18(1) serial number, such as 3(e)");
  const amount = decIn(l.amount, `${f}.amount`, "0", "1e15");
  const provisions = opt(l.provisions, `${f}.provisions`);
  const setOff = opt(l.setOff, `${f}.setOff`);
  const exposure = maxOf(ZERO, amount.minus(provisions).minus(setOff));
  const citations = [`CAP 18(1) Sr. ${l.row}`];
  if (provisions.gt(ZERO)) citations.push("CAP 18(2)(i)");
  if (setOff.gt(ZERO)) citations.push("CAP 18(2)(iii)");
  const base = { id: l.id, kind: l.kind, exposure, ccfPct: null, cem: null };
  if (l.deductedFromOwnedFund === true) {
    if (l.guarantee !== undefined || l.extant !== undefined)
      throw RegcalcError.input(
        `${f}.deductedFromOwnedFund`,
        "a deducted asset takes no other treatment",
      );
    citations.push("CAP 18(2)(ii)");
    return { ...base, weightPct: ZERO, rwa: ZERO, deduction: ZERO, guarantee: null, citations };
  }
  let weight = new D(pack.onBalance[l.row].weightPct);
  if (l.extant !== undefined) {
    if (l.row !== "2(e)(i)" && l.row !== "2(e)(ii)")
      throw RegcalcError.input(`${f}.extant`, "rows 2(e)(i) and 2(e)(ii) only");
    const w = decIn(l.extant.weightPct, `${f}.extant.weightPct`, "0", "1250");
    if (!w.lt(weight))
      throw RegcalcError.range(`${f}.extant.weightPct`, "the proviso keeps a lower weight only");
    if (!isDate(l.extant.nextReviewOn))
      throw RegcalcError.input(`${f}.extant.nextReviewOn`, "not a date (YYYY-MM-DD)");
    const until =
      l.extant.nextReviewOn < pack.hqInfraExtantUntil
        ? l.extant.nextReviewOn
        : pack.hqInfraExtantUntil;
    if (asOf > until)
      throw RegcalcError.range(
        `${f}.extant`,
        `the transitional proviso ended on ${until} (the next review or renewal, or ${pack.hqInfraExtantUntil}, whichever is earlier)`,
      );
    weight = w;
    citations.push("CAP 18(1) Sr. 2(e), third proviso");
  }
  if (l.guarantee === undefined)
    return {
      ...base,
      weightPct: weight,
      rwa: exposure.times(weight).div(HUNDRED),
      deduction: ZERO,
      guarantee: null,
      citations,
    };
  const g = l.guarantee;
  if (g.scheme !== undefined && (typeof g.scheme !== "string" || g.scheme.length > 64))
    throw RegcalcError.input(`${f}.guarantee.scheme`, "at most 64 characters");
  const claim = decIn(g.maxPermissibleClaim, `${f}.guarantee.maxPermissibleClaim`, "0", "1e15");
  const firstLoss = minOf(opt(g.firstLoss, `${f}.guarantee.firstLoss`), exposure);
  const covered = minOf(claim, exposure.minus(firstLoss));
  const residual = exposure.minus(firstLoss).minus(covered);
  citations.push("CAP 18(2)(iv)(b)");
  let rwa = residual.times(weight).div(HUNDRED);
  let deduction = firstLoss;
  let capped = false;
  if (firstLoss.gt(ZERO)) {
    citations.push("CAP 18(2)(iv)(c)");
    if (crar === null)
      throw RegcalcError.input("crarMinPct", "required where a guarantee has a first-loss part");
    // (c): the charge is capped at the one on the whole exposure treated as unguaranteed.
    const unguaranteed = exposure.times(weight).div(HUNDRED);
    const charge = deduction.plus(rwa.times(crar).div(HUNDRED));
    if (charge.gt(unguaranteed.times(crar).div(HUNDRED))) {
      rwa = unguaranteed;
      deduction = ZERO;
      capped = true;
    }
  }
  return {
    ...base,
    weightPct: weight,
    rwa,
    deduction,
    guarantee: { covered, residual, firstLoss, capped },
    citations,
  };
}

function counterpartyOf(v: unknown, f: string): CapCounterparty {
  if (!(CAP_COUNTERPARTIES as readonly unknown[]).includes(v))
    throw RegcalcError.input(f, CAP_COUNTERPARTIES.join(", "));
  return v as CapCounterparty;
}

function offBalance(l: CapitalOffBalanceLine, f: string, pack: CapitalPack): CapitalLineResult {
  if (!Object.hasOwn(pack.ccf, l.instrument))
    throw RegcalcError.input(`${f}.instrument`, "a CAP 18(4) serial number, such as 9(i)");
  const cp = counterpartyOf(l.counterparty, `${f}.counterparty`);
  const amount = decIn(l.amount, `${f}.amount`, "0", "1e15");
  const margin = opt(l.cashMargin, `${f}.cashMargin`);
  const ccf = new D(pack.ccf[l.instrument].ccfPct);
  const weight = new D(pack.counterpartyWeights[cp]);
  const exposure = maxOf(ZERO, amount.minus(margin)).times(ccf).div(HUNDRED);
  const citations = [`CAP 18(4) Sr. ${l.instrument}`, "CAP 18(3)(ii)"];
  if (margin.gt(ZERO)) citations.push("CAP 18(5)(i)");
  return {
    id: l.id,
    kind: l.kind,
    exposure,
    weightPct: weight,
    ccfPct: ccf,
    rwa: exposure.times(weight).div(HUNDRED),
    deduction: ZERO,
    guarantee: null,
    cem: null,
    citations,
  };
}

function market(l: CapitalMarketLine, f: string, pack: CapitalPack): CapitalLineResult {
  const cp = counterpartyOf(l.counterparty, `${f}.counterparty`);
  const weight = new D(pack.counterpartyWeights[cp]);
  if (!Array.isArray(l.contracts) || l.contracts.length === 0)
    throw RegcalcError.range(`${f}.contracts`, "at least one contract");
  if (l.contracts.length > MAX_CONTRACTS)
    throw RegcalcError.range(`${f}.contracts`, `at most ${MAX_CONTRACTS.toLocaleString("en-IN")}`);
  const citations = ["CAP 18(8)", "CAP 18(3)(ii)"];
  let gross = ZERO;
  let mtmSum = ZERO;
  let addOnGross = ZERO;
  let exempt = 0;
  l.contracts.forEach((c, j) => {
    const cf = `${f}.contracts[${j}]`;
    if ((c.type as string) === "CDS" || (c.type as string) === "CREDIT_DEFAULT_SWAP")
      throw RegcalcError.input(`${cf}.type`, `${CAPITAL_NOT_MODELLED.CDS} are not modelled`);
    if (!(CEM_CONTRACT_TYPES as readonly unknown[]).includes(c.type))
      throw RegcalcError.input(`${cf}.type`, CEM_CONTRACT_TYPES.join(", "));
    const notional = decIn(c.notional, `${cf}.notional`, "0", "1e15");
    const mtm = decIn(c.markToMarket, `${cf}.markToMarket`, "-1e15", "1e15");
    const residual = decIn(c.residualYears, `${cf}.residualYears`, "0", "100");
    const payments =
      c.remainingPayments === undefined
        ? 1
        : count(c.remainingPayments, `${cf}.remainingPayments`, 10_000);
    if (c.floatingFloating === true && c.type !== "INTEREST_RATE")
      throw RegcalcError.input(
        `${cf}.floatingFloating`,
        "single currency interest rate swaps only",
      );
    if (c.exchangeTraded === true) {
      exempt += 1;
      return;
    }
    gross = gross.plus(maxOf(ZERO, mtm));
    mtmSum = mtmSum.plus(mtm);
    if (c.floatingFloating === true) return;
    const reset =
      c.nextResetYears === undefined
        ? null
        : decIn(c.nextResetYears, `${cf}.nextResetYears`, "0", "100");
    if (reset !== null && reset.gt(residual))
      throw RegcalcError.range(`${cf}.nextResetYears`, "cannot be after the residual maturity");
    const m = reset ?? residual;
    const band = pack.addOns[c.type as CemContractType];
    let factor = new D(m.lte(ONE) ? band.upTo1 : m.lte(5) ? band.upTo5 : band.over5);
    if (reset !== null && c.type === "INTEREST_RATE" && residual.gt(ONE))
      factor = maxOf(factor, new D(pack.resetFloorPct));
    addOnGross = addOnGross.plus(notional.times(factor).div(HUNDRED).times(payments));
  });
  if (exempt > 0) citations.push("CAP 18(7)(iv)");
  if (l.centralCounterparty === true) {
    citations.unshift("CAP 18(7)(v)");
    return {
      id: l.id,
      kind: l.kind,
      exposure: ZERO,
      weightPct: weight,
      ccfPct: null,
      rwa: ZERO,
      deduction: ZERO,
      guarantee: null,
      cem: {
        currentExposure: ZERO,
        grossReplacementCost: gross,
        addOnGross,
        ngr: null,
        addOn: ZERO,
      },
      citations,
    };
  }
  let current = gross;
  let addOn = addOnGross;
  let ngr: Dec | null = null;
  if (l.netting === true) {
    citations.push("CAP 18(8)(v)", "CAP 18(9)");
    current = maxOf(ZERO, mtmSum);
    // NGR is net over gross replacement cost; with no positive value at all the gross add-on is
    // kept in full (NGR 1), the conservative reading of a ratio the text leaves undefined there.
    ngr = gross.isZero() ? ONE : current.div(gross);
    // Multiplied before dividing, so that a repeating NGR does not shave the last digit.
    const netShare = gross.isZero() ? addOnGross : addOnGross.times(current).div(gross);
    addOn = NET_GROSS.times(addOnGross).plus(NET_NGR.times(netShare));
  }
  const exposure = current.plus(addOn);
  return {
    id: l.id,
    kind: l.kind,
    exposure,
    weightPct: weight,
    ccfPct: null,
    rwa: exposure.times(weight).div(HUNDRED),
    deduction: ZERO,
    guarantee: null,
    cem: { currentExposure: current, grossReplacementCost: gross, addOnGross, ngr, addOn },
    citations,
  };
}

/**
 * CAP 18's risk-weighted assets over a book's lines, on `pack` (the Directions' figures, or a
 * tenant's tightened pack). Each line's exposure, weight, RWA and citations; the deductions; and the
 * RWA by kind and in total, for `CapitalRatioComputed` and `capitalAfterStress`.
 */
export function capitalRiskWeights(input: CapitalInput, pack?: CapitalPack): CapitalReport {
  const p = packFor(pack);
  if (!input || typeof input !== "object") throw RegcalcError.input("input", "required");
  if (!isDate(input.asOf)) throw RegcalcError.input("asOf", "not a date (YYYY-MM-DD)");
  if (input.asOf < p.effectiveFrom)
    throw new RegcalcError(
      "rule_pack_not_in_force",
      `the pack ${p.id} ${p.version} is in force from ${p.effectiveFrom}`,
      "asOf",
    );
  const crar =
    input.crarMinPct === undefined ? null : decIn(input.crarMinPct, "crarMinPct", "0", "100");
  if (!Array.isArray(input.lines)) throw RegcalcError.input("lines", "a list");
  if (input.lines.length > MAX_LINES)
    throw RegcalcError.range("lines", `at most ${MAX_LINES.toLocaleString("en-IN")}`);
  const ids = new Set<string>();
  const lines = input.lines.map((l, i) => {
    const f = `lines[${i}]`;
    if (!l || typeof l !== "object") throw RegcalcError.input(f, "a line");
    const kind = (l as { kind?: unknown }).kind;
    if (typeof kind === "string" && Object.hasOwn(CAPITAL_NOT_MODELLED, kind))
      throw RegcalcError.input(
        `${f}.kind`,
        `${CAPITAL_NOT_MODELLED[kind as keyof typeof CAPITAL_NOT_MODELLED]} is not modelled; raise a platform request`,
      );
    if (typeof l.id !== "string" || l.id.length < 1 || l.id.length > 128)
      throw RegcalcError.input(`${f}.id`, "1 to 128 characters");
    if (ids.has(l.id)) throw RegcalcError.input(`${f}.id`, "a second line with this id");
    ids.add(l.id);
    if (kind === "ON_BALANCE") return onBalance(l as CapitalOnBalanceLine, f, p, input.asOf, crar);
    if (kind === "OFF_BALANCE") return offBalance(l as CapitalOffBalanceLine, f, p);
    if (kind === "MARKET") return market(l as CapitalMarketLine, f, p);
    throw RegcalcError.input(`${f}.kind`, "ON_BALANCE, OFF_BALANCE or MARKET");
  });
  const by = (k: CapitalLine["kind"]) => sum(lines.filter((x) => x.kind === k).map((x) => x.rwa));
  const onB = by("ON_BALANCE");
  const offB = by("OFF_BALANCE");
  const mkt = by("MARKET");
  return {
    pack: { id: p.id, version: p.version, overridden: p.overridden },
    asOf: input.asOf,
    lines,
    rwa: { onBalance: onB, offBalance: offB, market: mkt, total: onB.plus(offB).plus(mkt) },
    deductions: sum(lines.map((x) => x.deduction)),
  };
}
