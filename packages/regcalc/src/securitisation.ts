// `securitisation`: SEC-M01's pool test (PR-FBX-62; R1-D-346). Loan by loan: eligibility, the
// minimum holding period and the retention rate; for the pool: the minimum retention requirement
// and the amount and form of what the originator retains. Securitisation Transactions Directions,
// 2025 (MD 353) paras 5 to 8, 10 to 14, 110 and 112; Transfer and Distribution of Credit Risk
// Directions, 2025 (MD 352) para 43, which the TDCR transfer engine also applies. Oracle: SEC-M01's
// worked example, every formula cell of Pool Test, Retention, Dashboard and Checks.
import { z } from "zod";
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";

export const SECURITISATION_DIRECTIONS =
  "RBI (NBFCs – Securitisation Transactions) Directions, 2025";
export const TDCR_DIRECTIONS =
  "RBI (NBFCs – Transfer and Distribution of Credit Risk) Directions, 2025";

const fraction = z.string().regex(/^(0|1)(\.[0-9]+)?$/);
const months = z.number().int().min(1).max(600);

/** The rates and periods of the Directions as a versioned pack (SEC-M01's Setup, rows 9 to 19). */
export const SecuritisationPack = z
  .object({
    id: z.string().min(1).max(64),
    version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
    effectiveFrom: z.iso.date(),
    /** Retention rate up to `maturityLimitMonths` of original maturity (para 10(1)). */
    mrrShort: fraction,
    maturityLimitMonths: months,
    /** Above it, and for loans with bullet repayment (para 10(2)). */
    mrrLong: fraction,
    /** Residential mortgage backed securities, whatever the maturity (para 11). */
    mrrRmbs: fraction,
    /** The part of the retention held first loss facility, equity tranche, then the rest (para 12(1)). */
    orderShare: fraction,
    /** Holding periods (MD 352 para 43): tenor up to `tenorLimitMonths`, longer, and acquired loans. */
    mhpShortMonths: months,
    tenorLimitMonths: months,
    mhpLongMonths: months,
    mhpAcquiredMonths: months,
    /** The least residual maturity on the date of transfer (para 5(4)(vi)). */
    minResidualDays: z.number().int().min(1).max(36_500),
  })
  .strict();
export type SecuritisationPack = z.infer<typeof SecuritisationPack>;

/** The Directions' own figures: a pack may be stricter, never looser. */
export const DEFAULT_SECURITISATION_PACK: SecuritisationPack = Object.freeze({
  id: "rbi-securitisation-2025",
  version: "1.0.0",
  effectiveFrom: "2025-11-28",
  mrrShort: "0.05",
  maturityLimitMonths: 24,
  mrrLong: "0.10",
  mrrRmbs: "0.05",
  orderShare: "0.05",
  mhpShortMonths: 3,
  tenorLimitMonths: 24,
  mhpLongMonths: 6,
  mhpAcquiredMonths: 6,
  minResidualDays: 365,
});

/** The pack, checked; a lower rate, a shorter period or a longer short-maturity band is refused. */
export function securitisationPack(raw: unknown = DEFAULT_SECURITISATION_PACK): SecuritisationPack {
  const r = SecuritisationPack.safeParse(raw);
  if (!r.success) throw new RegcalcError("rule_pack_invalid", r.error.issues[0]!.message, "pack");
  const p = r.data;
  const f = DEFAULT_SECURITISATION_PACK;
  const looser = (k: string) =>
    new RegcalcError("rule_pack_invalid", "looser than the Directions", `pack.${k}`);
  for (const k of ["mrrShort", "mrrLong", "mrrRmbs", "orderShare"] as const)
    if (new D(p[k]).lt(f[k])) throw looser(k);
  for (const k of [
    "mhpShortMonths",
    "mhpLongMonths",
    "mhpAcquiredMonths",
    "minResidualDays",
  ] as const)
    if (p[k] < f[k]) throw looser(k);
  // A longer band at the lower rate, or a longer band at the shorter period, is looser.
  if (p.maturityLimitMonths > f.maturityLimitMonths) throw looser("maturityLimitMonths");
  if (p.tenorLimitMonths > f.tenorLimitMonths) throw looser("tenorLimitMonths");
  return p;
}

/** One loan of the pool (SEC-M01 Pool Input). A flag left out is "No"; dates are `YYYY-MM-DD`. */
export interface SecuritisationLoan {
  loanId: string;
  borrower?: string | undefined;
  bookValue: DecimalInput;
  originalMaturityMonths: number;
  residualMaturityDays: number;
  /** `Standard` or `Not standard`. */
  classification: string;
  /** `None`, or the excluded type (a revolving facility, a restructured loan, …; para 6). */
  ineligibleType?: string | undefined;
  /** Principal and interest both due only at maturity. */
  bulletAtMaturity?: boolean | undefined;
  /** A bullet loan the proviso to para 5(4)(v) allows, with its repayment record (confirmed). */
  bulletProviso?: boolean | undefined;
  acquired?: boolean | undefined;
  bookedOn?: string | undefined;
  projectLoan?: boolean | undefined;
  commercialOperationsOn?: string | undefined;
  /** A commercial or residential real estate mortgage. */
  mortgage?: boolean | undefined;
  fullyDisbursedOn?: string | undefined;
  cersaiRegistered?: boolean | undefined;
  cersaiOn?: string | undefined;
  firstRepaymentOn?: string | undefined;
}

export interface SecuritisationSetup {
  /** The date of transfer to the special purpose entity; blank leaves every holding period CHECK. */
  transferOn?: string | undefined;
  /** The notes are residential mortgage backed securities (para 11). */
  rmbs?: boolean | undefined;
  /** A mixed pool's rate: loan by loan (the model's default) or the higher rate on the whole pool. */
  basis?: "loan_by_loan" | "higher_rate_on_pool" | undefined;
}

/** What the originator retains (SEC-M01 Retention, rows 12 to 17 and 24 to 27). */
export interface SecuritisationRetained {
  firstLoss?: DecimalInput | undefined;
  /** The whole first loss facility is retained, or none is available. */
  firstLossWhole?: boolean | undefined;
  equity?: DecimalInput | undefined;
  /** The whole equity tranche is retained, or there is none. */
  equityWhole?: boolean | undefined;
  /** Other tranches sold to investors, retained pari passu. */
  otherTranches?: DecimalInput | undefined;
  /** The interest-only strip: shown, never counted (para 13). */
  interestOnlyStrip?: DecimalInput | undefined;
  /** The four conditions (paras 14, 110 and 112); left out is unanswered. */
  heldByOriginator?: boolean | undefined;
  notHedgedOrEncumbered?: boolean | undefined;
  formUnchanged?: boolean | undefined;
  disclosed?: boolean | undefined;
}

export type SecRag = "GREEN" | "AMBER" | "RED";

export interface SecuritisationLoanResult {
  loanId: string;
  bookValue: Dec;
  /** The model's words: `Eligible` or `Not eligible: …`. */
  eligibility: string;
  eligible: boolean;
  /** From what the holding period runs, in the model's words. */
  holdingFrom: string;
  holdingStart: string | null;
  monthsRequired: number | null;
  holdingEnds: string | null;
  holdingStatus: "GREEN" | "RED" | "CHECK" | "Not applicable";
  daysShort: number | null;
  retentionRate: Dec | null;
  retentionRequired: Dec | null;
}

export interface SecuritisationResult {
  loans: SecuritisationLoanResult[];
  retention: {
    eligibleBookValue: Dec;
    loanByLoan: Dec;
    highestRate: Dec;
    requirement: Dec;
    /** The requirement over the eligible book value; 0 when there is none (the model's `div`). */
    requirementShare: Dec;
    counted: Dec;
    surplus: Dec;
    amountTest: "GREEN" | "RED" | null;
    formTest: "GREEN" | "RED" | null;
    conditions: Array<{ name: string; answer: boolean | null; status: "GREEN" | "RED" | null }>;
  };
  dashboard: {
    loans: number;
    bookValue: Dec;
    notEligible: number;
    notEligibleStatus: "GREEN" | "RED";
    notEligibleBookValue: Dec;
    holdingIncomplete: number;
    holdingIncompleteStatus: "GREEN" | "RED";
    dateMissing: number;
    dateMissingStatus: "GREEN" | "AMBER";
    longestWaitDays: number;
    conditionsMet: number;
    conditionsStatus: SecRag;
    /** Whether the pool is ready: RED, AMBER or GREEN; null for a pool with no eligible loan. */
    ready: SecRag | null;
  };
  checks: Array<{ name: string; ok: boolean }>;
  basis: Basis;
}

const DAY = 86_400_000;
function dayOf(iso: string, field: string): number {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  if (!Number.isFinite(t)) throw RegcalcError.input(field, "not a date (YYYY-MM-DD)");
  return Math.round(t / DAY);
}
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** Excel's `EDATE`: the same day `n` months on, the last day of a shorter month. */
export function edate(iso: string, n: number): string {
  const d = new Date(dayOf(iso, "date") * DAY);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10);
}
const opt = (v: string | undefined, field: string) =>
  v === undefined || v === "" ? null : isoOf(dayOf(v, field));
const amt = (x: DecimalInput | undefined, field: string) =>
  x === undefined || x === "" ? new D(0) : decIn(x, field, "0");
const whole = (n: number, field: string) => {
  if (!Number.isInteger(n) || n < 0) throw RegcalcError.input(field, "a whole number, 0 or more");
  return n;
};

const CONDITIONS = [
  ["Retention is held by the company itself and not by a group entity", "heldByOriginator"],
  ["Retained interest is not hedged, sold or encumbered", "notHedgedOrEncumbered"],
  ["The form of retention will stay the same for the life of the securitisation", "formUnchanged"],
  [
    "Weighted average holding period and the level of retention are disclosed to investors, and the fulfilment of both requirements is public",
    "disclosed",
  ],
] as const;

/** SEC-M01: the pool test, the retention requirement and what is retained, with the checks. */
export function securitisationPool(
  loans: readonly SecuritisationLoan[],
  setup: SecuritisationSetup = {},
  retained: SecuritisationRetained = {},
  pack: unknown = DEFAULT_SECURITISATION_PACK,
): SecuritisationResult {
  const p = securitisationPack(pack);
  const transfer = opt(setup.transferOn, "transferOn");
  const T = transfer === null ? null : dayOf(transfer, "transferOn");

  const out = loans.map((x, i): SecuritisationLoanResult => {
    const f = (k: string) => `loans[${i}].${k}`;
    if (typeof x.loanId !== "string" || x.loanId.trim() === "")
      throw RegcalcError.input(f("loanId"), "required");
    const book = decIn(x.bookValue, f("bookValue"), "0");
    const om = whole(x.originalMaturityMonths, f("originalMaturityMonths"));
    const rm = whole(x.residualMaturityDays, f("residualMaturityDays"));
    const bul = x.bulletAtMaturity === true;
    const prov = x.bulletProviso === true;
    const inel = x.ineligibleType ?? "";
    const eligibility =
      x.classification !== "Standard"
        ? "Not eligible: not a standard asset"
        : inel !== "" && inel !== "None"
          ? `Not eligible: ${inel}`
          : bul && !prov
            ? "Not eligible: bullet repayment loan"
            : !prov && rm < p.minResidualDays
              ? "Not eligible: residual maturity below the minimum"
              : "Eligible";
    const eligible = eligibility === "Eligible";
    const holdingFrom = prov
      ? "Not applicable (bullet loan under the proviso)"
      : x.acquired
        ? "Date taken into the books"
        : x.projectLoan
          ? "Commencement of commercial operations"
          : x.mortgage
            ? "Later of full disbursement and registration"
            : x.cersaiRegistered
              ? "Registration with CERSAI"
              : "First repayment";
    let start: string | null = null;
    if (!prov) {
      if (x.acquired) start = opt(x.bookedOn, f("bookedOn"));
      else if (x.projectLoan) start = opt(x.commercialOperationsOn, f("commercialOperationsOn"));
      else if (x.mortgage) {
        const a = opt(x.fullyDisbursedOn, f("fullyDisbursedOn"));
        const b = opt(x.cersaiOn, f("cersaiOn"));
        start = a === null || b === null ? null : a > b ? a : b;
      } else if (x.cersaiRegistered) start = opt(x.cersaiOn, f("cersaiOn"));
      else start = opt(x.firstRepaymentOn, f("firstRepaymentOn"));
    }
    const monthsRequired = prov
      ? null
      : x.acquired
        ? p.mhpAcquiredMonths
        : om <= p.tenorLimitMonths
          ? p.mhpShortMonths
          : p.mhpLongMonths;
    const ends = start === null || monthsRequired === null ? null : edate(start, monthsRequired);
    const holdingStatus: SecuritisationLoanResult["holdingStatus"] = prov
      ? "Not applicable"
      : ends === null || T === null
        ? "CHECK"
        : T >= dayOf(ends, "ends")
          ? "GREEN"
          : "RED";
    const rate = !eligible
      ? null
      : setup.rmbs
        ? new D(p.mrrRmbs)
        : bul || om > p.maturityLimitMonths
          ? new D(p.mrrLong)
          : new D(p.mrrShort);
    return {
      loanId: x.loanId,
      bookValue: book,
      eligibility,
      eligible,
      holdingFrom,
      holdingStart: start,
      monthsRequired,
      holdingEnds: ends,
      holdingStatus,
      daysShort: holdingStatus === "RED" ? dayOf(ends!, "ends") - T! : null,
      retentionRate: rate,
      retentionRequired: rate === null ? null : book.times(rate),
    };
  });

  const total = (xs: SecuritisationLoanResult[], pick: (x: SecuritisationLoanResult) => Dec) =>
    xs.reduce((a, x) => a.plus(pick(x)), new D(0));
  const el = out.filter((x) => x.eligible);
  const eligibleBookValue = total(el, (x) => x.bookValue);
  const loanByLoan = total(
    out.filter((x) => x.retentionRequired !== null),
    (x) => x.retentionRequired!,
  );
  const rates = out.flatMap((x) => (x.retentionRate ? [x.retentionRate] : []));
  const highestRate = rates.length === 0 ? new D(0) : D.max(...rates);
  const requirement =
    setup.basis === "higher_rate_on_pool" ? eligibleBookValue.times(highestRate) : loanByLoan;
  const requirementShare = eligibleBookValue.isZero()
    ? new D(0)
    : requirement.div(eligibleBookValue);
  const flf = amt(retained.firstLoss, "retained.firstLoss");
  const eq = amt(retained.equity, "retained.equity");
  const counted = flf.plus(eq).plus(amt(retained.otherTranches, "retained.otherTranches"));
  amt(retained.interestOnlyStrip, "retained.interestOnlyStrip");
  const HALF = new D("0.005");
  const none = eligibleBookValue.isZero();
  const amountTest = none ? null : counted.plus(HALF).gte(requirement) ? "GREEN" : "RED";
  const formTest = none
    ? null
    : flf
          .plus(eq)
          .plus(HALF)
          .gte(D.min(requirement, new D(p.orderShare).times(eligibleBookValue)))
      ? "GREEN"
      : retained.firstLossWhole === true && retained.equityWhole === true
        ? "GREEN"
        : "RED";
  const conditions = CONDITIONS.map(([name, k]) => {
    const a = retained[k];
    const answer = typeof a === "boolean" ? a : null;
    return { name, answer, status: answer === null ? null : answer ? "GREEN" : "RED" } as const;
  });

  const notEligible = out.filter((x) => !x.eligible);
  const holdingIncomplete = el.filter((x) => x.holdingStatus === "RED").length;
  const dateMissing = el.filter((x) => x.holdingStatus === "CHECK").length;
  const waits = out.flatMap((x) => (x.daysShort === null ? [] : [x.daysShort]));
  const met = conditions.filter((c) => c.status === "GREEN").length;
  const conditionsStatus: SecRag = conditions.some((c) => c.status === "RED")
    ? "RED"
    : met === 4
      ? "GREEN"
      : "AMBER";
  const statuses: Array<SecRag | null> = [
    notEligible.length > 0 ? "RED" : "GREEN",
    holdingIncomplete > 0 ? "RED" : "GREEN",
    dateMissing > 0 ? "AMBER" : "GREEN",
    amountTest,
    formTest,
    conditionsStatus,
  ];
  const ready: SecRag | null = none
    ? null
    : statuses.includes("RED")
      ? "RED"
      : statuses.includes("AMBER")
        ? "AMBER"
        : "GREEN";

  const ids = loans.map((x) => x.loanId.toLowerCase());
  const checks = [
    { name: "The date of transfer is entered", ok: transfer !== null },
    {
      name: "Every loan has a book value, an original maturity, a residual maturity and an asset classification",
      ok: loans.every((x) => x.classification !== ""),
    },
    { name: "No Loan ID is used twice", ok: new Set(ids).size === ids.length },
    {
      name: "Every eligible loan has the date from which its holding period runs",
      ok: dateMissing === 0,
    },
    {
      name: "No holding period of an eligible loan starts after the date of transfer",
      ok:
        T === null ||
        el.every((x) => x.holdingStart === null || dayOf(x.holdingStart, "start") <= T),
    },
    {
      name: "A loan marked as a bullet loan allowed by the proviso is also marked as due only at maturity",
      ok: loans.every((x) => !x.bulletProviso || x.bulletAtMaturity === true),
    },
    {
      name: "The four questions on the Retention sheet are answered",
      ok: conditions.every((c) => c.answer !== null),
    },
    { name: "The retention rates rise with maturity", ok: new D(p.mrrShort).lte(p.mrrLong) },
  ];

  return {
    loans: out,
    retention: {
      eligibleBookValue,
      loanByLoan,
      highestRate,
      requirement,
      requirementShare,
      counted,
      surplus: counted.minus(requirement),
      amountTest,
      formTest,
      conditions,
    },
    dashboard: {
      loans: out.length,
      bookValue: total(out, (x) => x.bookValue),
      notEligible: notEligible.length,
      notEligibleStatus: notEligible.length > 0 ? "RED" : "GREEN",
      notEligibleBookValue: total(notEligible, (x) => x.bookValue),
      holdingIncomplete,
      holdingIncompleteStatus: holdingIncomplete > 0 ? "RED" : "GREEN",
      dateMissing,
      dateMissingStatus: dateMissing > 0 ? "AMBER" : "GREEN",
      longestWaitDays: waits.length === 0 ? 0 : Math.max(...waits),
      conditionsMet: met,
      conditionsStatus,
      ready,
    },
    checks,
    basis: basis(
      `${SECURITISATION_DIRECTIONS}, paras 5 to 8, 10 to 14, 110 and 112; ${TDCR_DIRECTIONS}, para 43`,
      "SEC-M01",
    ),
  };
}
