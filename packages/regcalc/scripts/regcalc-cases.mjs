// Builds the data of `regcalcContractCases` (packages/testing/src/regcalc/oracle-data.ts): the
// inputs and the STORED results of the owner's worked examples, read straight from the workbooks
// (never computed by this package), so a product or a lender's system can be tested against the
// models without docs/regulatory-models (R1-regcalc plan §2; R1-D-312). Run after building
// @infrabyx/export, @infrabyx/crypto and @infrabyx/regcalc:
//   node packages/regcalc/scripts/regcalc-cases.mjs
// Each workbook is checked against docs/regulatory-models/SHA256SUMS before it is read.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "@infrabyx/crypto";
import { readXlsx } from "@infrabyx/export";
import { APP_M01, RATIO_M01 } from "../dist/index.js";

const ROOT = fileURLToPath(new URL("../../../docs/regulatory-models/", import.meta.url));
const OUT = fileURLToPath(new URL("../../testing/src/regcalc/oracle-data.ts", import.meta.url));
const SUMS = readFileSync(`${ROOT}SHA256SUMS`, "utf8");
const BOOKS = {
  kfs: "01 NBFC Models/Responsible Business Conduct/Loan Pricing Calculator/KFS-M01 APR Calculator – Worked Example (fictitious NBFC).xlsx",
  lend: "01 NBFC Models/Credit Facilities/Lending Limits Monitor/LEND-M01 Lending Limits Monitor – Worked Example (fictitious NBFC).xlsx",
  ews: "01 NBFC Models/Fraud Risk Management/Early Warning Model/EWS-M01 Fraud Early Warning Model – Worked Example (fictitious NBFC).xlsx",
  sec: "01 NBFC Models/Securitisation Transactions/Retention Calculator/SEC-M01 Securitisation Retention Model – Worked Example (fictitious NBFC).xlsx",
  ratio:
    "01 NBFC Models/Supervisory Returns/Ratio Model/RATIO-M01 Ratio Model – Worked Example (fictitious NBFC).xlsx",
  app: "01 NBFC Models/Registration, Exemptions and Framework for Scale Based Regulation/Applicability Engine/APP-M01 Applicability Engine – Worked Example (fictitious NBFC).xlsx",
  exp: "01 NBFC Models/Concentration Risk Management/Exposure Monitor/EXP-M01 Exposure Monitor – Worked Example (fictitious NBFC).xlsx",
  alm: "01 NBFC Models/Asset Liability Management/ALM Model/ALM-M01 ALM Model – Worked Example (fictitious NBFC).xlsx",
  st: "01 NBFC Models/Prudential Norms on Capital Adequacy/Stress Testing/ST-M01 Stress Testing Model – Worked Example (fictitious NBFC).xlsx",
  icaap:
    "01 NBFC Models/Prudential Norms on Capital Adequacy/ICAAP Model/ICAAP-M01 ICAAP Model – Worked Example (fictitious NBFC).xlsx",
};

function open(rel) {
  const bytes = new Uint8Array(readFileSync(`${ROOT}${rel}`));
  const line = SUMS.split("\n").find((l) => l.endsWith(`  ./${rel}`));
  if (!line || line.slice(0, 64) !== sha256Hex(bytes))
    throw new Error(`${rel} is not the filed copy`);
  const sheets = new Map(readXlsx(bytes).map((s) => [s.name, s.rows]));
  const cell = (sheet, ref) => {
    const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
    const c = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return sheets.get(sheet)?.[Number(m[2]) - 1]?.[c] ?? null;
  };
  return {
    sha256: line.slice(0, 64),
    s: (sheet, ref) => {
      const v = cell(sheet, ref);
      return v === null ? "" : String(v);
    },
    n: (sheet, ref) => {
      const v = cell(sheet, ref);
      return v === null || v === "" ? "0" : typeof v === "number" ? v.toString() : String(v).trim();
    },
    blank: (sheet, ref) => cell(sheet, ref) === null || cell(sheet, ref) === "",
  };
}
const date = (o, sheet, ref) => o.s(sheet, ref).slice(0, 10);
const colOf = (i) => {
  let x = i + 1;
  let out = "";
  while (x > 0) {
    out = String.fromCharCode(65 + ((x - 1) % 26)) + out;
    x = Math.floor((x - 1) / 26);
  }
  return out;
};

// ---- KFS-M01: the APR sheet on the worked example's loan (unrounded instalment) ------------------
const k = open(BOOKS.kfs);
const IN = "Loan Input";
const kfs = {
  model: "KFS-M01",
  sha256: k.sha256,
  loan: {
    principal: k.n(IN, "B6"),
    annualRate: k.n(IN, "B7"),
    frequency: k.s(IN, "B9").toLowerCase(),
    instalments: Number(k.n(IN, "B10")),
    disbursedOn: date(k, IN, "B11"),
    oneTimeCharges: [
      ["processing_fee", "B16"],
      ["other_own", "B17"],
      ["gst", "B18"],
      ["insurance", "B19"],
      ["legal_valuation", "B20"],
      ["other_third_party", "B21"],
    ].map(([kind, ref]) => ({ kind, amount: k.n(IN, ref) })),
    recurringPerInstalment: k.n(IN, "B23"),
  },
  expected: {
    instalment: k.n("APR", "B5"),
    totalInterest: k.n("APR", "B7"),
    netAmount: k.n("APR", "B10"),
    periodicRate: k.n("APR", "B12"),
    apr: k.n("APR", "B13"),
    effectiveAnnualRate: k.n("APR", "B14"),
  },
};

// ---- LEND-M01: the default loss guarantee monitor ----------------------------------------------
const l = open(BOOKS.lend);
const GI = "Guarantee Input";
const GM = "Guarantee Monitor";
const guarantees = [];
for (let r = 7; r <= 56 && l.s(GI, `A${r}`) !== ""; r++)
  guarantees.push({
    portfolio: {
      portfolio: l.s(GI, `A${r}`),
      disbursed: l.n(GI, `D${r}`),
      cashDeposited: l.n(GI, `E${r}`),
      fixedDepositWithLien: l.n(GI, `F${r}`),
      bankGuarantee: l.n(GI, `G${r}`),
      oldestOverdueDays: Number(l.n(GI, `I${r}`)),
    },
    expected: {
      totalCover: l.n(GM, `B${r}`),
      coverShare: l.blank(GM, `D${r}`) ? null : l.n(GM, `D${r}`),
      maxCover: l.n(GM, `E${r}`),
      capStatus: l.blank(GM, `F${r}`) ? null : l.s(GM, `F${r}`),
      excess: l.blank(GM, `G${r}`) ? null : l.n(GM, `G${r}`),
      invocationStatus: l.s(GM, `H${r}`),
    },
  });
const dlg = {
  model: "LEND-M01",
  sha256: l.sha256,
  limits: {
    internalTrigger: l.n("Setup", "B6"),
    cap: l.n("Setup", "B8"),
    invokeWithinDays: Number(l.n("Setup", "B9")),
  },
  guarantees,
};

// ---- EWS-M01: score and alert of every account ------------------------------------------------
const e = open(BOOKS.ews);
const II = "Indicators Input";
const AI = "Accounts Input";
const indicators = [];
for (let r = 7; r <= 36 && e.s(II, `A${r}`) !== ""; r++)
  indicators.push({
    no: Number(e.n(II, `A${r}`)),
    name: e.s(II, `B${r}`),
    family: e.s(II, `C${r}`),
    type: e.s(II, `D${r}`),
    weight: e.n(II, `E${r}`),
    critical: e.s(II, `F${r}`) === "Yes",
    active: e.s(II, `G${r}`) === "Yes",
  });
const FIRST = 4; // indicator 1 is column E of Accounts Input
const accounts = [];
for (let r = 8; r <= 307 && e.s(AI, `A${r}`) !== ""; r++) {
  const opt = (ref, key) => (e.s(AI, ref) ? { [key]: date(e, AI, ref) } : {});
  accounts.push({
    accountId: e.s(AI, `A${r}`),
    borrower: e.s(AI, `B${r}`),
    exposure: e.n(AI, `D${r}`),
    present: indicators
      .map((ind, i) => (e.s(AI, `${colOf(FIRST + i)}${r}`) === "Yes" ? ind.no : 0))
      .filter((x) => x > 0),
    ...opt(`AI${r}`, "alertOn"),
    ...(e.s(AI, `AJ${r}`) ? { status: e.s(AI, `AJ${r}`) } : {}),
    ...opt(`AK${r}`, "examinationClosedOn"),
    ...opt(`AL${r}`, "classifiedAsFraudOn"),
    ...opt(`AM${r}`, "returnFurnishedOn"),
  });
}
const ews = {
  model: "EWS-M01",
  sha256: e.sha256,
  reportingOn: date(e, "Setup", "B5"),
  pack: {
    id: "ews-m01-worked-example",
    version: "1.0.0",
    effectiveFrom: "2026-01-01",
    indicators,
    amberFrom: e.n("Setup", "B6"),
    redFrom: e.n("Setup", "B7"),
    criticalForcesRed: e.s("Setup", "B8") === "Yes",
    examinationDays: Number(e.n("Setup", "B9")),
    returnDays: Number(e.n("Setup", "B10")),
    captureTarget: e.n("Setup", "B11"),
  },
  accounts,
  expected: accounts.map((a, i) => ({
    accountId: e.s("Scoring", `A${7 + i}`),
    score: e.n("Scoring", `G${7 + i}`),
    alert: e.s("Scoring", `H${7 + i}`),
  })),
};
ews.expected.forEach((x, i) => {
  if (x.accountId !== accounts[i].accountId)
    throw new Error("EWS-M01 Scoring rows are not in input order");
});

// ---- APP-M01: what applies to the worked example's NBFC -----------------------------------------
const a = open(BOOKS.app);
const profile = {};
APP_M01.questions.forEach((q, i) => {
  const v = a.s("Profile", `B${4 + i}`);
  if (v !== "")
    profile[q.code] =
      q.kind === "date" ? v.slice(0, 10) : q.kind === "number" ? a.n("Profile", `B${4 + i}`) : v;
});
const inPlace = {};
APP_M01.policies.forEach((x, j) => {
  const v = a.s("Policies", `O${7 + j}`);
  if (v) inPlace[x.no] = v;
});
// The returns the pack corrects (PR-FBX-64; R1-D-343): the worked example's NBFC is in the Middle
// Layer, so DNBS13 (every NBFC, NIL when none) and FMR (UL, ML, and BL of ₹500 crore and above) both
// apply. The workbook still stores the filed results, checked here, until the owner refiles it.
const CORRECTED = {
  DNBS13: { filed: "Confirm", label: "Applies" },
  FMR: { filed: "Applies", label: "Applies" },
};
if (a.s("Profile", "B6") !== "Middle Layer") throw new Error("the worked example's layer changed");
const app = {
  model: "APP-M01",
  sha256: a.sha256,
  profile,
  lines: { inPlace },
  expected: {
    policies: APP_M01.policies.map((x, j) => ({
      no: Number(a.n("Policies", `A${7 + j}`)),
      label: a.s("Policies", `N${7 + j}`),
      status: a.s("Policies", `P${7 + j}`) || null,
    })),
    committees: APP_M01.committees.map((x, j) => ({
      no: a.s("Committees and Roles", `A${7 + j}`),
      answer: a.s("Committees and Roles", `D${7 + j}`),
    })),
    returns: APP_M01.returns.map((x, j) => {
      const code = a.s("Returns", `A${7 + j}`);
      const label = a.s("Returns", `D${7 + j}`);
      const c = CORRECTED[code];
      if (c && label !== c.filed) throw new Error(`${code}: the workbook no longer has ${c.filed}`);
      return { code, label: c ? c.label : label };
    }),
  },
};

// ---- SEC-M01: the pool test of the worked example's pool (PR-FBX-62) -----------------------------
const c = open(BOOKS.sec);
const secLoans = [];
const secExpected = [];
for (let r = 7; r <= 506 && c.s("Pool Input", `A${r}`) !== ""; r++) {
  const v = (col) => c.s("Pool Input", `${col}${r}`);
  const d = (col) => date(c, "Pool Input", `${col}${r}`) || undefined;
  const yes = (col) => v(col) === "Yes";
  secLoans.push({
    loanId: v("A"),
    bookValue: c.n("Pool Input", `C${r}`),
    originalMaturityMonths: Number(c.n("Pool Input", `D${r}`)),
    residualMaturityDays: Number(c.n("Pool Input", `E${r}`)),
    classification: v("F"),
    ineligibleType: v("G"),
    bulletAtMaturity: yes("H"),
    bulletProviso: yes("I"),
    acquired: yes("J"),
    bookedOn: d("K"),
    projectLoan: yes("L"),
    commercialOperationsOn: d("M"),
    mortgage: yes("N"),
    fullyDisbursedOn: d("O"),
    cersaiRegistered: yes("P"),
    cersaiOn: d("Q"),
    firstRepaymentOn: d("R"),
  });
  secExpected.push({
    loanId: c.s("Pool Test", `A${r}`),
    eligibility: c.s("Pool Test", `C${r}`),
    holdingEnds: date(c, "Pool Test", `H${r}`) || null,
    holdingStatus: c.s("Pool Test", `I${r}`),
    retentionRate: c.blank("Pool Test", `K${r}`) ? null : c.n("Pool Test", `K${r}`),
    retentionRequired: c.blank("Pool Test", `L${r}`) ? null : c.n("Pool Test", `L${r}`),
  });
}
const ync = (ref) => (c.s("Retention", ref) === "" ? undefined : c.s("Retention", ref) === "Yes");
const sec = {
  model: "SEC-M01",
  sha256: c.sha256,
  setup: {
    transferOn: date(c, "Setup", "B5"),
    rmbs: c.s("Setup", "B6") === "Yes",
    basis:
      c.s("Setup", "B7") === "Higher rate on the whole pool"
        ? "higher_rate_on_pool"
        : "loan_by_loan",
  },
  loans: secLoans,
  retained: {
    firstLoss: c.n("Retention", "B12"),
    firstLossWhole: ync("B13"),
    equity: c.n("Retention", "B14"),
    equityWhole: ync("B15"),
    otherTranches: c.n("Retention", "B16"),
    interestOnlyStrip: c.n("Retention", "B17"),
    heldByOriginator: ync("B24"),
    notHedgedOrEncumbered: ync("B25"),
    formUnchanged: ync("B26"),
    disclosed: ync("B27"),
  },
  expected: {
    loans: secExpected,
    requirement: c.n("Retention", "B8"),
    counted: c.n("Retention", "B18"),
    amountTest: c.s("Retention", "B22") || null,
    formTest: c.s("Retention", "B23") || null,
    ready: c.s("Dashboard", "C16") || null,
  },
};

// ---- RATIO-M01: every ratio of the worked example (PR-FBX-62) -------------------------------------
const q = open(BOOKS.ratio);
const itemRow = new Map();
for (let r = 7; r < 200; r++)
  if (q.s("Data Input", `B${r}`)) itemRow.set(q.s("Data Input", `B${r}`), r);
const period = (col) => {
  const out = {};
  for (const it of RATIO_M01.items) {
    const r = itemRow.get(it.label);
    if (!q.blank("Data Input", `${col}${r}`)) out[it.code] = q.n("Data Input", `${col}${r}`);
  }
  return out;
};
const ratioLines = {};
const ratioExpected = [];
RATIO_M01.rules.forEach((x, j) => {
  const r = 7 + j;
  const own = { limitType: q.s("Ratios", `H${r}`) };
  if (typeof x.limit === "string" || x.limit === null)
    own.limit = q.blank("Ratios", `I${r}`) ? null : q.n("Ratios", `I${r}`);
  own.trigger = q.blank("Ratios", `J${r}`) ? null : q.n("Ratios", `J${r}`);
  if (q.s("Ratios", `K${r}`)) own.override = q.s("Ratios", `K${r}`) === "Yes";
  ratioLines[x.id] = own;
  ratioExpected.push({
    id: q.s("Ratios", `A${r}`),
    current: q.blank("Ratios", `E${r}`) ? null : q.n("Ratios", `E${r}`),
    result: q.s("Ratios", `M${r}`),
  });
});
const ratio = {
  model: "RATIO-M01",
  sha256: q.sha256,
  input: {
    profile: {
      company: q.s("Setup", "B4"),
      reportingOn: date(q, "Setup", "B5"),
      units: q.s("Setup", "B6"),
      layer: q.s("Setup", "B7"),
      category: q.s("Setup", "B8"),
      acceptsPublicDeposits: q.s("Setup", "B9") === "Yes",
      goldLender: q.s("Setup", "B10") === "Yes",
      lcrApplies: q.s("Setup", "B11") === "Yes",
      pcaApplies: q.s("Setup", "B12") === "Yes",
      accounting: q.s("Setup", "B13"),
    },
    months: {
      current: Number(q.n("Setup", "B14")),
      previous: Number(q.n("Setup", "B15")),
      lastYear: Number(q.n("Setup", "B16")),
    },
    data: { current: period("E"), previous: period("F"), lastYear: period("G") },
    lines: ratioLines,
  },
  expected: {
    ratios: ratioExpected,
    overall: q.s("Dashboard", "C14") || null,
    pcaHighest: q.blank("Dashboard", "D21") ? null : Number(q.n("Dashboard", "D21")),
  },
};

// ---- EXP-M01: the worked example's exposures (PR-FBX-71) ------------------------------------------
const x = open(BOOKS.exp);
const optN = (o, sh, ref) => (o.blank(sh, ref) ? undefined : o.n(sh, ref));
const yesNo = (o, sh, ref) => (o.blank(sh, ref) ? undefined : o.s(sh, ref) === "Yes");
const expBorrowers = [];
const expBorrowerResults = [];
for (let r = 7; r <= 306; r++) {
  if (x.blank("Borrower Input", `A${r}`)) continue;
  const B = "Borrower Input";
  const b = {
    name: x.s(B, `A${r}`),
    sector: x.s(B, `C${r}`),
    funded: x.n(B, `E${r}`),
  };
  if (!x.blank(B, `B${r}`)) b.group = x.s(B, `B${r}`);
  if (!x.blank(B, `D${r}`)) b.state = x.s(B, `D${r}`);
  for (const [k, c] of [
    ["nonFunded", "F"],
    ["investment", "G"],
    ["ipoLoan", "I"],
  ])
    if (!x.blank(B, `${c}${r}`)) b[k] = x.n(B, `${c}${r}`);
  if (!x.blank(B, `H${r}`)) b.infrastructure = yesNo(x, B, `H${r}`);
  if (!x.blank(B, `J${r}`)) b.secured = yesNo(x, B, `J${r}`);
  expBorrowers.push(b);
  const L = "Borrower Limits";
  expBorrowerResults.push({
    name: x.s(L, `A${r}`),
    total: x.n(L, `C${r}`),
    shareOfTier1: x.n(L, `D${r}`),
    result: x.s(L, `G${r}`) || null,
    ipoResult: x.s(L, `I${r}`) || null,
    rank: Number(x.n(L, `J${r}`)),
  });
}
const P = "Portfolio Input";
const expGroups = [];
const expGroupResults = [];
for (let r = 7; r <= 46; r++) {
  if (x.blank(P, `A${r}`)) continue;
  const g = { name: x.s(P, `A${r}`) };
  if (!x.blank(P, `B${r}`)) g.infrastructure = x.s(P, `B${r}`) === "Yes";
  expGroups.push(g);
  expGroupResults.push({
    name: x.s("Group Limits", `A${r}`),
    total: x.n("Group Limits", `C${r}`),
    result: x.s("Group Limits", `G${r}`) || null,
  });
}
const expArea = (nc, rc, lc, last) => {
  const out = [];
  for (let r = 7; r <= last; r++) {
    if (x.blank(P, `${nc}${r}`)) continue;
    const a = {
      name: x.s(P, `${nc}${r}`),
      limit: x.blank(P, `${lc}${r}`) ? null : x.n(P, `${lc}${r}`),
    };
    if (!x.blank(P, `${rc}${r}`)) a.retail = x.n(P, `${rc}${r}`);
    out.push(a);
  }
  return out;
};
const expAreaResults = (cols, n) =>
  Array.from({ length: n }, (_, i) => 7 + i)
    .filter((r) => !x.blank("Sector and State", `${cols[0]}${r}`))
    .map((r) => ({
      name: x.s("Sector and State", `${cols[0]}${r}`),
      total: x.n("Sector and State", `${cols[1]}${r}`),
      result: x.s("Sector and State", `${cols[2]}${r}`) || null,
    }));
const XS = "Setup";
const exp = {
  model: "EXP-M01",
  sha256: x.sha256,
  input: {
    setup: {
      company: x.s(XS, "B4"),
      positionOn: date(x, XS, "B5"),
      units: x.s(XS, "B6"),
      layer: x.s(XS, "B7"),
      infrastructureFinanceCompany: x.s(XS, "B8") === "Yes",
      tier1: x.n(XS, "B9"),
      ownedFund: x.n(XS, "B10"),
      netWorth: x.n(XS, "B11"),
      book: x.n(XS, "B12"),
      singlePartyLimit: x.blank(XS, "B14") ? null : x.n(XS, "B14"),
      groupLimit: x.blank(XS, "B15") ? null : x.n(XS, "B15"),
      infraSingleRoom: x.n(XS, "B16"),
      infraGroupRoom: x.n(XS, "B17"),
      trigger: x.n(XS, "B18"),
      ipoCeilingCrore: x.n(XS, "B19"),
      top20Limit: x.n(XS, "B20"),
      unsecuredLimit: x.n(XS, "B21"),
      capitalMarketLimit: x.n(XS, "B22"),
      commercialRealEstateLimit: x.n(XS, "B23"),
      groupCompaniesLimit: x.n(XS, "B24"),
    },
    borrowers: expBorrowers,
    portfolio: Object.fromEntries(
      Object.entries({
        groups: expGroups,
        sectors: expArea("D", "E", "F", 26),
        states: expArea("H", "I", "J", 21),
        capitalMarket: optN(x, P, "M7"),
        commercialRealEstate: optN(x, P, "M8"),
        groupCompanies: optN(x, P, "M9"),
        loansAgainstShares: optN(x, P, "M10"),
        loansAgainstGold: optN(x, P, "M11"),
        unsecuredRetail: optN(x, P, "M12"),
      }).filter(([, v]) => v !== undefined),
    ),
  },
  expected: {
    borrowers: expBorrowerResults,
    groups: expGroupResults,
    sectors: expAreaResults("ADG", 20),
    states: expAreaResults("ILO", 15),
    top20Share: x.n("Largest Borrowers", "F27"),
    top20Result: x.s("Largest Borrowers", "D29") || null,
    concentration: {
      borrower: x.n("Largest Borrowers", "D30"),
      sector: x.n("Largest Borrowers", "D31"),
      state: x.n("Largest Borrowers", "D32"),
    },
    sensitive: [30, 31, 32, 33].map((r) => ({
      ratio: x.n("Sector and State", `D${r}`),
      result: x.s("Sector and State", `F${r}`) || null,
    })),
    openChecks: Number(x.n("Dashboard", "B18")),
  },
};

// ---- ALM-M01: the worked example's liquidity and rate position (PR-FBX-71) ------------------------
const am = open(BOOKS.alm);
const AS = "Setup";
const ACL = [..."BCDEFGHIJK"];
const aLine = (sh, r) => ACL.map((c) => (am.blank(sh, `${c}${r}`) ? null : am.n(sh, `${c}${r}`)));
const aOpt = (sh, ref) => (am.blank(sh, ref) ? null : am.n(sh, ref));
const alm = {
  model: "ALM-M01",
  sha256: am.sha256,
  input: {
    setup: {
      company: am.s(AS, "B4"),
      statementOn: date(am, AS, "B5"),
      units: am.s(AS, "B6"),
      lcrApplies: am.s(AS, "B7") === "Yes",
      lcrMinimum: am.n(AS, "B8"),
      outflowFactor: am.n(AS, "B9"),
      inflowFactor: am.n(AS, "B10"),
      inflowCap: am.n(AS, "B11"),
      shockBp: Number(am.n(AS, "B12")),
      tier1: am.n(AS, "B13"),
      netInterestIncome: am.n(AS, "B14"),
      totalAssets: am.n(AS, "B15"),
      regulatoryLimits: ACL.map((_, i) => aOpt(AS, `B${18 + i}`)),
      internalTriggers: ACL.map((_, i) => aOpt(AS, `C${18 + i}`)),
      thresholds: Object.fromEntries(
        ["eve", "ear", "top10", "shortTerm", "liquidAssets", "lcr"].map((k, j) => [
          k,
          { amber: am.n(AS, `B${31 + j}`), red: am.n(AS, `C${31 + j}`) },
        ]),
      ),
    },
    outflows: Array.from({ length: 11 }, (_, j) => aLine("Liquidity Input", 6 + j)),
    inflows: Array.from({ length: 9 }, (_, j) => aLine("Liquidity Input", 20 + j)),
    rateSensitiveAssets: aLine("Rate Input", 6),
    rateSensitiveLiabilities: aLine("Rate Input", 7),
    coverage: {
      hqla: [6, 7, 8, 9, 10].map((r) => aOpt("Coverage Input", `B${r}`)),
      haircuts: [6, 7, 8, 9, 10].map((r) => aOpt("Coverage Input", `C${r}`)),
      approvedHeld: aOpt("Coverage Input", "B11"),
      approvedRequired: aOpt("Coverage Input", "C11"),
      outflows30: aOpt("Coverage Input", "B14"),
      inflows30: aOpt("Coverage Input", "B15"),
    },
    funding: Object.fromEntries(
      [
        "total",
        "top10",
        "dueIn12Months",
        "commercialPaper",
        "banks",
        "liquidAssets",
        "undrawnLines",
        "repaymentsIn3Months",
      ].map((k, j) => [k, am.n("Coverage Input", `B${19 + j}`)]),
    ),
  },
  expected: {
    structural: ACL.map((c) => ({
      cumulativeShare: am.n("Structural Liquidity", `${c}11`),
      result: am.s("Structural Liquidity", `${c}14`) || null,
    })),
    fundingNeeded: am.n("Structural Liquidity", "B16"),
    earningsAtRiskShare: am.n("Rate Sensitivity", "B19"),
    earningsResult: am.s("Rate Sensitivity", "C19") || null,
    eveFallShare: am.n("Rate Sensitivity", "B22"),
    eveResult: am.s("Rate Sensitivity", "C22") || null,
    lcr: am.n("Coverage Ratio", "B10"),
    lcrResult: am.s("Coverage Ratio", "C10") || null,
    top10Share: am.n("Coverage Ratio", "B11"),
    top10Result: am.s("Coverage Ratio", "C11") || null,
    shortTermShare: am.n("Coverage Ratio", "B12"),
    shortTermResult: am.s("Coverage Ratio", "C12") || null,
    liquidAssetsShare: am.n("Coverage Ratio", "B15"),
    liquidAssetsResult: am.s("Coverage Ratio", "C15") || null,
    openChecks: Number(am.n("Dashboard", "B18")),
  },
};

// ---- ST-M01: capital after stress and the reverse stress test (PR-FBX-63) ----------------------
const t = open(BOOKS.st);
const TB = "Base Data Input";
const TC = "Combined Result";
const TR = "Reverse Stress";
const TS = "Setup";
const stScenario = (c) => ({
  losses: Array.from({ length: 13 }, (_, j) => t.n(TC, `${c}${7 + j}`)),
  expected: {
    tier1: t.n(TC, `${c}29`),
    rwa: t.n(TC, `${c}31`),
    crar: t.n(TC, `${c}32`),
    crarResult: t.s(TC, `${c}33`),
    tier1Ratio: t.n(TC, `${c}34`),
    tier1Result: t.s(TC, `${c}35`),
    leverage: t.n(TC, `${c}36`),
    shortfall: t.n(TC, `${c}40`),
  },
});
const st = {
  model: "ST-M01",
  sha256: t.sha256,
  base: {
    tier1: t.n(TB, "B6"),
    tier2: t.n(TB, "B7"),
    rwa: t.n(TB, "B8"),
    outsideLiabilities: t.n(TB, "B10"),
    ownedFund: t.n(TB, "B11"),
    operatingProfit: t.n(TB, "B12"),
    creditCost: t.n(TB, "B13"),
  },
  setup: {
    minimumCrar: t.n(TS, "B8"),
    minimumTier1: t.n(TS, "B9"),
    taxRate: t.n(TS, "B11"),
    combination: t.s(TS, "B12"),
    countProfit: t.s(TS, "B14") === "Yes",
    thresholds: {
      crar: { amber: t.n(TS, "B17"), red: t.n(TS, "C17") },
      tier1: { amber: t.n(TS, "B18"), red: t.n(TS, "C18") },
      loss: { amber: t.n(TS, "B20"), red: t.n(TS, "C20") },
      leverage: { amber: t.n(TS, "B22"), red: t.n(TS, "C22") },
    },
  },
  scenarios: { baseline: stScenario("B"), adverse: stScenario("C"), severe: stScenario("D") },
  reverse: {
    input: {
      grossLoans: t.n(TB, "B18"),
      stage3: t.n(TB, "B19"),
      lgd: t.n(TB, "B22"),
      severeLgdAddOn: t.n("Scenarios", "D11"),
      largestBorrowers: Array.from({ length: 20 }, (_, i) => t.n(TB, `B${56 + i}`)),
      largeBorrowerLgd: t.n("Scenarios", "D16"),
      severeLoss: t.n(TC, "D23"),
    },
    expected: {
      lossToMinimumCrar: t.n(TR, "B9"),
      lossToMinimumTier1: t.n(TR, "B10"),
      bindingLoss: t.n(TR, "B11"),
      lossAfterProfit: t.n(TR, "B12"),
      slippage: t.n(TR, "B14"),
      largestBorrowers: t.s(TR, "B17"),
    },
  },
};

// ---- ICAAP-M01: the stress figures it reads from ST-M01 (owner answer #235; R1-D-356) ------------
// Only the figures regcalc already computes: Capital Adequacy's pre-stress CRAR and Tier 1 ratio,
// and Handover Input's post-stress CRARs, Tier 1 ratio, shortfall, total loss, stress capital
// buffer and reverse stress loss. Pillar 2 aggregation and the capital plan stay out (#235).
const ic = open(BOOKS.icaap);
const IH = "Handover Input";
const IC = "Capital Input";
const IA = "Capital Adequacy";
const icaapBase = {
  tier1: ic.n(IC, "B23"),
  tier2: ic.n(IC, "B36"),
  rwa: ic.n("Risk Weighted Assets Input", "D39"),
  outsideLiabilities: ic.n(IC, "B40"),
  ownedFund: ic.n(IC, "B20"),
  // ICAAP-M01 carries no stress budget: the year's operating profit and credit cost are ST-M01's.
  operatingProfit: st.base.operatingProfit,
  creditCost: st.base.creditCost,
};
// The two worked examples are one fictitious NBFC: the capital ICAAP holds is what ST-M01 stressed.
for (const f of ["tier1", "tier2", "rwa", "outsideLiabilities"])
  if (Number(icaapBase[f]) !== Number(st.base[f]))
    throw new Error(`ICAAP-M01 ${f} ${icaapBase[f]} is not ST-M01's ${st.base[f]}`);
const planning = ic.s(IH, "C20");
if (planning !== "Severe" && planning !== "Adverse")
  throw new Error(`ICAAP-M01 planning scenario ${planning}`);
const icaap = {
  model: "ICAAP-M01",
  sha256: ic.sha256,
  base: icaapBase,
  /**
   * A model difference, not a figure ICAAP reads: ST-M01's Base Data Input has owned fund 400,
   * ICAAP-M01's Capital Input 380 (after the 20 of intangibles), so their leverage differs; the
   * cases test no leverage.
   */
  ownedFundDifference: { st: st.base.ownedFund, icaap: icaapBase.ownedFund },
  planning,
  capitalAdequacy: {
    crar: ic.n(IA, "B11"),
    tier1Ratio: ic.n(IA, "B12"),
  },
  handover: {
    preStressCrar: ic.n(IH, "C21"),
    crar: { baseline: ic.n(IH, "C22"), adverse: ic.n(IH, "C23"), severe: ic.n(IH, "C24") },
    totalLoss: ic.n(IH, "C25"),
    stressCapitalBuffer: ic.n(IH, "C26"),
    shortfall: ic.n(IH, "C27"),
    tier1Ratio: ic.n(IH, "C28"),
    reverseLoss: ic.n(IH, "C32"),
    /** Stress loss by risk in the planning scenario, in STRESS_RISKS order. */
    losses: Array.from({ length: 13 }, (_, j) => ic.n(IH, `C${37 + j}`)),
  },
};

writeFileSync(
  OUT,
  "// GENERATED by packages/regcalc/scripts/regcalc-cases.mjs from the owner's worked examples in\n" +
    "// docs/regulatory-models (inputs and stored results, each workbook at its filed SHA-256); do not\n" +
    "// edit. Fictitious entities only.\n" +
    `export const REGCALC_ORACLES = ${JSON.stringify({ kfs, dlg, ews, sec, ratio, app, exp, alm, st, icaap }, null, 2)} as const;\n`,
);
console.log(
  "regcalc oracle data written:",
  `KFS-M01, LEND-M01 (${guarantees.length} portfolios), EWS-M01 (${accounts.length} accounts), APP-M01 (${APP_M01.policies.length} policies), EXP-M01 (${expBorrowers.length} borrowers), ALM-M01, ST-M01, ICAAP-M01`,
);
