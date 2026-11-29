// PR-FBX-60 (FinbyxCl; owner, R1-D-337 (4); R1-D-340): the APR on actual dates annualised as the
// RBC Annex illustration annualises (Finbyx owner answer #192 (d)), beside `aprActualDates`. The
// contract cases are the two products' oracle tests: FinbyxCl's APR-G1 to APR-G6 and its
// no-charge cases (flows from its schedule engine, `fixtures/fbx-apr-on-dates.json`), and
// UdofinCl's APR check golden cases on the Annex loan.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import {
  D,
  aprActualDates,
  aprEqualPeriods,
  aprNominalOnDates,
  equatedInstalment,
  kfsApr,
  kfsAprOnDates,
  type FractionFlow,
} from "../index.js";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const raw = readFileSync(new URL("fbx-apr-on-dates.json", FIXTURES));
interface Case {
  id: string;
  convention: string;
  disbursedOn: string;
  principal: string;
  flows: { amount: string; fraction: string }[];
  free: { aprPct: string; finbyxIrr: string; monthlyPct?: string };
  charged?: { fee: string; aprPct: string; finbyxIrr: string; monthlyPct: string };
}
const { cases } = JSON.parse(raw.toString("utf8")) as { cases: Case[] };

const twelfth = new D(1).div(12).toString();
const months = (n: number, amount: string): FractionFlow[] =>
  Array.from({ length: n }, () => ({ amount, fraction: twelfth }));
const annexLoan = {
  principal: "20000",
  annualRate: "0.15",
  frequency: "monthly" as const,
  instalments: 24,
  oneTimeCharges: [{ kind: "processing_fee" as const, amount: "400" }],
};

describe("the fixture", () => {
  it("is the filed one (SHA256SUMS)", () => {
    const line = readFileSync(new URL("SHA256SUMS", FIXTURES), "utf8")
      .split("\n")
      .find((l) => l.endsWith(" fbx-apr-on-dates.json"));
    expect(line?.split(/\s+/)[0]).toBe(sha256Hex(new Uint8Array(raw)));
    expect(cases.length).toBe(31);
  });
});

describe("aprNominalOnDates: the RBC Annex loan (UdofinCl and FinbyxCl golden cases)", () => {
  it("every period a twelfth: RBI's 17.07 % on the unrounded instalment, 17.10 % on ₹970", () => {
    const emi = equatedInstalment(annexLoan);
    const r = aprNominalOnDates("19600", months(24, emi.toString()));
    expect(r).toMatchObject({ method: "nominal_on_dates", aprPercent: "17.07" });
    expect(aprNominalOnDates("19600", months(24, "970")).aprPercent).toBe("17.10");
    // UdofinCl's golden case: ₹19,600 net, 24 × ₹969.73.
    expect(aprNominalOnDates("19600", months(24, "969.73")).aprPercent).toBe("17.07");
    // UdofinCl's rounded-up case: ₹970 × 23 and ₹965.
    expect(
      aprNominalOnDates("19600", [...months(23, "970"), { amount: "965", fraction: twelfth }])
        .aprPercent,
    ).toBe("17.08");
  });

  it("is aprEqualPeriods with every period a twelfth, to 30 places", () => {
    for (const amount of ["969.73", "970", "1000"]) {
      const dated = aprNominalOnDates("19600", months(24, amount)).apr;
      const equal = aprEqualPeriods(
        "19600",
        Array.from({ length: 24 }, (_, i) => ({ period: i + 1, amount })),
        12,
      ).apr;
      expect(dated.toFixed(30)).toBe(equal.toFixed(30));
    }
  });

  it("is not aprActualDates (an Act/365 XIRR, 18.75 % on the Annex loan)", () => {
    const xirr = aprActualDates(
      "19600",
      "2026-01-01",
      Array.from({ length: 24 }, (_, i) => ({
        on: `${2026 + Math.floor((i + 1) / 12)}-${String(((i + 1) % 12) + 1).padStart(2, "0")}-01`,
        amount: "969.73",
      })),
    );
    expect(xirr.aprPercent).not.toBe("17.07");
  });

  it("with no charge is the contract rate exactly, whatever the periods' lengths", () => {
    // ₹100 repaid by ₹110 after a year; ₹100 by ₹110 after half a year is 20 %.
    expect(aprNominalOnDates("100", [{ amount: "110", fraction: "1" }]).apr.toFixed(30)).toBe(
      new D("0.1").toFixed(30),
    );
    expect(aprNominalOnDates("100", [{ amount: "110", fraction: "0.5" }]).apr.toFixed(30)).toBe(
      new D("0.2").toFixed(30),
    );
    // A loan charging 15 % on each period's share of a year (15, 45, then 31 and 30 days), the
    // instalments unrounded: the APR is 15 % to 30 places.
    const fractions = ["15", "45", "31", "30", "31", "30"].map((d) => new D(d).div(365));
    let balance = new D(60000);
    const flows: FractionFlow[] = fractions.map((f, k) => {
      const interest = balance.times("0.15").times(f);
      const principal = k === fractions.length - 1 ? balance : new D(10000);
      balance = balance.minus(principal);
      return { amount: principal.plus(interest).toString(), fraction: f.toString() };
    });
    expect(aprNominalOnDates("60000", flows).apr.toFixed(30)).toBe(new D("0.15").toFixed(30));
  });
});

describe("aprNominalOnDates: FinbyxCl's APR-G2 to APR-G6 (flows from its schedule engine)", () => {
  for (const c of cases)
    it(`${c.id} ${c.convention}, disbursed ${c.disbursedOn}`, () => {
      const free = aprNominalOnDates(c.principal, c.flows);
      expect(free.aprPercent).toBe(c.free.aprPct);
      // Finbyx's kernel bisects the same equation; the two agree to 25 places.
      expect(free.apr.toFixed(25)).toBe(new D(c.free.finbyxIrr).toFixed(25));
      if (c.charged) {
        const net = new D(c.principal).minus(c.charged.fee).toString();
        const charged = aprNominalOnDates(net, c.flows);
        expect(charged.aprPercent).toBe(c.charged.aprPct);
        expect(charged.apr.toFixed(25)).toBe(new D(c.charged.finbyxIrr).toFixed(25));
        // Its old monthly IRR is regcalc's equal periods at 12 a year.
        const monthly = aprEqualPeriods(
          net,
          c.flows.map((f, i) => ({ period: i + 1, amount: f.amount })),
          12,
        );
        expect(monthly.aprPercent).toBe(c.charged.monthlyPct);
      }
    });

  it("APR-G3 and APR-G4: a 15-day and a 45-day first period", () => {
    const g3 = cases.find((c) => c.id === "APR-G3")!;
    const g4 = cases.find((c) => c.id === "APR-G4")!;
    expect(new D(g3.flows[0]!.fraction).times(365).toFixed(6)).toBe("15.000000");
    expect(new D(g4.flows[0]!.fraction).times(366).toFixed(0)).toBe("45");
    expect([g3.charged!.aprPct, g4.charged!.aprPct]).toEqual(["17.19", "16.99"]);
  });
});

describe("kfsAprOnDates: the higher of the charged and the unrounded figures (R1-D-306)", () => {
  it("discloses the higher; the unrounded leg is optional", () => {
    const emi = equatedInstalment(annexLoan).toString();
    const up = kfsAprOnDates({
      netAmount: "19600",
      paid: [...months(23, "970"), { amount: "965", fraction: twelfth }],
      unrounded: months(24, emi),
    });
    expect([up.paid.aprPercent, up.unrounded?.aprPercent, up.disclosed.aprPercent]).toEqual([
      "17.08",
      "17.07",
      "17.08",
    ]);
    const down = kfsAprOnDates({
      netAmount: "19600",
      paid: months(24, "969"),
      unrounded: months(24, emi),
    });
    expect(down.disclosed).toBe(down.unrounded);
    const only = kfsAprOnDates({ netAmount: "19600", paid: months(24, "970") });
    expect([only.unrounded, only.disclosed.aprPercent]).toEqual([null, "17.10"]);
    // On twelfths it discloses what kfsApr discloses for the same flows.
    expect(kfsApr(annexLoan).unrounded.aprPercent).toBe(up.unrounded!.aprPercent);
  });
});

describe("aprNominalOnDates refuses what is not a loan", () => {
  it("an empty period, a negative flow, no flows, a net not repaid", () => {
    const reason = (f: () => unknown) => {
      try {
        f();
        return null;
      } catch (e) {
        return (e as { reason?: string }).reason;
      }
    };
    expect(reason(() => aprNominalOnDates("100", [{ amount: "110", fraction: "0" }]))).toBe(
      "input_out_of_range",
    );
    expect(reason(() => aprNominalOnDates("100", [{ amount: "-1", fraction: "1" }]))).toBe(
      "input_out_of_range",
    );
    expect(reason(() => aprNominalOnDates("100", []))).toBe("no_solution");
    expect(reason(() => aprNominalOnDates("1000", [{ amount: "100", fraction: "1" }]))).toBe(
      "no_solution",
    );
    expect(reason(() => aprNominalOnDates("100", [{ amount: "110", fraction: "101" }]))).toBe(
      "input_out_of_range",
    );
    // The search widens above 50 % a year: ₹100 repaid by ₹300 a year later is 200 %.
    expect(aprNominalOnDates("100", [{ amount: "300", fraction: "1" }]).apr.toFixed(20)).toBe(
      new D(2).toFixed(20),
    );
  });
});
