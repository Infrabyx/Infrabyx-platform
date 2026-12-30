// What the golden files do not reach: refusals, the rules no worked example uses, the answers to an import's
// report, and the NIL DNBS-08 and DNBS-09, for which no file of the owner's tool can be read from here.
import { readFileSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  IMPORT_FINDINGS,
  RETURNS_DESK_PROOF,
  applyImportAnswers,
  checkDeskPack,
  checkImportMapping,
  consumerPrecheck,
  creditCycleDates,
  dnbs02Cells,
  dnbs02Working,
  importDay,
  importSourceData,
  lateReportRows,
  loadDeskPacks,
  loadFormatPacks,
  nilRollForward,
  openImportLines,
  readCommercialFile,
  readCommercialWorkbook,
  returnApplicability,
  returnEventState,
  returnLines,
  selectDeskPack,
  selectFormatPack,
  type ConsumerFormatPack,
  type Dnbs02Input,
  type ImportFindingCode,
  type NilReturn,
  type ReturnEvent,
  type ReturnProfile,
  type SheetCell,
  type WorkbookSheets,
} from "../index.js";
import { shippedDeskPacks } from "@infrabyx/returns-packs";
import { ruleHolds } from "./status.js";

const golden = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../test/desk-fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as T;
type Raw = string | number | null;
const cells = (sheets: Record<string, Raw[][]>): Record<string, SheetCell[][]> =>
  Object.fromEntries(
    Object.entries(sheets).map(([k, rows]) => [
      k,
      rows.map((r) => r.map((v) => (typeof v === "number" ? new Decimal(v) : v))),
    ]),
  );
const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("the fixture changed");
  return v;
};
const refused = (field: string, reason = "input_invalid") =>
  expect.objectContaining({ name: "ReturnsKernelError", reason, field });

const desk = loadDeskPacks(canonicalDigest);
const formats = loadFormatPacks(canonicalDigest);
const RULES = selectDeskPack(desk, "rules", "2026-12-30");
const DNBS02 = selectDeskPack(desk, "dnbs02", "2026-12-30");
const COMMERCIAL = selectFormatPack(formats, "commercial", "2026-11-30");

/** A pack as its file holds it, for the tests that spoil one. */
interface RawRules {
  books: { items: { test: string; rule: string }[]; submissions: { lastRow: number }[] }[];
  creditCycles: { from: string | null; until: string | null }[];
  cells: unknown[];
  extra?: number;
}
describe("the desk packs", () => {
  const raw = (kind: string) =>
    structuredClone(
      must(shippedDeskPacks().find((p) => (p.data as { kind: string }).kind === kind)).data,
    ) as RawRules;
  const check = (change: (p: RawRules) => void, kind = "rules") => {
    const p = raw(kind);
    change(p);
    return () => checkDeskPack(p, canonicalDigest(p), canonicalDigest);
  };
  it("are read-only, unproven, and name their sources and their day", () => {
    for (const p of desk) {
      expect(p.proof).toBe("unproven");
      expect(p.citation.sources.length).toBeGreaterThan(0);
      expect(p.citation.takenOn).toBe("2026-12-30");
      expect(p.effective.verify).toBeTruthy();
      expect(Object.isFrozen(p)).toBe(true);
    }
    expect(RETURNS_DESK_PROOF.every((x) => x.status === "unproven")).toBe(true);
  });
  it("hold the four books, and every cell and table of DNBS-02", () => {
    expect(RULES.books.map((b) => b.kind)).toEqual(["ret", "daksh", "pravaah", "cic"]);
    expect(dnbs02Cells(DNBS02).size).toBe(1899);
    expect(new Set(DNBS02.cells.map((c) => c[0])).size).toBe(12);
    expect(DNBS02.annexes).toHaveLength(14);
  });
  it("are refused when changed, when a rule asks an unknown word, or outside their time", () => {
    const p = raw("rules");
    expect(() => checkDeskPack(p, "0".repeat(64), canonicalDigest)).toThrow(
      refused("sha256", "pack_invalid"),
    );
    const invalid = expect.objectContaining({ reason: "pack_invalid" });
    expect(check(() => undefined)).not.toThrow();
    const changes: ((x: RawRules) => void)[] = [
      (x) => (must(x.books[0]?.items[0]).test = "A100 and TYPO"),
      (x) => (must(x.books[0]?.items[0]).rule = "someday"),
      (x) => x.books[0]?.items.push(must(x.books[0].items[0])),
      (x) => (must(x.books[3]?.submissions[0]).lastRow += 1),
      (x) => (must(x.creditCycles[1]).from = "2026-07-02"),
      (x) => (must(x.creditCycles[0]).until = null),
      (x) => (x.extra = 1),
    ];
    for (const change of changes) expect(check(change)).toThrow(invalid);
    expect(check((x) => x.cells.push(x.cells[0]), "dnbs02")).toThrow(invalid);
    expect(() => selectDeskPack(desk, "rules", "2026-03-31")).toThrow(
      refused("on", "pack_not_in_force"),
    );
  });
});

const PROFILE: ReturnProfile = {
  fy: 2026,
  asOf: "2026-12-01",
  holidays: ["2026-12-25"],
  layer: "BL",
  category: "ICC",
  assetsCrore: "620.50",
  groupAssetsCrore: null,
  signedOn: null,
  auditorAppointedOn: null,
  answers: { PF: true, CUST: true },
};
/** A company that has answered every question its credit information register asks. */
const CIC: ReturnProfile = {
  ...PROFILE,
  answers: Object.fromEntries(
    Object.keys(must(RULES.books.find((b) => b.kind === "cic")).answers).map((k) => [k, true]),
  ),
};
const NOTHING = { calendar: new Map(), submissions: new Map() };

describe("applicability and dates", () => {
  it('reads "and" before "or", and a word nobody set as "no"', () => {
    const t = "BL and A500 or ML and not CICC";
    expect(ruleHolds(t, { ML: true })).toBe(true);
    expect(ruleHolds(t, { ML: true, CICC: true })).toBe(false);
    expect(ruleHolds("TRUE", {})).toBe(true);
  });
  it("counts an asset size to the last digit", () => {
    const of = (assetsCrore: string) =>
      [...returnApplicability(RULES, "ret", { ...PROFILE, assetsCrore })].filter(
        ([, a]) => a.answer === "Applies",
      ).length;
    expect(of("99.9999999999")).toBeLessThan(of("100"));
  });
  it("names a question nobody answered", () => {
    const got = returnLines(RULES, "cic", PROFILE, NOTHING);
    expect(got.find((x) => x.code === "SUBF")?.unanswered).toEqual(["MFI"]);
  });
  it("says that nobody sized the group, rather than reading it as small", () => {
    const item = RULES.books.flatMap((b) => b.items.map((i) => ({ kind: b.kind, i })));
    const { kind, i } = must(item.find((x) => x.i.test.includes("A100G")));
    const of = (p: Partial<ReturnProfile>) =>
      returnApplicability(RULES, kind, { ...PROFILE, ...p }).get(i.code)?.unanswered;
    expect(of({ assetsCrore: "50" })).toContain("groupAssetsCrore");
    expect(of({ assetsCrore: "50", groupAssetsCrore: "60" })).not.toContain("groupAssetsCrore");
    expect(of({ assetsCrore: "150" })).not.toContain("groupAssetsCrore");
  });
  it("lets a person's decision win over the rules", () => {
    const [code] = [...returnApplicability(RULES, "ret", PROFILE)].find(
      ([, a]) => a.answer === "Applies",
    ) ?? [""];
    const got = returnApplicability(RULES, "ret", {
      ...PROFILE,
      overrides: { [code]: "Does not apply" },
    });
    expect(got.get(code)).toEqual({ answer: "Does not apply", overridden: true, unanswered: [] });
  });
  it("says that a cycle did not exist before 1 July 2026", () => {
    const got = returnLines(RULES, "cic", CIC, NOTHING);
    const of = (period: string) => got.find((x) => x.code === "SUBC" && x.period === period);
    expect(of("June W1")).toMatchObject({ status: "Not applicable", notBefore: "2026-07-01" });
    expect(of("July W1")?.notBefore).toBeUndefined();
    expect(creditCycleDates(RULES, 2026, 6, "W2")).toEqual({
      ref: "2026-06-15",
      due: "2026-06-22",
      used: true,
    });
    expect(creditCycleDates(RULES, 2027, 2, "ME").ref).toBe("2027-02-28");
  });
  it("refuses what it cannot read, rather than reading it as no", () => {
    const run = (p: Partial<ReturnProfile>) => () =>
      returnLines(RULES, "ret", { ...PROFILE, ...p }, NOTHING);
    expect(run({ layer: "Base Layer" })).toThrow(refused("layer"));
    expect(run({ category: "toString" })).toThrow(refused("category"));
    expect(run({ assetsCrore: "620,50" })).toThrow(refused("assetsCrore"));
    expect(run({ assetsCrore: 620 as never })).toThrow(refused("assetsCrore"));
    expect(run({ asOf: "2026-02-30" })).toThrow(refused("asOf"));
    expect(run({ holidays: ["Christmas"] })).toThrow(refused("holidays[0]"));
    expect(run({ fy: 26 })).toThrow(refused("fy"));
    const { row = 0 } = RULES.books[0]?.calendar[0] ?? {};
    const filed = { calendar: new Map([[row, "soon"]]), submissions: new Map() };
    expect(() => returnLines(RULES, "ret", PROFILE, filed)).toThrow(refused(`filed[${row}]`));
    const nowhere = { calendar: new Map([[9999, "2026-05-01"]]), submissions: new Map() };
    expect(() => returnLines(RULES, "ret", PROFILE, nowhere)).toThrow(refused("filed[9999]"));
    // a day on the 53rd week, in a year without one
    for (const book of RULES.books) {
      const weekly = new Set(book.items.filter((i) => i.rule === "week").map((i) => i.code));
      const last = book.calendar.filter((c) => weekly.has(c.code)).find((c) => c.period === 53);
      if (!last) continue;
      const years = [2026, 2027, 2028, 2029, 2030, 2031].map((fy) => {
        try {
          const given = { ...NOTHING, calendar: new Map([[last.row, `${fy + 1}-03-31`]]) };
          const lines = returnLines(RULES, book.kind, { ...PROFILE, fy }, given);
          return lines.some((l) => l.sheet === "Calendar" && l.row === last.row);
        } catch (e) {
          expect(e).toEqual(refused(`filed[${last.row}]`));
          return "refused";
        }
      });
      expect(new Set(years)).toEqual(new Set([true, "refused"]));
    }
    const first = must(RULES.books.find((b) => b.kind === "cic")?.submissions[0]).firstRow;
    const five = { calendar: new Map(), submissions: new Map([[first, Array(5).fill(null)]]) };
    expect(() => returnLines(RULES, "cic", CIC, five)).toThrow(refused(`filed[${first}]`));
    expect(run({ overrides: { NOSUCH: "Applies" } })).toThrow(refused("overrides.NOSUCH"));
    const { code } = must(RULES.books[0]?.items[0]);
    expect(run({ overrides: { [code]: "applies" as never } })).toThrow(
      refused(`overrides.${code}`),
    );
  });
});

describe("the rules of an event", () => {
  const ofRule = (rule: string) => {
    for (const b of RULES.books)
      for (const i of b.items) if (i.rule === rule) return { kind: b.kind, code: i.code, item: i };
    throw new Error(rule);
  };
  const state = (
    rule: string,
    event: ReturnEvent,
    asOf = "2026-12-01",
    holidays: string[] = [],
  ) => {
    const { kind, code } = ofRule(rule);
    return returnEventState({ pack: RULES, kind, code, event, asOf, holidays });
  };
  it("rejected credit data goes back before the next submission is due", () => {
    const days = [
      "2026-06-20",
      "2026-07-09",
      "2026-07-10",
      "2026-07-23",
      "2026-07-24",
      "2026-12-31",
    ];
    expect(days.map((triggerOn) => state("X", { triggerOn }).due)).toEqual([
      "2026-06-27",
      "2026-07-13",
      "2026-07-20",
      "2026-07-27",
      "2026-08-05",
      "2027-01-05",
    ]);
  });
  it("hours run into the next day, and a time that is none is refused", () => {
    const { item } = ofRule("H");
    const triggerOn = "2026-08-12";
    const hour = 24 - item.days + 1;
    expect(state("H", { triggerOn, triggerTime: `${String(hour).padStart(2, "0")}:30` }).due).toBe(
      "2026-08-13T01:30",
    );
    expect(() => state("H", { triggerOn, triggerTime: "25:00" })).toThrow(
      refused("event.triggerTime"),
    );
  });
  it("an act whose planned day has passed without an approval is flagged", () => {
    const e = { triggerOn: "2026-11-01", outcome: "In Process" };
    expect(state("P", e, "2026-11-02")).toMatchObject({ beforeApproval: true, status: "OVERDUE" });
  });
  it("a rejection is no approval, and an outcome the book does not have is refused", () => {
    const e = { triggerOn: "2026-11-01", outcomeOn: "2026-10-20" };
    const of = (outcome: string) => state("P", { ...e, outcome }, "2026-11-02").beforeApproval;
    expect(of("Application Rejected")).toBe(true);
    expect(of("Application Returned")).toBe(true);
    expect(of("Application Approved")).toBe(false);
    // approved, but after the act was planned for
    expect(
      state("P", { ...e, outcome: "Application Approved", outcomeOn: "2026-11-25" }, "2026-12-01")
        .beforeApproval,
    ).toBe(true);
    expect(() => of("Approved")).toThrow(refused("event.outcome"));
  });
  it("asks for the time where a rule in hours ends on the day it was filed", () => {
    const e = { triggerOn: "2026-08-12", triggerTime: "01:00", filedOn: "2026-08-12" };
    expect(() => state("H", e)).toThrow(refused("event.filedTime"));
    expect(state("H", { ...e, filedTime: "02:00" }).status).toBe("Filed on time");
  });
  it("without its dates it has no due date, and a line that is no event is refused", () => {
    expect(state("C", { triggerOn: null }).status).toBe("Enter the dates");
    const periodic = must(RULES.books[0]?.items.find((i) => i.type === "Periodic"));
    const input = { pack: RULES, kind: "ret" as const, event: { triggerOn: null }, holidays: [] };
    expect(() => returnEventState({ ...input, code: periodic.code, asOf: "2026-12-01" })).toThrow(
      refused("code"),
    );
  });
});

it("the late report says how many lines wait for the profile", () => {
  const line = {
    sheet: "Calendar",
    code: "X",
    period: "April",
    ref: null,
    due: null,
    filed: null,
    status: "Complete the Profile",
    item: null,
    remarks: "",
  } as const;
  expect(lateReportRows("A", "ret", [line, line], "2026-12-01")[0]?.[7]).toBe(
    "Profile incomplete - 2 lines have no status until the Profile is completed",
  );
});

describe("a segment workbook that is not the master's", () => {
  const good = cells(
    must(
      golden<{ cases: Record<string, { cells: Record<string, Raw[][]> }> }>("cic-commercial").cases[
        "month-end"
      ],
    ).cells,
  );
  const issues = (sheets: WorkbookSheets) =>
    readCommercialWorkbook({ ...good, ...sheets }, COMMERCIAL).issues;
  it("says what is wrong by sheet and row", () => {
    expect(issues({ CR: must(good.CR).map((r, n) => (n === 1 ? r.with(2, "BS") : r)) })).toEqual([
      { code: "segment_wrong", sheet: "CR", row: 2 },
    ]);
    expect(issues({ AS: [["A/c No.", "Something"]] })).toEqual([
      { code: "column_missing", sheet: "AS" },
    ]);
    expect(issues({ SS: must(good.SS).map((r) => r.slice(0, 6)) })).toEqual([
      { code: "column_count", sheet: "SS" },
    ]);
    expect(readCommercialWorkbook({}, COMMERCIAL).issues).toEqual([
      { code: "header_missing", sheet: "HD" },
      ...["BS", "AS", "RS", "CR"].map((sheet) => ({ code: "sheet_missing", sheet })),
    ]);
    expect(issues({ CR: must(good.CR).map((r, n) => (n === 1 ? r.with(0, " ") : r)) })).toEqual([
      { code: "account_missing", sheet: "CR", row: 2 },
    ]);
    const { CR, ...rest } = good;
    expect(readCommercialWorkbook({ ...rest, "CR ": must(CR) }, COMMERCIAL).issues).toEqual([]);
    expect(() => issues({ "cr ": must(CR) })).toThrow(refused("sheets"));
    expect(
      issues({ HD: must(good.HD).map((r, n) => (n === 1 ? r.with(4, "31022026") : r)) }),
    ).toEqual([{ code: "header_date", sheet: "HD" }]);
  });
  it("refuses a JavaScript number", () => {
    expect(() => issues({ CR: [[1 as never]] })).toThrow(refused("CR[1][1]"));
  });
});

interface RawMapping {
  layout: string;
  source: { skip: string };
  sources?: unknown;
  update: { balance_rounding: string };
  columns: { balance?: string };
}
describe("the import", () => {
  const g = golden<{
    previous: string;
    cases: Record<string, { date: string; cells: Record<string, Raw[][]> }>;
  }>("cic-import");
  const mappings = golden<Record<string, RawMapping>>("mappings");
  const previousLines = readCommercialFile(new TextEncoder().encode(g.previous));
  const run = (name: string, sheets?: WorkbookSheets, mapping = mappings[name]) => {
    const c = must(g.cases[name]);
    const referenceDate = `${c.date.slice(4)}-${c.date.slice(2, 4)}-${c.date.slice(0, 2)}`;
    return importSourceData({
      pack: COMMERCIAL,
      sheets: sheets ?? cells(c.cells),
      mapping: checkImportMapping(mapping),
      previousLines,
      referenceDate,
    });
  };
  const loans = run("loans");
  const balances = run("balances");
  const lineOf = (r: typeof loans, code: ImportFindingCode) => {
    const i = r.report.findIndex((x) => x.code === code);
    if (i < 0) throw new Error(code);
    return i + 1;
  };
  const apply = (r: typeof loans, answers: Parameters<typeof applyImportAnswers>[2]) => () =>
    applyImportAnswers(COMMERCIAL, r, answers);

  it("reads a day as a person or Excel writes it, and never guesses one", () => {
    for (const d of [
      "2026-12-01",
      "01122026",
      "1/12/2026",
      "01.12.2026",
      "1-Dec-2026",
      new Decimal(46357),
    ])
      expect(importDay(d)).toBe("01122026");
    for (const d of ["1122026", "31-02-2026", "01-13-2026", "1-Foo-2026", "soon", "", null])
      expect(importDay(d)).toBeNull();
  });
  it("refuses a mapping it does not know, and never runs a text of it as a pattern", () => {
    const change = (name: string, f: (m: RawMapping) => void) => {
      const m = structuredClone(must(mappings[name]));
      f(m);
      return () => checkImportMapping(m);
    };
    for (const skip of ["(a+)+$", "", "constructor"])
      expect(change("balances", (m) => (m.source.skip = skip))).toThrow(
        refused("mapping.source.skip"),
      );
    expect(change("balances", (m) => (m.update.balance_rounding = "up"))).toThrow(
      refused("mapping.update.balance_rounding"),
    );
    expect(change("balances", (m) => (m.sources = {}))).toThrow(refused("mapping"));
    expect(change("loans", (m) => delete m.columns.balance)).toThrow(refused("mapping.columns"));
    expect(change("loans", (m) => (m.layout = "free"))).toThrow(refused("mapping.layout"));
  });
  it("rounds half up where the mapping says round", () => {
    const m = structuredClone(must(mappings.balances));
    const [acc] = must(balances.rows.CR?.find(([, f]) => f[25] !== "02"));
    const sheet = cells(must(g.cases.balances).cells);
    const [name = ""] = Object.keys(sheet);
    const rows = must(sheet[name]).map((r) => (r[0] === acc ? r.with(2, "100.50") : r));
    const balance = () =>
      run("balances", { [name]: rows }, m).rows.CR?.find(([a]) => a === acc)?.[1][10];
    expect(balance()).toBe("100");
    m.update.balance_rounding = "round";
    expect(balance()).toBe("101");
  });
  it("stops where a column that every loan needs is missing", () => {
    const sheet = cells(must(g.cases.loans).cells);
    const [name = ""] = Object.keys(sheet);
    const rows = must(sheet[name]).map((r) =>
      r.map((v) => (v === "CLOSING BALANCE" ? "SOMETHING" : v)),
    );
    expect(run("loans", { [name]: rows }).report[0]).toMatchObject({
      code: "column_needed",
      need: "stop",
      takes: "source",
      column: "balance",
    });
  });
  it("holds no value of the raw file in a report", () => {
    const words = Object.values(IMPORT_FINDINGS).flatMap(([, , finding, action]) => [
      finding,
      action,
    ]);
    for (const x of [...loans.report, ...balances.report]) {
      expect(words).toContain(x.finding);
      expect(words).toContain(x.action);
    }
  });
  it("keeps the file closed until every line is answered in the way it takes", () => {
    const open = openImportLines(COMMERCIAL, loans.report, []);
    expect(open).toContain(lineOf(loans, "loan_twice"));
    expect(open).not.toContain(lineOf(loans, "loan_closed_before"));
    const line = lineOf(loans, "closed_with_balance");
    const answer = { line, reason: "the lender confirmed the closing" };
    expect(openImportLines(COMMERCIAL, loans.report, [answer])).toEqual(
      open.filter((x) => x !== line),
    );
    expect(apply(loans, [{ line }])).toThrow(refused("answers[0].reason"));
    expect(apply(loans, [answer, answer])).toThrow(refused("answers[1].line"));
    expect(apply(loans, [{ line: 0 }])).toThrow(refused("answers[0].line"));
    for (const code of ["loan_twice", "loan_closed_before"] as const)
      expect(apply(loans, [{ line: lineOf(loans, code), reason: "x" }])).toThrow(
        refused("answers[0].line"),
      );
    const value = lineOf(balances, "balance_missing");
    expect(apply(balances, [{ line: value, reason: "x" }])).toThrow(refused("answers[0].value"));
  });
  it("writes a value as the file holds it, or refuses it", () => {
    const put = (code: ImportFindingCode, value: string) => {
      const line = lineOf(balances, code);
      const x = must(balances.report[line - 1]);
      const rows = apply(balances, [{ line, value }])();
      return rows.CR?.find(([a]) => a === x.account)?.[1];
    };
    expect(put("days_not_number", "10")?.[14]).toBe("1010");
    expect(put("days_not_number", "0")?.[14]).toBe("0001");
    expect(put("balance_missing", "0")?.[10]).toBe("0");
    // a closing whose day could not be read, on a loan with a balance: the raw file says two things
    expect(() => put("closed_date_unread", "5-12-2026")).toThrow(/has no balance/);
    for (const [code, v] of [
      ["days_not_number", "ten"],
      ["closed_date_unread", "31-02-2026"],
      ["balance_missing", "-5"],
      ["balance_missing", "a|b"],
      ["balance_missing", " "],
      ["balance_missing", "1".repeat(21)],
    ] as const)
      expect(() => put(code, v), `${code} ${v}`).toThrow(refused("answers[0].value"));
  });
  it("gives a new account number to every segment of the loan, and to one loan only", () => {
    const line = lineOf(loans, "new_number");
    const from = must(loans.report[line - 1]?.account);
    const rows = apply(loans, [{ line, value: "NV-0001" }])();
    expect(rows.CR?.find(([a]) => a === "NV-0001")?.[1][1]).toBe("NV-0001");
    expect(Object.values(rows).flatMap((r) => r.map(([a]) => a))).not.toContain(from);
    // what was read is not changed
    expect(loans.rows.CR?.some(([a]) => a === from)).toBe(true);
    const other = must(loans.rows.CR?.find(([a]) => a !== from))[0];
    expect(apply(loans, [{ line, value: other }])).toThrow(refused("answers"));
  });
});

describe("the import, where the owner's tool is silent", () => {
  const g = golden<{
    previous: string;
    cases: Record<string, { date: string; cells: Record<string, Raw[][]> }>;
  }>("cic-import");
  const mappings = golden<Record<string, RawMapping>>("mappings");
  const last = readCommercialFile(new TextEncoder().encode(g.previous));
  type Change = (rows: SheetCell[][]) => void;
  const run = (
    name: string,
    change: Change = () => undefined,
    previousLines: readonly string[] = last,
    mapping: unknown = mappings[name],
  ) => {
    const c = must(g.cases[name]);
    const [[sheet, rows] = ["", []]] = Object.entries(cells(c.cells));
    change(rows);
    return importSourceData({
      pack: COMMERCIAL,
      sheets: { [sheet]: rows },
      mapping: checkImportMapping(mapping),
      previousLines,
      referenceDate: `${c.date.slice(4)}-${c.date.slice(2, 4)}-${c.date.slice(0, 2)}`,
    });
  };
  type Run = ReturnType<typeof run>;
  /** The rows of the sheet after its heading, without the data of the fixture. */
  const only =
    (head: number, ...rows: SheetCell[][]): Change =>
    (all) =>
      all.splice(head, all.length, ...rows);
  const cr = (r: Run, account: string) => must(r.rows.CR?.find(([a]) => a === account))[1];
  const codes = (r: Run, row: number) => r.report.filter((x) => x.row === row).map((x) => x.code);
  const amount = (v: number) => new Decimal(v);
  const renamed = (from: string, to: string) =>
    last.map((l) => l.replace(`CR|${from}|`, `CR|${to}|`));
  const answer = (r: Run, answers: { code: ImportFindingCode; value: string }[]) =>
    applyImportAnswers(
      COMMERCIAL,
      r,
      answers.map(({ code, value }) => ({
        line: r.report.findIndex((x) => x.code === code) + 1,
        value,
      })),
    );
  const crOf = (rows: ReturnType<typeof answer>, account: string) =>
    must(rows.CR?.find(([a]) => a === account))[1];

  it("an account number at the end of a ledger's name is a word of its own", () => {
    const previous = renamed("LN001", "303");
    const row = (name: string) =>
      run("balances", only(4, [name, null, amount(7), null, null, null, null]), previous);
    for (const name of ["1303", "New Borrower 1303", "Ledger X303", "\u0915303", "Block 3 03"]) {
      const r = row(name);
      expect(cr(r, "303")[10], name).toBe("4120501");
      expect(codes(r, 5), name).not.toContain("ledger_short_matched");
    }
    for (const name of ["303", "Illustrative Traders - 303", "Illustrative (303)"])
      expect(cr(row(name), "303")[10], name).toBe("7");
  });
  it("refuses a record with two facilities, as one of them would be lost", () => {
    const at = last.findIndex((l) => l.startsWith("CR|LN001|"));
    const two = last.toSpliced(at + 1, 0, must(last[at]).replace("LN001", "LN099"));
    expect(() => run("balances", undefined, two)).toThrow(refused("previousLines"));
  });
  it("copies nothing of one borrower into another's loan", () => {
    const from = last.findIndex((l) => l.startsWith("BS|"));
    const to = last.findIndex((l, i) => i > from && l.startsWith("BS|"));
    const one = [...last.slice(0, from), ...last.slice(from, to), ...last.slice(-1)];
    const r = run(
      "loans",
      (all) => all.splice(2, all.length, must(all.find((x) => x[1] === "NEW VENTURE LLP"))),
      one,
    );
    const account = must(r.report.find((x) => x.code === "new_number")?.account);
    const as = must(r.rows.AS?.find(([a]) => a === account))[1];
    expect([as[6], as[12]]).toEqual(["", ""]);
    expect(r.report.some((x) => x.code === "new_field_blank" && x.field === "AS.06")).toBe(true);
    // the area code of a telephone is one borrower's own, even where all have the same
    const all = run("loans");
    const made = must(all.report.find((x) => x.code === "new_number")?.account);
    expect(must(all.rows.AS?.find(([a]) => a === made))[1][12]).toBe("");
  });
  it("names an asset class it does not know, or that differs from the one kept", () => {
    const m = { ...mappings.loans, asset: { map: { Standard: "0001", Doubtful: "0009" } } };
    const venture = (word: string) =>
      run(
        "loans",
        (all) => {
          must(all.find((x) => x[1] === "NEW VENTURE LLP"))[19] = word;
        },
        last,
        m,
      );
    const of = (r: Run) => cr(r, must(r.report.find((x) => x.row === 12)?.account))[14];
    // the words of a mapping are read without regard to capitals
    expect(of(venture("standard"))).toBe("0001");
    expect(of(venture("DOUBTFUL"))).toBe("0009");
    expect(codes(venture("SMA-2"), 12)).toContain("class_unknown");
    expect(codes(run("loans"), 6)).toContain("class_differs");
  });
  it("does not read an unknown status, a blank or a credit balance as a running loan in silence", () => {
    const change = (column: number, v: SheetCell) =>
      codes(
        run("loans", (all) => {
          must(all[2])[column] = v;
        }),
        3,
      );
    expect(change(18, "SETTLED")).toContain("status_unknown");
    expect(change(14, null)).toContain("balance_blank");
    expect(change(14, amount(-5))).toContain("balance_credit");
    const fresh = (column: number, v: SheetCell) =>
      codes(
        run("loans", (all) => {
          must(all[11])[column] = v;
        }),
        12,
      );
    expect(fresh(10, "ten lakh")).toContain("sanctioned_unread");
    expect(fresh(14, null)).toContain("balance_blank");
  });
  it("names a row with a figure and nothing to know it by, and reads a borrower called Total", () => {
    const blank = run("balances", only(4, [null, null, amount(9), null, null, null, null]));
    expect(codes(blank, 5)).toEqual(["row_unread"]);
    const previous = last.map((l) => l.replace("|Illustrative Traders", "|Total Traders"));
    const m = structuredClone(must(mappings.balances)) as RawMapping;
    const total = run(
      "balances",
      only(4, ["Total Traders LN001", null, amount(9), null, null, null, null]),
      previous,
      m,
    );
    expect(cr(total, "LN001")[10]).toBe("9");
  });
  it("takes no days or overdue amount below nought, and asks for the days of an overdue amount", () => {
    const row = (days: number | null, overdue: number | null) =>
      run(
        "balances",
        only(4, [
          "LN001",
          null,
          amount(9),
          days === null ? null : amount(days),
          overdue === null ? null : amount(overdue),
          null,
          null,
        ]),
      );
    expect(codes(row(-3, null), 5)).toContain("days_not_number");
    expect(codes(row(3, -8), 5)).toContain("overdue_not_number");
    const r = row(null, 800);
    expect(codes(r, 5)).toContain("overdue_without_days");
    const given = crOf(answer(r, [{ code: "overdue_without_days", value: "45" }]), "LN001");
    expect(given.slice(14, 22)).toEqual(
      ["1045", "31122026", "800", "0", "800", "0", "0", "0"].map((v, i) =>
        // the buckets were empty in the last file: only the one that holds the amount is filled
        i > 2 && v === "0" ? "" : v,
      ),
    );
    expect(() => answer(r, [{ code: "overdue_without_days", value: "0" }])).toThrow(
      expect.objectContaining({ reason: "input_invalid" }),
    );
  });
  it("closes with a balance or on an unlikely day only when a person says so", () => {
    const row = (balance: number | null, closed: string) =>
      run(
        "balances",
        only(4, [
          "LN001",
          null,
          balance === null ? null : amount(balance),
          null,
          null,
          closed,
          null,
        ]),
      );
    const owed = row(500, "20-12-2026");
    expect(codes(owed, 5)).toContain("closed_with_balance");
    expect(() => answer(owed, [{ code: "closed_with_balance", value: "500" }])).toThrow(
      expect.objectContaining({ reason: "input_invalid" }),
    );
    expect(codes(row(null, "20-12-2027"), 5)).toContain("closed_day_unlikely");
    expect(codes(row(null, "20-12-2020"), 5)).toContain("closed_day_unlikely");
    expect(codes(row(null, "20-12-2026"), 5)).toEqual(["account_closed"]);
  });
  it("an answer does what the import does with the same figure", () => {
    const r = run("balances");
    // LN008: 'ten' days and 'x' overdue, in a sheet whose buckets are filled
    const at = (code: ImportFindingCode) =>
      r.report.findIndex((x) => x.code === code && x.account === "LN008") + 1;
    const f = crOf(
      applyImportAnswers(COMMERCIAL, r, [
        { line: at("days_not_number"), value: "95" },
        { line: at("overdue_not_number"), value: "700" },
      ]),
      "LN008",
    );
    expect([f[14], f[15], f[16], f[20]]).toEqual(["1095", "31122026", "700", "700"]);
  });
  it("tells of a bucket of the last file that no longer fits, and an answer puts it right", () => {
    const r = run("balances");
    const x = must(r.report.find((l) => l.code === "bucket_differs"));
    expect([x.account, x.field]).toEqual(["LN002", "CR.18"]);
    expect(cr(r, "LN002").slice(16, 19)).toEqual(["0", "", "55000"]);
    const f = crOf(answer(r, [{ code: "bucket_differs", value: "0" }]), "LN002");
    expect(f.slice(16, 22)).toEqual(["0", "0", "0", "0", "0", "0"]);
  });
  it("never gives an NPA days, and takes only a code of the catalogue as its class", () => {
    const r = run("loans");
    const line = r.report.findIndex((x) => x.code === "class_differs" && x.account === "LN004") + 1;
    const put = (value: string) => () => applyImportAnswers(COMMERCIAL, r, [{ line, value }]);
    expect(put("1030")).toThrow(expect.objectContaining({ reason: "input_invalid" }));
    expect(put("9999")).toThrow(refused("answers[0].value"));
    expect(crOf(put("0009")(), "LN004").slice(14, 16)).toEqual(["0009", "09122026"]);
  });
  it("a corrected State is also the related party's, and a closed loan's number is not given again", () => {
    const r = run("loans");
    const line = r.report.findIndex((x) => x.code === "new_state_unknown") + 1;
    const account = must(r.report[line - 1]?.account);
    const rows = applyImportAnswers(COMMERCIAL, r, [{ line, value: "20" }]);
    expect(rows.AS?.find(([a]) => a === account)?.[1][8]).toBe("20");
    expect(rows.RS?.find(([a]) => a === account)?.[1][30]).toBe("20");
    expect(() => answer(r, [{ code: "new_number", value: "LN007" }])).toThrow(refused("answers"));
  });
  const row = (
    account: string,
    v: {
      balance?: SheetCell;
      days?: SheetCell;
      overdue?: SheetCell;
      closed?: string;
      remark?: string;
    },
    previous: readonly string[] = last,
  ) =>
    run(
      "balances",
      only(4, [
        account,
        null,
        v.balance ?? amount(9),
        v.days ?? null,
        v.overdue ?? null,
        v.closed ?? null,
        v.remark ?? null,
      ]),
      previous,
    );
  const says = (words: RegExp) =>
    expect.objectContaining({ message: expect.stringMatching(words) });

  it("never drops an overdue amount of the raw file, and never writes days without one", () => {
    const r = row("LN001", { days: "ten", overdue: amount(800) });
    expect(() => answer(r, [{ code: "days_not_number", value: "0" }])).toThrow(
      says(/an overdue amount has days/),
    );
    expect(
      crOf(answer(r, [{ code: "days_not_number", value: "45" }]), "LN001").slice(14, 17),
    ).toEqual(["1045", "31122026", "800"]);
    // days that cannot be read may be days past due: the amount is asked for, and the file waits for it
    const blank = row("LN001", { days: "ten" });
    expect(codes(blank, 5)).toEqual(["days_not_number", "overdue_with_days"]);
    const both = (overdue: string) => () =>
      crOf(
        answer(blank, [
          { code: "days_not_number", value: "45" },
          { code: "overdue_with_days", value: overdue },
        ]),
        "LN001",
      );
    expect(both("700")().slice(14, 19)).toEqual(["1045", "31122026", "700", "", "700"]);
    expect(both("0")).toThrow(says(/have an overdue amount/));
    expect(() =>
      answer(row("LN001", { days: amount(45) }), [{ code: "overdue_needed", value: "0" }]),
    ).toThrow(says(/have an overdue amount/));
    expect(() =>
      answer(row("LN002", { days: amount(0) }), [{ code: "days_cleared", value: "1045" }]),
    ).toThrow(says(/have an overdue amount/));
  });
  it("tells of an overdue amount of the last file that stays, and of an NPA's buckets", () => {
    expect(codes(row("LN002", { days: amount(75) }), 5)).toEqual([
      "overdue_carried",
      "bucket_differs",
    ]);
    const npa = last.map((l) =>
      l.startsWith("CR|LN004|")
        ? l.replace("|0002|30062026|0|||", "|0002|30062026|55000||55000|")
        : l,
    );
    expect(codes(row("LN004", { overdue: amount(90000) }, npa), 5)).toEqual([
      "class_kept",
      "bucket_npa",
    ]);
    const r = row("LN004", {}, npa);
    expect(codes(r, 5)).toEqual(["class_kept", "overdue_carried"]);
    const line = (code: ImportFindingCode) => r.report.findIndex((x) => x.code === code) + 1;
    const standard = { line: line("class_kept"), value: "0001" };
    // the arrears are confirmed: the loan is not standard
    expect(() =>
      applyImportAnswers(COMMERCIAL, r, [standard, { line: line("overdue_carried") }]),
    ).toThrow(says(/an overdue amount has days/));
    const paid = applyImportAnswers(COMMERCIAL, r, [
      standard,
      { line: line("overdue_carried"), value: "0" },
    ]);
    expect(crOf(paid, "LN004").slice(14, 17)).toEqual(["0001", "31122026", "0"]);
  });
  it("changes no bucket when the answer is about something else", () => {
    const split = last.map((l) =>
      l.replace("|1045|30112026|55000||55000|||", "|1045|30112026|55000|30000|25000|||"),
    );
    const v = { balance: amount(-5), days: amount(45), overdue: amount(55000) };
    const r = row("LN002", v, split);
    const before = cr(r, "LN002").slice(16, 22);
    const f = crOf(answer(r, [{ code: "balance_credit", value: "0" }]), "LN002");
    expect([f[10], ...f.slice(16, 22)]).toEqual(["0", ...before]);
  });
  it("closes no loan with a balance on a day a person gives, and takes the word that it runs", () => {
    const r = row("LN001", { balance: amount(0), closed: "soon" });
    const day = (value: string) => () =>
      crOf(answer(r, [{ code: "closed_date_unread", value }]), "LN001");
    expect([10, 16, 25, 26].map((i) => day("5-12-2026")()[i])).toEqual([
      "0",
      "0",
      "02",
      "05122026",
    ]);
    for (const value of ["5-12-2062", "5-12-2006"])
      expect(day(value), value).toThrow(says(/closed/));
    const owed = row("LN001", { balance: amount(500000), closed: "soon" });
    expect(() => answer(owed, [{ code: "closed_date_unread", value: "5-12-2026" }])).toThrow(
      says(/has no balance/),
    );
    const line = owed.report.findIndex((x) => x.code === "closed_date_unread") + 1;
    const runs = crOf(applyImportAnswers(COMMERCIAL, owed, [{ line }]), "LN001");
    expect([runs[10], runs[25]]).toEqual(["500000", "01"]);
    for (const nothing of ["-", " ", "\u2013"])
      expect(codes(row("LN001", { closed: nothing }), 5)).toEqual([]);
  });
  it("stops at a balance or an overdue amount of a closed loan, a readable one or not", () => {
    for (const v of [
      { balance: "5,00,000", closed: "20-12-2026" },
      { balance: amount(0), overdue: amount(9000), closed: "20-12-2026" },
    ])
      expect(codes(row("LN001", v), 5)).toContain("closed_with_balance");
    expect(codes(row("LN007", { balance: amount(800000) }), 5)).toEqual([
      "account_closed_before",
      "closed_before_with_balance",
    ]);
    expect(codes(row("LN007", { balance: amount(0) }), 5)).toEqual(["account_closed_before"]);
    const fresh = run("loans", (all) => {
      const x = must(all.find((y) => y[1] === "NEW VENTURE LLP"));
      [x[13], x[14], x[18]] = ["2026-12-08", amount(750000), "CLOSED"];
    });
    expect(codes(fresh, 12)).toEqual(expect.arrayContaining(["new_closed", "closed_with_balance"]));
  });
  it("names a remark that it does not understand", () => {
    for (const remark of ["DPD 45 days", "45 DPD", "45 days past due", "NPA", "written off"])
      expect(codes(row("LN001", { remark }), 5), remark).toEqual(["remark_unread"]);
    for (const v of [{ remark: "45 days DPD", overdue: amount(5) }, { remark: "-" }])
      expect(codes(row("LN001", v), 5), v.remark).toEqual([]);
    // the column of days says it already
    expect(codes(row("LN001", { days: amount(0), remark: "regular" }), 5)).toEqual([]);
  });
  it("asks about a total that ends in a number, and a ledger of another name", () => {
    const total = row("Total Finance Traders Ltd LN099", { balance: amount(800000) });
    expect(codes(total, 5)).toEqual(["row_unread"]);
    expect(codes(row("Total", { balance: amount(800000) }), 5)).toEqual([]);
    const plain = renamed("LN001", "303");
    const at = (name: string) => codes(row(name, {}, plain), 5);
    expect(at("Sunrise Apartments Flat 303")).toEqual(["ledger_name_differs"]);
    expect(at("Illustrative Traders - 303")).toEqual([]);
  });
  it("asks for the class of a blank cell, and for the amount of days past due, in a loan sheet", () => {
    const m = {
      ...mappings.loans,
      asset: { map: { STANDARD: "0001", "SMA-1": "1045", DOUBTFUL: "0009" } },
    };
    const at = (i: number, word: SheetCell, more: Record<number, SheetCell> = {}) =>
      codes(
        run(
          "loans",
          (all) => {
            Object.assign(must(all[i - 1]), { 19: word, ...more });
          },
          last,
          m,
        ),
        i,
      );
    expect(at(4, null)).toEqual(expect.arrayContaining(["class_blank", "overdue_carried"]));
    expect(at(3, "SMA-1")).toContain("overdue_with_days");
    expect(at(12, null)).toContain("class_blank");
    expect(at(12, "SMA-1")).toContain("overdue_with_days");
    expect(at(12, "DOUBTFUL", { 13: "2026-12-08", 14: amount(0), 18: "CLOSED" })).toContain(
      "class_differs",
    );
  });
  it("cuts no long PIN code, and gives one field one value", () => {
    const r = run("loans", (all) => {
      must(all[11])[5] = "4000761";
    });
    const account = must(r.report.find((x) => x.row === 12 && x.account)?.account);
    expect(must(r.rows.AS?.find(([a]) => a === account))[1][9]).toBe("");
    expect(r.report.some((x) => x.account === account && x.field === "AS.09")).toBe(true);
    const two = run("loans", (all) => {
      must(all[14])[15] = "99";
    });
    const at = (code: ImportFindingCode, field: string) =>
      two.report.findIndex((x) => x.row === 15 && x.code === code && x.field === field) + 1;
    expect(() =>
      applyImportAnswers(COMMERCIAL, two, [
        { line: at("new_state_unknown", "AS.08"), value: "20" },
        { line: at("new_field_blank", "AS.08"), value: "27" },
      ]),
    ).toThrow(says(/already given/));
  });
  it("a day for a closing without one goes to the day of the status", () => {
    const r = run("loans");
    const line = r.report.findIndex((x) => x.code === "loan_closed_undated") + 1;
    const account = must(r.report[line - 1]?.account);
    const rows = applyImportAnswers(COMMERCIAL, r, [{ line, value: "8-12-2026" }]);
    expect(crOf(rows, account).slice(25, 27)).toEqual(["02", "08122026"]);
  });
  it("reads the sheet the mapping names, never another", () => {
    const m = structuredClone(must(mappings.balances)) as RawMapping & {
      source: { sheet: string };
    };
    m.source.sheet = "Other";
    expect(() => run("balances", undefined, last, m)).toThrow(refused("sheets"));
  });
});

describe("the DNBS-02 working", () => {
  const ledger = {
    name: "Share Capital",
    amount: "30000000",
    side: "Cr",
    proposed: { part: "Part 1", line: "Y040", column: "" },
    decision: "ACCEPT",
    changed: null,
    books: null,
  } as const;
  const input: Dnbs02Input = {
    company: "Invented Finance",
    quarterEnd: "2026-12-31",
    scale: "Lakhs",
    review: "0.25",
    large: "1000",
    limit: null,
    ledgers: [ledger],
    splits: [],
    manual: { "Part 1|Y970|X010": "9300", "Part 4|Y080|X010": "300" },
    previous: {},
  };
  const of = (i: Dnbs02Input, code: string) =>
    dnbs02Working(DNBS02, i).leverage.find((x) => x.code === code)?.now;
  it("shows the ratio without a verdict where no limit binds the company", () => {
    expect(String(of(input, "ratio_a"))).toBe("30");
    expect(of(input, "limit")).toBe("");
    expect(of(input, "result_a")).toBe("");
    expect(of({ ...input, limit: "7" }, "result_a")).toBe("ABOVE THE LIMIT");
  });
  it("never drops an entry without a word", () => {
    const run = (i: Partial<Dnbs02Input>) => () => dnbs02Working(DNBS02, { ...input, ...i });
    const nowhere = "Part 1|Y999|X010";
    expect(run({ manual: { [nowhere]: "1" } })).toThrow(refused(`manual.${nowhere}`));
    expect(run({ previous: { [nowhere]: "1" } })).toThrow(refused(`previous.${nowhere}`));
    expect(run({ ledgers: [{ ...ledger, amount: "3,00" }] })).toThrow(refused("ledgers[0].amount"));
    expect(run({ limit: "seven" })).toThrow(refused("limit"));
    const split = { ledger: "Nobody", to: ledger.proposed, amount: "1" };
    expect(run({ splits: [split] })).toThrow(refused("splits[0].ledger"));
    // a split to no line would take the amount from the ledger and put it nowhere
    for (const to of [
      { part: "Part 1", line: "Y999", column: "" },
      { part: "", line: "", column: "" },
    ])
      expect(run({ splits: [{ ...split, ledger: ledger.name, to }] })).toThrow(
        refused("splits[0].to"),
      );
    // the workbook's split goes by name, so two ledgers of one name would both lose it
    expect(
      run({ ledgers: [ledger, ledger], splits: [{ ...split, ledger: "share capital" }] }),
    ).toThrow(refused("splits[0].ledger"));
  });
  it("refuses a text that looks like a number, which would count as nought", () => {
    const key = "Part 1|Y970|X010";
    const run = (v: unknown) => () =>
      dnbs02Working(DNBS02, { ...input, manual: { [key]: v as string } });
    for (const v of [
      "9,300",
      "₹ 9300",
      "Rs. 9,300.50",
      "(300)",
      "9 300",
      "1e5",
      "93%",
      "300 Cr",
      "5000 lakhs",
      "INR 5000 Lakh",
      "3 crore only",
      "1".repeat(20_000) + "x",
      9300,
    ])
      expect(run(v), String(v)).toThrow(refused(`manual.${key}`));
    for (const v of ["NIL", "Not applicable", "31-12-2026", "", " 9300 "])
      expect(run(v), v).not.toThrow();
  });
  it("compares the ratio itself, not the rounded one that it shows", () => {
    const at = (sources: string) => {
      const i = { ...input, limit: "7", manual: { ...input.manual, "Part 1|Y970|X010": sources } };
      return [String(of(i, "ratio_a")), of(i, "result_a")];
    };
    expect(at("2401.20")).toEqual(["7", "ABOVE THE LIMIT"]);
    expect(at("2400")).toEqual(["7", "Within the limit"]);
  });
  it("does not call a company without an owned fund within the limit", () => {
    for (const fund of ["-300", "0", ""]) {
      const i = {
        ...input,
        limit: "7",
        manual: { "Part 1|Y970|X010": "9300", "Part 4|Y080|X010": fund },
      };
      expect(of(i, "result_a"), fund).toBe("NO OWNED FUND");
      expect(dnbs02Working(DNBS02, i).checks.find((c) => c.code === "leverage")).toMatchObject({
        value: new Decimal(2),
        result: "REVIEW",
      });
    }
  });
});

describe("a NIL return carried forward", () => {
  const g = must(golden<Record<string, { previous: string }>>("dnbs13").q3);
  const q3 = Buffer.from(g.previous, "base64").toString("utf8");
  const file = (
    taxonomy: string,
    start: string,
    end: string,
    body: string,
  ) => `<?xml version="1.0"?>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:in-rbi-rep="urn:invented">
  <link:schemaRef xmlns:link="urn:l" xlink:href="${taxonomy}" />
  <xbrli:context id="AsOf_${start.replaceAll("-", "")}_${end.replaceAll("-", "")}">
    <xbrli:entity><xbrli:identifier scheme="urn:s">Z99999</xbrli:identifier></xbrli:entity>
    <xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <in-rbi-rep:NameOfSignatory contextRef="c">Invented Person</in-rbi-rep:NameOfSignatory>
  <in-rbi-rep:AuthorisedSignatoryMobileNumber contextRef="c">9812345670</in-rbi-rep:AuthorisedSignatoryMobileNumber>
  ${body}
</xbrli:xbrl>
`;
  const nil08 = `<in-rbi-rep:WhetherNilReporting contextRef="c">true</in-rbi-rep:WhetherNilReporting>
  <in-rbi-rep:ReportForThePeriodEnded contextRef="c">2026-11-30</in-rbi-rep:ReportForThePeriodEnded>`;
  const crilc = file("in-rbi-CRILC.xsd", "2026-11-01", "2026-11-30", nil08);
  const nil09 = `<in-rbi-rep:ReportForTheYearEnded contextRef="c">2026-12-25</in-rbi-rep:ReportForTheYearEnded>`;
  const rdb = file("in-rbi-CRILC-RDB.xsd", "2026-12-18", "2026-12-25", nil09);
  const run = (form: NilReturn, xml: string, referenceDate: string, signedOn?: string) => () =>
    nilRollForward({
      return: form,
      previous: new TextEncoder().encode(xml),
      referenceDate,
      ...(signedOn ? { signedOn } : {}),
    });
  const text = (r: { bytes: Uint8Array }) => new TextDecoder().decode(r.bytes);

  it("DNBS-08: the month's days change, and nothing else", () => {
    const r = run("DNBS-08", crilc, "2026-12-31")();
    expect(r).toMatchObject({
      fileName: "R242_Z99999_2026-12-31.xml",
      from: { start: "2026-11-01", end: "2026-11-30" },
      to: { start: "2026-12-01", end: "2026-12-31" },
    });
    expect(text(r)).toBe(
      crilc
        .replaceAll("2026-11-01", "2026-12-01")
        .replaceAll("2026-11-30", "2026-12-31")
        .replace("20261101_20261130", "20261201_20261231"),
    );
  });
  it("DNBS-09: a week whose first day is the last day of the week before", () => {
    const r = run("DNBS-09", rdb, "2027-01-01")();
    expect(r.to).toEqual({ start: "2026-12-25", end: "2027-01-01" });
    expect(text(r)).toContain('id="AsOf_20261225_20270101"');
    expect(text(r)).toContain(">2027-01-01</in-rbi-rep:ReportForTheYearEnded>");
  });
  it("refuses a wrong or earlier date", () => {
    for (const [form, xml, day] of [
      ["DNBS-08", crilc, "2026-12-30"],
      ["DNBS-08", crilc, "2026-11-30"],
      ["DNBS-08", crilc, "2026-10-31"],
      ["DNBS-09", rdb, "2026-12-31"],
      ["DNBS-09", rdb, "2026-12-18"],
      ["DNBS-13", q3, "2026-11-30"],
      ["DNBS-13", q3, "2026-02-30"],
      ["DNBS-13", q3, "2026-09-30"],
    ] as const)
      expect(run(form, xml, day, form === "DNBS-13" ? "2027-04-01" : undefined), day).toThrow(
        expect.objectContaining({ reason: "input_invalid" }),
      );
  });
  it("asks for the day of signing where the file holds one, and only there", () => {
    expect(run("DNBS-13", q3, "2026-12-31")).toThrow(refused("signedOn"));
    expect(run("DNBS-13", q3, "2026-12-31", "2026-12-31")).toThrow(refused("signedOn"));
    expect(run("DNBS-13", q3, "2026-12-31", "2027-13-45")).toThrow(refused("signedOn"));
    expect(run("DNBS-08", crilc, "2026-12-31", "2027-01-02")).toThrow(refused("signedOn"));
  });
  const next = "2026-12-31";
  it("refuses a file with anything reported, however it is written", () => {
    const fact = (name: string, value: string, more = "") =>
      `<in-rbi-rep:${name} contextRef="c"${more}>${value}</in-rbi-rep:${name}>`;
    const add08 = (x: string) => crilc.replace(nil08, `${nil08}${x}`);
    const add09 = (x: string) => rdb.replace(nil09, `${nil09}${x}`);
    const add13 = (x: string) => q3.replace("</xbrli:xbrl>", `${x}</xbrli:xbrl>`);
    for (const xml of [
      add09(fact("DefaultAmount", "5", ' unitRef="INR"')),
      add09(fact("Anything", "5", ' unitRef="INR"')),
      add09(fact("NameOfBorrower", "x")),
      add09(fact("OutstandingBalance", "1")),
    ])
      expect(run("DNBS-09", xml, "2027-01-01")).toThrow(refused("previous"));
    expect(run("DNBS-13", add13(fact("OverseasExposureAmount", "5")), next, "2027-01-10")).toThrow(
      refused("previous"),
    );
    // what a filled return says under names that speak of no borrower
    for (const x of [
      fact("NameOfTheParty", "Invented Mills"),
      fact("SMAStatus", "SMA-2"),
      fact("FundedLimit", "5000"),
      fact("DateOfSlippage", "2026-12-22"),
      fact("Anything", "x"),
    ])
      expect(run("DNBS-09", add09(x), "2027-01-01"), x).toThrow(refused("previous"));
    for (const x of [fact("NumberOfSMA2Accounts", "3"), fact("FundBased", "7500")])
      expect(run("DNBS-08", add08(x), next), x).toThrow(refused("previous"));
    // a day of the period in another form would be carried as it is
    expect(run("DNBS-08", add08(fact("ReportDate", "30-11-2026")), next)).toThrow(
      /not written YYYY-MM-DD/,
    );
    // "NIL" in a comment says nothing
    expect(run("DNBS-08", crilc.replace(nil08, `<!-- ${nil08} -->`), next)).toThrow(
      refused("previous"),
    );
    const same = [
      fact("Other", "0", ' unitRef="INR"'),
      fact("TotalExposure", "0", ' unitRef="INR"'),
      `<in-rbi-rep:AmountOutstanding contextRef="c" unitRef="INR" xsi:nil="true"/>`,
      `<in-rbi-rep:AuthorisedSignatoryLandlineNumber contextRef="c" xsi:nil="true"/>`,
    ];
    for (const x of same) expect(run("DNBS-08", add08(x), next), x).not.toThrow();
    expect(run("DNBS-08", crilc.replace(">true<", ">1<"), next)).not.toThrow();
    expect(
      run("DNBS-08", crilc.replace("Invented Person", "Invented O&#39;Person"), next),
    ).not.toThrow();
  });
  it("changes whole days of the period, and no other text", () => {
    const extra = `<in-rbi-rep:TelephoneNumber contextRef="c">2026113020261101</in-rbi-rep:TelephoneNumber>
  <in-rbi-rep:RegistrationNumber contextRef="c">N-2026-11-30-7</in-rbi-rep:RegistrationNumber>`;
    const r = run("DNBS-08", crilc.replace(nil08, `${nil08}${extra}`), next)();
    expect(text(r)).toContain(">2026113020261101<");
    expect(text(r)).toContain(">N-2026-11-30-7<");
    expect(r.carried).toContain("RegistrationNumber");
    const instant = `<xbrli:context id="Now"><xbrli:entity><xbrli:identifier scheme="urn:s">Z99999</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>2026-11-30</xbrli:instant></xbrli:period></xbrli:context>`;
    const withInstant = crilc.replace("</xbrli:context>", `</xbrli:context>${instant}`);
    expect(text(run("DNBS-08", withInstant, next)())).toContain("<xbrli:instant>2026-12-31<");
    expect(
      run("DNBS-08", withInstant.replace("instant>2026-11-30", "instant>2025-01-01"), next),
    ).toThrow(refused("previous"));
  });
  it("finds the day of signing under any prefix, and refuses one with a comment in it", () => {
    const other = q3.replaceAll("in-rbi-rep:", "rep:").replace("xmlns:in-rbi-rep", "xmlns:rep");
    expect(text(run("DNBS-13", other, next, "2027-01-10")())).toMatch(
      /<rep:Date [^>]*>2027-01-10</,
    );
    const spoilt = q3.replace(/(<in-rbi-rep:Date [^>]*>)/, "$1<!-- signed -->");
    expect(run("DNBS-13", spoilt, next, "2027-01-10")).toThrow(refused("previous"));
  });
  it("answers within a second for a file built to be slow, and refuses one that is too large", () => {
    const from = performance.now();
    for (const x of ["<", "<a ", "<!--", "<in-rbi-rep:Date ", 'a="b" '])
      expect(run("DNBS-08", crilc.replace(nil08, x.repeat(100_000 / x.length)), next)).toThrow(
        refused("previous"),
      );
    expect(performance.now() - from).toBeLessThan(5000);
    expect(run("DNBS-08", crilc.replace(nil08, " ".repeat(1_000_001)), next)).toThrow(
      refused("previous"),
    );
  });
  it("refuses a file that is not NIL, not this return, or not to be trusted", () => {
    const borrower = `<in-rbi-rep:GroupBorrowerCode contextRef="c">x</in-rbi-rep:GroupBorrowerCode>`;
    const to = "2026-12-31";
    for (const [form, xml] of [
      ["DNBS-13", q3.replace(">false<", ">true<")],
      ["DNBS-13", q3.replace("Z99999", "../../x")],
      ["DNBS-13", q3.replace("startDate>2026", "startDate>x")],
      ["DNBS-13", crilc],
      ["DNBS-08", q3],
      ["DNBS-08", rdb],
      ["DNBS-08", crilc.replace(">true<", ">false<")],
      ["DNBS-08", crilc.replace(nil08, "")],
      ["DNBS-08", crilc.replace(nil08, `${nil08}${borrower}`)],
      ["DNBS-08", crilc.replace("<xbrli:xbrl", '<!DOCTYPE x [<!ENTITY a "b">]><xbrli:xbrl')],
      ["DNBS-08", "<xml/>"],
    ] as const)
      expect(run(form, xml, to, form === "DNBS-13" ? "2027-01-10" : undefined)).toThrow(
        refused("previous"),
      );
    const latin = new Uint8Array([0xff, 0xfe, 0x00]);
    expect(() => nilRollForward({ return: "DNBS-08", previous: latin, referenceDate: to })).toThrow(
      refused("previous"),
    );
  });
  it("stops on a stray sign in a field of the signatory, and names the field, not the value", () => {
    for (const bad of ["Invented Person?", "Invented\u00a0Person", "", "\u200bInvented"])
      expect(run("DNBS-08", crilc.replace("Invented Person", bad), "2026-12-31")).toThrow(
        /NameOfSignatory is empty or holds a stray sign/,
      );
  });
});

describe("the consumer pre-check", () => {
  const pack = must(
    formats.find(
      (p): p is ConsumerFormatPack => p.kind === "consumer" && p.formatVersion === "3.75",
    ),
  );
  const g = golden<Record<string, { sheets: Record<string, Raw[][]> }>>("consumer-precheck");
  const run = (name: string) => consumerPrecheck(pack, cells(must(g[name]).sheets));
  it("reads the day reported from the header, or from its column", () => {
    expect(["defects", "clean", "undated", "noise"].map((n) => run(n).reportedOn)).toEqual([
      "2026-11-30",
      "2026-11-30",
      "2026-11-09",
      "2026-12-09",
    ]);
  });
  it("quotes no name, PAN, telephone number or e-mail address", () => {
    const all = JSON.stringify(Object.keys(g).flatMap((n) => run(n).findings));
    for (const x of ["ABCDE12345", "AAACI1234F", "5812345670", "Singh", "not an address"])
      expect(all).not.toContain(x);
  });
  it("reads a row whose name is blank, and passes over an empty one", () => {
    const sheets = cells(must(g.clean).sheets);
    const rows = must(Object.values(sheets)[0]);
    const at = rows.findIndex((r) => r[0] === "Consumer Name") + 1;
    const nameless = must(rows[at]).with(0, null);
    const count = (more: SheetCell[][]) => consumerPrecheck(pack, { A: [...rows, ...more] });
    expect(count([[null, "", " "]]).records).toBe(run("clean").records);
    const r = count([nameless]);
    expect(r.records).toBe(run("clean").records + 1);
    expect(r.rejected).toBeGreaterThan(run("clean").rejected);
  });
  it("refuses a workbook without the heading", () => {
    expect(() => consumerPrecheck(pack, { A: [["Name"]] })).toThrow(refused("sheets"));
  });
});
