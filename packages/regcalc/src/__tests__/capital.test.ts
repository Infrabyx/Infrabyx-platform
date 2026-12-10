// CAP 18's risk-weighted assets (PR-FBX-87; R1-D-420): every row of the 18(1) and 18(4) tables
// read from the pack, 18(2)(i) to (iv) one test each, CAP's 18(2)(iv)(e) scheme examples and
// ECLGS 5.0 as tests (owner decision 4), the current exposure method gross, netted and exempt, the
// high-quality infrastructure proviso, and the pack's tightening (owner decision 5). Every figure
// is worked by hand from the filed text; synthetic amounts only.
import { describe, expect, it } from "vitest";
import {
  CAP_CCF_ROWS,
  CAP_ON_BALANCE_ROWS,
  CAP_RW_PACK,
  RegcalcError,
  capitalPack,
  capitalRiskWeights,
  secErba,
  tightenCapitalPack,
  type CapitalInput,
  type CapitalLine,
  type CapitalPack,
  type CemContract,
  type Dec,
} from "../index.js";

const s = (d: Dec | null | undefined) => (d === null || d === undefined ? null : d.toString());
const run = (lines: CapitalLine[], o: Partial<CapitalInput> = {}, pack?: CapitalPack) =>
  capitalRiskWeights({ asOf: "2026-09-30", lines, ...o }, pack);
const one = (line: CapitalLine, o: Partial<CapitalInput> = {}, pack?: CapitalPack) =>
  run([line], o, pack).lines[0]!;
const refused = (f: () => unknown, reason: string, field: string, message?: RegExp) => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(RegcalcError);
    expect([(e as RegcalcError).reason, (e as RegcalcError).field]).toEqual([reason, field]);
    if (message) expect((e as Error).message).toMatch(message);
    return;
  }
  expect.fail(`expected ${reason} on ${field}`);
};
const loan = (row: string, amount = "1000", o: object = {}): CapitalLine =>
  ({ kind: "ON_BALANCE", id: "L", row, amount, ...o }) as CapitalLine;

describe("CAP 18(1): the on-balance table as filed", () => {
  // Typed again from the filed table, not read from the pack, so a changed figure fails here.
  const FILED: Record<string, string> = {
    "1": "0",
    "2(a)": "0",
    "2(b)": "20",
    "2(c)": "100",
    "2(d)": "100",
    "2(e)(i)": "75",
    "2(e)(ii)": "50",
    "3(a)": "100",
    "3(b)": "100",
    "3(c)": "0",
    "3(d)": "0",
    "3(e)": "100",
    "3(e)(i)": "125",
    "3(e)(ii)": "125",
    "3(f)": "100",
    "3(g)": "100",
    "4(a)": "100",
    "4(b)": "100",
    "4(c)": "100",
    "5(a)": "0",
    "5(b)": "0",
    "5(c)": "0",
    "5(d)": "100",
    "6(a)": "0",
    "6(b)": "0",
    "6(c)": "0",
    "6(d)": "20",
    "6(e)": "100",
  };

  it("has every serial number of the table, and no other", () => {
    expect([...CAP_ON_BALANCE_ROWS].sort()).toEqual(Object.keys(FILED).sort());
  });

  it.each(Object.entries(FILED))(
    "Sr. %s at %s per cent: 1,000 → RWA = 10 × the weight",
    (row, w) => {
      const r = one(loan(row));
      expect([s(r.weightPct), s(r.rwa), r.citations[0]]).toEqual([
        w,
        String(Number(w) * 10),
        `CAP 18(1) Sr. ${row}`,
      ]);
    },
  );

  it("an unknown serial number is refused", () => {
    refused(() => one(loan("3(h)")), "input_invalid", "lines[0].row");
  });
});

describe("CAP 18(2)(i) to (iii): netting, deducted assets and set-off", () => {
  it("(i) netted only by the provisions made against the asset", () => {
    const r = one(loan("3(e)", "1000", { provisions: "150" }));
    expect([s(r.exposure), s(r.rwa)]).toEqual(["850", "850"]);
    expect(r.citations).toContain("CAP 18(2)(i)");
  });

  it("(ii) an asset deducted from owned fund at 0 %", () => {
    const r = one(loan("2(d)", "500", { deductedFromOwnedFund: true }));
    expect([s(r.weightPct), s(r.rwa)]).toEqual(["0", "0"]);
    expect(r.citations).toContain("CAP 18(2)(ii)");
    refused(
      () =>
        one(
          loan("2(d)", "500", {
            deductedFromOwnedFund: true,
            guarantee: { maxPermissibleClaim: "1" },
          }),
        ),
      "input_invalid",
      "lines[0].deductedFromOwnedFund",
    );
  });

  it("(iii) cash margin, caution money or security deposits with a right of set-off netted; never below 0", () => {
    const r = one(loan("3(e)(i)", "1000", { setOff: "200" }));
    expect([s(r.exposure), s(r.rwa)]).toEqual(["800", "1000"]);
    expect(r.citations).toContain("CAP 18(2)(iii)");
    expect(s(one(loan("3(e)", "100", { setOff: "250" })).exposure)).toBe("0");
  });
});

describe("CAP 18(2)(iv): credit-guarantee cover (the product supplies the claim, owner decision 4)", () => {
  const crar = { crarMinPct: "15" };

  it("(b) 0 % up to the maximum permissible claim, the rest at the counterparty's weight", () => {
    const r = one(loan("3(e)", "1000", { guarantee: { maxPermissibleClaim: "700" } }));
    expect([s(r.rwa), s(r.deduction), s(r.guarantee?.covered), s(r.guarantee?.residual)]).toEqual([
      "300",
      "0",
      "700",
      "300",
    ]);
    expect(r.citations).toContain("CAP 18(2)(iv)(b)");
    // A claim above the exposure covers the exposure, no more.
    expect(s(one(loan("3(e)", "1000", { guarantee: { maxPermissibleClaim: "5000" } })).rwa)).toBe(
      "0",
    );
  });

  it("(e)1 CGFSF: first loss 10 % deducted, 60 % (NCGTC's two thirds of the rest) at 0 %, 30 % at the counterparty's weight", () => {
    // Amount in default 1,000: deduction 100; RWA 300. Charge 100 + 300 × 15 % = 145, below the
    // unguaranteed 150: not capped.
    const r = one(
      loan("3(e)", "1000", {
        guarantee: { scheme: "CGFSF", maxPermissibleClaim: "600", firstLoss: "100" },
      }),
      crar,
    );
    expect([s(r.rwa), s(r.deduction), r.guarantee?.capped]).toEqual(["300", "100", false]);
    expect(r.citations).toContain("CAP 18(2)(iv)(c)");
  });

  it("(e)2 CGFSD: the entire amount in default at the counterparty's weight", () => {
    const r = one(
      loan("3(e)", "1000", { guarantee: { scheme: "CGFSD", maxPermissibleClaim: "0" } }),
    );
    expect(s(r.rwa)).toBe("1000");
  });

  it("(e)3 CGFMU: first loss 3 %; 72.75 % at 0 % up to (15 % × CP − C) × SLA ÷ CP; the cap of (c) then binds", () => {
    // An account of SLA 100 in default for 100; CP 10,000, C 1,000: (1,500 − 1,000) × 100 ÷ 10,000
    // = 5, below 72.75, so the claim is 5. Deduction 3, residual 92 at 100 %: the charge is
    // 3 + 92 × 15 % = 16.8, above the unguaranteed 100 × 15 % = 15, so the line is taken as
    // unguaranteed (RWA 100, no deduction).
    const claim = Math.min(72.75, ((0.15 * 10000 - 1000) * 100) / 10000);
    expect(claim).toBe(5);
    const r = one(
      loan("3(e)", "100", {
        guarantee: { scheme: "CGFMU", maxPermissibleClaim: String(claim), firstLoss: "3" },
      }),
      crar,
    );
    expect([s(r.rwa), s(r.deduction), r.guarantee?.capped]).toEqual(["100", "0", true]);
  });

  it("(e)4 CGTMSE: up to ₹5 lakh, 85 % of the amount in default up to ₹4.25 lakh at 0 %", () => {
    const r = one(
      loan("3(e)", "400000", { guarantee: { scheme: "CGTMSE", maxPermissibleClaim: "340000" } }),
    );
    expect(s(r.rwa)).toBe("60000");
  });

  it("(f) ECLGS 5.0: 0 % on 75 % of the guaranteed portion", () => {
    const r = one(
      loan("3(e)", "1000", { guarantee: { scheme: "ECLGS 5.0", maxPermissibleClaim: "750" } }),
    );
    expect(s(r.rwa)).toBe("250");
  });

  it("a first-loss part needs the minimum CRAR for (c)'s cap", () => {
    refused(
      () =>
        one(loan("3(e)", "1000", { guarantee: { maxPermissibleClaim: "600", firstLoss: "100" } })),
      "input_invalid",
      "crarMinPct",
    );
  });
});

describe("CAP 18(1) 2(e): the high-quality infrastructure rows' transitional proviso", () => {
  const infra = (o: object) => loan("2(e)(i)", "1000", o);

  it("the extant lower weight until the next review or renewal", () => {
    const r = one(infra({ extant: { weightPct: "50", nextReviewOn: "2026-12-31" } }));
    expect([s(r.weightPct), s(r.rwa)]).toEqual(["50", "500"]);
    expect(r.citations).toContain("CAP 18(1) Sr. 2(e), third proviso");
  });

  it("refused after the next review or renewal, or after 31 Mar 2027, whichever is earlier", () => {
    refused(
      () => one(infra({ extant: { weightPct: "50", nextReviewOn: "2026-06-30" } })),
      "input_out_of_range",
      "lines[0].extant",
      /ended on 2026-06-30/,
    );
    refused(
      () =>
        one(infra({ extant: { weightPct: "50", nextReviewOn: "2027-12-31" } }), {
          asOf: "2027-04-01",
        }),
      "input_out_of_range",
      "lines[0].extant",
      /ended on 2027-03-31/,
    );
    expect(
      s(
        one(infra({ extant: { weightPct: "50", nextReviewOn: "2027-12-31" } }), {
          asOf: "2027-03-31",
        }).rwa,
      ),
    ).toBe("500");
  });

  it("only a lower weight, and only on rows 2(e)(i) and (ii)", () => {
    refused(
      () => one(infra({ extant: { weightPct: "75", nextReviewOn: "2026-12-31" } })),
      "input_out_of_range",
      "lines[0].extant.weightPct",
    );
    refused(
      () => one(loan("3(e)", "1000", { extant: { weightPct: "50", nextReviewOn: "2026-12-31" } })),
      "input_invalid",
      "lines[0].extant",
    );
  });
});

describe("CAP 18(3) to (5): non-market off-balance items", () => {
  const FILED: Record<string, string> = {
    "1": "100",
    "2": "50",
    "3": "100",
    "4": "100",
    "5": "100",
    "6": "100",
    "7": "100",
    "8": "100",
    "9(i)": "20",
    "9(ii)": "50",
    "10": "0",
    "11(a)": "100",
    "11(b)": "50",
    "12": "100",
    "13": "100",
    "14": "50",
  };

  it("has every serial number of the 18(4) table, and no other", () => {
    expect([...CAP_CCF_ROWS].sort()).toEqual(Object.keys(FILED).sort());
  });

  it.each(Object.entries(FILED))(
    "Sr. %s, CCF %s per cent, a bank at 20 %: 1,000 → RWA = 2 × the CCF",
    (row, ccf) => {
      const r = one({
        kind: "OFF_BALANCE",
        id: "O",
        instrument: row as never,
        amount: "1000",
        counterparty: "BANK",
      });
      expect([s(r.ccfPct), s(r.exposure), s(r.rwa)]).toEqual([
        ccf,
        String(Number(ccf) * 10),
        String(Number(ccf) * 2),
      ]);
    },
  );

  it("(3)(ii) the counterparty's weight: government 0 %, bank 20 %, others 100 %; (5)(i) cash margin first", () => {
    const at = (counterparty: "GOVERNMENT" | "BANK" | "OTHER") =>
      s(
        one({
          kind: "OFF_BALANCE",
          id: "O",
          instrument: "1",
          amount: "1000",
          cashMargin: "200",
          counterparty,
        }).rwa,
      );
    expect([at("GOVERNMENT"), at("BANK"), at("OTHER")]).toEqual(["0", "160", "800"]);
  });
});

describe("CAP 18(7) to (9): the current exposure method", () => {
  const ir = (o: Partial<CemContract> = {}): CemContract => ({
    type: "INTEREST_RATE",
    notional: "1000",
    markToMarket: "0",
    residualYears: "3",
    ...o,
  });
  const mkt = (contracts: CemContract[], o: object = {}): CapitalLine =>
    ({ kind: "MARKET", id: "M", counterparty: "OTHER", contracts, ...o }) as CapitalLine;

  it("gross: positive values not netted with negative ones, plus each add-on by kind and residual maturity", () => {
    // IR 3 years, +10: add-on 1 % of 1,000 = 10. FX half a year, −5: 2 % of 500 = 10. IR 7 years, +0: 3 % = 30.
    const r = one(
      mkt([
        ir({ markToMarket: "10" }),
        { type: "FX_GOLD", notional: "500", markToMarket: "-5", residualYears: "0.5" },
        ir({ residualYears: "7" }),
      ]),
    );
    expect([s(r.cem?.currentExposure), s(r.cem?.addOn), s(r.exposure), s(r.rwa)]).toEqual([
      "10",
      "50",
      "60",
      "60",
    ]);
  });

  it.each([
    ["INTEREST_RATE", "1", "5"],
    ["INTEREST_RATE", "5", "10"],
    ["INTEREST_RATE", "5.01", "30"],
    ["FX_GOLD", "1", "20"],
    ["FX_GOLD", "5", "100"],
    ["FX_GOLD", "6", "150"],
  ] as const)("18(8)(iii): %s at %s years on 1,000 adds %s", (type, years, addOn) => {
    expect(
      s(one(mkt([{ type, notional: "1000", markToMarket: "0", residualYears: years }])).cem?.addOn),
    ).toBe(addOn);
  });

  it("18(8)(iv): multiple exchanges, the reset floor, floating / floating swaps and effective notional", () => {
    // (a) three remaining payments triple the add-on.
    expect(s(one(mkt([ir({ remainingPayments: 3 })])).cem?.addOn)).toBe("30");
    // (b) reset to zero in half a year: the one-year band (0.5 %), floored at 1 % as more than a year remains.
    expect(s(one(mkt([ir({ nextResetYears: "0.5" })])).cem?.addOn)).toBe("10");
    expect(s(one(mkt([ir({ residualYears: "1", nextResetYears: "0.5" })])).cem?.addOn)).toBe("5");
    // (c) no PFE for a single currency floating / floating swap; its value still counts.
    const ff = one(mkt([ir({ floatingFloating: true, markToMarket: "4" })]));
    expect([s(ff.cem?.addOn), s(ff.exposure)]).toEqual(["0", "4"]);
    refused(
      () =>
        one(
          mkt([
            {
              type: "FX_GOLD",
              notional: "1",
              markToMarket: "0",
              residualYears: "1",
              floatingFloating: true,
            },
          ]),
        ),
      "input_invalid",
      "lines[0].contracts[0].floatingFloating",
    );
  });

  it("18(8)(v) with an effective netting contract: net replacement cost and ANet = 0.4 AGross + 0.6 NGR AGross", () => {
    // +30 (3 years, add-on 10) and −20 (7 years, add-on 30): gross RC 30, net RC 10, NGR 1/3,
    // AGross 40, ANet = 16 + 8 = 24; the credit equivalent 34.
    const r = one(
      mkt([ir({ markToMarket: "30" }), ir({ markToMarket: "-20", residualYears: "7" })], {
        netting: true,
      }),
    );
    expect([s(r.cem?.currentExposure), s(r.cem?.addOnGross), s(r.exposure), s(r.rwa)]).toEqual([
      "10",
      "40",
      "34",
      "34",
    ]);
    expect(r.cem?.ngr?.toFixed(6)).toBe("0.333333");
    expect(r.citations).toEqual(expect.arrayContaining(["CAP 18(8)(v)", "CAP 18(9)"]));
    // No positive value at all: NGR taken as 1, the gross add-on kept in full.
    const none = one(mkt([ir({ markToMarket: "-5" })], { netting: true }));
    expect([s(none.cem?.ngr), s(none.exposure)]).toEqual(["1", "10"]);
  });

  it("18(7)(iv) exchange-traded, margined contracts exempt; (v) a CCP at zero exposure", () => {
    const r = one(
      mkt([ir({ exchangeTraded: true, markToMarket: "50" }), ir({ markToMarket: "5" })]),
    );
    expect([s(r.exposure), r.citations.includes("CAP 18(7)(iv)")]).toEqual(["15", true]);
    const c = one(mkt([ir({ markToMarket: "50" })], { centralCounterparty: true }));
    expect([s(c.exposure), s(c.rwa), c.citations[0]]).toEqual(["0", "0", "CAP 18(7)(v)"]);
  });
});

describe("what is not modelled (owner decision 6), and the book's totals", () => {
  it.each([
    ["CDS", /18\(11\)/],
    ["PCE", /18\(6\)/],
    ["REPO_CORPORATE_DEBT", /18\(10\)/],
    ["CCP_COLLATERAL", /18\(7\)\(vi\)/],
  ])("a %s line is refused by name", (kind, msg) => {
    refused(
      () => run([{ kind, id: "X" } as unknown as CapitalLine]),
      "input_invalid",
      "lines[0].kind",
      msg,
    );
  });

  it("a CDS contract inside a market line is refused too", () => {
    refused(
      () =>
        one({
          kind: "MARKET",
          id: "M",
          counterparty: "BANK",
          contracts: [
            { type: "CDS" as never, notional: "1", markToMarket: "0", residualYears: "1" },
          ],
        }),
      "input_invalid",
      "lines[0].contracts[0].type",
      /18\(11\)/,
    );
  });

  it("a date before the pack is in force, a second line with the same id, a float", () => {
    refused(() => run([], { asOf: "2026-03-31" }), "rule_pack_not_in_force", "asOf");
    refused(() => run([loan("1"), loan("1")]), "input_invalid", "lines[1].id");
    refused(() => one(loan("1", 1000 as unknown as string)), "input_invalid", "lines[0].amount");
  });

  it("the RWA by kind and in total, and the deductions", () => {
    const r = run(
      [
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
          row: "3(e)",
          amount: "1000",
          guarantee: { maxPermissibleClaim: "600", firstLoss: "100" },
        },
        { kind: "OFF_BALANCE", id: "D", instrument: "9(ii)", amount: "200", counterparty: "BANK" },
        {
          kind: "MARKET",
          id: "E",
          counterparty: "BANK",
          contracts: [
            { type: "INTEREST_RATE", notional: "1000", markToMarket: "10", residualYears: "3" },
          ],
        },
      ],
      { crarMinPct: "15" },
    );
    expect([
      s(r.rwa.onBalance),
      s(r.rwa.offBalance),
      s(r.rwa.market),
      s(r.rwa.total),
      s(r.deductions),
    ]).toEqual([
      "1650", // 850 + 500 + 300
      "20", // 200 × 50 % × 20 %
      "4", // (10 + 10) × 20 %
      "1674",
      "100",
    ]);
    expect(r.pack).toEqual({ id: "rbi-cap-18-rw", version: "1.0.0", overridden: [] });
  });
});

/** A copy of the pack a test may change. */
type Mutable = {
  ccf: Record<string, { ccfPct: string }>;
  onBalance: Record<string, { weightPct: string; label: string }>;
  hqInfraExtantUntil: string;
};

describe("the pack: a tenant may tighten, never loosen (owner decision 5)", () => {
  it("the Directions' own pack is checked and in force from 1 Apr 2026", () => {
    expect(capitalPack()).toBe(CAP_RW_PACK);
    expect(CAP_RW_PACK.effectiveFrom).toBe("2026-04-01");
    expect(Object.isFrozen(CAP_RW_PACK.onBalance["3(e)"])).toBe(true);
  });

  it("a raised weight, CCF, add-on and ERBA floor are taken and listed", () => {
    const p = tightenCapitalPack(CAP_RW_PACK, {
      id: "tenant-cap",
      version: "1.0.0",
      onBalance: { "3(e)": { weightPct: "110" } },
      ccf: { "9(i)": { ccfPct: "30" } },
      addOns: { FX_GOLD: { upTo1: "2.5" } },
      erba: { floors: { nonStc: "20" } },
    });
    expect(p.overridden).toEqual([
      "addOns.FX_GOLD.upTo1",
      "ccf.9(i).ccfPct",
      "erba.floors.nonStc",
      "onBalance.3(e).weightPct",
    ]);
    expect(s(one(loan("3(e)"), {}, p).rwa)).toBe("1100");
    expect(
      s(
        secErba(
          {
            exposure: "100",
            rating: { term: "LONG", grade: "AAA" },
            senior: true,
            attachment: "0",
            detachment: "1",
            maturityYears: "1",
          },
          p,
        ).riskWeightPct,
      ),
    ).toBe("20");
    expect(run([], {}, p).pack).toMatchObject({ id: "tenant-cap", overridden: p.overridden });
    // A tightened pack can be tightened again, never back.
    refused(
      () => tightenCapitalPack(p, { onBalance: { "3(e)": { weightPct: "105" } } }),
      "rule_pack_invalid",
      "pack.onBalance.3(e).weightPct",
      /looser than the pack it tightens/,
    );
  });

  it("a lower figure, a fixed field, or an unknown one is refused with its path", () => {
    refused(
      () => tightenCapitalPack(CAP_RW_PACK, { counterpartyWeights: { BANK: "10" } }),
      "rule_pack_invalid",
      "pack.counterpartyWeights.BANK",
    );
    refused(
      () => tightenCapitalPack(CAP_RW_PACK, { erba: { thicknessCap: "0.6" } }),
      "rule_pack_invalid",
      "pack.erba.thicknessCap",
      /not a figure a tenant may set/,
    );
    refused(
      () =>
        tightenCapitalPack(CAP_RW_PACK, { onBalance: { "9(z)": { weightPct: "100" } } } as never),
      "rule_pack_invalid",
      "pack.onBalance.9(z).weightPct",
    );
  });

  it("a pack built by hand is checked against the Directions' figures", () => {
    const raw = JSON.parse(JSON.stringify(CAP_RW_PACK)) as Mutable;
    raw.ccf["14"]!.ccfPct = "40";
    refused(
      () => capitalPack(raw),
      "rule_pack_invalid",
      "pack.ccf.14.ccfPct",
      /looser than the Directions/,
    );
    const fixed = JSON.parse(JSON.stringify(CAP_RW_PACK)) as Mutable;
    fixed.hqInfraExtantUntil = "2028-03-31";
    refused(
      () => capitalPack(fixed),
      "rule_pack_invalid",
      "pack.hqInfraExtantUntil",
      /fixed by the Directions/,
    );
    const extra = JSON.parse(JSON.stringify(CAP_RW_PACK)) as Mutable;
    extra.onBalance["7(a)"] = { weightPct: "100", label: "x" };
    refused(() => capitalPack(extra), "rule_pack_invalid", "pack.onBalance.7(a).weightPct");
  });
});
