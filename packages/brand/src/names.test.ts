import { describe, expect, it } from "vitest";
import { PORTAL_NAME_BANNED, portalNameProblem } from "./names.js";

describe("portal names (PR-EQ-034)", () => {
  it("accepts ordinary names, whole words only", () => {
    for (const n of [
      "Courtyard Homes Help",
      "Example Resolution Desk",
      "Judgement-free Support",
      "Tamil Nadu Traders 2026",
      "सहायता केंद्र",
      "உதவி மையம்",
      "O'Neil & Sons",
    ])
      expect(portalNameProblem(n), n).toBeNull();
  });
  it("refuses every banned word however it is written", () => {
    for (const b of PORTAL_NAME_BANNED)
      expect(portalNameProblem(`X1 ${b.toUpperCase()} Y2`), b).not.toBeNull();
    for (const n of [
      "Supreme Court",
      "COURT-Portal",
      "C o u r t portal",
      "C.O.U.R.T.",
      "Ｃｏｕｒｔ",
      "Cóurt",
      "Lok  Adalat",
      "R.B.I. Helpdesk",
      "भारत सरकार",
      "रिजर्व बैंक सहायता",
      "Example’s Tribunal",
    ])
      expect(portalNameProblem(n), n).not.toBeNull();
  });
  it("refuses look-alike alphabets, hidden characters and names without a letter", () => {
    for (const n of ["C\u043Eurt", "Cou\u200Brt", "Cou\u00ADrt", "Exa\uFE0Fmple", "2026"])
      expect(portalNameProblem(n), JSON.stringify(n)).not.toBeNull();
  });
  it("adds the product's own words", () => {
    expect(portalNameProblem("Example Official Desk", ["official desk"])).not.toBeNull();
    expect(portalNameProblem("Example Official Desk", [" "])).toBeNull();
  });
});
