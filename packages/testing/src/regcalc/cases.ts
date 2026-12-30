// Contract cases for the regulated calculations (R1-regcalc plan §2; LDC-66, PR-FBX-58;
// R1-D-312): each of the owner's worked examples as a named case, with its inputs and its STORED
// results, so that a lender's own system, a product, or `@infrabyx/regcalc` itself can be tested
// against the same models without docs/regulatory-models. LawDocsComply runs them against the
// figures a lender's system produces; Finbyx and Udofin against the package they compute with.
//
// A calculator supplies any of the methods below; the cases cover the methods it has. Numbers
// cross as decimal strings (never JavaScript numbers in a regulated figure); money is compared to
// the paisa and rates to 1e-10, as the package's own oracles are.
import { describe, expect, it } from "vitest";
import type { ContractCase } from "../contract.js";
import { REGCALC_ORACLES } from "./oracle-data.js";

/** RATIO-M01's input: the worked example's shape, with any line's limit or trigger blank. */
export type RatioCaseInput = Omit<typeof REGCALC_ORACLES.ratio.input, "lines"> & {
  lines: Record<
    string,
    {
      readonly limitType?: string;
      readonly limit?: string | null;
      readonly trigger?: string | null;
      readonly override?: boolean;
    }
  >;
};

/**
 * The worked example with E06 (unsecured loans to gross loans) given a Board limit of 0.2 and a
 * blank trigger: its 0.245 is RED, and the breach list shows the trigger as null, `NOT_SET`. The
 * workbook's Dashboard `INDEX` shows 0 there; that is a model difference the platform does not
 * follow, as a blank Board limit or trigger is not a threshold of 0 (owner #234 (2)).
 */
export const RATIO_BLANK_TRIGGER_CASE = {
  input: {
    ...REGCALC_ORACLES.ratio.input,
    lines: {
      ...REGCALC_ORACLES.ratio.input.lines,
      E06: { limitType: "Maximum", limit: "0.2", trigger: null },
    },
  } as RatioCaseInput,
  expected: [
    {
      no: 1,
      id: "A01",
      result: "AMBER",
      limit: "0.03",
      trigger: "0.02",
      limitStatus: "SET",
      triggerStatus: "SET",
    },
    {
      no: 2,
      id: "E06",
      result: "RED",
      limit: "0.2",
      trigger: null,
      limitStatus: "SET",
      triggerStatus: "NOT_SET",
    },
  ],
  /** What the workbook's breach list shows for E06's blank trigger: 0 (not followed). */
  modelDifference: { id: "E06", field: "trigger", workbook: "0", platform: null },
} as const;

type Awaitable<T> = T | Promise<T>;

export interface RegcalcOneTimeCharge {
  kind:
    "processing_fee" | "other_own" | "gst" | "insurance" | "legal_valuation" | "other_third_party";
  amount: string;
}

export interface RegcalcLoan {
  principal: string;
  /** The rate per annum as a fraction (`"0.15"`), reducing balance. */
  annualRate: string;
  frequency: string;
  instalments: number;
  disbursedOn?: string;
  oneTimeCharges: readonly RegcalcOneTimeCharge[];
  recurringPerInstalment?: string;
}

export interface RegcalcCalculator {
  /** KFS-M01's APR sheet on the unrounded instalment (fractions for the rates). */
  kfsFigures?(loan: RegcalcLoan): Awaitable<{
    instalment: string;
    totalInterest: string;
    netAmount: string;
    periodicRate: string;
    apr: string;
    effectiveAnnualRate: string;
  }>;
  /**
   * The APR the KFS discloses (owner answer 2, R1-D-306): on the flows actually paid (half-up to
   * the rupee, the last instalment absorbing the difference), on the unrounded instalment, and the
   * higher of the two; percent to two places. `instalments` are the amounts charged.
   */
  kfsDisclosed?(loan: RegcalcLoan): Awaitable<{
    aprPaidPercent: string;
    aprUnroundedPercent: string;
    aprDisclosedPercent: string;
    instalments: readonly string[];
  }>;
  /**
   * The cure of a loan against shares (CF para 106(1), seven working days; PR-FBX-61): outstanding
   * 60 against a market value of 100, with the default limits; working days Monday to Friday with
   * `holidays` excluded. The working days since the shortfall, the cure's last day and the status.
   */
  shareCure?(input: {
    shortfallSince: string;
    positionOn: string;
    holidays: readonly string[];
  }): Awaitable<{ workingDaysSinceShortfall: number; cureDueOn: string; status: string }>;
  /**
   * SEC-M01's pool test (PR-FBX-62): each loan's eligibility in the model's words, the end of its
   * holding period (`YYYY-MM-DD` or null), its status (GREEN, RED, CHECK, `Not applicable`), its
   * retention rate and requirement (decimal strings or null); the pool's minimum retention
   * requirement, the retention counted, the amount and form tests and whether it is ready.
   */
  securitisationPool?(
    input: Pick<typeof REGCALC_ORACLES.sec, "setup" | "loans" | "retained">,
  ): Awaitable<{
    loans: ReadonlyArray<{
      loanId: string;
      eligibility: string;
      holdingEnds: string | null;
      holdingStatus: string;
      retentionRate: string | null;
      retentionRequired: string | null;
    }>;
    requirement: string;
    counted: string;
    amountTest: string | null;
    formTest: string | null;
    ready: string | null;
  }>;
  /**
   * RATIO-M01's ratios (PR-FBX-62): each ratio's current value (a decimal string, or null where
   * its denominator is zero) and result (GREEN, AMBER, RED, `Information`, `No data`,
   * `Not applicable`), the overall position and the highest PCA risk threshold reached.
   */
  ratios?(input: typeof REGCALC_ORACLES.ratio.input): Awaitable<{
    ratios: ReadonlyArray<{ id: string; current: string | null; result: string }>;
    overall: string | null;
    pcaHighest: number | null;
  }>;
  /**
   * RATIO-M01's breach list (owner #234 (2)): each entry's rule id, result, limit and trigger
   * (decimal strings, or null when blank) and each threshold's status, `SET` or `NOT_SET`.
   */
  ratioBreaches?(input: RatioCaseInput): Awaitable<
    ReadonlyArray<{
      no: number;
      id: string;
      result: string;
      limit: string | null;
      trigger: string | null;
      limitStatus: "SET" | "NOT_SET";
      triggerStatus: "SET" | "NOT_SET";
    }>
  >;
  /**
   * EXP-M01's exposure monitor (PR-FBX-71): each borrower's total exposure, share of Tier 1 and
   * result (GREEN, AMBER, RED; null when Tier 1 is 0), IPO result and rank; each group's total and
   * result; each sector's and state's total and result against the internal limit; the twenty
   * largest borrowers' share of the book and result; the concentration indices; the sensitive
   * sectors' ratios and results; the open checks. Decimal strings throughout.
   */
  exposureMonitor?(input: typeof REGCALC_ORACLES.exp.input): Awaitable<{
    borrowers: ReadonlyArray<{
      name: string;
      total: string;
      shareOfTier1: string | null;
      result: string | null;
      ipoResult: string | null;
      rank: number;
    }>;
    groups: ReadonlyArray<{ name: string; total: string; result: string | null }>;
    sectors: ReadonlyArray<{ name: string; total: string; result: string | null }>;
    states: ReadonlyArray<{ name: string; total: string; result: string | null }>;
    top20Share: string;
    top20Result: string | null;
    concentration: { borrower: string; sector: string; state: string };
    sensitive: ReadonlyArray<{ ratio: string; result: string | null }>;
    openChecks: number;
  }>;
  /**
   * DNBS04A, the short-term dynamic liquidity statement (PR-FBX-81; R1-D-416): the entered figures
   * by line code (`A.1.i`, `B.3.x.1`, …; a line with sub-items is their sum), five buckets each;
   * the totals A and B, C = B − A, D cumulative and E = C as a percentage of A (null where A is 0),
   * by bucket. Decimal strings throughout.
   */
  stdlStatement?(input: StdlCaseInput): Awaitable<{
    totalOutflows: readonly string[];
    totalInflows: readonly string[];
    mismatch: readonly string[];
    cumulativeMismatch: readonly string[];
    mismatchPercent: ReadonlyArray<string | null>;
  }>;
  /**
   * EXP-M01 as the Concentration Directions read (PR-FBX-85; R1-D-411): a Board setting left blank
   * is `NOT_SET` (limit null) and listed in `notSet`, never a default; a Base Layer Board's own
   * limits; the infrastructure room only on the infrastructure part and none for an IFC; the
   * Upper Layer's paras 33 to 35 and 39; a whole book in one call. Decimal strings throughout.
   */
  exposureMonitorDirections?(input: ExposureDirectionsCaseInput): Awaitable<{
    borrowers: ReadonlyArray<{ name: string; limit: string | null; result: string | null }>;
    groups: ReadonlyArray<{
      name: string;
      borrowers: number;
      total: string;
      limit: string | null;
      result: string | null;
    }>;
    notSet: readonly string[];
  }>;
  /**
   * ALM-M01's model (PR-FBX-71): each bucket's cumulative mismatch over cumulative outflows and its
   * result (GREEN, AMBER, RED, `No limit`; null with no outflows), the funding needed, the earnings
   * and economic value shares of the shock and their results, the Liquidity Coverage Ratio and its
   * result (`Not applicable` where Chapter III does not apply), the funding ratios and results.
   */
  /**
   * ALM paras 39 and 40's limits on the net cumulative negative mismatch (owner #262 (b);
   * R1-D-417), as `almModel`'s `mismatchLimits`: per bucket the limit (decimal string, null when
   * none), its source (`PARA_39`, `BOARD`, null) and result (`GREEN`, `RED`, `NOT_SET`,
   * `NO_LIMIT`, `NO_DATA`); the breaches; the Board limits not set up to one year.
   */
  almMismatchLimits?(input: AlmMismatchCaseInput): Awaitable<{
    buckets: ReadonlyArray<{ limit: string | null; source: string | null; result: string }>;
    breaches: number;
    notSet: readonly string[];
  }>;
  /**
   * SEC-ERBA for one securitisation exposure (CAP 29 to 51; PR-FBX-87, R1-D-420): the final risk
   * weight in per cent and the RWA, exact decimal strings (null when unrated, CAP 29).
   */
  secErba?(input: ErbaCaseInput): Awaitable<{ riskWeightPct: string | null; rwa: string | null }>;
  /**
   * CAP 18's risk-weighted assets over a book (PR-FBX-87, R1-D-420): each line's exposure, RWA and
   * capital deduction; the RWA by kind and in total; the deductions. Exact decimal strings.
   */
  capitalRiskWeights?(input: CapitalCaseInput): Awaitable<{
    lines: ReadonlyArray<{ id: string; exposure: string; rwa: string; deduction: string }>;
    rwa: { onBalance: string; offBalance: string; market: string; total: string };
    deductions: string;
  }>;
  almModel?(input: typeof REGCALC_ORACLES.alm.input): Awaitable<{
    structural: ReadonlyArray<{ cumulativeShare: string; result: string | null }>;
    fundingNeeded: string;
    earningsAtRiskShare: string;
    earningsResult: string | null;
    eveFallShare: string;
    eveResult: string | null;
    lcr: string;
    lcrResult: string | null;
    top10Share: string;
    top10Result: string | null;
    shortTermShare: string;
    shortTermResult: string | null;
    liquidAssetsShare: string;
    liquidAssetsResult: string | null;
    openChecks: number;
  }>;
  /**
   * ST-M01's capital after stress for one scenario's thirteen risk losses (PR-FBX-63): post-stress
   * Tier 1, RWA, CRAR and its result, Tier 1 ratio and its result, leverage and the shortfall.
   */
  capitalAfterStress?(
    base: RegcalcStressBase,
    losses: readonly string[],
    setup: typeof REGCALC_ORACLES.st.setup,
  ): Awaitable<{
    tier1: string;
    rwa: string;
    crar: string;
    crarResult: string;
    tier1Ratio: string;
    tier1Result: string;
    leverage: string;
    shortfall: string;
  }>;
  /**
   * ST-M01's reverse stress test (PR-FBX-63): the losses that bring CRAR and Tier 1 to their
   * minima, the binding one, it after a year's operating profit, the slippage it means, and how
   * many of the largest borrowers' defaults would cause it (a number, `more than 20` or `n/a`).
   */
  reverseStress?(
    base: RegcalcStressBase,
    setup: typeof REGCALC_ORACLES.st.setup,
    input: RegcalcReverseStressInput,
  ): Awaitable<{
    lossToMinimumCrar: string;
    lossToMinimumTier1: string;
    bindingLoss: string;
    lossAfterProfit: string;
    slippage: string;
    largestBorrowers: string | number;
  }>;
  /**
   * The totals of capital after stress that ICAAP-M01 reads from ST-M01 (owner answer #235;
   * R1-D-356): the pre-stress CRAR and Tier 1 ratio, the scenario's total loss and the change in
   * Tier 1 (negative for a fall; the stress capital buffer is the fall).
   */
  capitalAfterStressTotals?(
    base: RegcalcStressBase,
    losses: readonly string[],
    setup: typeof REGCALC_ORACLES.st.setup,
  ): Awaitable<{
    preStressCrar: string;
    preStressTier1: string;
    totalLoss: string;
    tier1Change: string;
  }>;
  /** LEND-M01's guarantee monitor for one portfolio (statuses GREEN, AMBER or RED; null for none). */
  dlgMonitor?(
    portfolio: (typeof REGCALC_ORACLES.dlg.guarantees)[number]["portfolio"],
    limits: typeof REGCALC_ORACLES.dlg.limits,
  ): Awaitable<{
    totalCover: string;
    coverShare: string | null;
    maxCover: string;
    capStatus: string | null;
    excess: string | null;
    invocationStatus: string;
  }>;
  /** EWS-M01's score and alert (GREEN, AMBER or RED) of each account, in input order. */
  ewsScores?(
    accounts: typeof REGCALC_ORACLES.ews.accounts,
    pack: typeof REGCALC_ORACLES.ews.pack,
    reportingOn: string,
  ): Awaitable<ReadonlyArray<{ accountId: string; score: string; alert: string }>>;
  /**
   * APP-M01: each policy's final result in the model's words (`Applies`, `Does not apply`,
   * `Good practice`, `Check the condition`) and its gap (GREEN, AMBER, RED, `Not assessed`, or
   * null), each committee's answer for the layer, each return's result (`Applies`,
   * `Does not apply`, `Confirm`).
   */
  applicability?(
    profile: Readonly<Record<string, string>>,
    lines: { inPlace: Readonly<Record<string, string>> },
  ): Awaitable<{
    policies: ReadonlyArray<{ no: number; label: string; status: string | null }>;
    committees: ReadonlyArray<{ no: string; answer: string | null }>;
    returns: ReadonlyArray<{ code: string; label: string }>;
  }>;
}

/**
 * A stress test's starting position as decimal strings (ST-M01's Base Data Input; ICAAP-M01's
 * Capital Input with ST-M01's budget, R1-D-356).
 */
export type RegcalcStressBase = {
  readonly [K in keyof typeof REGCALC_ORACLES.st.base]: string;
};

/** The reverse stress test's inputs as decimal strings (ST-M01's Base Data Input and Scenarios). */
export type RegcalcReverseStressInput = {
  readonly [
    K in keyof typeof REGCALC_ORACLES.st.reverse.input
  ]: (typeof REGCALC_ORACLES.st.reverse.input)[K] extends readonly unknown[]
    ? readonly string[]
    : string;
};

const MONEY = 0.005;
const RATE = 1e-10;
/** CAP's capital figures are exact (owner decision 1, R1-D-420); 1e-9 tells 790.315 from 790.3125. */
const EXACT = 1e-9;
function near(got: string | null, want: string | null, tol: number, what: string) {
  if (want === null) return expect(got, what).toBeNull();
  expect(typeof got, `${what} is a decimal string`).toBe("string");
  expect(got, `${what} is a decimal string`).toMatch(/^-?[0-9]+(\.[0-9]+)?$/);
  expect(
    Math.abs(Number(got) - Number(want)),
    `${what}: got ${got}, the model has ${want}`,
  ).toBeLessThanOrEqual(tol);
}

/**
 * A loan against shares out of its LTV (60 against 100, the limit 50 per cent), and the cure's
 * clock on a working-day calendar (CF para 106(1), seven working days; PR-FBX-61). Synthetic dates
 * and holidays; each result counted by hand on the calendar of 2026.
 */
export const SHARE_CURE_CASES = Object.freeze([
  {
    name: "a holiday on the cure's first day: Thu 1 Oct, 2 Oct off, seen on Tue 13 Oct, still inside the cure",
    shortfallSince: "2026-10-01",
    positionOn: "2026-10-13",
    holidays: ["2026-10-02"],
    expected: { workingDaysSinceShortfall: 7, cureDueOn: "2026-10-13", status: "AMBER" },
  },
  {
    name: "the same loan with no holiday: the seventh weekday is Mon 12 Oct, so Tue 13 Oct is past the cure",
    shortfallSince: "2026-10-01",
    positionOn: "2026-10-13",
    holidays: [],
    expected: { workingDaysSinceShortfall: 8, cureDueOn: "2026-10-12", status: "RED" },
  },
  {
    name: "a holiday inside the window: Fri 16 Oct, 20 Oct off, the cure's last day Wed 28 Oct",
    shortfallSince: "2026-10-16",
    positionOn: "2026-10-28",
    holidays: ["2026-10-20"],
    expected: { workingDaysSinceShortfall: 7, cureDueOn: "2026-10-28", status: "AMBER" },
  },
  {
    name: "the day after that cure: Thu 29 Oct is past it",
    shortfallSince: "2026-10-16",
    positionOn: "2026-10-29",
    holidays: ["2026-10-20"],
    expected: { workingDaysSinceShortfall: 8, cureDueOn: "2026-10-28", status: "RED" },
  },
  {
    name: "two holidays together: Fri 30 Oct, 2 and 3 Nov off, the cure's last day Thu 12 Nov",
    shortfallSince: "2026-10-30",
    positionOn: "2026-11-12",
    holidays: ["2026-11-02", "2026-11-03"],
    expected: { workingDaysSinceShortfall: 7, cureDueOn: "2026-11-12", status: "AMBER" },
  },
] as const);

/** The RBC Annex illustration (RBI/DOR/2025-26/362 para 29(3)(i), (ii); figures only; R1-D-301 (7)). */
export const RBC_ANNEX_LOAN: RegcalcLoan = Object.freeze({
  principal: "20000",
  annualRate: "0.15",
  frequency: "monthly",
  instalments: 24,
  oneTimeCharges: Object.freeze([
    { kind: "processing_fee", amount: "240" },
    { kind: "other_third_party", amount: "160" },
  ]) as readonly RegcalcOneTimeCharge[],
});

/** `stdlStatement`'s input: DNBS04A's entered figures by line code, five buckets each. */
export interface StdlCaseInput {
  readonly lines: Readonly<Record<string, ReadonlyArray<string | null>>>;
}

/**
 * A synthetic DNBS04A (PR-FBX-81; R1-D-416): sub-items at two depths, a negative entry, blanks;
 * each total, mismatch and percentage worked by hand.
 */
export const STDL_CASE: {
  readonly input: StdlCaseInput;
  readonly expected: {
    readonly totalOutflows: readonly string[];
    readonly totalInflows: readonly string[];
    readonly mismatch: readonly string[];
    readonly cumulativeMismatch: readonly string[];
    readonly mismatchPercent: ReadonlyArray<string | null>;
  };
} = Object.freeze({
  input: {
    lines: {
      "A.1.i": ["100", "50", "50", "200", "300"],
      "A.1.iii": ["20", "", null, "10"],
      "A.4": ["30", "30", "40", "100", "100"],
      "A.5.a": ["0", "0", "10"],
      "B.1": ["60"],
      "B.3.x.1": ["5"],
      "B.3.xiii": ["10", "10", "10", "30", "40"],
      "B.6": ["40", "40", "60", "200", "350"],
      "B.7.xiii.b": ["0", "0", "0", "-20"],
    },
  },
  expected: {
    totalOutflows: ["150", "80", "100", "310", "400"],
    totalInflows: ["115", "50", "70", "210", "390"],
    mismatch: ["-35", "-30", "-30", "-100", "-10"],
    cumulativeMismatch: ["-35", "-65", "-95", "-195", "-205"],
    // C / A x 100: -35/150, -30/80, -30/100, -100/310, -10/400.
    mismatchPercent: ["-23.333333333333333333", "-37.5", "-30", "-32.258064516129032258", "-2.5"],
  },
});

/** `almModel`'s input for the mismatch limits: Setup, and Liquidity Input's flows as strings. */
export interface AlmMismatchCaseInput {
  readonly setup: Readonly<Record<string, string | ReadonlyArray<string | null>>>;
  readonly outflows: ReadonlyArray<ReadonlyArray<string>>;
  readonly inflows: ReadonlyArray<ReadonlyArray<string>>;
}

const ALM_MISMATCH_SETUP = {
  company: "Synthetic NBFC",
  statementOn: "2026-03-31",
  units: "₹ crore",
} as const;
/**
 * Mismatches -5, -10, -30, -40, 0, 0, 50: cumulative outflows 100, 150, 200, 300, 400, 500, 600,
 * cumulative mismatches -5, -15, -45, -85, -85, -85, -35 and -35 to the end.
 */
const ALM_MISMATCH_FLOWS = {
  outflows: [["100", "50", "50", "100", "100", "100", "100"]],
  inflows: [["95", "40", "20", "60", "100", "100", "150"]],
} as const;

/**
 * Owner #262 (b)'s two readings as cases (R1-D-417), synthetic and worked by hand: the first three
 * buckets against para 39's figures over the statement's own cumulative outflows, with nothing
 * from the product; the others against the Board's limits from its settings, a blank one not set.
 */
export const ALM_MISMATCH_CASES: ReadonlyArray<{
  readonly name: string;
  readonly input: AlmMismatchCaseInput;
  readonly expected: {
    readonly buckets: ReadonlyArray<{
      limit: string | null;
      source: string | null;
      result: string;
    }>;
    readonly breaches: number;
    readonly notSet: readonly string[];
  };
}> = Object.freeze([
  {
    name: "para 39's 10, 10 and 20 per cent over cumulative outflows the model works out; para 40's limits not set",
    input: { setup: ALM_MISMATCH_SETUP, ...ALM_MISMATCH_FLOWS },
    expected: {
      buckets: [
        { limit: "0.1", source: "PARA_39", result: "GREEN" }, // -5 / 100
        { limit: "0.1", source: "PARA_39", result: "GREEN" }, // -15 / 150, at the limit
        { limit: "0.2", source: "PARA_39", result: "RED" }, // -45 / 200
        ...Array.from({ length: 4 }, () => ({ limit: null, source: null, result: "NOT_SET" })),
        ...Array.from({ length: 3 }, () => ({ limit: null, source: null, result: "NO_LIMIT" })),
      ],
      breaches: 1,
      notSet: [3, 4, 5, 6].map((i) => `setup.boardMismatchLimits[${i}]`),
    },
  },
  {
    name: "the Board's para 40 limits for the other buckets from the product's settings",
    input: {
      setup: {
        ...ALM_MISMATCH_SETUP,
        boardMismatchLimits: [null, null, null, "0.3", "0.2", "0.2", "0.1", "0.05"],
      },
      ...ALM_MISMATCH_FLOWS,
    },
    expected: {
      buckets: [
        { limit: "0.1", source: "PARA_39", result: "GREEN" },
        { limit: "0.1", source: "PARA_39", result: "GREEN" },
        { limit: "0.2", source: "PARA_39", result: "RED" },
        { limit: "0.3", source: "BOARD", result: "GREEN" }, // -85 / 300
        { limit: "0.2", source: "BOARD", result: "RED" }, // -85 / 400
        { limit: "0.2", source: "BOARD", result: "GREEN" }, // -85 / 500, at the limit
        { limit: "0.1", source: "BOARD", result: "GREEN" }, // -35 / 600
        { limit: "0.05", source: "BOARD", result: "RED" }, // -35 / 600
        ...Array.from({ length: 2 }, () => ({ limit: null, source: null, result: "NO_LIMIT" })),
      ],
      breaches: 3,
      notSet: [],
    },
  },
]);

/** SEC-ERBA's input for one exposure (CAP 29 to 51): decimal strings; `rating` null when unrated. */
export interface ErbaCaseInput {
  readonly exposure: string;
  readonly rating: { readonly term: "LONG" | "SHORT"; readonly grade: string } | null;
  readonly senior: boolean;
  readonly attachment: string;
  readonly detachment: string;
  readonly maturityYears: string;
  readonly stc?: boolean;
}

/** CAP 18's input: `capitalRiskWeights`' shape, decimal strings throughout. */
export interface CapitalCaseInput {
  readonly asOf: string;
  readonly crarMinPct?: string;
  readonly lines: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

const tranche = (
  name: string,
  input: ErbaCaseInput,
  riskWeightPct: string | null,
  rwa: string | null,
) => ({ name, input, riskWeightPct, rwa });
const LONG = (grade: string) => ({ term: "LONG" as const, grade });

/**
 * CAP's capital cases (PR-FBX-87; R1-D-420), worked by hand from the filed text: para 48's
 * illustration (the rows sum to 790.3125; the printed 790.315 is the text's own sum with Note C
 * printed at 255.94, owner decision 2), the floors of paras 47 and 51 (with para 47's senior floor
 * for STC, owner decision 3 `[OWNER-DECIDED 30 Dec 2026, on research]`), a CAP 18 book with a line of each kind, and the scheme
 * examples of 18(2)(iv)(e) with ECLGS 5.0 (the product supplies the claim, owner decision 4).
 * Figures are exact and compared to 1e-9.
 */
export const CAPITAL_CASES = Object.freeze({
  erba: [
    {
      name: "para 48's illustration (pool 2,000, M 3 years, non-STC)",
      tranches: [
        tranche(
          "Note A (AA+, senior, A 0.25, D 1)",
          {
            exposure: "1500",
            rating: LONG("AA+"),
            senior: true,
            attachment: "0.25",
            detachment: "1",
            maturityYears: "3",
          },
          "22.5",
          "337.5",
        ),
        tranche(
          "Note B (AA−, A 0.125, D 0.25)",
          {
            exposure: "250",
            rating: LONG("AA-"),
            senior: false,
            attachment: "0.125",
            detachment: "0.25",
            maturityYears: "3",
          },
          "78.75",
          "196.875",
        ),
        tranche(
          "Note C (BB+, A 0.1, D 0.125)",
          {
            exposure: "50",
            rating: LONG("BB+"),
            senior: false,
            attachment: "0.1",
            detachment: "0.125",
            maturityYears: "3",
          },
          "511.875",
          "255.9375",
        ),
      ],
      total: "790.3125",
      printedTotal: "790.315",
    },
    {
      name: "the floors of paras 47 and 51",
      tranches: [
        // AA+ non-senior at one year, T 0.9: 15 % × 0.5 = 7.5 %, raised to the senior 15 % (47).
        tranche(
          "a thick AA+ non-senior tranche (47)",
          {
            exposure: "100",
            rating: LONG("AA+"),
            senior: false,
            attachment: "0",
            detachment: "0.9",
            maturityYears: "1",
          },
          "15",
          "15",
        ),
        // STC A+ non-senior at one year, T 0.9: 35 % × 0.5 = 17.5 %, raised to the STC senior 20 %.
        tranche(
          "a thick STC A+ non-senior tranche (47 applied to STC)",
          {
            exposure: "100",
            rating: LONG("A+"),
            senior: false,
            attachment: "0",
            detachment: "0.9",
            maturityYears: "1",
            stc: true,
          },
          "20",
          "20",
        ),
        // STC short-term A1+ non-senior: 10 %, floored at 15 % (51).
        tranche(
          "an STC A1+ non-senior exposure (51)",
          {
            exposure: "100",
            rating: { term: "SHORT", grade: "A1+" },
            senior: false,
            attachment: "0.1",
            detachment: "0.2",
            maturityYears: "1",
            stc: true,
          },
          "15",
          "15",
        ),
        tranche(
          "an unrated exposure (29)",
          {
            exposure: "80",
            rating: null,
            senior: true,
            attachment: "0",
            detachment: "1",
            maturityYears: "2",
          },
          null,
          null,
        ),
      ],
      total: undefined,
      printedTotal: undefined,
    },
  ],
  capital: [
    {
      name: "a book with a line of each kind (18(1), 18(2)(i) to (iii), the 2(e) proviso, 18(3) to (5), 18(8) gross and netted)",
      input: {
        asOf: "2026-09-30",
        lines: [
          {
            kind: "ON_BALANCE",
            id: "A",
            row: "3(e)",
            amount: "1000",
            provisions: "50",
            setOff: "100",
          },
          { kind: "ON_BALANCE", id: "B", row: "3(e)(i)", amount: "400" },
          {
            kind: "ON_BALANCE",
            id: "C",
            row: "2(e)(i)",
            amount: "200",
            extant: { weightPct: "50", nextReviewOn: "2026-12-31" },
          },
          { kind: "ON_BALANCE", id: "D", row: "6(d)", amount: "100" },
          {
            kind: "OFF_BALANCE",
            id: "E",
            instrument: "1",
            amount: "300",
            cashMargin: "50",
            counterparty: "OTHER",
          },
          {
            kind: "OFF_BALANCE",
            id: "F",
            instrument: "9(ii)",
            amount: "200",
            counterparty: "BANK",
          },
          {
            kind: "MARKET",
            id: "G",
            counterparty: "BANK",
            contracts: [
              { type: "INTEREST_RATE", notional: "1000", markToMarket: "10", residualYears: "3" },
              { type: "FX_GOLD", notional: "500", markToMarket: "-5", residualYears: "0.5" },
            ],
          },
          {
            kind: "MARKET",
            id: "H",
            counterparty: "OTHER",
            netting: true,
            contracts: [
              { type: "INTEREST_RATE", notional: "1000", markToMarket: "30", residualYears: "3" },
              { type: "INTEREST_RATE", notional: "1000", markToMarket: "-20", residualYears: "7" },
            ],
          },
        ],
      },
      expected: {
        lines: [
          { id: "A", exposure: "850", rwa: "850", deduction: "0" },
          { id: "B", exposure: "400", rwa: "500", deduction: "0" },
          { id: "C", exposure: "200", rwa: "100", deduction: "0" },
          { id: "D", exposure: "100", rwa: "20", deduction: "0" },
          { id: "E", exposure: "250", rwa: "250", deduction: "0" },
          { id: "F", exposure: "100", rwa: "20", deduction: "0" },
          { id: "G", exposure: "30", rwa: "6", deduction: "0" }, // 10 + (10 + 10), at 20 %
          { id: "H", exposure: "34", rwa: "34", deduction: "0" }, // 10 + 0.4 × 40 + 0.6 × (10 ÷ 30) × 40
        ],
        rwa: { onBalance: "1470", offBalance: "270", market: "40", total: "1780" },
        deductions: "0",
      },
    },
    {
      name: "credit-guarantee cover, CAP 18(2)(iv)(e)'s schemes and ECLGS 5.0 (the product supplies the claim)",
      input: {
        asOf: "2026-09-30",
        crarMinPct: "15",
        lines: [
          // CGFSF: first loss 10 % deducted, 60 % at 0 %, 30 % at 100 %; 145 against 150, not capped.
          {
            kind: "ON_BALANCE",
            id: "CGFSF",
            row: "3(e)",
            amount: "1000",
            guarantee: { maxPermissibleClaim: "600", firstLoss: "100" },
          },
          // CGFMU: first loss 3; claim (15 % × 10,000 − 1,000) × 100 ÷ 10,000 = 5; 3 + 92 × 15 % = 16.8
          // above 15, so taken as unguaranteed (18(2)(iv)(c)'s cap).
          {
            kind: "ON_BALANCE",
            id: "CGFMU",
            row: "3(e)",
            amount: "100",
            guarantee: { maxPermissibleClaim: "5", firstLoss: "3" },
          },
          // ECLGS 5.0: 75 % of the guaranteed portion at 0 %.
          {
            kind: "ON_BALANCE",
            id: "ECLGS",
            row: "3(e)",
            amount: "1000",
            guarantee: { maxPermissibleClaim: "750" },
          },
          // CGTMSE, up to ₹5 lakh: 85 % of the amount in default.
          {
            kind: "ON_BALANCE",
            id: "CGTMSE",
            row: "3(e)",
            amount: "400000",
            guarantee: { maxPermissibleClaim: "340000" },
          },
        ],
      },
      expected: {
        lines: [
          { id: "CGFSF", exposure: "1000", rwa: "300", deduction: "100" },
          { id: "CGFMU", exposure: "100", rwa: "100", deduction: "0" },
          { id: "ECLGS", exposure: "1000", rwa: "250", deduction: "0" },
          { id: "CGTMSE", exposure: "400000", rwa: "60000", deduction: "0" },
        ],
        rwa: { onBalance: "60650", offBalance: "0", market: "0", total: "60650" },
        deductions: "100",
      },
    },
  ],
});

/** `exposureMonitorDirections`' input: EXP-M01's Setup, Borrower and Portfolio Input as strings. */
export interface ExposureDirectionsCaseInput {
  readonly setup: Readonly<Record<string, string | boolean>>;
  readonly borrowers: ReadonlyArray<Readonly<Record<string, string | boolean>>>;
  readonly portfolio?: {
    readonly groups?: ReadonlyArray<Readonly<Record<string, string | boolean>>>;
    readonly sectors?: ReadonlyArray<Readonly<Record<string, string>>>;
  };
}

const EXP_SETUP = {
  company: "Synthetic NBFC",
  positionOn: "2026-03-31",
  units: "₹ crore",
  tier1: "100",
  ownedFund: "100",
  netWorth: "110",
  book: "1000",
} as const;
const EXP_BOARD = {
  trigger: "1",
  top20Limit: "0.3",
  unsecuredLimit: "0.5",
  capitalMarketLimit: "0.4",
  commercialRealEstateLimit: "0.1",
  groupCompaniesLimit: "0.1",
} as const;
const EXP_PAIR = [
  { name: "A", group: "North", sector: "Trade", funded: "24" },
  { name: "B", group: "north", sector: "Trade", funded: "20" },
] as const;
const EXP_BOOK = Array.from({ length: 1000 }, (_, i) => ({
  name: `B${i}`,
  group: `G${i % 120}`,
  sector: "Trade",
  funded: "1",
}));

/**
 * PR-FBX-85's five readings as cases (R1-D-411), synthetic: each input with the result the
 * Directions give (amounts in ₹ crore against Tier 1 of 100 unless stated).
 */
export const EXPOSURE_DIRECTIONS_CASES: ReadonlyArray<{
  readonly name: string;
  readonly input: ExposureDirectionsCaseInput;
  readonly expected: {
    readonly borrowers?: ReadonlyArray<{
      name: string;
      limit: string | null;
      result: string | null;
    }>;
    readonly groups: ReadonlyArray<{
      name: string;
      borrowers: number;
      total: string;
      limit: string | null;
      result: string | null;
    }>;
    readonly notSet: readonly string[];
  };
}> = Object.freeze([
  {
    name: "R1: a Base Layer with no Board limits gives NOT_SET, never a default (CON 6, 8)",
    input: {
      setup: { ...EXP_SETUP, layer: "Base Layer" },
      borrowers: EXP_PAIR,
      portfolio: { groups: [{ name: "North" }] },
    },
    expected: {
      borrowers: [
        { name: "A", limit: null, result: "NOT_SET" },
        { name: "B", limit: null, result: "NOT_SET" },
      ],
      groups: [{ name: "North", borrowers: 2, total: "44", limit: null, result: "NOT_SET" }],
      notSet: [
        "setup.singlePartyLimit",
        "setup.groupLimit",
        "setup.trigger",
        "setup.top20Limit",
        "setup.unsecuredLimit",
        "setup.capitalMarketLimit",
        "setup.commercialRealEstateLimit",
        "setup.groupCompaniesLimit",
      ],
    },
  },
  {
    name: "R2: a Base Layer Board's own 30 % single and 45 % group limits (CON 6, 8)",
    input: {
      setup: {
        ...EXP_SETUP,
        ...EXP_BOARD,
        layer: "Base Layer",
        singlePartyLimit: "0.3",
        groupLimit: "0.45",
      },
      borrowers: EXP_PAIR,
      portfolio: { groups: [{ name: "North" }] },
    },
    expected: {
      borrowers: [
        { name: "A", limit: "0.3", result: "GREEN" },
        { name: "B", limit: "0.3", result: "GREEN" },
      ],
      groups: [{ name: "North", borrowers: 2, total: "44", limit: "0.45", result: "GREEN" }],
      notSet: [],
    },
  },
  {
    name: "R3: the infrastructure room only on the infrastructure part, none for an IFC (CON 13, 14)",
    input: {
      setup: { ...EXP_SETUP, ...EXP_BOARD, layer: "Middle Layer" },
      borrowers: [
        {
          name: "Mixed",
          sector: "Trade",
          funded: "28",
          infrastructure: true,
          infrastructureAmount: "2",
        },
        { name: "Whole", group: "Infra", sector: "Trade", funded: "28", infrastructure: true },
      ],
      portfolio: { groups: [{ name: "Infra", infrastructure: true }] },
    },
    expected: {
      borrowers: [
        { name: "Mixed", limit: "0.27", result: "RED" },
        { name: "Whole", limit: "0.3", result: "GREEN" },
      ],
      groups: [{ name: "Infra", borrowers: 1, total: "28", limit: "0.5", result: "GREEN" }],
      notSet: [],
    },
  },
  {
    name: "R4: the Upper Layer's 20 % single and 25 % group limits (CON 33, 35, 39)",
    input: {
      setup: { ...EXP_SETUP, ...EXP_BOARD, layer: "Upper Layer" },
      borrowers: [
        { name: "A", group: "G", sector: "Trade", funded: "13" },
        { name: "B", group: "G", sector: "Trade", funded: "13" },
      ],
      portfolio: { groups: [{ name: "G" }] },
    },
    expected: {
      borrowers: [
        { name: "A", limit: "0.2", result: "GREEN" },
        { name: "B", limit: "0.2", result: "GREEN" },
      ],
      groups: [{ name: "G", borrowers: 2, total: "26", limit: "0.25", result: "RED" }],
      notSet: [],
    },
  },
  {
    name: "R5: a whole book of 1,000 borrowers in 120 groups in one call",
    input: {
      setup: { ...EXP_SETUP, ...EXP_BOARD, layer: "Middle Layer", tier1: "1000" },
      borrowers: EXP_BOOK,
      portfolio: { groups: Array.from({ length: 120 }, (_, i) => ({ name: `G${i}` })) },
    },
    expected: {
      groups: Array.from({ length: 120 }, (_, i) => ({
        name: `G${i}`,
        borrowers: i < 40 ? 9 : 8,
        total: i < 40 ? "9" : "8",
        limit: "0.4",
        result: "GREEN",
      })),
      notSet: [],
    },
  },
]);

/** The cases for the methods `calc` has (all five oracles for a full calculator). */
export function regcalcContractCases(
  calc: RegcalcCalculator,
): Array<ContractCase<RegcalcCalculator>> {
  const O = REGCALC_ORACLES;
  const cases: Array<ContractCase<RegcalcCalculator>> = [];
  if (calc.kfsFigures)
    cases.push({
      name: "KFS-M01: the instalment, interest, net amount, periodic rate, APR and effective rate of the worked example",
      async run(c) {
        const f = await c.kfsFigures!(O.kfs.loan);
        const w = O.kfs.expected;
        near(f.instalment, w.instalment, MONEY, "instalment (APR!B5)");
        near(f.totalInterest, w.totalInterest, MONEY, "total interest (APR!B7)");
        near(f.netAmount, w.netAmount, MONEY, "net amount (APR!B10)");
        near(f.periodicRate, w.periodicRate, RATE, "periodic rate (APR!B12)");
        near(f.apr, w.apr, RATE, "APR (APR!B13)");
        near(f.effectiveAnnualRate, w.effectiveAnnualRate, RATE, "effective rate (APR!B14)");
      },
    });
  if (calc.kfsDisclosed)
    cases.push({
      name: "RBC Annex (para 29(3)): 17.07 per cent on the unrounded instalment, 17.08 on what is paid (₹970 × 23, ₹965), the higher disclosed",
      async run(c) {
        const r = await c.kfsDisclosed!(RBC_ANNEX_LOAN);
        expect(r.aprUnroundedPercent).toBe("17.07");
        expect(r.aprPaidPercent).toBe("17.08");
        expect(r.aprDisclosedPercent).toBe("17.08");
        expect(r.instalments.map(String)).toEqual([...Array<string>(23).fill("970"), "965"]);
      },
    });
  if (calc.dlgMonitor)
    cases.push({
      name: `LEND-M01: cover, cap and invocation of each of the ${O.dlg.guarantees.length} guaranteed portfolios`,
      async run(c) {
        for (const g of O.dlg.guarantees) {
          const r = await c.dlgMonitor!(g.portfolio, O.dlg.limits);
          const w = g.expected;
          const p = g.portfolio.portfolio;
          near(r.totalCover, w.totalCover, MONEY, `${p} total cover`);
          near(r.coverShare, w.coverShare, RATE, `${p} cover share`);
          near(r.maxCover, w.maxCover, MONEY, `${p} maximum cover`);
          expect(r.capStatus, `${p} cap status`).toBe(w.capStatus);
          near(r.excess, w.excess, MONEY, `${p} excess`);
          expect(r.invocationStatus, `${p} invocation`).toBe(w.invocationStatus);
        }
      },
    });
  if (calc.ewsScores)
    cases.push({
      name: `EWS-M01: the score and alert of each of the ${O.ews.accounts.length} accounts`,
      async run(c) {
        const r = await c.ewsScores!(O.ews.accounts, O.ews.pack, O.ews.reportingOn);
        expect(r.map((x) => x.accountId)).toEqual(O.ews.expected.map((x) => x.accountId));
        r.forEach((x, i) => {
          const w = O.ews.expected[i]!;
          near(x.score, w.score, RATE, `${w.accountId} score`);
          expect(x.alert, `${w.accountId} alert`).toBe(w.alert);
        });
      },
    });
  if (calc.shareCure)
    for (const x of SHARE_CURE_CASES)
      cases.push({
        name: `CF para 106(1) cure on a working-day calendar: ${x.name}`,
        async run(c) {
          const r = await c.shareCure!({
            shortfallSince: x.shortfallSince,
            positionOn: x.positionOn,
            holidays: x.holidays,
          });
          expect(r).toEqual(x.expected);
        },
      });
  if (calc.securitisationPool)
    cases.push({
      name: `SEC-M01: eligibility, holding period and retention of each of the worked example's ${O.sec.loans.length} loans, and the pool's minimum retention requirement`,
      async run(c) {
        const r = await c.securitisationPool!({
          setup: O.sec.setup,
          loans: O.sec.loans,
          retained: O.sec.retained,
        });
        const w = O.sec.expected;
        expect(r.loans.map((x) => x.loanId)).toEqual(w.loans.map((x) => x.loanId));
        r.loans.forEach((x, i) => {
          const e = w.loans[i]!;
          expect(x.eligibility, `${e.loanId} eligibility`).toBe(e.eligibility);
          expect(x.holdingEnds, `${e.loanId} holding period ends`).toBe(e.holdingEnds);
          expect(x.holdingStatus, `${e.loanId} holding period`).toBe(e.holdingStatus);
          near(x.retentionRate, e.retentionRate, RATE, `${e.loanId} retention rate`);
          near(x.retentionRequired, e.retentionRequired, MONEY, `${e.loanId} retention required`);
        });
        near(r.requirement, w.requirement, MONEY, "minimum retention requirement (Retention!B8)");
        near(r.counted, w.counted, MONEY, "retention counted (Retention!B18)");
        expect([r.amountTest, r.formTest, r.ready]).toEqual([w.amountTest, w.formTest, w.ready]);
      },
    });
  if (calc.ratios)
    cases.push({
      name: `RATIO-M01: each of the worked example's ${O.ratio.expected.ratios.length} ratios, its result against its limit and trigger, the overall position and the PCA threshold`,
      async run(c) {
        const r = await c.ratios!(O.ratio.input);
        const w = O.ratio.expected;
        expect(r.ratios.map((x) => x.id)).toEqual(w.ratios.map((x) => x.id));
        r.ratios.forEach((x, i) => {
          const e = w.ratios[i]!;
          near(x.current, e.current, RATE, `${e.id} current`);
          expect(x.result, `${e.id} result`).toBe(e.result);
        });
        expect([r.overall, r.pcaHighest]).toEqual([w.overall, w.pcaHighest]);
      },
    });
  if (calc.exposureMonitor)
    cases.push({
      name: `EXP-M01: the worked example's ${O.exp.expected.borrowers.length} borrowers, ${O.exp.expected.groups.length} groups, sectors, states, the twenty largest and the concentration indices`,
      async run(c) {
        const r = await c.exposureMonitor!(O.exp.input);
        const w = O.exp.expected;
        expect(r.borrowers.map((b) => b.name)).toEqual(w.borrowers.map((b) => b.name));
        r.borrowers.forEach((b, i) => {
          const e = w.borrowers[i]!;
          near(b.total, e.total, MONEY, `${e.name} total exposure (Borrower Limits!C)`);
          near(b.shareOfTier1, e.shareOfTier1, RATE, `${e.name} share of Tier 1`);
          expect([b.result, b.ipoResult, b.rank], `${e.name} result, IPO result, rank`).toEqual([
            e.result,
            e.ipoResult,
            e.rank,
          ]);
        });
        for (const k of ["groups", "sectors", "states"] as const) {
          expect(
            r[k].map((x) => x.name),
            k,
          ).toEqual(w[k].map((x) => x.name));
          r[k].forEach((x, i) => {
            near(x.total, w[k][i]!.total, MONEY, `${x.name} total`);
            expect(x.result, `${x.name} result`).toBe(w[k][i]!.result);
          });
        }
        near(r.top20Share, w.top20Share, RATE, "twenty largest, share of the book");
        expect(r.top20Result).toBe(w.top20Result);
        for (const k of ["borrower", "sector", "state"] as const)
          near(r.concentration[k], w.concentration[k], RATE, `${k} concentration index`);
        r.sensitive.forEach((x, i) => {
          near(x.ratio, w.sensitive[i]!.ratio, RATE, `sensitive sector ${i + 1} ratio`);
          expect(x.result, `sensitive sector ${i + 1} result`).toBe(w.sensitive[i]!.result);
        });
        expect(r.openChecks).toBe(w.openChecks);
      },
    });
  if (calc.exposureMonitorDirections)
    for (const k of EXPOSURE_DIRECTIONS_CASES)
      cases.push({
        name: `EXP-M01 under the Concentration Directions, ${k.name}`,
        async run(c) {
          const r = await c.exposureMonitorDirections!(k.input);
          const w = k.expected;
          const limit = (got: string | null, want: string | null, what: string) =>
            want === null
              ? expect(got, `${what}: not set`).toBeNull()
              : near(got, want, RATE, `${what} limit`);
          if (w.borrowers) {
            expect(r.borrowers.map((b) => b.name)).toEqual(w.borrowers.map((b) => b.name));
            r.borrowers.forEach((b, i) => {
              limit(b.limit, w.borrowers![i]!.limit, b.name);
              expect(b.result, `${b.name} result`).toBe(w.borrowers![i]!.result);
            });
          } else expect(r.borrowers).toHaveLength(k.input.borrowers.length);
          expect(r.groups.map((g) => [g.name, g.borrowers])).toEqual(
            w.groups.map((g) => [g.name, g.borrowers]),
          );
          r.groups.forEach((g, i) => {
            near(g.total, w.groups[i]!.total, MONEY, `${g.name} total`);
            limit(g.limit, w.groups[i]!.limit, g.name);
            expect(g.result, `${g.name} result`).toBe(w.groups[i]!.result);
          });
          expect([...r.notSet]).toEqual(w.notSet);
        },
      });
  if (calc.stdlStatement)
    cases.push({
      name: "DNBS04A: the short-term dynamic liquidity statement's totals, mismatches and percentages",
      async run(c) {
        const r = await c.stdlStatement!(STDL_CASE.input);
        const w = STDL_CASE.expected;
        for (const k of [
          "totalOutflows",
          "totalInflows",
          "mismatch",
          "cumulativeMismatch",
        ] as const)
          w[k].forEach((v, i) => near(r[k][i] ?? null, v, MONEY, `${k}, bucket ${i + 1}`));
        w.mismatchPercent.forEach((v, i) =>
          near(r.mismatchPercent[i] ?? null, v, 1e-8, `E, bucket ${i + 1}`),
        );
      },
    });
  if (calc.almMismatchLimits)
    for (const k of ALM_MISMATCH_CASES)
      cases.push({
        name: `ALM paras 39 and 40's mismatch limits, ${k.name}`,
        async run(c) {
          const r = await c.almMismatchLimits!(k.input);
          const w = k.expected;
          expect(r.buckets).toHaveLength(w.buckets.length);
          r.buckets.forEach((b, i) => {
            const e = w.buckets[i]!;
            if (e.limit === null) expect(b.limit, `bucket ${i + 1}: no limit`).toBeNull();
            else near(b.limit, e.limit, RATE, `bucket ${i + 1} limit`);
            expect([b.source, b.result], `bucket ${i + 1} source and result`).toEqual([
              e.source,
              e.result,
            ]);
          });
          expect(r.breaches, "breaches").toBe(w.breaches);
          expect([...r.notSet]).toEqual(w.notSet);
        },
      });
  if (calc.secErba)
    for (const k of CAPITAL_CASES.erba)
      cases.push({
        name: `CAP SEC-ERBA, ${k.name}`,
        async run(c) {
          const got: Array<string | null> = [];
          for (const t of k.tranches) {
            const r = await c.secErba!(t.input);
            near(r.riskWeightPct, t.riskWeightPct, EXACT, `${t.name} risk weight`);
            near(r.rwa, t.rwa, EXACT, `${t.name} RWA`);
            got.push(r.rwa);
          }
          if (k.total !== undefined) {
            const total = got.reduce((a, x) => a + Number(x ?? 0), 0);
            expect(
              Math.abs(total - Number(k.total)),
              `the total RWA: got ${total}, CAP's rows sum to ${k.total} (the printed ${k.printedTotal} is Note C at 255.94)`,
            ).toBeLessThanOrEqual(EXACT);
          }
        },
      });
  if (calc.capitalRiskWeights)
    for (const k of CAPITAL_CASES.capital)
      cases.push({
        name: `CAP 18, ${k.name}`,
        async run(c) {
          const r = await c.capitalRiskWeights!(k.input);
          const w = k.expected;
          expect(r.lines.map((l) => l.id)).toEqual(w.lines.map((l) => l.id));
          r.lines.forEach((l, i) => {
            const e = w.lines[i]!;
            near(l.exposure, e.exposure, EXACT, `${e.id} exposure`);
            near(l.rwa, e.rwa, EXACT, `${e.id} RWA`);
            near(l.deduction, e.deduction, EXACT, `${e.id} deduction`);
          });
          for (const f of ["onBalance", "offBalance", "market", "total"] as const)
            near(r.rwa[f], w.rwa[f], EXACT, `RWA ${f}`);
          near(r.deductions, w.deductions, EXACT, "deductions");
        },
      });
  if (calc.almModel)
    cases.push({
      name: "ALM-M01: the worked example's cumulative mismatches and results, the rate shock's effects, the coverage and funding ratios",
      async run(c) {
        const r = await c.almModel!(O.alm.input);
        const w = O.alm.expected;
        r.structural.forEach((b, i) => {
          near(b.cumulativeShare, w.structural[i]!.cumulativeShare, RATE, `bucket ${i + 1} share`);
          expect(b.result, `bucket ${i + 1} result`).toBe(w.structural[i]!.result);
        });
        near(r.fundingNeeded, w.fundingNeeded, MONEY, "funding needed");
        for (const k of [
          "earningsAtRiskShare",
          "eveFallShare",
          "lcr",
          "top10Share",
          "shortTermShare",
          "liquidAssetsShare",
        ] as const)
          near(r[k], w[k], RATE, k);
        expect([
          r.earningsResult,
          r.eveResult,
          r.lcrResult,
          r.top10Result,
          r.shortTermResult,
          r.liquidAssetsResult,
          r.openChecks,
        ]).toEqual([
          w.earningsResult,
          w.eveResult,
          w.lcrResult,
          w.top10Result,
          w.shortTermResult,
          w.liquidAssetsResult,
          w.openChecks,
        ]);
      },
    });
  if (calc.capitalAfterStress)
    cases.push({
      name: "ST-M01: capital after stress in the worked example's Baseline, Adverse and Severe scenarios",
      async run(c) {
        for (const [k, sc] of Object.entries(O.st.scenarios)) {
          const r = await c.capitalAfterStress!(O.st.base, sc.losses, O.st.setup);
          const w = sc.expected;
          for (const f of ["tier1", "rwa", "shortfall"] as const)
            near(r[f], w[f], MONEY, `${k} ${f}`);
          for (const f of ["crar", "tier1Ratio", "leverage"] as const)
            near(r[f], w[f], RATE, `${k} ${f}`);
          expect([r.crarResult, r.tier1Result], `${k} results`).toEqual([
            w.crarResult,
            w.tier1Result,
          ]);
        }
      },
    });
  if (calc.reverseStress)
    cases.push({
      name: "ST-M01: the reverse stress test, the loss that breaks the minimum CRAR and its restatements",
      async run(c) {
        const r = await c.reverseStress!(O.st.base, O.st.setup, O.st.reverse.input);
        const w = O.st.reverse.expected;
        for (const f of [
          "lossToMinimumCrar",
          "lossToMinimumTier1",
          "bindingLoss",
          "lossAfterProfit",
        ] as const)
          near(r[f], w[f], MONEY, f);
        near(r.slippage, w.slippage, RATE, "slippage");
        expect(String(r.largestBorrowers)).toBe(w.largestBorrowers);
      },
    });
  // ICAAP-M01 (owner answer #235; R1-D-356): the figures it reads from ST-M01 for the same
  // fictitious NBFC, with ICAAP's own capital position. FinbyxCl's Phase 14d and LawDocsComply's
  // ICAAP model agree on these; Pillar 2 aggregation and the capital plan are not cases.
  const I = O.icaap;
  const planningKey = (I.planning as string) === "Adverse" ? "adverse" : "severe";
  if (calc.capitalAfterStress)
    cases.push({
      name: "ICAAP-M01: the post-stress CRAR of each scenario, and the planning scenario's Tier 1 ratio and shortfall, as ICAAP reads them from ST-M01",
      async run(c) {
        for (const [k, sc] of Object.entries(O.st.scenarios)) {
          const losses = k === planningKey ? I.handover.losses : sc.losses;
          const r = await c.capitalAfterStress!(I.base, losses, O.st.setup);
          near(r.crar, I.handover.crar[k as keyof typeof I.handover.crar], RATE, `${k} crar`);
          if (k === planningKey) {
            near(r.tier1Ratio, I.handover.tier1Ratio, RATE, "planning tier1Ratio");
            near(r.shortfall, I.handover.shortfall, MONEY, "planning shortfall");
          }
        }
      },
    });
  if (calc.reverseStress)
    cases.push({
      name: "ICAAP-M01: the reverse stress loss that breaks the minimum, as ICAAP reads it from ST-M01",
      async run(c) {
        const r = await c.reverseStress!(I.base, O.st.setup, {
          ...O.st.reverse.input,
          severeLoss: I.handover.totalLoss,
        });
        near(r.lossAfterProfit, I.handover.reverseLoss, MONEY, "reverse stress loss");
      },
    });
  if (calc.capitalAfterStressTotals)
    cases.push({
      name: "ICAAP-M01: Capital Adequacy's CRAR and Tier 1 ratio, and the planning scenario's total loss and stress capital buffer",
      async run(c) {
        const r = await c.capitalAfterStressTotals!(I.base, I.handover.losses, O.st.setup);
        near(r.preStressCrar, I.capitalAdequacy.crar, RATE, "Capital Adequacy CRAR");
        near(r.preStressCrar, I.handover.preStressCrar, RATE, "pre-stress CRAR");
        near(r.preStressTier1, I.capitalAdequacy.tier1Ratio, RATE, "Capital Adequacy Tier 1 ratio");
        near(r.totalLoss, I.handover.totalLoss, MONEY, "total stress loss");
        const fall = Math.max(0, -Number(r.tier1Change));
        expect(
          Math.abs(fall - Number(I.handover.stressCapitalBuffer)),
          `stress capital buffer: got ${fall}, the model has ${I.handover.stressCapitalBuffer}`,
        ).toBeLessThanOrEqual(MONEY);
      },
    });
  if (calc.ratioBreaches)
    cases.push({
      name: "RATIO-M01: a blank trigger on the breach list is null and NOT_SET, never 0 (the workbook's 0 is a model difference)",
      async run(c) {
        const got = await c.ratioBreaches!(RATIO_BLANK_TRIGGER_CASE.input);
        expect(got.map((b) => ({ ...b }))).toEqual(RATIO_BLANK_TRIGGER_CASE.expected);
      },
    });
  if (calc.applicability)
    cases.push({
      name: `APP-M01: what applies to the worked example's NBFC, each of ${O.app.expected.policies.length} policies, committees and returns`,
      async run(c) {
        const r = await c.applicability!(O.app.profile, O.app.lines);
        expect(r.policies).toEqual(O.app.expected.policies);
        expect(r.committees).toEqual(O.app.expected.committees);
        expect(r.returns).toEqual(O.app.expected.returns);
      },
    });
  return cases;
}

/** Registers each case as a vitest test under one suite (for a calculator, not a port). */
export function defineRegcalcSuite(
  name: string,
  factory: () => Awaitable<RegcalcCalculator>,
  cases: ReadonlyArray<ContractCase<RegcalcCalculator>>,
): void {
  describe(`regcalc contract: ${name}`, () => {
    it("covers at least one oracle", () => expect(cases.length).toBeGreaterThan(0));
    for (const c of cases) it(c.name, async () => c.run(await factory()));
  });
}

export { REGCALC_ORACLES };
