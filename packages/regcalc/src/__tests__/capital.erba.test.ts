// SEC-ERBA (CAP 29 to 51), FinbyxCl's kernel tests ported one for one (PR-FBX-87; R1-D-420; its
// `packages/domain-kernel/src/capital/sec-erba.test.ts`, read-only at 6a10538). The figures are
// exact (owner decision 1): where FinbyxCl's kernel rounded a weight to six decimals of a per cent
// or an RWA to four decimals of a rupee for display, the exact figure is asserted (`2.7113` is
// `2.71125`; `80.0000` is `80`). Its `RangeError`s are `RegcalcError`s with the field named.
// Synthetic figures only.
import { describe, expect, it } from "vitest";
import {
  D,
  ERBA_LONG_GRADES,
  ERBA_SHORT_GRADES,
  ERBA_TABLES,
  RegcalcError,
  boundedMaturity,
  erbaTotal,
  secErba,
  securitisationCapital,
  trancheMaturity,
  tranchePoints,
  type Dec,
  type ErbaInput,
} from "../index.js";

const long = (grade: (typeof ERBA_LONG_GRADES)[number]) => ({ term: "LONG" as const, grade });
const short = (grade: (typeof ERBA_SHORT_GRADES)[number]) => ({ term: "SHORT" as const, grade });
const base = (o: Partial<ErbaInput> = {}): ErbaInput => ({
  exposure: "100",
  rating: long("AAA"),
  senior: true,
  attachment: "0.25",
  detachment: "1",
  maturityYears: "1",
  ...o,
});
const s = (d: Dec | null) => (d === null ? null : d.toString());
/** The result's figures as strings, for one comparison. */
const fig = (r: ReturnType<typeof secErba>) => ({
  method: r.method,
  table: r.table,
  maturityYears: s(r.maturityYears),
  thickness: s(r.thickness),
  maturityAdjustedPct: s(r.maturityAdjustedPct),
  thicknessAdjustedPct: s(r.thicknessAdjustedPct),
  riskWeightPct: s(r.riskWeightPct),
  rwa: s(r.rwa),
  citations: r.citations,
});
const refused = (f: () => unknown, reason: string, field: string) => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(RegcalcError);
    expect([(e as RegcalcError).reason, (e as RegcalcError).field]).toEqual([reason, field]);
    return;
  }
  expect.fail(`expected ${reason} on ${field}`);
};

describe("CAP 48: the illustration (pool 2,000; Notes A, B and C; M 3 years; non-STC)", () => {
  // The pool: Note A 1,500 senior, Note B 250, Note C 50, and 200 below them (2,000 in all).
  const pa = tranchePoints("2000", "1500", "0");
  const pb = tranchePoints("2000", "1750", "1500");
  const pc = tranchePoints("2000", "1800", "1750");
  const a = secErba({
    exposure: "1500",
    rating: long("AA+"),
    senior: true,
    ...pa,
    maturityYears: "3",
  });
  const b = secErba({
    exposure: "250",
    rating: long("AA-"),
    senior: false,
    ...pb,
    maturityYears: "3",
  });
  const c = secErba({
    exposure: "50",
    rating: long("BB+"),
    senior: false,
    ...pc,
    maturityYears: "3",
  });

  it("A and D as the text computes them (33, 34)", () => {
    expect([s(pa.attachment), s(pa.detachment)]).toEqual(["0.25", "1"]);
    expect([s(pb.attachment), s(pb.detachment)]).toEqual(["0.125", "0.25"]);
    expect([s(pc.attachment), s(pc.detachment)]).toEqual(["0.1", "0.125"]);
  });

  it("Note A, senior AA+: 15 % + (30 − 15) % × 2 ÷ 4 = 22.5 %, RWA 337.5", () => {
    expect(fig(a)).toEqual({
      method: "SEC_ERBA",
      table: "CAP 44",
      maturityYears: "3",
      thickness: "0.75",
      maturityAdjustedPct: "22.5",
      thicknessAdjustedPct: "22.5",
      riskWeightPct: "22.5",
      rwa: "337.5",
      citations: ["CAP 44", "CAP 45(i)", "CAP 47"],
    });
  });

  it("Note B, non-senior AA−, T 0.125: 40 % + (140 − 40) % × 2 ÷ 4 = 90 %, × (1 − 0.125) = 78.75 %, RWA 196.875", () => {
    expect(fig(b)).toMatchObject({
      thickness: "0.125",
      maturityAdjustedPct: "90",
      thicknessAdjustedPct: "78.75",
      riskWeightPct: "78.75",
      rwa: "196.875",
      citations: ["CAP 44", "CAP 45(i)", "CAP 45(ii)", "CAP 47"],
    });
  });

  it("Note C, non-senior BB+, T 0.025: 470 % + (580 − 470) % × 2 ÷ 4 = 525 %, × (1 − 0.025) = 511.875 %, RWA 255.9375", () => {
    expect(fig(c)).toMatchObject({
      thickness: "0.025",
      maturityAdjustedPct: "525",
      thicknessAdjustedPct: "511.875",
      riskWeightPct: "511.875",
      rwa: "255.9375",
    });
  });

  it("the total is 790.3125; the printed 790.315 is the text's own sum with Note C printed at 255.94 (owner decision 2)", () => {
    expect(s(erbaTotal([a, b, c]))).toBe("790.3125");
    const printedC = c.rwa!.toDecimalPlaces(2, D.ROUND_HALF_UP);
    expect(printedC.toFixed(2)).toBe("255.94");
    expect(a.rwa!.plus(b.rwa!).plus(printedC).toFixed(3)).toBe("790.315");
  });
});

describe("the tables as filed (42, 44, 49, 50)", () => {
  it("every long-term grade has a row in both tables, and the CCC row covers CCC+, CCC and CCC−", () => {
    expect(ERBA_LONG_GRADES).toHaveLength(20);
    for (const g of ERBA_LONG_GRADES) {
      expect(ERBA_TABLES.long.weights[g]).toBeDefined();
      expect(ERBA_TABLES.stcLong.weights[g]).toBeDefined();
    }
    expect(ERBA_TABLES.long.weights["CCC+"]).toEqual(ERBA_TABLES.long.weights["CCC-"]);
    expect(ERBA_TABLES.long.weights.BBB).toEqual({
      senior1: "90",
      senior5: "105",
      nonSenior1: "220",
      nonSenior5: "310",
    });
    expect(ERBA_TABLES.stcLong.weights.BB).toEqual({
      senior1: "135",
      senior5: "155",
      nonSenior1: "535",
      nonSenior5: "655",
    });
    expect(ERBA_TABLES.long.weights["BELOW_CCC-"].senior1).toBe("1250");
  });

  it("every row rises with maturity and with subordination, never above 1,250 %", () => {
    for (const t of [ERBA_TABLES.long.weights, ERBA_TABLES.stcLong.weights])
      for (const g of ERBA_LONG_GRADES) {
        const r = t[g];
        const [s1, s5, n1, n5] = [r.senior1, r.senior5, r.nonSenior1, r.nonSenior5].map(Number);
        expect(s5! >= s1! && n5! >= n1! && n1! >= s1! && n5! >= s5!, g).toBe(true);
        expect(Math.max(s1!, s5!, n1!, n5!), g).toBeLessThanOrEqual(1250);
      }
  });

  it.each([
    ["A1+", "15", "10"],
    ["A1", "15", "10"],
    ["A2", "50", "30"],
    ["A3", "100", "60"],
    ["OTHER", "1250", "1250"],
  ] as const)("short-term %s: %s per cent (42); STC %s per cent (49)", (g, w, stcW) => {
    expect(fig(secErba(base({ rating: short(g) })))).toMatchObject({
      table: "CAP 42",
      riskWeightPct: w,
      citations: ["CAP 42", "CAP 47"],
    });
    expect(fig(secErba(base({ rating: short(g), stc: true })))).toMatchObject({
      table: "CAP 49",
      riskWeightPct: stcW,
    });
  });

  it("a short-term A1+ exposure at 15 %: no maturity or thickness adjustment", () => {
    const r = secErba(
      base({
        rating: short("A1+"),
        senior: false,
        maturityYears: "4",
        attachment: "0.1",
        detachment: "0.2",
      }),
    );
    expect(fig(r)).toMatchObject({
      maturityAdjustedPct: "15",
      thicknessAdjustedPct: "15",
      riskWeightPct: "15",
      rwa: "15",
    });
  });
});

describe("maturity (38, 45(i))", () => {
  it("MT floored at one year and capped at five", () => {
    expect(s(boundedMaturity("0.4"))).toBe("1");
    expect(s(boundedMaturity("7"))).toBe("5");
    expect(s(boundedMaturity("2.5"))).toBe("2.5");
    refused(() => boundedMaturity("0"), "input_out_of_range", "maturityYears");
    refused(() => boundedMaturity("2y"), "input_invalid", "maturityYears");
  });

  it("interpolated linearly: one year, five years, beyond five and below one", () => {
    const at = (m: string) =>
      s(secErba(base({ rating: long("A"), maturityYears: m })).riskWeightPct);
    expect(at("1")).toBe("50");
    expect(at("5")).toBe("65");
    expect(at("9")).toBe("65");
    expect(at("0.5")).toBe("50");
    expect(at("2")).toBe("53.75");
  });

  it("a repeating weight is kept exact (FinbyxCl reported it to six decimals; the product rounds for display)", () => {
    const r = secErba(
      base({ rating: long("A"), maturityYears: "1.333333333333333333333333333333" }),
    );
    expect(r.riskWeightPct!.toDecimalPlaces(6, D.ROUND_HALF_UP).toString()).toBe("51.25");
    expect(r.riskWeightPct!.eq("51.25")).toBe(false);
    const t = secErba(base({ exposure: "3", rating: long("BBB"), maturityYears: "1.1" }));
    expect([s(t.riskWeightPct), s(t.rwa)]).toEqual(["90.375", "2.71125"]);
    expect(t.rwa!.toFixed(4, D.ROUND_HALF_UP)).toBe("2.7113");
  });

  it("the rupee-weighted average of the contractual cash flows (38(i)) and the final legal maturity (38(ii))", () => {
    expect(
      s(
        trancheMaturity({
          flows: [
            { years: "1", amount: "60" },
            { years: "3", amount: "40" },
          ],
        }),
      ),
    ).toBe("1.8");
    expect(s(trancheMaturity({ finalLegalYears: "6" }))).toBe("5");
    expect(s(trancheMaturity({ finalLegalYears: "0.5" }))).toBe("0.6");
    refused(() => trancheMaturity({ flows: [] }), "input_out_of_range", "flows");
    refused(
      () => trancheMaturity({ flows: [{ years: "1", amount: "0" }] }),
      "input_out_of_range",
      "flows",
    );
    refused(
      () => trancheMaturity({ flows: [{ years: "-1", amount: "5" }] }),
      "input_out_of_range",
      "flows[0].years",
    );
    refused(
      () => trancheMaturity({ flows: [{ years: "1", amount: "-5" }] }),
      "input_out_of_range",
      "flows[0].amount",
    );
    refused(
      () => trancheMaturity({ finalLegalYears: "0" }),
      "input_out_of_range",
      "finalLegalYears",
    );
  });
});

describe("thickness (45(ii)) and the floors (47, 51)", () => {
  it("T capped at 50 %: a thick non-senior tranche is halved, then held at the senior weight (47)", () => {
    // AAA non-senior at one year 15 %, × (1 − 0.5) = 7.5 %: floored at 15 % (47), the senior weight also 15 %.
    const r = secErba(base({ senior: false, attachment: "0.1", detachment: "0.8" }));
    expect(fig(r)).toMatchObject({ thicknessAdjustedPct: "7.5", riskWeightPct: "15" });
    // BBB− non-senior at five years 420 %, T 0.6 → 210 %: above the 15 % floor, above the senior 140 %.
    const t = secErba(
      base({
        rating: long("BBB-"),
        senior: false,
        attachment: "0.2",
        detachment: "0.8",
        maturityYears: "5",
      }),
    );
    expect(fig(t)).toMatchObject({ thicknessAdjustedPct: "210", riskWeightPct: "210" });
  });

  it("a non-senior weight below the senior one of the same rating and maturity is raised to it (47)", () => {
    // A thick AA+ non-senior tranche at one year: 15 % × (1 − 0.5) = 7.5 %, below the senior 15 %: raised to 15 %.
    const r = secErba(
      base({ rating: long("AA+"), senior: false, attachment: "0", detachment: "0.9" }),
    );
    expect(fig(r)).toMatchObject({ thicknessAdjustedPct: "7.5", riskWeightPct: "15" });
    // A thick STC AAA non-senior tranche at one year: 15 % × 0.5 = 7.5 %, held at the non-senior STC floor of 15 % (51).
    const t = secErba(
      base({ rating: long("AAA"), senior: false, stc: true, attachment: "0", detachment: "0.9" }),
    );
    expect(fig(t)).toMatchObject({
      table: "CAP 50",
      riskWeightPct: "15",
      citations: ["CAP 50", "CAP 45(i)", "CAP 45(ii)", "CAP 51"],
    });
  });

  it("para 47's senior floor applies to STC as well (owner decision 3) [OWNER-DECIDED 30 Dec 2026, on research]", () => {
    // STC A+ at one year, a thick non-senior tranche: 35 % × (1 − 0.5) = 17.5 %, above para 51's
    // 15 % non-senior floor but below the STC senior weight of 20 %: raised to 20 %. Without the
    // senior floor (paras 49 to 51 do not repeat it) the weight would be 17.5 %.
    const r = secErba(
      base({ rating: long("A+"), senior: false, stc: true, attachment: "0", detachment: "0.9" }),
    );
    expect(fig(r)).toMatchObject({
      table: "CAP 50",
      thicknessAdjustedPct: "17.5",
      riskWeightPct: "20",
    });
  });

  it("a weight below 15 % floored (47); STC senior at 10 % (51)", () => {
    expect(s(secErba(base({ stc: true })).riskWeightPct)).toBe("10");
    expect(ERBA_TABLES.floors).toMatchObject({ nonStc: "15", stcSenior: "10", stcNonSenior: "15" });
    // STC short-term A1+ non-senior: 10 %, floored at 15 % (51).
    expect(s(secErba(base({ rating: short("A1+"), stc: true, senior: false })).riskWeightPct)).toBe(
      "15",
    );
  });
});

describe("unrated (29) and the caps (30 to 32)", () => {
  it("an unrated exposure reads no weight: its capital is the exposure (29)", () => {
    const r = secErba(base({ rating: null, exposure: "80" }));
    expect(fig(r)).toMatchObject({
      method: "UNRATED",
      table: null,
      riskWeightPct: null,
      rwa: null,
      citations: ["CAP 29"],
    });
    const k = securitisationCapital([{ exposure: "80", result: r }], "15");
    expect([k.positions.map(s), s(k.total), k.bound]).toEqual([["80"], "80", "NONE"]);
  });

  it("a rated position at RWA × the minimum CRAR, capped at its exposure (30)", () => {
    const r = secErba(base({ exposure: "50", rating: long("BELOW_CCC-") }));
    expect(s(r.rwa)).toBe("625");
    // 625 × 15 % = 93.75, capped at the exposure of 50 (30); AAA senior 100 at 15 % RW → RWA 15 → capital 2.25.
    const aaa = secErba(base());
    const k = securitisationCapital(
      [
        { exposure: "50", result: r },
        { exposure: "100", result: aaa },
      ],
      "15",
    );
    expect([k.positions.map(s), s(k.total), k.bound]).toEqual([["50", "2.25"], "52.25", "NONE"]);
  });

  it("an originator's total capped at the unsecuritised pool's charge (31); with implicit support at least that (32)", () => {
    const r = secErba(base({ rating: null, exposure: "80" }));
    const pos = [{ exposure: "80", result: r }];
    const capped = securitisationCapital(pos, "15", { originatorPoolCharge: "60" });
    expect([s(capped.total), capped.bound]).toEqual(["60", "CAP 31"]);
    expect(securitisationCapital(pos, "15", { originatorPoolCharge: "90" }).bound).toBe("NONE");
    const supported = securitisationCapital(pos, "15", {
      originatorPoolCharge: "60",
      implicitSupportPoolCharge: "300",
    });
    expect([s(supported.total), supported.bound]).toEqual(["300", "CAP 32"]);
    expect(securitisationCapital(pos, "15", { implicitSupportPoolCharge: "10" }).bound).toBe(
      "NONE",
    );
    refused(() => securitisationCapital(pos, "0"), "input_out_of_range", "crarMinPct");
  });

  it("an unrated exposure is left out of the RWA total", () => {
    expect(s(erbaTotal([secErba(base({ rating: null })), secErba(base())]))).toBe("15");
  });
});

describe("inputs refused", () => {
  it("A, D, the exposure and the pool", () => {
    refused(() => secErba(base({ exposure: "-1" })), "input_out_of_range", "exposure");
    refused(
      () => secErba(base({ attachment: "0.5", detachment: "0.5" })),
      "input_out_of_range",
      "attachment",
    );
    refused(() => secErba(base({ attachment: "-0.1" })), "input_out_of_range", "attachment");
    refused(() => secErba(base({ detachment: "1.1" })), "input_out_of_range", "attachment");
    refused(() => tranchePoints("0", "1", "0"), "input_out_of_range", "pool");
    refused(() => tranchePoints("100", "10", "20"), "input_out_of_range", "senior");
    const p = tranchePoints("100", "150", "120");
    expect([s(p.attachment), s(p.detachment)]).toEqual(["0", "0"]);
  });

  it("a grade that is not in the tables, and a float (beyond FinbyxCl's tests)", () => {
    refused(
      () =>
        secErba(
          base({ rating: { term: "LONG", grade: "AAAA" } as unknown as ErbaInput["rating"] }),
        ),
      "input_invalid",
      "rating",
    );
    refused(
      () => secErba(base({ exposure: 100 as unknown as string })),
      "input_invalid",
      "exposure",
    );
  });
});
