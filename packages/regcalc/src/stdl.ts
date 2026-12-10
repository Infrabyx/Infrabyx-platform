// `stdl`: the Statement of Short-term Dynamic Liquidity (DNBS04A; PR-FBX-81). The Asset Liability
// Management Directions, 2025 (RBI/DoR/2025-26/355) ask for the short-term liquidity profile from
// 1 day to 6 months (para 42), filed quarterly (para 57(1)) in Annex IV's format: five buckets, the
// outflows A.1 to A.7 and the inflows B.1 to B.9 with their sub-items, then C = B − A, D the
// cumulative mismatch and E = C as a percentage of A. The lines and sub-items are the filed return
// format's (docs/regulatory-models/03 RBI Return Formats, DNBS04A), which adds the sub-items of
// A.5 and B.7 to Annex IV's. The off-balance sheet details table behind A.7 and B.9 is not
// modelled: their totals are entered.
import { basis, type Basis } from "./basis.js";
import { D, decIn, type Dec, type DecimalInput } from "./decimal.js";
import { RegcalcError } from "./errors.js";
import { ALM_DIRECTIONS } from "./alm.js";

/** DNBS04A's five buckets, in order. */
export const STDL_BUCKETS = [
  "Next day to 7 days",
  "8 days to 14 days",
  "15 days to 30/31 days",
  "1 month to 3 months",
  "3 to 6 months",
] as const;

export interface StdlLineDef {
  code: string;
  label: string;
  parts?: readonly StdlLineDef[];
}

const parts = (prefix: string, labels: readonly (string | [string, string])[]): StdlLineDef[] =>
  labels.map((l, i) => {
    const [key, label] = Array.isArray(l) ? l : [ROMAN[i]!, l];
    return { code: `${prefix}.${key}`, label };
  });
const ROMAN = [
  "i",
  "ii",
  "iii",
  "iv",
  "v",
  "vi",
  "vii",
  "viii",
  "ix",
  "x",
  "xi",
  "xii",
  "xiii",
  "xiv",
];
const SFT = (prefix: string) =>
  parts(prefix, [
    ["a", "Repo (as per residual maturity)"],
    ["b", "Reverse repo (as per residual maturity)"],
    ["c", "CBLO (as per residual maturity)"],
    ["d", "Others (please specify)"],
  ]);

/** DNBS04A's outflow lines (A), in the format's order. */
export const STDL_OUTFLOWS: readonly StdlLineDef[] = [
  {
    code: "A.1",
    label: "Increase in loans & advances",
    parts: parts("A.1", [
      "Term loans",
      "Working capital (WC)",
      "Micro retail loans of MFIs",
      "Others, if any",
    ]),
  },
  {
    code: "A.2",
    label: "Net increase in investments",
    parts: parts("A.2", [
      "Equity shares",
      "Convertible preference shares",
      "Non-redeemable / perpetual preference shares",
      "Shares of subsidiaries",
      "In shares of joint ventures",
      "Bonds",
      "Debentures",
      "Govt./approved securities",
      "In open ended mutual funds",
      "Others (please specify)",
    ]),
  },
  { code: "A.3", label: "Net decrease in public deposits, ICDs" },
  {
    code: "A.4",
    label: "Net decrease in borrowings from various sources/net increase in market lending",
  },
  {
    code: "A.5",
    label: "Security finance transactions (as per residual maturity of transactions)",
    parts: SFT("A.5"),
  },
  { code: "A.6", label: "Other outflows" },
  { code: "A.7", label: "Total outflow on account of OBS items (OO)" },
];

/** DNBS04A's inflow lines (B), in the format's order. */
export const STDL_INFLOWS: readonly StdlLineDef[] = [
  { code: "B.1", label: "Net cash position" },
  {
    code: "B.2",
    label: "Net increase in capital",
    parts: parts("B.2", [
      "Equity paid-up capital",
      "Compulsorily convertible preference shares",
      "Other preference shares",
    ]),
  },
  {
    code: "B.3",
    label: "Reserves & surplus",
    parts: parts("B.3", [
      "Share premium account",
      "General reserves",
      "Statutory / special reserve (section 45-IC reserve shown separately)",
      "Reserves under Sec 45-IC of RBI Act 1934",
      "Capital redemption reserve",
      "Debenture redemption reserve",
      "Other capital reserves",
      "Other revenue reserves",
      "Investment fluctuation reserves / investment reserves",
      "Revaluation reserves",
      "Share application money pending allotment",
      "Others (please mention)",
      "Balance of profit and loss account",
    ]).map((l) =>
      l.code === "B.3.x"
        ? {
            ...l,
            parts: parts("B.3.x", [
              ["1", "Revaluation reserves – property"],
              ["2", "Revaluation reserves – financial assets"],
            ]),
          }
        : l,
    ),
  },
  { code: "B.4", label: "Net increase in deposits" },
  { code: "B.5", label: "Interest inflow on investments" },
  { code: "B.6", label: "Interest inflow on performing advances" },
  {
    code: "B.7",
    label: "Net increase in borrowings from various sources",
    parts: parts("B.7", [
      "Bank borrowings through working capital (WC)",
      "Bank borrowings through cash credit (CC)",
      "Bank borrowings through term loans",
      "Bank borrowings through LCs",
      "Bank borrowings through ECBs",
      "Other bank borrowings",
      "Commercial papers (CPs)",
      "Debentures",
      "Bonds",
      "Inter corporate deposits (ICDs)",
      "Borrowings from Government (Central / State)",
      "Borrowings from public sector undertakings (PSUs)",
      "Security finance transactions (as per residual maturity of transactions)",
      "Others (please specify)",
    ]).map((l) => (l.code === "B.7.xiii" ? { ...l, parts: SFT("B.7.xiii") } : l)),
  },
  { code: "B.8", label: "Other inflows (please specify)" },
  { code: "B.9", label: "Total inflow on account of OBS items (OI)" },
];

type Row = readonly (DecimalInput | null | undefined)[];

export interface StdlInput {
  /**
   * The entered figures by line code (`A.1.i`, `A.5.a`, `B.3.x.1`, `B.7.xiii.c`, `B.4`, …), each
   * at most five amounts in `STDL_BUCKETS` order (blank is 0; an amount may be negative). A line
   * with sub-items is their sum; it may be entered itself only when none of them is.
   */
  lines: Readonly<Record<string, Row>>;
}

export interface StdlLine {
  code: string;
  label: string;
  /** 0 for A.n and B.n, 1 for their sub-items, 2 below those. */
  depth: number;
  /** "ENTERED", "PARTS" (the sum of its sub-items) or "BLANK". */
  source: "ENTERED" | "PARTS" | "BLANK";
  amounts: Dec[];
  total: Dec;
}

export interface StdlStatement {
  outflows: StdlLine[];
  inflows: StdlLine[];
  /** A, B, C = B − A and D (cumulative C), per bucket and in total. */
  totalOutflows: { amounts: Dec[]; total: Dec };
  totalInflows: { amounts: Dec[]; total: Dec };
  mismatch: { amounts: Dec[]; total: Dec };
  cumulativeMismatch: { amounts: Dec[]; total: Dec };
  /** E: C over A, as a percentage; null where A is 0. */
  mismatchPercent: { amounts: (Dec | null)[]; total: Dec | null };
  basis: Basis;
}

const NB = STDL_BUCKETS.length;
const blank = (v: unknown) => v === undefined || v === null || v === "";
const zeros = () => Array.from({ length: NB }, () => new D(0));

/** DNBS04A: the short-term dynamic liquidity statement from the entered figures (PR-FBX-81). */
export function stdlStatement(input: StdlInput): StdlStatement {
  if (!input || typeof input !== "object" || !input.lines || typeof input.lines !== "object")
    throw RegcalcError.input("lines", "required");
  const entered = input.lines;
  const known = new Set<string>();
  const walk = (ls: readonly StdlLineDef[]) =>
    ls.forEach((l) => {
      known.add(l.code);
      if (l.parts) walk(l.parts);
    });
  walk(STDL_OUTFLOWS);
  walk(STDL_INFLOWS);
  for (const k of Object.keys(entered))
    if (!known.has(k)) throw RegcalcError.input(`lines.${k}`, "not a DNBS04A line");

  const row = (code: string): Dec[] | null => {
    const r = entered[code];
    if (r === undefined) return null;
    if (!Array.isArray(r) || r.length > NB)
      throw RegcalcError.input(`lines.${code}`, `at most ${NB} amounts`);
    return Array.from({ length: NB }, (_, i) =>
      blank(r[i]) ? new D(0) : decIn(r[i] as DecimalInput, `lines.${code}[${i}]`, "-1e15", "1e15"),
    );
  };
  const line = (l: StdlLineDef, depth: number, acc: StdlLine[]): Dec[] => {
    const at = acc.length;
    const own = row(l.code);
    let amounts: Dec[];
    let source: StdlLine["source"];
    const kids: StdlLine[] = [];
    if (l.parts) {
      const sums = zeros();
      for (const p of l.parts)
        line(p, depth + 1, kids).forEach((v, i) => (sums[i] = sums[i]!.plus(v)));
      const partsEntered = kids.some((k) => k.source !== "BLANK");
      if (own && partsEntered)
        throw RegcalcError.input(
          `lines.${l.code}`,
          "entered with its sub-items; enter one or the other",
        );
      amounts = own ?? sums;
      source = own ? "ENTERED" : partsEntered ? "PARTS" : "BLANK";
    } else {
      amounts = own ?? zeros();
      source = own ? "ENTERED" : "BLANK";
    }
    const total = amounts.reduce((a, v) => a.plus(v), new D(0));
    acc.splice(at, 0, { code: l.code, label: l.label, depth, source, amounts, total }, ...kids);
    return amounts;
  };
  const side = (defs: readonly StdlLineDef[]) => {
    const lines: StdlLine[] = [];
    const sums = zeros();
    for (const d of defs) line(d, 0, lines).forEach((v, i) => (sums[i] = sums[i]!.plus(v)));
    return { lines, amounts: sums, total: sums.reduce((a, v) => a.plus(v), new D(0)) };
  };
  const A = side(STDL_OUTFLOWS);
  const B = side(STDL_INFLOWS);
  const C = A.amounts.map((a, i) => B.amounts[i]!.minus(a));
  let cum = new D(0);
  const Dc = C.map((c) => (cum = cum.plus(c)));
  const cTotal = B.total.minus(A.total);
  const pct = (c: Dec, a: Dec) => (a.isZero() ? null : c.div(a).times(100));
  return {
    outflows: A.lines,
    inflows: B.lines,
    totalOutflows: { amounts: A.amounts, total: A.total },
    totalInflows: { amounts: B.amounts, total: B.total },
    mismatch: { amounts: C, total: cTotal },
    cumulativeMismatch: { amounts: Dc, total: cTotal },
    mismatchPercent: {
      amounts: C.map((c, i) => pct(c, A.amounts[i]!)),
      total: pct(cTotal, A.total),
    },
    basis: basis(
      `${ALM_DIRECTIONS}, paras 42 and 57(1), Annex IV (DNBS04A)`,
      "DNBS04A return format",
    ),
  };
}
