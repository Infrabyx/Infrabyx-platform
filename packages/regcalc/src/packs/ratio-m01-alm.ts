// RATIO-M01 with the Asset Liability Management Directions' stock ratios (PR-FBX-80; R1-D-416).
// Para 43 (RBI/DoR/2025-26/355) asks an NBFC to monitor critical liquidity ratios against limits
// its Board sets, and lists six; the filed workbook has none of them, so they are added here, after
// L10 in "Liquidity and funding", as `Information` with no limit or trigger: a Board's limit is
// entered as the line's own limit (a blank limit is no limit, owner #234 (2)). RATIO_M01 itself
// stays the filed workbook's pack, which its oracle test checks cell by cell.
import type { RatioPack } from "../ratios.js";
import { RATIO_M01 } from "./ratio-m01.js";

const PARA43 = "Asset Liability Management Directions, para 43 (stock approach; internal limit)";

/** The items the stock ratios need that RATIO-M01 has not got. */
export const ALM_STOCK_ITEMS: RatioPack["items"] = [
  { code: "stl", label: "Short-term liabilities (due within one year)" },
  { code: "lta", label: "Long-term assets (due after one year)" },
  { code: "ncdst", label: "Non-convertible debentures of original maturity under one year" },
  { code: "tl", label: "Total liabilities" },
];

const rule = (
  id: string,
  ratio: string,
  computation: string,
  numerator: string,
  denominator: string,
): RatioPack["rules"][number] => ({
  id,
  family: "Liquidity and funding",
  ratio,
  computation,
  numerator,
  denominator,
  limitType: "Information",
  limit: null,
  trigger: null,
  appliesWhen: "TRUE",
  reference: PARA43,
});

/** Para 43's six indicative ratios, L11 to L16. */
export const ALM_STOCK_RULES: RatioPack["rules"] = [
  rule(
    "L11",
    "Short-term liabilities to total assets",
    "Short-term liabilities / total assets",
    "{stl}",
    "{ta}",
  ),
  rule(
    "L12",
    "Short-term liabilities to long-term assets",
    "Short-term liabilities / long-term assets",
    "{stl}",
    "{lta}",
  ),
  rule(
    "L13",
    "Commercial paper to total assets",
    "Commercial paper / total assets",
    "{cp}",
    "{ta}",
  ),
  rule(
    "L14",
    "Short-term NCDs to total assets",
    "Non-convertible debentures of original maturity under one year / total assets",
    "{ncdst}",
    "{ta}",
  ),
  rule(
    "L15",
    "Short-term liabilities to total liabilities",
    "Short-term liabilities / total liabilities",
    "{stl}",
    "{tl}",
  ),
  rule(
    "L16",
    "Long-term assets to total assets",
    "Long-term assets / total assets",
    "{lta}",
    "{ta}",
  ),
];

const at = RATIO_M01.rules.findIndex((r) => r.id === "L10") + 1;

/** RATIO-M01 and para 43's stock ratios: the filed pack with L11 to L16 after L10. */
export const RATIO_M01_ALM: RatioPack = {
  ...RATIO_M01,
  id: "ratio-m01-alm",
  version: "1.0.0",
  items: [...RATIO_M01.items, ...ALM_STOCK_ITEMS],
  rules: [...RATIO_M01.rules.slice(0, at), ...ALM_STOCK_RULES, ...RATIO_M01.rules.slice(at)],
};
