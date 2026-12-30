// The two NBFC-MFI monitors of the Microfinance Directions (RBI/DOR/2025-26/371) that FinbyxCl's
// WP8 needs (PR-FBX-89 (2), (3); R1-D-415): the provision floor of para 25(1), with para 26's
// guaranteed portion, and the four-consecutive-quarter qualifying-asset counter of para 12. Pure
// functions over figures the product enters; no workbook model reproduces them, so their basis
// names the Directions only.
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

const MFI = "RBI/DOR/2025-26/371";
const amount = (x: DecimalInput, f: string) => decIn(x, f, "0", "1e15");

export interface MfiProvisionFloorInput {
  /** The outstanding microfinance loan portfolio. */
  portfolio: DecimalInput;
  /** Aggregate instalments overdue for more than 90 days and less than 180 days. */
  overdue91To179: DecimalInput;
  /** Aggregate instalments overdue for 180 days or more. */
  overdue180Plus: DecimalInput;
  /**
   * The CRGFTLIH-guaranteed portion of each overdue figure. MFI para 26: "If the advance covered
   * by Credit Risk Guarantee Fund Trust for Low Income Housing (CRGFTLIH) guarantee becomes
   * non-performing, no provision need be made towards the guaranteed portion." It is left out of
   * para 25(1)(ii)'s overdue limb only; para 25(1)(i)'s 1 per cent stays on the whole outstanding
   * portfolio `[OWNER-DECIDED 30 Dec 2026, on research]` (owner #261 (b), 10 Dec 2026: default kept). Absent, none.
   */
  guaranteed?: { overdue91To179?: DecimalInput; overdue180Plus?: DecimalInput };
  /** The aggregate loan provision held; absent, no shortfall is worked out. */
  held?: DecimalInput;
}

export interface MfiProvisionFloorResult {
  /** 1 per cent of the outstanding portfolio (para 25(1)(i)). */
  portfolioLimb: Dec;
  /** 50 per cent of the 91-to-179-day and 100 per cent of the 180-day-plus instalments, net of the guaranteed portion (para 25(1)(ii), 26). */
  overdueLimb: Dec;
  /** The higher of the two: the provision may not be less. */
  floor: Dec;
  binding: "PORTFOLIO" | "OVERDUE";
  held: Dec | null;
  /** How much the provision held falls short of the floor (0 when it does not), or null. */
  shortfall: Dec | null;
  basis: Basis;
}

/** MFI para 25(1): the lowest aggregate loan provision an NBFC-MFI may hold. */
export function mfiProvisionFloor(input: MfiProvisionFloorInput): MfiProvisionFloorResult {
  const portfolio = amount(input.portfolio, "portfolio");
  const o1 = amount(input.overdue91To179, "overdue91To179");
  const o2 = amount(input.overdue180Plus, "overdue180Plus");
  const g1 = amount(input.guaranteed?.overdue91To179 ?? "0", "guaranteed.overdue91To179");
  const g2 = amount(input.guaranteed?.overdue180Plus ?? "0", "guaranteed.overdue180Plus");
  if (g1.gt(o1))
    throw RegcalcError.range("guaranteed.overdue91To179", "more than the instalments overdue");
  if (g2.gt(o2))
    throw RegcalcError.range("guaranteed.overdue180Plus", "more than the instalments overdue");
  if (o1.plus(o2).gt(portfolio))
    throw RegcalcError.range("overdue180Plus", "the overdue instalments exceed the portfolio");
  const portfolioLimb = portfolio.times("0.01");
  const overdueLimb = o1.minus(g1).times("0.5").plus(o2.minus(g2));
  const binding = overdueLimb.gt(portfolioLimb) ? "OVERDUE" : "PORTFOLIO";
  const floor = binding === "OVERDUE" ? overdueLimb : portfolioLimb;
  const held = input.held === undefined ? null : amount(input.held, "held");
  return {
    portfolioLimb,
    overdueLimb,
    floor,
    binding,
    held,
    shortfall: held === null ? null : D.max(0, floor.minus(held)),
    basis: basis(`${MFI} para 25(1), 26`, "MFI provision floor"),
  };
}

export interface MfiQualifyingQuarter {
  /** The quarter's last day, `YYYY-MM-DD` (31 Mar, 30 Jun, 30 Sep or 31 Dec). */
  quarterEnd: string;
  qualifyingAssets: DecimalInput;
  totalAssets: DecimalInput;
  intangibleAssets?: DecimalInput;
}

export interface MfiQualifyingAssetsResult {
  quarters: Array<{
    quarterEnd: string;
    /** Qualifying assets over total assets net of intangible assets; null when that is 0. */
    share: Dec | null;
    /** At least 60 per cent ("a minimum of 60 percent"). */
    meets: boolean;
  }>;
  /** Consecutive quarters, ending with the latest, that fall short. */
  consecutiveShortfalls: number;
  /** Four or more: the NBFC-MFI approaches the Reserve Bank with a remediation plan (para 12). */
  remediationPlanDue: boolean;
  basis: Basis;
}

const QUARTER_ENDS = new Set(["03-31", "06-30", "09-30", "12-31"]);
const quarterIndex = (iso: string, f: string): number => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !QUARTER_ENDS.has(iso.slice(5)))
    throw RegcalcError.input(f, "a quarter's last day (YYYY-03-31, -06-30, -09-30 or -12-31)");
  return Number(iso.slice(0, 4)) * 4 + (Number(iso.slice(5, 7)) / 3 - 1);
};

/**
 * MFI para 12: qualifying assets of at least 60 per cent of total assets net of intangible assets,
 * on an ongoing basis; four consecutive quarters short call for a remediation plan. Quarters are
 * given oldest first, each the one after the last; a quarter with no net assets counts as short.
 */
export function mfiQualifyingAssets(
  quarters: readonly MfiQualifyingQuarter[],
): MfiQualifyingAssetsResult {
  if (quarters.length === 0 || quarters.length > 400)
    throw RegcalcError.input("quarters", "one to 400 quarters");
  const MIN = new D("0.6");
  let prev: number | null = null;
  const out = quarters.map((q, i) => {
    const at = quarterIndex(q.quarterEnd, `quarters.${i}.quarterEnd`);
    if (prev !== null && at !== prev + 1)
      throw RegcalcError.input(`quarters.${i}.quarterEnd`, "not the quarter after the one before");
    prev = at;
    const qa = amount(q.qualifyingAssets, `quarters.${i}.qualifyingAssets`);
    const net = amount(q.totalAssets, `quarters.${i}.totalAssets`).minus(
      amount(q.intangibleAssets ?? "0", `quarters.${i}.intangibleAssets`),
    );
    if (net.lt(0))
      throw RegcalcError.range(`quarters.${i}.intangibleAssets`, "more than the total assets");
    if (qa.gt(net))
      throw RegcalcError.range(`quarters.${i}.qualifyingAssets`, "more than the net total assets");
    const share = net.isZero() ? null : qa.div(net);
    return { quarterEnd: q.quarterEnd, share, meets: share !== null && share.gte(MIN) };
  });
  let run = 0;
  for (let i = out.length - 1; i >= 0 && !out[i]!.meets; i--) run++;
  return {
    quarters: out,
    consecutiveShortfalls: run,
    remediationPlanDue: run >= 4,
    basis: basis(`${MFI} para 12`, "MFI qualifying assets"),
  };
}
