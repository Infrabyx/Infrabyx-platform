// `@infrabyx/regcalc` passes its own contract cases (R1-D-312): the reference calculator below is
// the adapter a product writes over the package; a lender's system gets one of the same shape. A
// calculator that is one paisa out, or names another result, fails the case.
import { describe, expect, it } from "vitest";
import {
  APP_M01,
  DEFAULT_LENDING_LIMITS,
  almModel,
  capitalAfterStress,
  exposureMonitor,
  exposureMonitorDirections,
  stdlStatement,
  type StdlInput,
  reverseStress,
  type StressSetup,
  type AlmInput,
  type Dec,
  type ExposureInput,
  RATIO_M01,
  ratios,
  securitisationPool,
  type RatioInput,
  type SecuritisationSetup,
  applicability,
  capitalRiskWeights,
  secErba,
  type CapitalInput,
  type ErbaInput,
  dlgMonitor,
  ewsScores,
  holidayCalendar,
  kfsApr,
  kfsFigures,
  shareLtv,
  type EwsAccount,
  type Frequency,
  type KfsLoan,
} from "../index.js";
import {
  REGCALC_ORACLES,
  defineRegcalcSuite,
  regcalcContractCases,
  type RegcalcCalculator,
  type RegcalcLoan,
} from "@infrabyx/testing";

const asLoan = (l: RegcalcLoan): KfsLoan => ({
  ...l,
  frequency: l.frequency as Frequency,
  oneTimeCharges: [...l.oneTimeCharges],
});

const reference: RegcalcCalculator = {
  kfsFigures(l) {
    const f = kfsFigures(asLoan(l));
    return {
      instalment: f.instalment.toString(),
      totalInterest: f.totalInterest.toString(),
      netAmount: f.netAmount.toString(),
      periodicRate: f.periodicRate.toString(),
      apr: f.apr.toString(),
      effectiveAnnualRate: f.effectiveAnnualRate.toString(),
    };
  },
  kfsDisclosed(l) {
    const r = kfsApr(asLoan(l));
    return {
      aprPaidPercent: r.paid.aprPercent,
      aprUnroundedPercent: r.unrounded.aprPercent,
      aprDisclosedPercent: r.disclosed.aprPercent,
      instalments: r.schedule.rows.map((x) => x.instalment.toString()),
    };
  },
  dlgMonitor(p, limits) {
    const r = dlgMonitor(p, {
      ...DEFAULT_LENDING_LIMITS,
      internalTrigger: limits.internalTrigger,
      dlg: { cap: limits.cap, invokeWithinDays: limits.invokeWithinDays },
    });
    return {
      totalCover: r.totalCover.toString(),
      coverShare: r.coverShare?.toString() ?? null,
      maxCover: r.maxCover.toString(),
      capStatus: r.capStatus,
      excess: r.excess?.toString() ?? null,
      invocationStatus: r.invocationStatus,
    };
  },
  ewsScores(accounts, pack, reportingOn) {
    return ewsScores(accounts as unknown as EwsAccount[], pack, reportingOn).map((x) => ({
      accountId: x.accountId,
      score: x.score.toString(),
      alert: x.alert,
    }));
  },
  applicability(profile, lines) {
    const out = applicability(APP_M01, profile, {
      inPlace: Object.fromEntries(
        Object.entries(lines.inPlace).map(([k, v]) => [Number(k), v]),
      ) as Record<number, "Yes" | "Partly" | "No">,
    });
    return {
      policies: out.policies.map((x) => ({ no: x.no, label: x.label, status: x.status })),
      committees: out.committees.map((x) => ({ no: x.no, answer: x.answer })),
      returns: out.returns.map((x) => ({ code: x.code, label: x.label })),
    };
  },
};

reference.shareCure = ({ shortfallSince, positionOn, holidays }) => {
  const [r] = shareLtv(
    [{ loanId: "S", outstanding: "60", marketValue: "100", shortfallSince }],
    positionOn,
    undefined,
    { calendar: holidayCalendar(holidays) },
  );
  return {
    workingDaysSinceShortfall: r!.workingDaysSinceShortfall!,
    cureDueOn: r!.cureDueOn!,
    status: r!.status!,
  };
};

reference.securitisationPool = ({ setup, loans, retained }) => {
  const r = securitisationPool(loans, setup as SecuritisationSetup, retained);
  return {
    loans: r.loans.map((x) => ({
      loanId: x.loanId,
      eligibility: x.eligibility,
      holdingEnds: x.holdingEnds,
      holdingStatus: x.holdingStatus,
      retentionRate: x.retentionRate?.toString() ?? null,
      retentionRequired: x.retentionRequired?.toString() ?? null,
    })),
    requirement: r.retention.requirement.toString(),
    counted: r.retention.counted.toString(),
    amountTest: r.retention.amountTest,
    formTest: r.retention.formTest,
    ready: r.dashboard.ready,
  };
};
reference.ratios = (input) => {
  const r = ratios(input as unknown as RatioInput, RATIO_M01);
  return {
    ratios: r.ratios.map((x) => ({
      id: x.id,
      current: x.current?.toString() ?? null,
      result: x.result,
    })),
    overall: r.overall,
    pcaHighest: typeof r.pca.highest === "number" ? r.pca.highest : null,
  };
};

reference.stdlStatement = (input) => {
  const r = stdlStatement(input as unknown as StdlInput);
  const str = (xs: readonly (Dec | null)[]) => xs.map((v) => v?.toString() ?? null);
  return {
    totalOutflows: str(r.totalOutflows.amounts) as string[],
    totalInflows: str(r.totalInflows.amounts) as string[],
    mismatch: str(r.mismatch.amounts) as string[],
    cumulativeMismatch: str(r.cumulativeMismatch.amounts) as string[],
    mismatchPercent: str(r.mismatchPercent.amounts),
  };
};

reference.exposureMonitorDirections = (input) => {
  const r = exposureMonitorDirections(input as unknown as ExposureInput);
  const str = (v: Dec | null) => v?.toString() ?? null;
  return {
    borrowers: r.borrowers.map((b) => ({ name: b.name, limit: str(b.limit), result: b.result })),
    groups: r.groups.map((g) => ({
      name: g.name,
      borrowers: g.borrowers,
      total: g.total.toString(),
      limit: str(g.limit),
      result: g.result,
    })),
    notSet: r.notSet,
  };
};

reference.exposureMonitor = (input) => {
  const r = exposureMonitor(input as unknown as ExposureInput);
  const str = (v: Dec | null) => v?.toString() ?? null;
  const area = (xs: typeof r.sectors) =>
    xs.map((x) => ({ name: x.name, total: x.total.toString(), result: x.result }));
  return {
    borrowers: r.borrowers.map((b) => ({
      name: b.name,
      total: b.total.toString(),
      shareOfTier1: str(b.shareOfTier1),
      result: b.result,
      ipoResult: b.ipoResult,
      rank: b.rank,
    })),
    groups: r.groups.map((g) => ({ name: g.name, total: g.total.toString(), result: g.result })),
    sectors: area(r.sectors),
    states: area(r.states),
    top20Share: r.top20.shareOfBook.toString(),
    top20Result: r.top20.result,
    concentration: {
      borrower: r.concentration.borrower.toString(),
      sector: r.concentration.sector.toString(),
      state: r.concentration.state.toString(),
    },
    sensitive: r.sensitive.map((x) => ({ ratio: x.ratio.toString(), result: x.result })),
    openChecks: r.openChecks,
  };
};
reference.almMismatchLimits = (input) => {
  const m = almModel(input as unknown as AlmInput).mismatchLimits;
  return {
    buckets: m.buckets.map((b) => ({
      limit: b.limit?.toString() ?? null,
      source: b.source,
      result: b.result,
    })),
    breaches: m.breaches,
    notSet: m.notSet,
  };
};

reference.secErba = (input) => {
  const r = secErba(input as unknown as ErbaInput);
  return { riskWeightPct: r.riskWeightPct?.toString() ?? null, rwa: r.rwa?.toString() ?? null };
};
reference.capitalRiskWeights = (input) => {
  const r = capitalRiskWeights(input as unknown as CapitalInput);
  return {
    lines: r.lines.map((l) => ({
      id: l.id,
      exposure: l.exposure.toString(),
      rwa: l.rwa.toString(),
      deduction: l.deduction.toString(),
    })),
    rwa: {
      onBalance: r.rwa.onBalance.toString(),
      offBalance: r.rwa.offBalance.toString(),
      market: r.rwa.market.toString(),
      total: r.rwa.total.toString(),
    },
    deductions: r.deductions.toString(),
  };
};

reference.almModel = (input) => {
  const r = almModel(input as unknown as AlmInput);
  const c = r.coverage;
  return {
    structural: r.structural.map((b) => ({
      cumulativeShare: b.cumulativeShare.toString(),
      result: b.result,
    })),
    fundingNeeded: r.fundingNeeded.toString(),
    earningsAtRiskShare: r.rate.earningsAtRiskShare.toString(),
    earningsResult: r.rate.earningsResult,
    eveFallShare: r.rate.eveFallShare.toString(),
    eveResult: r.rate.eveResult,
    lcr: c.lcr.toString(),
    lcrResult: c.lcrResult,
    top10Share: c.top10Share.toString(),
    top10Result: c.top10Result,
    shortTermShare: c.shortTermShare.toString(),
    shortTermResult: c.shortTermResult,
    liquidAssetsShare: c.liquidAssetsShare.toString(),
    liquidAssetsResult: c.liquidAssetsResult,
    openChecks: r.openChecks,
  };
};
reference.capitalAfterStress = (b, losses, st) => {
  const r = capitalAfterStress(b, losses, st as StressSetup);
  return {
    tier1: r.tier1.toString(),
    rwa: r.rwa.toString(),
    crar: r.crar.toString(),
    crarResult: r.crarResult,
    tier1Ratio: r.tier1Ratio.toString(),
    tier1Result: r.tier1Result,
    leverage: r.leverage.toString(),
    shortfall: r.shortfall.toString(),
  };
};
reference.capitalAfterStressTotals = (b, losses, st) => {
  const r = capitalAfterStress(b, losses, st as StressSetup);
  return {
    preStressCrar: r.preStressCrar.toString(),
    preStressTier1: r.preStressTier1.toString(),
    totalLoss: r.totalLoss.toString(),
    tier1Change: r.tier1Change.toString(),
  };
};
reference.reverseStress = (b, st, input) => {
  const r = reverseStress(b, st as StressSetup, input);
  return {
    lossToMinimumCrar: r.lossToMinimumCrar.toString(),
    lossToMinimumTier1: r.lossToMinimumTier1.toString(),
    bindingLoss: r.bindingLoss.toString(),
    lossAfterProfit: r.lossAfterProfit.toString(),
    slippage: r.slippage.toString(),
    largestBorrowers: r.largestBorrowers,
  };
};
reference.ratioBreaches = (input) =>
  ratios(input as unknown as RatioInput, RATIO_M01).breaches.map((b) => ({
    no: b.no,
    id: b.id,
    result: b.result,
    limit: b.limit?.toString() ?? null,
    trigger: b.trigger?.toString() ?? null,
    limitStatus: b.limitStatus,
    triggerStatus: b.triggerStatus,
  }));

defineRegcalcSuite("@infrabyx/regcalc", () => reference, regcalcContractCases(reference));

describe("the cases catch a wrong calculator", () => {
  const run = async (calc: RegcalcCalculator) => {
    for (const c of regcalcContractCases(calc)) await c.run(calc);
  };
  it("a cure counted Monday to Friday, ignoring the holidays, fails the calendar cases", async () => {
    await expect(
      run({ shareCure: (x) => reference.shareCure!({ ...x, holidays: [] }) }),
    ).rejects.toThrow();
  });
  it("a retention rate read on residual maturity instead of original maturity fails SEC-M01", async () => {
    await expect(
      run({
        securitisationPool: async (x) => {
          const r = await reference.securitisationPool!(x);
          return {
            ...r,
            loans: r.loans.map((l, i) => (i === 1 ? { ...l, retentionRate: "0.1" } : l)),
          };
        },
      }),
    ).rejects.toThrow(/retention rate/);
  });
  it("a ratio's result one step off fails RATIO-M01", async () => {
    await expect(
      run({
        ratios: async (x) => {
          const r = await reference.ratios!(x);
          return {
            ...r,
            ratios: r.ratios.map((l) => (l.id === "A01" ? { ...l, result: "GREEN" } : l)),
          };
        },
      }),
    ).rejects.toThrow(/A01 result/);
  });
  it("a blank trigger shown as 0, as the workbook does, fails the breach-list case", async () => {
    await expect(
      run({
        ratioBreaches: async (x) =>
          (await reference.ratioBreaches!(x)).map((b) =>
            b.trigger === null ? { ...b, trigger: "0", triggerStatus: "SET" as const } : b,
          ),
      }),
    ).rejects.toThrow();
  });
  it("an infrastructure borrower without the extra room fails EXP-M01", async () => {
    await expect(
      run({
        exposureMonitor: async (x) => {
          const r = await reference.exposureMonitor!(x);
          return {
            ...r,
            borrowers: r.borrowers.map((b) =>
              b.name === "Borrower 26" ? { ...b, result: "RED" } : b,
            ),
          };
        },
      }),
    ).rejects.toThrow(/Borrower 26/);
  });
  it("the workbook's default for a blank Board limit fails EXP-M01 under the Directions", async () => {
    await expect(
      run({
        exposureMonitorDirections: async (x) => {
          const r = await reference.exposureMonitorDirections!(x);
          return {
            ...r,
            borrowers: r.borrowers.map((b) =>
              b.limit === null ? { ...b, limit: "0.25", result: "AMBER" } : b,
            ),
          };
        },
      }),
    ).rejects.toThrow(/not set/);
  });
  it("E over the inflows rather than the outflows fails DNBS04A", async () => {
    await expect(
      run({
        stdlStatement: async (x) => {
          const r = await reference.stdlStatement!(x);
          return {
            ...r,
            mismatchPercent: r.mismatch.map((c, i) =>
              String((Number(c) / Number(r.totalInflows[i])) * 100),
            ),
          };
        },
      }),
    ).rejects.toThrow(/E, bucket 1/);
  });
  it("a bucket's mismatch over the bucket's own outflows, not the cumulative ones, fails ALM-M01", async () => {
    await expect(
      run({
        almModel: async (x) => {
          const r = await reference.almModel!(x);
          return {
            ...r,
            structural: r.structural.map((b, i) =>
              i === 1 ? { ...b, cumulativeShare: "3.65625" } : b,
            ),
          };
        },
      }),
    ).rejects.toThrow(/bucket 2 share/);
  });
  it("para 48's printed 790.315 taken as the total (Note C at 255.94) fails the SEC-ERBA case", async () => {
    await expect(
      run({
        secErba: async (x) => {
          const r = await reference.secErba!(x);
          return r.rwa === "255.9375" ? { ...r, rwa: "255.94" } : r;
        },
      }),
    ).rejects.toThrow(/Note C .*RWA/);
  });
  it("interpolating over five years rather than four fails the SEC-ERBA case", async () => {
    await expect(
      run({
        secErba: async (x) => {
          // RW1 + (M − 1) × (RW5 − RW1) ÷ 5: Note A at 15 + 2 × 15 ÷ 5 = 21 %.
          const r = await reference.secErba!(x);
          if (x.exposure !== "1500") return r;
          return { riskWeightPct: "21", rwa: "315" };
        },
      }),
    ).rejects.toThrow(/Note A .*risk weight/);
  });
  it("skipping para 47's senior floor fails the floors case", async () => {
    await expect(
      run({
        secErba: async (x) => {
          const r = await reference.secErba!(x);
          // The thick AA+ non-senior tranche left at 15 % × (1 − 0.5) = 7.5 %.
          return x.rating?.grade === "AA+" && !x.senior && !x.stc
            ? { riskWeightPct: "7.5", rwa: "7.5" }
            : r;
        },
      }),
    ).rejects.toThrow(/thick AA\+ non-senior tranche \(47\) risk weight/);
  });
  it("a first-loss part not capped at the unguaranteed charge fails the guarantee case", async () => {
    await expect(
      run({
        capitalRiskWeights: async (x) => {
          const r = await reference.capitalRiskWeights!(x);
          return {
            ...r,
            lines: r.lines.map((l) => (l.id === "CGFMU" ? { ...l, rwa: "92", deduction: "3" } : l)),
          };
        },
      }),
    ).rejects.toThrow(/CGFMU RWA/);
  });
  it("a model default for a blank Board limit, or a product-given base, fails the mismatch cases", async () => {
    await expect(
      run({
        almMismatchLimits: async (x) => {
          const r = await reference.almMismatchLimits!(x);
          return {
            ...r,
            buckets: r.buckets.map((b) =>
              b.result === "NOT_SET" ? { limit: "0.2", source: "BOARD", result: "GREEN" } : b,
            ),
          };
        },
      }),
    ).rejects.toThrow(/no limit/);
    await expect(
      run({
        almMismatchLimits: async (x) => {
          const r = await reference.almMismatchLimits!(x);
          // Over bucket 2's own outflows (-10 / 50) rather than the cumulative ones (-15 / 150).
          return {
            ...r,
            buckets: r.buckets.map((b, i) => (i === 1 ? { ...b, result: "RED" } : b)),
          };
        },
      }),
    ).rejects.toThrow(/bucket 2 source and result/);
  });
  it("ICAAP-M01's planning losses taken from the Adverse column fail the ICAAP case", async () => {
    const cases = regcalcContractCases({ capitalAfterStress: reference.capitalAfterStress! });
    const icaap = cases.find((c) => c.name.startsWith("ICAAP-M01: the post-stress CRAR"));
    expect(icaap).toBeDefined();
    await expect(
      icaap!.run({
        capitalAfterStress: (b, l, st) =>
          reference.capitalAfterStress!(
            b,
            l === REGCALC_ORACLES.icaap.handover.losses
              ? REGCALC_ORACLES.st.scenarios.adverse.losses
              : l,
            st,
          ),
      }),
    ).rejects.toThrow(/severe crar/);
  });
  it("a stress capital buffer that counts the year's profit twice fails the ICAAP totals case", async () => {
    await expect(
      run({
        capitalAfterStressTotals: async (b, l, st) => {
          const r = await reference.capitalAfterStressTotals!(b, l, st);
          return { ...r, tier1Change: (Number(r.tier1Change) + 150).toString() };
        },
      }),
    ).rejects.toThrow(/stress capital buffer/);
  });
  it("a reverse stress loss before the year's profit fails the ICAAP reverse case", async () => {
    await expect(
      run({
        reverseStress: async (b, st, i) => {
          const r = await reference.reverseStress!(b, st, i);
          return { ...r, lossAfterProfit: r.lossToMinimumCrar };
        },
      }),
    ).rejects.toThrow(/reverse stress loss|lossAfterProfit/);
  });
  it("Tier 2 left uncapped after a severe loss fails ST-M01", async () => {
    await expect(
      run({
        capitalAfterStress: async (b, l, st) => {
          const r = await reference.capitalAfterStress!(b, l, st);
          return { ...r, crar: (Number(r.crar) + 0.001).toString() };
        },
      }),
    ).rejects.toThrow(/crar/);
  });
  it("one paisa out on the instalment fails KFS-M01", async () => {
    await expect(
      run({
        kfsFigures: async (l) => {
          const f = await reference.kfsFigures!(l);
          return { ...f, instalment: (Number(f.instalment) + 0.01).toFixed(6) };
        },
      }),
    ).rejects.toThrow(/instalment/);
  });
  it("the lower APR disclosed fails the Annex case", async () => {
    await expect(
      run({
        kfsDisclosed: async (l) => ({
          ...(await reference.kfsDisclosed!(l)),
          aprDisclosedPercent: "17.07",
        }),
      }),
    ).rejects.toThrow();
  });
  it("a JavaScript number where a decimal string belongs fails", async () => {
    await expect(
      run({
        dlgMonitor: async (p, l) => ({
          ...(await reference.dlgMonitor!(p, l)),
          totalCover: 1 as unknown as string,
        }),
      }),
    ).rejects.toThrow(/decimal string/);
  });
  it("one policy decided the other way fails APP-M01", async () => {
    await expect(
      run({
        applicability: async (p, l) => {
          const r = await reference.applicability!(p, l);
          const policies = r.policies.map((x, i) =>
            i === 0 ? { ...x, label: x.label === "Applies" ? "Does not apply" : "Applies" } : x,
          );
          return { ...r, policies };
        },
      }),
    ).rejects.toThrow();
  });
  it("a calculator with no methods gets no case", () => {
    expect(regcalcContractCases({})).toEqual([]);
    expect(REGCALC_ORACLES.ews.accounts.length).toBeGreaterThan(0);
  });
});
