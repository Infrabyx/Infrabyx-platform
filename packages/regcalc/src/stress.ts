// `stress`: ST-M01's capital after stress and its reverse stress test (PR-FBX-63). The post-stress
// Tier 1, Tier 2 (capped at Tier 1), risk-weighted assets, CRAR, Tier 1 ratio, leverage and the
// capital shortfall for a scenario's losses (Combined Result, rows 20 and 23 to 41); the loss that
// brings CRAR or Tier 1 to its minimum and its restatements (Reverse Stress); and the loss that
// takes the post-stress CRAR or Tier 1 ratio to any floor, by bisection on the same mechanics.
// Capital Adequacy Directions: CRAR 15 per cent and Tier 1 10 per cent for NBFC-ML and NBFC-BL.
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

/** ST-M01's thirteen risks, in the order of Setup and Combined Result. */
export const STRESS_RISKS = [
  "Credit risk",
  "Credit concentration risk",
  "Interest rate risk (earnings)",
  "Market risk (investments and FX)",
  "Liquidity and funding cost risk",
  "Operational risk",
  "Cyber and IT risk",
  "Compliance and legal risk",
  "Reputation risk",
  "Strategic and business risk",
  "Climate and ESG risk",
  "Model risk",
  "Group and contagion risk",
] as const;
/** The risks whose loss is an additional loan provision (credit, concentration, climate, model). */
const PROVISION_RISKS = [0, 1, 10, 11];

export interface StressBase {
  tier1: DecimalInput;
  tier2: DecimalInput;
  rwa: DecimalInput;
  outsideLiabilities: DecimalInput;
  ownedFund: DecimalInput;
  /** Pre-provision operating profit and the budgeted credit cost, next 12 months. */
  operatingProfit: DecimalInput;
  creditCost: DecimalInput;
}

export interface StressSetup {
  /** At least the Directions' 15 % and 10 %; a lower minimum is refused. */
  minimumCrar?: DecimalInput | undefined;
  minimumTier1?: DecimalInput | undefined;
  taxRate: DecimalInput;
  combination?: "Simple sum" | "Square root of sum of squares" | undefined;
  /** Count a stressed year's profit after tax as Tier 1 (the model's default: no). */
  countProfit?: boolean | undefined;
  /** Amber and red thresholds (the risk appetite statement); the model's defaults. */
  thresholds?:
    | Partial<
        Record<"crar" | "tier1" | "loss" | "leverage", { amber: DecimalInput; red: DecimalInput }>
      >
    | undefined;
}

export type StressRag = "GREEN" | "AMBER" | "RED";

export interface CapitalAfterStress {
  totalLoss: Dec;
  operatingProfit: Dec;
  creditCost: Dec;
  profitBeforeTax: Dec;
  tier1Change: Dec;
  provisions: Dec;
  tier1: Dec;
  tier2: Dec;
  rwa: Dec;
  crar: Dec;
  crarResult: StressRag;
  tier1Ratio: Dec;
  tier1Result: StressRag;
  leverage: Dec;
  leverageResult: StressRag;
  lossToProfit: Dec;
  lossResult: StressRag;
  /** The capital needed to bring CRAR back to the minimum. */
  shortfall: Dec;
  /** The fall in CRAR against the pre-stress CRAR, in percentage points as a fraction. */
  ratioFall: Dec;
  preStressCrar: Dec;
  preStressTier1: Dec;
  basis: Basis;
}

const DIRECTIONS = "RBI (NBFCs – Capital Adequacy) Directions";
const div = (a: Dec, b: Dec) => (b.isZero() ? new D(0) : a.div(b));
const ragLo = (v: Dec, t: { amber: Dec; red: Dec }): StressRag =>
  v.lt(t.red) ? "RED" : v.lt(t.amber) ? "AMBER" : "GREEN";
const ragHi = (v: Dec, t: { amber: Dec; red: Dec }): StressRag =>
  v.gte(t.red) ? "RED" : v.gte(t.amber) ? "AMBER" : "GREEN";
const THRESHOLDS = {
  crar: ["0.17", "0.15"],
  tier1: ["0.115", "0.10"],
  loss: ["0.5", "1.0"],
  leverage: ["6", "7"],
} as const;

interface Parsed {
  T1: Dec;
  T2: Dec;
  RWA: Dec;
  OSL: Dec;
  OF: Dec;
  PPOP: Dec;
  CC: Dec;
  min: Dec;
  minT1: Dec;
  tax: Dec;
  sqrt: boolean;
  countProfit: boolean;
  th: Record<keyof typeof THRESHOLDS, { amber: Dec; red: Dec }>;
}

function parse(base: StressBase, setup: StressSetup): Parsed {
  if (!base || typeof base !== "object") throw RegcalcError.input("base", "required");
  if (!setup || typeof setup !== "object") throw RegcalcError.input("setup", "required");
  const m = (k: keyof StressBase, lo = "0") => decIn(base[k], `base.${k}`, lo, "1e15");
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  const comb = setup.combination ?? "Simple sum";
  if (comb !== "Simple sum" && comb !== "Square root of sum of squares")
    throw RegcalcError.input("setup.combination", "Simple sum or Square root of sum of squares");
  return {
    T1: m("tier1", "-1e15"),
    T2: m("tier2"),
    RWA: m("rwa"),
    OSL: m("outsideLiabilities"),
    OF: m("ownedFund", "-1e15"),
    PPOP: m("operatingProfit", "-1e15"),
    CC: m("creditCost", "-1e15"),
    min: blank(setup.minimumCrar)
      ? new D("0.15")
      : decIn(setup.minimumCrar, "setup.minimumCrar", "0.15", "0.99"),
    minT1: blank(setup.minimumTier1)
      ? new D("0.10")
      : decIn(setup.minimumTier1, "setup.minimumTier1", "0.10", "0.99"),
    tax: decIn(setup.taxRate, "setup.taxRate", "0", "1"),
    sqrt: comb !== "Simple sum",
    countProfit: setup.countProfit === true,
    th: Object.fromEntries(
      (Object.keys(THRESHOLDS) as (keyof typeof THRESHOLDS)[]).map((k) => {
        const t = setup.thresholds?.[k];
        return [
          k,
          {
            amber: decIn(t?.amber ?? THRESHOLDS[k][0], `setup.thresholds.${k}.amber`, "0", "100"),
            red: decIn(t?.red ?? THRESHOLDS[k][1], `setup.thresholds.${k}.red`, "0", "100"),
          },
        ];
      }),
    ) as Parsed["th"],
  };
}

function afterStress(p: Parsed, total: Dec, provisions: Dec): CapitalAfterStress {
  const pbt = p.PPOP.minus(p.CC).minus(total);
  const cap = pbt.isNegative() ? pbt : p.countProfit ? pbt.times(new D(1).minus(p.tax)) : new D(0);
  const tier1 = p.T1.plus(cap);
  const tier2 = D.max(0, D.min(p.T2, tier1));
  const rwa = D.max(0, p.RWA.minus(D.min(provisions, D.max(0, cap.neg()))));
  const crar = div(tier1.plus(tier2), rwa);
  const tier1Ratio = div(tier1, rwa);
  const leverage = div(p.OSL, D.max("0.0001", p.OF.plus(cap)));
  const lossToProfit = div(total, p.PPOP);
  const preStressCrar = div(p.T1.plus(D.min(p.T2, p.T1)), p.RWA);
  return {
    totalLoss: total,
    operatingProfit: p.PPOP,
    creditCost: p.CC,
    profitBeforeTax: pbt,
    tier1Change: cap,
    provisions,
    tier1,
    tier2,
    rwa,
    crar,
    crarResult: ragLo(crar, p.th.crar),
    tier1Ratio,
    tier1Result: ragLo(tier1Ratio, p.th.tier1),
    leverage,
    leverageResult: ragHi(leverage, p.th.leverage),
    lossToProfit,
    lossResult: ragHi(lossToProfit, p.th.loss),
    shortfall: D.max(0, p.min.times(rwa).minus(tier1).minus(tier2)),
    ratioFall: preStressCrar.minus(crar),
    preStressCrar,
    preStressTier1: div(p.T1, p.RWA),
    basis: basis(DIRECTIONS, "ST-M01", "Combined Result"),
  };
}

/**
 * ST-M01 Combined Result for one scenario: `losses` are the thirteen risks' losses in
 * `STRESS_RISKS` order (0 for a risk switched off), combined as the setup says.
 */
export function capitalAfterStress(
  base: StressBase,
  losses: readonly DecimalInput[],
  setup: StressSetup,
): CapitalAfterStress {
  const p = parse(base, setup);
  if (!Array.isArray(losses) || losses.length !== STRESS_RISKS.length)
    throw RegcalcError.input("losses", `the ${STRESS_RISKS.length} risks' losses, in order`);
  const ls = losses.map((v, i) => decIn(v, `losses[${i}]`, "-1e15", "1e15"));
  const total = p.sqrt
    ? ls.reduce((a, x) => a.plus(x.times(x)), new D(0)).sqrt()
    : ls.reduce((a, x) => a.plus(x), new D(0));
  const provisions = PROVISION_RISKS.reduce((a, i) => a.plus(ls[i]!), new D(0));
  return afterStress(p, total, provisions);
}

export interface ReverseStressInput {
  /** For the slippage restatement: gross loans, Stage 3, the book's LGD and the severe add-on. */
  grossLoans?: DecimalInput | undefined;
  stage3?: DecimalInput | undefined;
  lgd?: DecimalInput | undefined;
  severeLgdAddOn?: DecimalInput | undefined;
  /** The twenty largest borrowers' exposures, any order, and the severe LGD on them. */
  largestBorrowers?: readonly DecimalInput[] | undefined;
  largeBorrowerLgd?: DecimalInput | undefined;
  /** The severe scenario's total stress loss, for the multiple. */
  severeLoss?: DecimalInput | undefined;
}

export interface ReverseStressResult {
  capital: Dec;
  rwa: Dec;
  /** L = (capital − minimum × RWA) / (1 − minimum), at least 0. */
  lossToMinimumCrar: Dec;
  lossToMinimumTier1: Dec;
  bindingLoss: Dec;
  /** The binding loss after a year's operating profit net of the budgeted credit cost. */
  lossAfterProfit: Dec;
  multipleOfProfit: Dec;
  slippage: Dec;
  impliedStage3: Dec;
  multipleOfSevere: Dec;
  /** How many of the largest borrowers' defaults would cause it; `more than 20`; `n/a`. */
  largestBorrowers: number | "more than 20" | "n/a";
  /** Each borrower's rank by exposure (ties in the order given) and the cumulative loss of the top n. */
  ranks: number[];
  cumulativeLoss: Dec[];
  basis: Basis;
}

/** ST-M01 Reverse Stress: the loss that breaks the minimum CRAR, and its restatements. */
export function reverseStress(
  base: StressBase,
  setup: StressSetup,
  r: ReverseStressInput = {},
): ReverseStressResult {
  const p = parse(base, setup);
  const opt = (v: DecimalInput | undefined, f: string, hi = "1e15") =>
    v === undefined || v === null || v === "" ? new D(0) : decIn(v, f, "0", hi);
  const capital = p.T1.plus(D.min(p.T2, p.T1));
  const toMin = (c: Dec, m: Dec) => D.max(0, c.minus(m.times(p.RWA)).div(new D(1).minus(m)));
  const lossToMinimumCrar = toMin(capital, p.min);
  const lossToMinimumTier1 = toMin(p.T1, p.minT1);
  const bindingLoss = D.min(lossToMinimumCrar, lossToMinimumTier1);
  const lossAfterProfit = bindingLoss.plus(D.max(0, p.PPOP.minus(p.CC)));
  const gross = opt(r.grossLoans, "reverse.grossLoans");
  const s3 = opt(r.stage3, "reverse.stage3");
  const lgd = D.min(
    1,
    opt(r.lgd, "reverse.lgd", "1").plus(opt(r.severeLgdAddOn, "reverse.severeLgdAddOn", "1")),
  );
  const slippage = div(lossAfterProfit, gross.minus(s3).times(lgd));
  const tb = (r.largestBorrowers ?? []).map((v, i) =>
    decIn(v, `reverse.largestBorrowers[${i}]`, "0", "1e15"),
  );
  if (tb.length > 20) throw RegcalcError.input("reverse.largestBorrowers", "at most 20");
  const kLgd = opt(r.largeBorrowerLgd, "reverse.largeBorrowerLgd", "1");
  const ranks = tb.map(
    (x, i) => 1 + tb.filter((y) => y.gt(x)).length + tb.slice(0, i).filter((y) => y.eq(x)).length,
  );
  const cumulativeLoss = Array.from({ length: 20 }, (_, n) =>
    tb.reduce((a, x, i) => (ranks[i]! <= n + 1 ? a.plus(x) : a), new D(0)).times(kLgd),
  );
  const sumTb = tb.reduce((a, x) => a.plus(x), new D(0));
  return {
    capital,
    rwa: p.RWA,
    lossToMinimumCrar,
    lossToMinimumTier1,
    bindingLoss,
    lossAfterProfit,
    multipleOfProfit: div(lossAfterProfit, p.PPOP),
    slippage,
    impliedStage3: div(s3.plus(slippage.times(gross.minus(s3))), gross),
    multipleOfSevere: div(lossAfterProfit, opt(r.severeLoss, "reverse.severeLoss")),
    largestBorrowers: sumTb.isZero()
      ? "n/a"
      : sumTb.times(kLgd).lt(lossAfterProfit)
        ? "more than 20"
        : 1 + cumulativeLoss.filter((x) => x.lt(lossAfterProfit)).length,
    ranks,
    cumulativeLoss,
    basis: basis(DIRECTIONS, "ST-M01", "Reverse Stress"),
  };
}

export interface LossToFloorOptions {
  /** The ratio tested: post-stress CRAR (default) or the Tier 1 ratio. */
  ratio?: "crar" | "tier1" | undefined;
  /** The floor; the setup's minimum for the ratio by default. */
  floor?: DecimalInput | undefined;
  /** The share of the loss that is an additional loan provision (reduces RWA): 1 by default. */
  provisionShare?: DecimalInput | undefined;
}

/**
 * The reverse stress test by bisection (PR-FBX-63 (a)): the smallest total loss at which the
 * post-stress ratio of `capitalAfterStress`'s mechanics reaches `floor`, to 1e-12 of capital. 0
 * when the ratio is already at or below the floor. With all the loss a provision, CRAR binding and
 * no stressed-year profit counted, it equals Reverse Stress's "loss after profit".
 */
export function lossToFloor(
  base: StressBase,
  setup: StressSetup,
  o: LossToFloorOptions = {},
): { loss: Dec; after: CapitalAfterStress; iterations: number; basis: Basis } {
  const p = parse(base, setup);
  const tier1 = o.ratio === "tier1";
  if (o.ratio !== undefined && o.ratio !== "crar" && o.ratio !== "tier1")
    throw RegcalcError.input("ratio", "crar or tier1");
  const floor =
    o.floor === undefined || o.floor === null || o.floor === ""
      ? tier1
        ? p.minT1
        : p.min
      : decIn(o.floor, "floor", "0", "0.99");
  const share =
    o.provisionShare === undefined ? new D(1) : decIn(o.provisionShare, "provisionShare", "0", "1");
  const at = (L: Dec) => afterStress(p, L, L.times(share));
  const ratioOf = (a: CapitalAfterStress) => (tier1 ? a.tier1Ratio : a.crar);
  if (ratioOf(at(new D(0))).lte(floor))
    return {
      loss: new D(0),
      after: at(new D(0)),
      iterations: 0,
      basis: basis(DIRECTIONS, "ST-M01"),
    };
  // Above the upper end the whole of capital and the year's profit is gone, so the ratio is <= 0.
  let lo = new D(0);
  let hi = D.max(
    1,
    p.T1.abs()
      .plus(p.T2)
      .plus(D.max(0, p.PPOP.minus(p.CC)))
      .times(2),
  );
  if (ratioOf(at(hi)).gt(floor))
    throw new RegcalcError("no_solution", "the floor is not reached by any loss", "floor");
  const tol = D.max(1, p.T1.abs().plus(p.T2)).times("1e-12");
  let i = 0;
  for (; i < 400 && hi.minus(lo).gt(tol); i++) {
    const mid = lo.plus(hi).div(2);
    if (ratioOf(at(mid)).gt(floor)) lo = mid;
    else hi = mid;
  }
  return { loss: hi, after: at(hi), iterations: i, basis: basis(DIRECTIONS, "ST-M01") };
}
