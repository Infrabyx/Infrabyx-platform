// Cell expressions (PR-FBX-65, R1-D-439): every row formula of the filed Finbyx templates parses,
// and the template formulas give Excel's answers on worked rows (each expected value worked by
// hand from Excel's rules; the filed templates are blank, so they carry no stored results).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CellDate,
  CellError,
  cellExprRefs,
  D,
  evalCellExpr,
  holidayCalendar,
  parseCellExpr,
  RegcalcError,
  type CellValue,
} from "../index.js";

interface Fixture {
  workbooks: number;
  row: { code: string; sheet: string; cell: string; excel: string; expr: string }[];
  excluded: { code: string; reason: string }[];
}
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/template-row-formulas.json", import.meta.url), "utf8"),
) as Fixture;

const d = (iso: string) => CellDate.of(iso)!;
const n = (x: string | number) => new D(x);

/** Evaluates `src` on a row given by column letter (`{col_f}` is `f`); dates as `CellDate`s. */
function run(
  src: string,
  row: Record<string, CellValue>,
  o: { today?: string; constants?: Record<string, CellValue>; holidays?: string[] } = {},
): CellValue {
  return evalCellExpr(parseCellExpr(src), {
    column: (k) => row[k.replace(/^col_/, "")] ?? null,
    constant: (name) => o.constants?.[name],
    today: o.today ?? "2026-12-12",
    ...(o.holidays ? { calendar: holidayCalendar(o.holidays) } : {}),
  });
}
const out = (v: CellValue) =>
  v instanceof CellDate ? v.iso : D.isDecimal(v) ? (v as InstanceType<typeof D>).toString() : v;
const formula = (code: string, sheet: string, cell: string) => {
  const r = fixture.row.find((x) => x.code === code && x.sheet === sheet && x.cell === cell);
  if (!r) throw new Error(`no fixture formula ${code} ${sheet}!${cell}`);
  return r.expr;
};

describe("the filed templates' row formulas", () => {
  it("come from the 34 workbooks with formulas", () => {
    expect(fixture.workbooks).toBe(34);
    expect(fixture.row.length).toBeGreaterThan(100);
  });
  it.each(fixture.row.map((r) => [`${r.code} ${r.sheet}!${r.cell}`, r.expr]))(
    "%s parses",
    (_, expr) => {
      expect(() => parseCellExpr(expr)).not.toThrow();
    },
  );
  it("leave out only cross-row totals and reports, each with its reason", () => {
    for (const x of fixture.excluded)
      expect(x.reason).toMatch(/another row|another sheet|count over a column/);
  });
});

describe("worked rows of the template formulas", () => {
  it("CC-A02 Closure TAT Log: working days beyond the extension, and compensation days", () => {
    const tat = formula("CC-A02", "Closure TAT Log", "I5");
    // Received Mon 2026-12-07, closed Fri 2026-12-18: 10 working days, less 1, less 2 extension.
    expect(out(run(tat, { d: d("2026-12-07"), h: d("2026-12-18"), g: n(2) }))).toBe("7");
    expect(out(run(tat, { d: d("2026-12-07"), h: null, g: n(2) }))).toBe("");
    const comp = formula("CC-A02", "Closure TAT Log", "K5");
    // Due = WORKDAY(received + 2, 7) = WORKDAY(Wed 9 Dec, 7) = Fri 18 Dec; closed 21 Dec: 3 days.
    expect(out(run(comp, { d: d("2026-12-07"), g: n(2), h: d("2026-12-21"), j: "No" }))).toBe("3");
    expect(out(run(comp, { j: "Yes" }))).toBe("0");
  });
  it("CF-A12 Pledged Shares: a cure within seven working days, holidays from the calendar", () => {
    const f = formula("CF-A12", "Pledged Shares", "P5");
    const row = { n: d("2026-12-01"), o: d("2026-12-10") };
    expect(run(f, row)).toBe("Yes"); // 8 working days, less 1
    expect(run(f, row, { holidays: ["2026-12-02"] })).toBe("Yes");
    expect(run(f, { n: d("2026-12-01"), o: d("2026-12-11") })).toBe("NO");
  });
  it("CIR-A01: the full or incremental submission date, the DQI date and the complaint penalty", () => {
    const sub = formula("CIR-A01", "Submissions", "C5");
    expect(out(run(sub, { a: d("2026-11-30"), b: "Full" }))).toBe("2026-12-05");
    expect(out(run(sub, { a: d("2026-11-15"), b: "Incremental" }))).toBe("2026-11-19");
    expect(out(run(formula("CIR-A01", "DQI", "G5"), { a: d("2026-12-31") }))).toBe("2027-02-28");
    const pen = formula("CIR-A01", "Complaints", "M5");
    // 100 × MIN(1, MAX(0, 30 − 21) / MAX(1, 10)) = 90.
    expect(out(run(pen, { l: n(100), g: n(30), k: n(10) }))).toBe("90");
    expect(out(run(pen, { l: n(100), g: null, k: n(10) }))).toBe("100");
    expect(out(run(pen, { l: n(0) }))).toBe("");
  });
  it("CONC-A04 Exposures: a template's Settings cells are the caller's constants", () => {
    const f = formula("CONC-A04", "Exposures", "M5");
    expect(out(run(f, { l: n(30) }, { constants: { settings_b5: n(200) } }))).toBe("0.15");
    expect(() => run(f, { l: n(30) })).toThrow(RegcalcError);
  });
  it("CRM-A02: the LEI and CERSAI status against today", () => {
    const lei = formula("CRM-A02", "LEI", "F5");
    expect(run(lei, { c: "Yes", d: "LEI1", e: d("2026-12-01") })).toBe("LAPSED");
    expect(run(lei, { c: "Yes", d: "LEI1", e: d("2027-01-01") })).toBe("Active");
    expect(run(lei, { c: "Yes", d: null })).toBe("MISSING");
    expect(run(lei, { c: "No" })).toBe("");
    const cersai = formula("CRM-A02", "CERSAI", "I5");
    expect(run(cersai, { f: d("2026-12-01"), g: null })).toBe("OVERDUE");
    expect(run(cersai, { f: d("2026-12-31"), g: null })).toBe("");
    expect(run(cersai, { f: d("2026-12-31"), g: d("2026-12-30") })).toBe("Yes");
  });
  it("GNC-A01 Loan Review: the review date from a CR grade's number", () => {
    const f = formula("GNC-A01", "Loan Review", "G5");
    expect(out(run(f, { b: "CR7", f: d("2026-01-31") }))).toBe("2026-04-30");
    expect(out(run(f, { b: "CR4", f: d("2026-01-31") }))).toBe("2026-07-31");
    expect(out(run(f, { b: "CR2", f: d("2026-01-31") }))).toBe("2027-01-31");
    // SUBSTITUTE is case-sensitive in Excel: "cr2" stays text, and VALUE fails.
    expect(() => run(f, { b: "cr2", f: d("2026-01-31") })).toThrow(CellError);
  });
  it("IRACP-A02 and RSA-A02: whole months and years since a date", () => {
    expect(out(run(formula("IRACP-A02", "NPA Ageing", "D5"), { b: d("2026-06-13") }))).toBe("5");
    expect(out(run(formula("RSA-A02", "SNFA", "H5"), { c: d("2023-12-12") }))).toBe("3");
    expect(out(run(formula("RSA-A02", "SNFA", "J5"), { c: d("2020-02-29") }))).toBe("2027-02-28");
  });
  it("IT-A04 Findings: the fix-by date from the Timelines cells and the status", () => {
    const due = formula("IT-A04", "Findings", "L5");
    const timelines = { timelines_b10: n(7), timelines_b5: n(15), timelines_b6: n(30) };
    expect(
      out(run(due, { j: d("2026-12-01"), g: "High", k: "Normal" }, { constants: timelines })),
    ).toBe("2026-12-31");
    expect(
      out(run(due, { j: d("2026-12-01"), g: "High", k: "Fix first" }, { constants: timelines })),
    ).toBe("2026-12-08");
    const status = formula("IT-A04", "Findings", "Q5");
    expect(run(status, { a: "F1", n: d("2026-12-05"), o: "Y" })).toBe("Closed");
    expect(run(status, { a: "F1", l: d("2026-12-10") })).toBe("OVERDUE");
    expect(run(status, { a: "F1", l: d("2026-12-20") })).toBe("Open");
    const age = formula("IT-A04", "Findings", "R5");
    expect(out(run(age, { j: d("2026-12-01") }))).toBe("11");
    expect(out(run(age, { j: d("2026-12-01"), n: d("2026-12-04") }))).toBe("3");
  });
  it("KYC-A13 and KYC-A14: the STR due date and the FIU-IND date in the next month", () => {
    expect(
      out(run(formula("KYC-A13", "Alert and STR Register", "L5"), { k: d("2026-12-24") })),
    ).toBe("2027-01-04");
    expect(
      out(
        run(
          formula("KYC-A13", "Alert and STR Register", "L5"),
          { k: d("2026-12-24") },
          {
            holidays: ["2026-12-25"],
          },
        ),
      ),
    ).toBe("2027-01-05");
    expect(out(run(formula("KYC-A14", "FIU-IND Reporting", "C5"), { b: d("2026-12-31") }))).toBe(
      "2027-01-15",
    );
  });
  it("KYC-A16: the periodic update date by risk and the status", () => {
    const due = formula("KYC-A16", "Periodic Updation", "E5");
    expect(out(run(due, { c: "High", d: d("2024-12-12") }))).toBe("2026-12-12");
    expect(out(run(due, { c: "Low", d: d("2024-12-12") }))).toBe("2034-12-12");
    const status = formula("KYC-A16", "Periodic Updation", "R5");
    expect(run(status, { e: d("2026-12-11") })).toBe("Overdue");
    expect(run(status, { e: d("2026-12-12") })).toBe("Not due");
    expect(run(status, { e: d("2026-12-11"), n: d("2026-12-01") })).toBe("Updated");
  });
  it("TDCR-A01 Transfers: a word found without case, else blank", () => {
    const f = formula("TDCR-A01", "Transfers", "P5");
    expect(out(run(f, { c: "Stressed loan sale", j: d("2026-03-31") }))).toBe("2027-03-31");
    expect(out(run(f, { c: "Standard asset", j: d("2026-03-31") }))).toBe("");
  });
});

describe("the language", () => {
  it('treats blank as "" and as 0, and blank arithmetic as 0', () => {
    expect(run('{col_a}=""', {})).toBe(true);
    expect(run("{col_a}=0", {})).toBe(true);
    expect(run('{col_a}=""', { a: n(0) })).toBe(false);
    expect(out(run("{col_a}+1", {}))).toBe("1");
    expect(run('"CR"&MIN(9,MAX(1,ROUND({col_a},0)))', { a: n("6.5") })).toBe("CR7");
  });
  it("rounds half away from zero and keeps decimals exact", () => {
    expect(out(run("ROUND({col_a},1)", { a: n("-2.25") }))).toBe("-2.3");
    expect(out(run("{col_a}*3", { a: n("0.1") }))).toBe("0.3");
  });
  it("orders numbers before text before logicals, text without case", () => {
    expect(run('1<"a"', {})).toBe(true);
    expect(run('"Yes"="YES"', {})).toBe(true);
    expect(run('"a"<TRUE', {})).toBe(true);
  });
  it("raises Excel's errors, which only ISERROR catches", () => {
    expect(() => run("1/{col_a}", {})).toThrow(CellError);
    expect(run("ISERROR(1/{col_a})", {})).toBe(true);
    expect(() => run('VALUE("x")', {})).toThrow(CellError);
    expect(() =>
      run('DATEDIF({col_a},{col_b},"m")', { a: d("2026-02-01"), b: d("2026-01-01") }),
    ).toThrow(CellError);
  });
  it("counts dates as numbers in MAX and keeps a date", () => {
    expect(
      out(run("MAX({col_a},{col_b},{col_c})", { a: d("2026-01-03"), b: d("2026-01-05") })),
    ).toBe("2026-01-05");
    expect(out(run("COUNT({col_a},{col_b},{col_c})", { a: d("2026-01-03"), c: "x" }))).toBe("1");
  });
  it("names what it reads", () => {
    const r = cellExprRefs(parseCellExpr("IF({col_a}<TODAY(),@limit,{col_b})"));
    expect([...r.columns]).toEqual(["col_a", "col_b"]);
    expect([...r.constants]).toEqual(["limit"]);
    expect(r.today).toBe(true);
  });
  it.each([
    ["eval({col_a})", "unexpected"],
    ['INDIRECT("A1")', "unknown name"],
    ["Sheet2!A1", "unexpected"],
    ["A5+1", "unknown name"],
    ["IF(1)", "takes"],
    ["TODAY(1)", "takes"],
    ["{Col}", "unexpected"],
    [`${"(".repeat(70)}1${")".repeat(70)}`, "nested too deeply"],
    ["", "not an expression"],
  ])("refuses %s", (src, why) => {
    expect(() => parseCellExpr(src)).toThrow(why);
  });
});
