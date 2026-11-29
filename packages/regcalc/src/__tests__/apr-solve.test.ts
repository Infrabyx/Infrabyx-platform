// PR-UDF-091 (UdofinCl; owner, R1-D-337 (4); R1-D-341): a faster IRR solve with results identical
// to the last decimal. The reference below is regcalc 1.0.0's solver, copied verbatim (the
// bisection evaluating f at every midpoint); the package's solve must return the same Decimal,
// all 40 digits, on every loan of a seeded corpus, and the same refusal where 1.0.0 refused. This
// corpus is kept small for CI; a corpus of 2,000 loans was run once (R1-D-341).
import { describe, expect, it } from "vitest";
import {
  D,
  aprActualDates,
  aprNominalOnDates,
  kfsApr,
  kfsChecks,
  periodicIrr,
  type DatedFlow,
  type Dec,
  type FractionFlow,
  type KfsLoan,
  type PeriodFlow,
} from "../index.js";

// ---- regcalc 1.0.0 (src/apr.ts at 602dcfd), verbatim but for the names ----
const STEPS = 400;
const EPS = new D("1e-36");
const ZERO_TOLERANCE = new D("1e-30");
function referenceSolve(f: (r: Dec) => Dec, lo: Dec, hi: Dec): Dec {
  let a = lo;
  let b = hi;
  for (let i = 0; f(b).gt(0); i++) {
    if (i > 60) throw new Error("no_solution");
    b = b.times(2);
  }
  const atZero = f(a);
  if (atZero.abs().lte(ZERO_TOLERANCE)) return a;
  if (atZero.lt(0)) throw new Error("no_solution");
  for (let i = 0; i < STEPS && b.minus(a).gt(EPS); i++) {
    const m = a.plus(b).div(2);
    if (f(m).gt(0)) a = m;
    else b = m;
  }
  return a.plus(b).div(2);
}
const referencePeriodic = (net: string, flows: readonly PeriodFlow[]) => {
  const n = new D(net);
  const amounts = flows.map((f) => new D(f.amount as string));
  return referenceSolve(
    (r) =>
      amounts
        .reduce((acc, a, i) => acc.plus(a.div(r.plus(1).pow(flows[i]!.period))), new D(0))
        .minus(n),
    new D(0),
    new D("0.01"),
  );
};
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const referenceDates = (net: string, on: string, flows: readonly DatedFlow[]) => {
  const n = new D(net);
  const amounts = flows.map((f) => new D(f.amount as string));
  const years = flows.map((f) => new D(day(f.on) - day(on)).div(365));
  return referenceSolve(
    (r) =>
      amounts.reduce((acc, a, i) => acc.plus(a.div(r.plus(1).pow(years[i]!))), new D(0)).minus(n),
    new D(0),
    new D("0.5"),
  );
};
/** The new method's own equation, bisected the 1.0.0 way. */
const referenceNominal = (net: string, flows: readonly FractionFlow[]) => {
  const n = new D(net);
  const amounts = flows.map((f) => new D(f.amount as string));
  const fr = flows.map((f) => new D(f.fraction as string));
  return referenceSolve(
    (r) => {
      let p = new D(1);
      let pv = new D(0);
      amounts.forEach((a, i) => {
        p = p.times(r.times(fr[i]!).plus(1));
        pv = pv.plus(a.div(p));
      });
      return pv.minus(n);
    },
    new D(0),
    new D("0.5"),
  );
};
// ---- end of the reference ----

/** A seeded generator (mulberry32), so the corpus is the same on every run. */
function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const outcome = (f: () => Dec): string => {
  try {
    return f().toString();
  } catch (e) {
    return `refused:${(e as { reason?: string }).reason ?? "no_solution"}`;
  }
};
const same = (a: string, b: string) =>
  a.startsWith("refused:") || b.startsWith("refused:")
    ? a.split(":")[0] === b.split(":")[0]
    : a === b;

/** A loan: n instalments of an EMI at an annual rate, with charges, rounding and odd flows. */
function loan(next: () => number, n: number) {
  const principal = new D(Math.floor(5_000 + next() * 4_995_000));
  const rate = new D(Math.floor(next() * 4800)).div(10000).div(12); // 0 % to 48 % a year
  const emi = rate.isZero()
    ? principal.div(n)
    : principal.times(rate).div(new D(1).minus(rate.plus(1).pow(-n)));
  const fee = principal.times(new D(Math.floor(next() * 600)).div(10000));
  const rounded = next() < 0.5;
  const flows: PeriodFlow[] = Array.from({ length: n }, (_, i) => ({
    period: i + 1,
    amount: (rounded ? emi.toDecimalPlaces(0) : emi.toDecimalPlaces(2)).toString(),
  }));
  if (next() < 0.2) flows.push({ period: n + Math.ceil(next() * 3), amount: "500" });
  if (next() < 0.1) flows.reverse();
  if (next() < 0.1) flows[Math.floor(next() * flows.length)]!.amount = "0";
  return { net: principal.minus(fee).toString(), flows };
}

describe("the solve is 1.0.0's, to the last decimal (PR-UDF-091)", () => {
  it("periodicIrr on 48 seeded loans of 1 to 360 instalments", () => {
    const next = rng(91);
    const sizes = [1, 2, 3, 6, 12, 24, 36, 48, 60, 84, 120, 180, 240, 300, 360];
    for (let k = 0; k < 48; k++) {
      const n = k < 44 ? sizes[k % 11]! : sizes[11 + (k % 4)]!;
      const l = loan(next, n);
      const got = outcome(() => periodicIrr(l.net, l.flows));
      const want = outcome(() => referencePeriodic(l.net, l.flows));
      expect(same(got, want), `loan ${k} (n ${n}): ${got} vs ${want}`).toBe(true);
    }
  }, 120_000);

  it("periodicIrr at the edges: no charge at zero rate, a zero root, one flow, a widened bracket, gaps", () => {
    const cases: [string, PeriodFlow[]][] = [
      ["20000", Array.from({ length: 24 }, (_, i) => ({ period: i + 1, amount: "833.33" }))],
      ["20000", Array.from({ length: 24 }, (_, i) => ({ period: i + 1, amount: "833.34" }))],
      ["100", [{ period: 1, amount: "300" }]],
      ["100", [{ period: 1, amount: "100.000000000000000000000000000001" }]],
      ["100", [{ period: 5, amount: "1000000" }]],
      ["19600", Array.from({ length: 24 }, (_, i) => ({ period: i + 1, amount: "969.73" }))],
      ["1000", [{ period: 1, amount: "10" }]],
      // Exponents far beyond the number of flows (gaps), where the base's rounding is amplified.
      ["100", [{ period: 1000, amount: "5000" }]],
      [
        "100",
        [
          { period: 1, amount: "10" },
          { period: 600, amount: "1000" },
        ],
      ],
      [
        "5000",
        [
          { period: 3, amount: "1" },
          { period: 5000, amount: "1000000000" },
        ],
      ],
    ];
    for (const [net, flows] of cases)
      expect(outcome(() => periodicIrr(net, flows))).toBe(
        outcome(() => referencePeriodic(net, flows)).replace(/^refused:.*$/, "refused:no_solution"),
      );
  });

  it("aprActualDates and aprNominalOnDates on 12 seeded loans", () => {
    const next = rng(7);
    for (let k = 0; k < 12; k++) {
      const n = [1, 3, 12, 24, 36, 60][k % 6]!;
      const l = loan(next, n);
      const flows = [...l.flows].sort((x, y) => x.period - y.period);
      const start = Date.UTC(2026, 0, 1 + Math.floor(next() * 365));
      let at = start;
      const dated: DatedFlow[] = [];
      const fractioned: FractionFlow[] = [];
      for (const f of flows) {
        const days = 15 + Math.floor(next() * 31);
        at += days * 86_400_000;
        dated.push({ on: new Date(at).toISOString().slice(0, 10), amount: f.amount });
        fractioned.push({ amount: f.amount, fraction: new D(days).div(365).toString() });
      }
      const on = new Date(start).toISOString().slice(0, 10);
      const d1 = outcome(() => aprActualDates(l.net, on, dated).apr);
      const d0 = outcome(() => referenceDates(l.net, on, dated));
      expect(same(d1, d0), `dated ${k}: ${d1} vs ${d0}`).toBe(true);
      const f1 = outcome(() => aprNominalOnDates(l.net, fractioned).apr);
      const f0 = outcome(() => referenceNominal(l.net, fractioned));
      expect(same(f1, f0), `nominal ${k}: ${f1} vs ${f0}`).toBe(true);
    }
  }, 120_000);
});

describe("the solve is fast for long loans (PR-UDF-091)", () => {
  const home = (n: number): KfsLoan => ({
    principal: "2500000",
    annualRate: "0.0875",
    frequency: "monthly",
    instalments: n,
    oneTimeCharges: [{ kind: "processing_fee", amount: "25000" }],
  });
  const ms = (f: () => unknown) => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };

  it("at least five times faster than 1.0.0 on 240 instalments", () => {
    const flows = Array.from({ length: 240 }, (_, i) => ({ period: i + 1, amount: "22093" }));
    periodicIrr("2475000", flows); // warm up
    const now = Math.min(...[0, 1, 2].map(() => ms(() => periodicIrr("2475000", flows))));
    const before = ms(() => referencePeriodic("2475000", flows));
    expect(now * 5).toBeLessThan(before);
  }, 60_000);

  it("a 360-instalment KFS check (kfsApr and kfsChecks) well inside a second", () => {
    kfsApr(home(24));
    const took = ms(() => {
      kfsApr(home(360));
      kfsChecks(home(360), true, 3);
    });
    // About 120 ms here; 1.0.0 took several seconds. The bound leaves room for a loaded runner.
    expect(took).toBeLessThan(1500);
  }, 60_000);
});
