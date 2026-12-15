// `alm`: ALM-M01's asset liability management and liquidity model (PR-FBX-71). The structural
// liquidity statement in the DNBS04B buckets with the cumulative mismatch against the regulatory
// limits (Asset Liability Management Directions, 2025, para 39) and the internal triggers; the
// interest rate sensitivity statement with the earnings and economic value effects of a shock; the
// Liquidity Coverage Ratio (Chapter III, paras 62 and 67 to 77); the funding and liquidity ratios.
// Oracle: ALM-M01's worked example, every formula cell of Liquidity Input, Rate Input, Coverage
// Input, Structural Liquidity, Rate Sensitivity, Coverage Ratio, Dashboard, Handover and Checks.
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

export const ALM_DIRECTIONS = "RBI (NBFCs – Asset Liability Management) Directions, 2025";

/** The ten DNBS04B time buckets, in order. */
export const ALM_BUCKETS = [
  "1 to 7 days",
  "8 to 14 days",
  "15 to 30/31 days",
  "Over 1 month to 2 months",
  "Over 2 months to 3 months",
  "Over 3 months to 6 months",
  "Over 6 months to 1 year",
  "Over 1 year to 3 years",
  "Over 3 years to 5 years",
  "Over 5 years",
] as const;
/** Each bucket's mid-point in years, for the rate sensitivity effects (ALM-M01 Rate Sensitivity). */
export const ALM_BUCKET_MIDPOINTS = [
  "0.01",
  "0.03",
  "0.06",
  "0.125",
  "0.21",
  "0.375",
  "0.75",
  "2",
  "4",
  "7",
];

/** The outflow and inflow lines of Liquidity Input, in order. */
export const ALM_OUTFLOW_LINES = [
  "Equity and reserves",
  "Borrowings from banks",
  "Debentures and bonds",
  "Commercial paper",
  "Inter-corporate deposits",
  "Public deposits",
  "Subordinated debt",
  "Interest payable",
  "Statutory dues and provisions",
  "Undrawn commitments to customers expected to be drawn",
  "Other outflows",
] as const;
export const ALM_INFLOW_LINES = [
  "Cash and bank balances",
  "Liquid investments",
  "Loan collections – principal (performing)",
  "Loan collections – interest (performing)",
  "Non-performing loans (net of provisions)",
  "Other investments",
  "Committed lines of credit available",
  "Fixed assets and other assets",
  "Other inflows",
] as const;
/** The high quality liquid asset classes (paras 68 to 70) and their least haircuts. */
export const ALM_HQLA_CLASSES = [
  { name: "Cash and demand deposits with scheduled commercial banks (para 68(1))", haircut: "0" },
  { name: "Government securities (para 68(2))", haircut: "0" },
  { name: "Zero risk-weight foreign sovereign securities (para 68(3))", haircut: "0" },
  {
    name: "20 per cent risk-weight sovereign, PSE and MDB securities; AA- or above (para 69)",
    haircut: "0.15",
  },
  {
    name: "BBB- or above sovereign securities; Nifty or Sensex shares; A+ to BBB- debt (para 70)",
    haircut: "0.50",
  },
] as const;

type Row = readonly (DecimalInput | null | undefined)[];

export interface AlmSetup {
  company: string;
  /** `YYYY-MM-DD`. */
  statementOn: string;
  units: "₹ crore" | "₹ lakh" | "₹";
  /** Chapter III applies: deposit-taking NBFCs, and others with assets of ₹5,000 crore and above. */
  lcrApplies?: boolean | undefined;
  /** The Directions' figures by default; a stricter figure is taken, a looser one refused. */
  lcrMinimum?: DecimalInput | undefined;
  outflowFactor?: DecimalInput | undefined;
  inflowFactor?: DecimalInput | undefined;
  inflowCap?: DecimalInput | undefined;
  /**
   * The parallel shock in basis points, signed: a rise (1 to 10,000) or a fall (−1 to −10,000);
   * default 200 (PR-FBX-961; R1-D-461). `rate.rise` and `rate.fall` give both directions at its size.
   */
  shockBp?: number | undefined;
  tier1?: DecimalInput | undefined;
  netInterestIncome?: DecimalInput | undefined;
  totalAssets?: DecimalInput | undefined;
  /** Per bucket: the regulatory limit on the negative cumulative mismatch and the trigger. */
  regulatoryLimits?: Row | undefined;
  internalTriggers?: Row | undefined;
  /**
   * Para 40: the Board's internal prudential limits on the net cumulative negative mismatch in the
   * buckets after the first three, measured as para 39's are, over the cumulative cash outflows to
   * the end of the bucket (owner #262 (b); R1-D-417). The first three must be blank: para 39 sets
   * them (a stricter figure goes in `regulatoryLimits`). A blank limit is not set, never a default
   * and never 0; one left blank up to one year (buckets 4 to 7) is listed in
   * `mismatchLimits.notSet`. Where blank, a figure entered in `regulatoryLimits` for the bucket is
   * taken as the Board's.
   */
  boardMismatchLimits?: Row | undefined;
  /**
   * Para 52: the Board's prudential limits on individual rate gaps, each a share of the base it
   * chose (PR-FBX-80). Para 52 reads: "An NBFC shall set prudential limits on individual gaps with
   * the approval of the Board / Management Committee. The prudential limits shall have a
   * relationship with the Total Assets, Earning Assets, or Equity." The statements carry none of
   * those three, so the product supplies the base's amount (owner, 10 Dec 2026; R1-D-422; ADR-0015).
   * The liquidity mismatch limits of paras 39 and 40, whose base the model works out, are
   * `mismatchLimits` (owner #262 (b)). Per bucket, a limit on a positive or a negative gap applies where set for the
   * gap's sign (a zero gap counts as positive), else the limit on the gap's size; a blank limit is
   * no limit, never a limit of 0 (owner #234 (2)).
   */
  gapLimits?:
    | {
        base: AlmGapBase;
        /** The base's amount, in the statement's units. */
        baseAmount: DecimalInput;
        size?: Row | undefined;
        positive?: Row | undefined;
        negative?: Row | undefined;
      }
    | undefined;
  /** Amber and red thresholds (the risk appetite statement). */
  thresholds?:
    | Partial<
        Record<
          "eve" | "ear" | "top10" | "shortTerm" | "liquidAssets" | "lcr",
          { amber: DecimalInput; red: DecimalInput }
        >
      >
    | undefined;
}

export interface AlmInput {
  setup: AlmSetup;
  /** `ALM_OUTFLOW_LINES` by `ALM_BUCKETS`: 11 rows of 10 amounts (blank is 0). */
  outflows: readonly Row[];
  /** `ALM_INFLOW_LINES` by `ALM_BUCKETS`: 9 rows of 10. */
  inflows: readonly Row[];
  /** Rate-sensitive assets and liabilities by repricing bucket. */
  rateSensitiveAssets: Row;
  rateSensitiveLiabilities: Row;
  coverage?:
    | {
        /** Market value per `ALM_HQLA_CLASSES`, and each class's haircut (never below the least). */
        hqla?: Row | undefined;
        haircuts?: Row | undefined;
        /** A deposit-taking NBFC's section 45-IB approved securities held and required (para 71). */
        approvedHeld?: DecimalInput | null | undefined;
        approvedRequired?: DecimalInput | null | undefined;
        outflows30?: DecimalInput | null | undefined;
        inflows30?: DecimalInput | null | undefined;
      }
    | undefined;
  funding?:
    | Partial<
        Record<
          | "total"
          | "top10"
          | "dueIn12Months"
          | "commercialPaper"
          | "banks"
          | "liquidAssets"
          | "undrawnLines"
          | "repaymentsIn3Months",
          DecimalInput
        >
      >
    | undefined;
}

export type AlmRag = "GREEN" | "AMBER" | "RED";
/** The bases para 52 names for the gap limits. */
/**
 * One bucket of paras 39 and 40's limits on the net cumulative negative mismatch (owner #262 (b)).
 * The base is always the statement's own cumulative cash outflows to the end of the bucket.
 */
export interface AlmMismatchLimitLine {
  bucket: string;
  cumulativeOutflows: Dec;
  cumulativeMismatch: Dec;
  /** The cumulative mismatch over the cumulative outflows; 0 when they are 0. */
  cumulativeShare: Dec;
  limit: Dec | null;
  /** `PARA_39` for the first three buckets, `BOARD` (para 40) after; null with no limit. */
  source: "PARA_39" | "BOARD" | null;
  /**
   * `RED` where the negative mismatch is beyond the limit; `NOT_SET` for a blank Board limit up to
   * one year; `NO_LIMIT` for a blank one after; `NO_DATA` when no outflow is entered at all.
   */
  result: "GREEN" | "RED" | "NOT_SET" | "NO_LIMIT" | "NO_DATA";
}

export const ALM_GAP_BASES = ["TOTAL_ASSETS", "EARNING_ASSETS", "EQUITY"] as const;
export type AlmGapBase = (typeof ALM_GAP_BASES)[number];
export interface AlmGapLimitLine {
  bucket: string;
  gap: Dec;
  /** The gap's size (either sign) over the base; null when the base is 0. */
  share: Dec | null;
  limit: Dec | null;
  limitApplied: "POSITIVE" | "NEGATIVE" | "SIZE" | null;
  result: "GREEN" | "RED" | "NOT_SET" | "NO_DATA";
}

export interface AlmReport {
  heading: string;
  /** Liquidity Input totals: each line's total, and each bucket's (and the grand) totals. */
  outflowLineTotals: Dec[];
  inflowLineTotals: Dec[];
  outflowTotals: Dec[];
  inflowTotals: Dec[];
  totalOutflows: Dec;
  totalInflows: Dec;
  structural: Array<{
    bucket: string;
    outflows: Dec;
    inflows: Dec;
    mismatch: Dec;
    cumulativeOutflows: Dec;
    cumulativeMismatch: Dec;
    /** Over cumulative outflows; 0 when they are 0 (the model's `div`). */
    cumulativeShare: Dec;
    regulatoryLimit: Dec | null;
    internalTrigger: Dec | null;
    /** Null when no outflow is entered at all. */
    result: AlmRag | "No limit" | null;
  }>;
  /** The funding that brings each regulated bucket within its limit. */
  fundingNeeded: Dec;
  /**
   * Paras 39 and 40 (owner #262 (b); R1-D-417), always worked out from the statement: the first
   * three buckets against para 39's 10, 10 and 20 per cent of cumulative cash outflows (or a
   * stricter `regulatoryLimits`), the others against the Board's `boardMismatchLimits`.
   */
  mismatchLimits: {
    base: "CUMULATIVE_OUTFLOWS";
    buckets: AlmMismatchLimitLine[];
    breaches: number;
    /** The Board limits left blank that para 40 asks for (buckets 4 to 7, up to one year). */
    notSet: string[];
  };
  rate: {
    buckets: Array<{
      bucket: string;
      assets: Dec;
      liabilities: Dec;
      gap: Dec;
      cumulativeGap: Dec;
      gapShare: Dec;
      midpoint: Dec;
      niiChange: Dec;
      eveChange: Dec;
    }>;
    totalAssets: Dec;
    totalLiabilities: Dec;
    totalGap: Dec;
    niiChange: Dec;
    eveChange: Dec;
    earningsAtRisk: Dec;
    earningsDirection: "Rise in rates" | "Fall in rates" | "None";
    earningsAtRiskShare: Dec;
    earningsResult: AlmRag | null;
    eveFall: Dec;
    eveDirection: "Rise in rates" | "Fall in rates" | "None";
    eveFallShare: Dec;
    eveResult: AlmRag | null;
    /** The shock applied, signed (PR-FBX-961). */
    shockBp: number;
    /** Both directions at the shock's size, `+|shockBp|` and `−|shockBp|` (linear: one negates the other). */
    rise: { shockBp: number; niiChange: Dec; eveChange: Dec };
    fall: { shockBp: number; niiChange: Dec; eveChange: Dec };
    /** Para 52's gap limits; null when none are set up. */
    gapLimits: {
      base: AlmGapBase;
      baseAmount: Dec;
      buckets: AlmGapLimitLine[];
      breaches: number;
    } | null;
  };
  coverage: {
    hqlaCounted: Dec[];
    approvedDeduction: Dec;
    hqla: Dec;
    stressedOutflows: Dec;
    stressedInflows: Dec;
    netOutflows: Dec;
    lcr: Dec;
    lcrResult: AlmRag | "Not applicable" | null;
    top10Share: Dec;
    top10Result: AlmRag | null;
    shortTermShare: Dec;
    shortTermResult: AlmRag | null;
    commercialPaperShare: Dec;
    bankShare: Dec;
    liquidAssetsShare: Dec;
    liquidAssetsResult: AlmRag | null;
    threeMonthCover: Dec;
  };
  dashboard: {
    redBuckets: number;
    redBucketsResult: "GREEN" | "RED";
    openChecks: number;
    openChecksResult: "OK" | "CHECK";
  };
  /** For the Stress Testing, ICAAP and Ratio models (Handover). */
  handover: {
    loanCollections: Dec[];
    otherInflows: Dec[];
    borrowingOutflows: Dec[];
    otherOutflows: Dec[];
    rateSensitiveAssets: Dec[];
    rateSensitiveLiabilities: Dec[];
  };
  checks: Array<{ name: string; ok: boolean }>;
  openChecks: number;
  basis: Basis;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NBK = ALM_BUCKETS.length;
const div = (a: Dec, b: Dec) => (b.isZero() ? new D(0) : a.div(b));
const sum = (xs: readonly Dec[]) => xs.reduce((a, x) => a.plus(x), new D(0));
const ragHi = (v: Dec, amber: Dec, red: Dec): AlmRag =>
  v.gte(red) ? "RED" : v.gte(amber) ? "AMBER" : "GREEN";
const ragLo = (v: Dec, amber: Dec, red: Dec): AlmRag =>
  v.lt(red) ? "RED" : v.lt(amber) ? "AMBER" : "GREEN";
const blank = (v: unknown) => v === undefined || v === null || v === "";

/**
 * The Directions' regulatory limits per bucket and the model's internal triggers. ALM para 39: "The
 * net cumulative negative mismatches in the Structural Liquidity Statement (SLS) (refer Annex IV)
 * in the maturity buckets shall not exceed 10 per cent in the 1-7 days bucket, 10 per cent in 8-14
 * days bucket, and 20 per cent in 15-30 days bucket, measured as percentage of cumulative cash
 * outflows in the respective time buckets." Para 40 leaves the other buckets up to one year to the
 * Board's internal prudential limits.
 */
const REG_LIMITS = ["0.10", "0.10", "0.20", null, null, null, null, null, null, null] as const;
/** The buckets up to one year (1-7 days to over 6 months to 1 year), for para 40. */
const WITHIN_YEAR = 7;
const INT_TRIGGERS = ["0.07", "0.07", "0.15", "0.20", "0.20", "0.20", "0.25", null, null, null];
const THRESHOLDS = {
  eve: ["0.10", "0.15"],
  ear: ["0.10", "0.20"],
  top10: ["0.60", "0.80"],
  shortTerm: ["0.40", "0.55"],
  liquidAssets: ["0.05", "0.03"],
  lcr: ["1.10", "1.00"],
} as const;

/** ALM-M01: structural liquidity, rate sensitivity, the Liquidity Coverage Ratio and funding. */
export function almModel(input: AlmInput): AlmReport {
  const st = input.setup;
  if (!st || typeof st !== "object") throw RegcalcError.input("setup", "required");
  if (typeof st.company !== "string" || st.company.trim() === "" || st.company.length > 200)
    throw RegcalcError.input("setup.company", "text of 1 to 200 characters");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(st.statementOn) || !Number.isFinite(Date.parse(st.statementOn)))
    throw RegcalcError.input("setup.statementOn", "not a date (YYYY-MM-DD)");
  if (!["₹ crore", "₹ lakh", "₹"].includes(st.units))
    throw RegcalcError.input("setup.units", "₹ crore, ₹ lakh or ₹");
  const amt = (v: DecimalInput | null | undefined, f: string) =>
    blank(v) ? new D(0) : decIn(v, f, "-1e15", "1e15");
  const pos = (v: DecimalInput | null | undefined, f: string) =>
    blank(v) ? new D(0) : decIn(v, f, "0", "1e15");
  const row = (r: Row | undefined, f: string): Dec[] => {
    if (r !== undefined && (!Array.isArray(r) || r.length > NBK))
      throw RegcalcError.input(f, `at most ${NBK} amounts`);
    return Array.from({ length: NBK }, (_, i) => amt(r?.[i], `${f}[${i}]`));
  };
  const table = (t: readonly Row[], n: number, f: string): Dec[][] => {
    if (!Array.isArray(t) || t.length > n) throw RegcalcError.input(f, `at most ${n} lines`);
    return Array.from({ length: n }, (_, j) => row(t[j], `${f}[${j}]`));
  };
  // A stricter figure than the Directions' is taken; a looser one is refused.
  const atLeast = (v: DecimalInput | undefined, f: string, floor: string, hi = "10") =>
    blank(v) ? new D(floor) : decIn(v, f, floor, hi);
  const lcrMin = atLeast(st.lcrMinimum, "setup.lcrMinimum", "1");
  const outF = atLeast(st.outflowFactor, "setup.outflowFactor", "1.15");
  const inF = blank(st.inflowFactor)
    ? new D("0.75")
    : decIn(st.inflowFactor, "setup.inflowFactor", "0", "0.75");
  const inCap = blank(st.inflowCap)
    ? new D("0.75")
    : decIn(st.inflowCap, "setup.inflowCap", "0", "0.75");
  const bp = st.shockBp ?? 200;
  if (!Number.isInteger(bp) || bp === 0 || bp < -10_000 || bp > 10_000)
    throw RegcalcError.input(
      "setup.shockBp",
      "a whole number of basis points, 1 to 10,000 (a rise) or −1 to −10,000 (a fall)",
    );
  const T1 = pos(st.tier1, "setup.tier1");
  const NII = amt(st.netInterestIncome, "setup.netInterestIncome");
  const TA = pos(st.totalAssets, "setup.totalAssets");
  const limitRow = (
    r: Row | undefined,
    dflt: readonly (string | null)[],
    f: string,
    max: boolean,
  ) => {
    if (r !== undefined && (!Array.isArray(r) || r.length > NBK))
      throw RegcalcError.input(f, `at most ${NBK} limits`);
    return dflt.map((d0, i) => {
      const v = r === undefined ? d0 : r[i];
      if (blank(v)) {
        if (max && d0 !== null)
          throw RegcalcError.input(`${f}[${i}]`, "the Directions set this limit");
        return null;
      }
      return decIn(v as DecimalInput, `${f}[${i}]`, "0", max && d0 !== null ? d0 : "10");
    });
  };
  const regLimits = limitRow(st.regulatoryLimits, REG_LIMITS, "setup.regulatoryLimits", true);
  const bml = st.boardMismatchLimits;
  if (bml !== undefined && (!Array.isArray(bml) || bml.length > NBK))
    throw RegcalcError.input("setup.boardMismatchLimits", `at most ${NBK} limits`);
  const boardLimits = ALM_BUCKETS.map((_, i) => {
    const v = bml?.[i];
    if (blank(v)) return null;
    if (REG_LIMITS[i] !== null)
      throw RegcalcError.input(
        `setup.boardMismatchLimits[${i}]`,
        "blank: para 39 sets this limit (a stricter one goes in regulatoryLimits)",
      );
    return decIn(v as DecimalInput, `setup.boardMismatchLimits[${i}]`, "0", "10");
  });
  const intTriggers = limitRow(st.internalTriggers, INT_TRIGGERS, "setup.internalTriggers", false);
  const th = (k: keyof typeof THRESHOLDS) => {
    const t = st.thresholds?.[k];
    return {
      amber: decIn(t?.amber ?? THRESHOLDS[k][0], `setup.thresholds.${k}.amber`, "0", "100"),
      red: decIn(t?.red ?? THRESHOLDS[k][1], `setup.thresholds.${k}.red`, "0", "100"),
    };
  };

  const out = table(input.outflows, ALM_OUTFLOW_LINES.length, "outflows");
  const inf = table(input.inflows, ALM_INFLOW_LINES.length, "inflows");
  const col = (t: Dec[][], i: number) => sum(t.map((r) => r[i]!));
  const outflowTotals = ALM_BUCKETS.map((_, i) => col(out, i));
  const inflowTotals = ALM_BUCKETS.map((_, i) => col(inf, i));
  const totalOutflows = sum(outflowTotals);
  const totalInflows = sum(inflowTotals);
  const noData = totalOutflows.isZero();

  let cumOut = new D(0);
  let cumMis = new D(0);
  const structural = ALM_BUCKETS.map((bucket, i) => {
    const o = outflowTotals[i]!;
    const n = inflowTotals[i]!;
    const mismatch = n.minus(o);
    cumOut = cumOut.plus(o);
    cumMis = cumMis.plus(mismatch);
    const share = div(cumMis, cumOut);
    const reg = regLimits[i]!;
    const trg = intTriggers[i]!;
    const result: AlmReport["structural"][number]["result"] = noData
      ? null
      : reg !== null && share.lt(reg.neg())
        ? "RED"
        : trg !== null && share.lt(trg.neg())
          ? "AMBER"
          : reg === null && trg === null
            ? "No limit"
            : "GREEN";
    return {
      bucket,
      outflows: o,
      inflows: n,
      mismatch,
      cumulativeOutflows: cumOut,
      cumulativeMismatch: cumMis,
      cumulativeShare: share,
      regulatoryLimit: reg,
      internalTrigger: trg,
      result,
    };
  });
  const fundingNeeded = D.max(
    0,
    ...structural
      .slice(0, 3)
      .map((s) =>
        s.regulatoryLimit === null
          ? new D(0)
          : s.cumulativeMismatch.neg().minus(s.regulatoryLimit.times(s.cumulativeOutflows)),
      ),
  );

  // Paras 39 and 40 (owner #262 (b)): the base is the statement's cumulative cash outflows.
  const mismatchNotSet: string[] = [];
  const mismatchBuckets = structural.map((s, i): AlmMismatchLimitLine => {
    const para39 = REG_LIMITS[i] !== null;
    const limit = para39 ? s.regulatoryLimit : (boardLimits[i] ?? regLimits[i]!);
    if (!para39 && limit === null && i < WITHIN_YEAR)
      mismatchNotSet.push(`setup.boardMismatchLimits[${i}]`);
    return {
      bucket: s.bucket,
      cumulativeOutflows: s.cumulativeOutflows,
      cumulativeMismatch: s.cumulativeMismatch,
      cumulativeShare: s.cumulativeShare,
      limit,
      source: limit === null ? null : para39 ? "PARA_39" : "BOARD",
      result: noData
        ? "NO_DATA"
        : limit === null
          ? i < WITHIN_YEAR
            ? "NOT_SET"
            : "NO_LIMIT"
          : s.cumulativeShare.lt(limit.neg())
            ? "RED"
            : "GREEN",
    };
  });
  const mismatchLimits: AlmReport["mismatchLimits"] = {
    base: "CUMULATIVE_OUTFLOWS",
    buckets: mismatchBuckets,
    breaches: mismatchBuckets.filter((b) => b.result === "RED").length,
    notSet: mismatchNotSet,
  };

  const rsa = row(input.rateSensitiveAssets, "rateSensitiveAssets");
  const rsl = row(input.rateSensitiveLiabilities, "rateSensitiveLiabilities");
  const shock = new D(bp).div(10_000);
  let cumGap = new D(0);
  const rateBuckets = ALM_BUCKETS.map((bucket, i) => {
    const gap = rsa[i]!.minus(rsl[i]!);
    cumGap = cumGap.plus(gap);
    const mid = new D(ALM_BUCKET_MIDPOINTS[i]!);
    return {
      bucket,
      assets: rsa[i]!,
      liabilities: rsl[i]!,
      gap,
      cumulativeGap: cumGap,
      gapShare: div(gap, rsa[i]!),
      midpoint: mid,
      niiChange: mid.lt(1) ? gap.times(shock).times(new D(1).minus(mid)) : new D(0),
      eveChange: gap.neg().times(mid).times(shock),
    };
  });
  const totalRsa = sum(rsa);
  const totalRsl = sum(rsl);
  const nii = sum(rateBuckets.map((b) => b.niiChange));
  const eve = sum(rateBuckets.map((b) => b.eveChange));
  // The direction that hurts: a loss under the shock is that direction, a gain the other (linear).
  const adverse = (v: Dec): Dec => (bp < 0 ? v.neg() : v);
  const dir = (v: Dec): "Rise in rates" | "Fall in rates" | "None" =>
    adverse(v).lt(0) ? "Rise in rates" : adverse(v).gt(0) ? "Fall in rates" : "None";
  const shockSize = Math.abs(bp);
  const noRate = totalRsa.plus(totalRsl).isZero();
  const ear = nii.abs();
  const earShare = div(ear, NII);
  const eveFall = eve.abs();
  const eveShare = div(eveFall, T1);
  const tEar = th("ear");
  const tEve = th("eve");
  const gl = st.gapLimits;
  let gapLimits: AlmReport["rate"]["gapLimits"] = null;
  if (gl !== undefined) {
    if (!gl || typeof gl !== "object") throw RegcalcError.input("setup.gapLimits", "an object");
    if (!(ALM_GAP_BASES as readonly string[]).includes(gl.base))
      throw RegcalcError.input("setup.gapLimits.base", ALM_GAP_BASES.join(", "));
    if (blank(gl.baseAmount)) throw RegcalcError.input("setup.gapLimits.baseAmount", "required");
    const baseAmount = decIn(gl.baseAmount, "setup.gapLimits.baseAmount", "0", "1e15");
    const lim = (r: Row | undefined, f: string) => {
      if (r !== undefined && (!Array.isArray(r) || r.length > NBK))
        throw RegcalcError.input(f, `at most ${NBK} limits`);
      return ALM_BUCKETS.map((_, i) =>
        blank(r?.[i]) ? null : decIn(r![i] as DecimalInput, `${f}[${i}]`, "0", "10"),
      );
    };
    const size = lim(gl.size, "setup.gapLimits.size");
    const positive = lim(gl.positive, "setup.gapLimits.positive");
    const negative = lim(gl.negative, "setup.gapLimits.negative");
    const buckets = rateBuckets.map((b, i): AlmGapLimitLine => {
      const neg = b.gap.isNegative() && !b.gap.isZero();
      const signed = neg ? negative[i]! : positive[i]!;
      const limit = signed ?? size[i]!;
      const share = baseAmount.isZero() ? null : b.gap.abs().div(baseAmount);
      return {
        bucket: b.bucket,
        gap: b.gap,
        share,
        limit,
        limitApplied:
          limit === null ? null : signed !== null ? (neg ? "NEGATIVE" : "POSITIVE") : "SIZE",
        result:
          limit === null
            ? "NOT_SET"
            : share === null
              ? "NO_DATA"
              : share.lte(limit)
                ? "GREEN"
                : "RED",
      };
    });
    gapLimits = {
      base: gl.base,
      baseAmount,
      buckets,
      breaches: buckets.filter((b) => b.result === "RED").length,
    };
  }

  const cov = input.coverage ?? {};
  const hqlaIn = row(cov.hqla, "coverage.hqla").slice(0, ALM_HQLA_CLASSES.length);
  if (cov.hqla !== undefined && cov.hqla.length > ALM_HQLA_CLASSES.length)
    throw RegcalcError.input("coverage.hqla", `at most ${ALM_HQLA_CLASSES.length} classes`);
  const haircuts = ALM_HQLA_CLASSES.map((c, j) =>
    blank(cov.haircuts?.[j])
      ? new D(c.haircut)
      : decIn(cov.haircuts![j]!, `coverage.haircuts[${j}]`, c.haircut, "1"),
  );
  const hqlaCounted = hqlaIn.map((v, j) => v.times(new D(1).minus(haircuts[j]!)));
  const approvedDeduction = D.min(
    pos(cov.approvedHeld, "coverage.approvedHeld"),
    pos(cov.approvedRequired, "coverage.approvedRequired"),
  ).times("-0.2");
  const hqla = sum(hqlaCounted).plus(approvedDeduction);
  const LO = amt(cov.outflows30, "coverage.outflows30");
  const LIN = amt(cov.inflows30, "coverage.inflows30");
  const stressedOutflows = LO.times(outF);
  const stressedInflows = D.min(LIN.times(inF), inCap.times(stressedOutflows));
  const netOutflows = stressedOutflows.minus(stressedInflows);
  const lcr = div(hqla, netOutflows);
  const tLcr = th("lcr");
  const lcrResult: AlmReport["coverage"]["lcrResult"] =
    st.lcrApplies !== true
      ? "Not applicable"
      : netOutflows.isZero()
        ? null
        : lcr.lt(lcrMin)
          ? "RED"
          : lcr.lt(tLcr.amber)
            ? "AMBER"
            : "GREEN";
  const fu = input.funding ?? {};
  const F = (k: keyof NonNullable<AlmInput["funding"]>) => amt(fu[k], `funding.${k}`);
  const total = F("total");
  const noFunding = total.isZero();
  const t10 = th("top10");
  const tSt = th("shortTerm");
  const tLiq = th("liquidAssets");
  const top10Share = div(F("top10"), total);
  const shortTermShare = div(F("dueIn12Months"), total);
  const liquidAssetsShare = div(F("liquidAssets"), TA);

  const lineTotal = (t: Dec[][]) => t.map((r) => sum(r));
  const borrowingRows = [1, 2, 3, 4, 5, 6, 7];
  const checks = [
    { name: "Company name and statement date are entered", ok: true },
    {
      name: "Total outflows equal total inflows (the statement balances, within 1 per cent)",
      ok: totalOutflows.minus(totalInflows).abs().lte(D.max(1, totalOutflows).times("0.01")),
    },
    {
      name: "Total outflows are within 5 per cent of total assets",
      ok: TA.isZero() || totalOutflows.minus(TA).abs().lte(TA.times("0.05")),
    },
    {
      name: "No negative amounts in the cash flow table",
      ok: [...out, ...inf].every((r) => r.every((v) => !v.isNegative())),
    },
    {
      name: "Rate-sensitive assets and liabilities are entered",
      ok: totalRsa.gt(0) && totalRsl.gt(0),
    },
    {
      name: "Borrowings due within 12 months do not exceed total borrowings",
      ok: F("dueIn12Months").lte(total.plus("0.005")),
    },
    {
      name: "Coverage ratio inputs are entered where the ratio applies",
      ok: st.lcrApplies !== true || (hqla.gt(0) && LO.gt(0)),
    },
  ];
  const openChecks = checks.filter((c) => !c.ok).length;
  const redBuckets = structural.filter((s) => s.result === "RED").length;
  const iso = st.statementOn;

  return {
    heading: `Company: ${st.company}   |   As at: ${iso.slice(8, 10)}-${MONTH[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}   |   Amounts in ${st.units}`,
    outflowLineTotals: lineTotal(out),
    inflowLineTotals: lineTotal(inf),
    outflowTotals,
    inflowTotals,
    totalOutflows,
    totalInflows,
    structural,
    fundingNeeded,
    mismatchLimits,
    rate: {
      buckets: rateBuckets,
      totalAssets: totalRsa,
      totalLiabilities: totalRsl,
      totalGap: sum(rateBuckets.map((b) => b.gap)),
      niiChange: nii,
      eveChange: eve,
      earningsAtRisk: ear,
      earningsDirection: dir(nii),
      earningsAtRiskShare: earShare,
      earningsResult: noRate ? null : ragHi(earShare, tEar.amber, tEar.red),
      eveFall,
      eveDirection: dir(eve),
      eveFallShare: eveShare,
      eveResult: noRate ? null : ragHi(eveShare, tEve.amber, tEve.red),
      shockBp: bp,
      rise: { shockBp: shockSize, niiChange: adverse(nii), eveChange: adverse(eve) },
      fall: { shockBp: -shockSize, niiChange: adverse(nii).neg(), eveChange: adverse(eve).neg() },
      gapLimits,
    },
    coverage: {
      hqlaCounted,
      approvedDeduction,
      hqla,
      stressedOutflows,
      stressedInflows,
      netOutflows,
      lcr,
      lcrResult,
      top10Share,
      top10Result: noFunding ? null : ragHi(top10Share, t10.amber, t10.red),
      shortTermShare,
      shortTermResult: noFunding ? null : ragHi(shortTermShare, tSt.amber, tSt.red),
      commercialPaperShare: div(F("commercialPaper"), total),
      bankShare: div(F("banks"), total),
      liquidAssetsShare,
      liquidAssetsResult: noFunding ? null : ragLo(liquidAssetsShare, tLiq.amber, tLiq.red),
      threeMonthCover: div(F("liquidAssets").plus(F("undrawnLines")), F("repaymentsIn3Months")),
    },
    dashboard: {
      redBuckets,
      redBucketsResult: redBuckets > 0 ? "RED" : "GREEN",
      openChecks,
      openChecksResult: openChecks === 0 ? "OK" : "CHECK",
    },
    handover: {
      loanCollections: ALM_BUCKETS.map((_, i) => inf[2]![i]!.plus(inf[3]![i]!)),
      otherInflows: ALM_BUCKETS.map((_, i) =>
        inflowTotals[i]!.minus(inf[2]![i]!).minus(inf[3]![i]!),
      ),
      borrowingOutflows: ALM_BUCKETS.map((_, i) => sum(borrowingRows.map((k) => out[k]![i]!))),
      otherOutflows: ALM_BUCKETS.map((_, i) =>
        outflowTotals[i]!.minus(sum(borrowingRows.map((k) => out[k]![i]!))),
      ),
      rateSensitiveAssets: rsa,
      rateSensitiveLiabilities: rsl,
    },
    checks,
    openChecks,
    basis: basis(`${ALM_DIRECTIONS}, paras 39, 52, 62 and 67 to 77`, "ALM-M01"),
  };
}

// ---- duration gap (PR-FBX-961; R1-D-461; ALM paras 45 and 46; an internal measure) ----------

export interface DurationGapInput {
  /** The rate-sensitive assets A (buckets 1 to 10), more than 0. */
  assets: DecimalInput;
  /** The rate-sensitive liabilities L, 0 or more. */
  liabilities: DecimalInput;
  /** Macaulay durations in years, 0 to 50. */
  assetDuration: DecimalInput;
  liabilityDuration: DecimalInput;
  /** The discount rate r, a fraction from 0 to 1. */
  discountRate: DecimalInput;
  /** Signed shocks in basis points, each 1 to 10,000 either way; default ±100 and ±200. */
  shocksBp?: readonly number[] | undefined;
}

export interface DurationGapResult {
  /** L ÷ A. */
  leverage: Dec;
  /** DGAP = D_A − (L ÷ A) × D_L, in years. */
  dgap: Dec;
  /** ΔEVE ≈ −DGAP × A × Δr ÷ (1 + r) for each shock, in the units of A. */
  shocks: Array<{ shockBp: number; eveChange: Dec }>;
}

/** The default shocks: ±100 and ±200 basis points. */
export const DURATION_GAP_SHOCKS_BP: readonly number[] = [100, -100, 200, -200];

/**
 * The duration gap and the economic value change it implies, exact and unrounded. An internal
 * measure beside `almModel`'s bucket-midpoint figure, never a regulatory one; the durations and the
 * rate are the product's entry, since no duration is derived from the buckets.
 */
export function durationGap(input: DurationGapInput): DurationGapResult {
  if (!input || typeof input !== "object") throw RegcalcError.input("input", "an object");
  const A = decIn(input.assets, "assets", "0", "1e15");
  if (A.isZero())
    throw RegcalcError.input("assets", "more than 0: the duration gap is not defined");
  const L = decIn(input.liabilities, "liabilities", "0", "1e15");
  const DA = decIn(input.assetDuration, "assetDuration", "0", "50");
  const DL = decIn(input.liabilityDuration, "liabilityDuration", "0", "50");
  const r = decIn(input.discountRate, "discountRate", "0", "1");
  const shocks = input.shocksBp ?? DURATION_GAP_SHOCKS_BP;
  if (!Array.isArray(shocks) || shocks.length < 1 || shocks.length > 10)
    throw RegcalcError.input("shocksBp", "1 to 10 shocks");
  const seen = new Set<number>();
  for (const [i, s] of shocks.entries()) {
    if (!Number.isInteger(s) || s === 0 || s < -10_000 || s > 10_000)
      throw RegcalcError.input(`shocksBp[${i}]`, "a whole number of basis points, ±1 to ±10,000");
    if (seen.has(s)) throw RegcalcError.input(`shocksBp[${i}]`, "each shock once");
    seen.add(s);
  }
  const leverage = L.div(A);
  const dgap = DA.minus(leverage.times(DL));
  const onePlusR = new D(1).plus(r);
  return {
    leverage,
    dgap,
    shocks: shocks.map((s) => ({
      shockBp: s,
      eveChange: dgap.neg().times(A).times(new D(s).div(10_000)).div(onePlusR),
    })),
  };
}
