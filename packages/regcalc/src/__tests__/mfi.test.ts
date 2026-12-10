// PR-FBX-89 (2), (3) (R1-D-415): MFI para 25(1) and 26's provision floor and para 12's
// four-quarter qualifying-asset counter. Every figure is synthetic.
import { describe, expect, it } from "vitest";
import { RegcalcError, mfiProvisionFloor, mfiQualifyingAssets } from "../index.js";

describe("MFI para 25(1): the provision floor", () => {
  it("is the higher of 1 % of the portfolio and the overdue instalments' limb", () => {
    const r = mfiProvisionFloor({
      portfolio: "1000",
      overdue91To179: "10",
      overdue180Plus: "4",
      held: "8",
    });
    expect(String(r.portfolioLimb)).toBe("10");
    expect(String(r.overdueLimb)).toBe("9"); // 50 % of 10 + 100 % of 4
    expect(r).toMatchObject({ binding: "PORTFOLIO" });
    expect(String(r.floor)).toBe("10");
    expect(String(r.shortfall)).toBe("2");
    expect(r.basis.citation).toBe("RBI/DOR/2025-26/371 para 25(1), 26");
    const o = mfiProvisionFloor({
      portfolio: "1000",
      overdue91To179: "20",
      overdue180Plus: "6",
      held: "20",
    });
    expect(o.binding).toBe("OVERDUE");
    expect(String(o.floor)).toBe("16");
    expect(String(o.shortfall)).toBe("0");
    expect(
      mfiProvisionFloor({ portfolio: "1", overdue91To179: "0", overdue180Plus: "0" }).shortfall,
    ).toBeNull();
  });

  it("leaves out the CRGFTLIH-guaranteed portion of the overdue instalments (para 26)", () => {
    const r = mfiProvisionFloor({
      portfolio: "1000",
      overdue91To179: "20",
      overdue180Plus: "6",
      guaranteed: { overdue91To179: "8", overdue180Plus: "6" },
    });
    expect(String(r.overdueLimb)).toBe("6");
    expect(r.binding).toBe("PORTFOLIO");
    expect(() =>
      mfiProvisionFloor({
        portfolio: "1000",
        overdue91To179: "1",
        overdue180Plus: "0",
        guaranteed: { overdue91To179: "2" },
      }),
    ).toThrow(RegcalcError);
    expect(() =>
      mfiProvisionFloor({ portfolio: "10", overdue91To179: "8", overdue180Plus: "3" }),
    ).toThrow(RegcalcError);
    expect(() =>
      mfiProvisionFloor({ portfolio: "-1", overdue91To179: "0", overdue180Plus: "0" }),
    ).toThrow(RegcalcError);
  });
});

describe("MFI para 12: the four-quarter qualifying-asset counter", () => {
  const q = (quarterEnd: string, qa: string, ta = "100", intangibleAssets = "0") => ({
    quarterEnd,
    qualifyingAssets: qa,
    totalAssets: ta,
    intangibleAssets,
  });

  it("counts the consecutive short quarters ending with the latest", () => {
    const r = mfiQualifyingAssets([
      q("2025-12-31", "55"),
      q("2026-03-31", "61"),
      q("2026-06-30", "59"),
      q("2026-09-30", "58"),
      q("2026-12-31", "57"),
    ]);
    expect(r.quarters.map((x) => x.meets)).toEqual([false, true, false, false, false]);
    expect(r).toMatchObject({ consecutiveShortfalls: 3, remediationPlanDue: false });
    const four = mfiQualifyingAssets([
      q("2026-03-31", "59"),
      q("2026-06-30", "59"),
      q("2026-09-30", "59"),
      q("2026-12-31", "59"),
    ]);
    expect(four).toMatchObject({ consecutiveShortfalls: 4, remediationPlanDue: true });
  });

  it("takes total assets net of intangibles; exactly 60 per cent meets it", () => {
    const r = mfiQualifyingAssets([q("2026-12-31", "57", "100", "5")]);
    expect(String(r.quarters[0]!.share)).toBe("0.6");
    expect(r.quarters[0]!.meets).toBe(true);
    expect(mfiQualifyingAssets([q("2026-12-31", "0", "0")]).quarters[0]).toMatchObject({
      share: null,
      meets: false,
    });
  });

  it("refuses a gap between quarters, a date that is not a quarter end, or assets that do not fit", () => {
    expect(() => mfiQualifyingAssets([q("2026-06-30", "60"), q("2026-12-31", "60")])).toThrow(
      /quarter after/,
    );
    expect(() => mfiQualifyingAssets([q("2026-06-29", "60")])).toThrow(RegcalcError);
    expect(() => mfiQualifyingAssets([q("2026-06-30", "101")])).toThrow(RegcalcError);
    expect(() => mfiQualifyingAssets([q("2026-06-30", "1", "10", "11")])).toThrow(RegcalcError);
    expect(() => mfiQualifyingAssets([])).toThrow(RegcalcError);
    // Year boundary: Dec then Mar is consecutive.
    expect(
      mfiQualifyingAssets([q("2025-12-31", "60"), q("2026-03-31", "60")]).consecutiveShortfalls,
    ).toBe(0);
  });
});
