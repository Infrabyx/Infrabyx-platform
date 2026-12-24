import { describe, expect, it } from "vitest";
import {
  INTAKE_MAX_LISTED,
  IntakeFileError,
  checkIntakeFiles,
  intakeCellFits,
  intakeTemplateCsv,
  intakeTemplates,
  readIntakeFile,
  type IntakeTemplate,
} from "./intake.js";

const [customer, loan] = intakeTemplates([
  {
    key: "customer",
    version: "1.0",
    id: "old_id",
    columns: [
      { name: "old_id", type: { kind: "pattern", re: /^[A-Z0-9-]{1,40}$/ }, required: true },
      { name: "full_name", type: { kind: "text", max: 60 }, required: true },
      { name: "kind", type: { kind: "code", values: ["PERSON", "FIRM"] }, required: true },
      { name: "born_on", type: { kind: "date" }, required: (r) => r.kind === "PERSON" },
    ],
    example: [["C-1", 'Asha "A", Rao', "PERSON", "1990-02-28"]],
  },
  {
    key: "loan",
    version: "1.0",
    id: "account_no",
    columns: [
      {
        name: "account_no",
        type: { kind: "pattern", re: /^[0-9]{12}$/ },
        required: true,
        otherNumber: true,
      },
      { name: "customer_old_id", type: { kind: "text", max: 40 }, required: true, ref: "customer" },
      { name: "amount", type: { kind: "amount" }, required: true },
    ],
  },
] as const satisfies readonly IntakeTemplate[]);

const bytes = (s: string) => new TextEncoder().encode(s);
const HEAD = "old_id,full_name,kind,born_on";
// Synthetic, with a valid check digit.
const AADHAAR_LIKE = "234123412346";
const refusal = (f: () => unknown): IntakeFileError => {
  try {
    f();
  } catch (e) {
    if (e instanceof IntakeFileError) return e;
    throw e;
  }
  throw new Error("not refused");
};
const read = (s: string) => readIntakeFile(customer, bytes(s));

describe("intake templates", () => {
  it("gives the empty file, and the examples, which its own reader takes back", () => {
    expect(intakeTemplateCsv(customer)).toBe(`${HEAD}\r\n`);
    const rows = read(intakeTemplateCsv(customer, { example: true }));
    expect(rows).toEqual([
      {
        rowNo: 1,
        values: {
          old_id: "C-1",
          full_name: 'Asha "A", Rao',
          kind: "PERSON",
          born_on: "1990-02-28",
        },
      },
    ]);
    expect(checkIntakeFiles([{ template: customer, rows }]).total).toBe(0);
  });

  it("refuses a wrong template at the start", () => {
    const t = (over: Partial<IntakeTemplate>) => () =>
      intakeTemplates([{ key: "a", version: "1", columns: customer.columns, ...over }]);
    expect(t({ id: "nothing" })).toThrow(/no column/);
    expect(t({ columns: [] })).toThrow(/columns/);
    const text = { kind: "text", max: 9 } as const;
    expect(
      t({
        columns: [
          { name: "x", type: text },
          { name: "x", type: text },
        ],
      }),
    ).toThrow(/twice/);
    expect(t({ columns: [{ name: "aadhaar_no", type: text }] })).toThrow(/Aadhaar/);
    expect(t({ columns: [{ name: "x", type: text, ref: "b" }] })).toThrow(/no template/);
    expect(t({ columns: [{ name: "x", type: { kind: "pattern", re: /a/g } }] })).toThrow(/flag/);
    expect(t({ example: [["one"]] })).toThrow(/example/);
  });
});

describe("reading a file", () => {
  it("takes quotes, line breaks in a cell, LF and CRLF, a byte-order mark and no last line break", () => {
    const rows = read(`\uFEFF${HEAD}\r\nC-1,"Rao\nAsha",PERSON,1990-01-01\nC-2,"a""b",FIRM,`);
    expect(rows.map((r) => r.values?.full_name)).toEqual(["Rao\nAsha", 'a"b']);
    expect(rows[1]!.values!.born_on).toBe("");
  });

  it("refuses a file whose first row is not the template's", () => {
    for (const s of ["", "full_name,old_id,kind,born_on\n", "old_id;full_name\n", `${HEAD},x\n`])
      expect(refusal(() => read(s)).reason).toBe("header");
    expect(refusal(() => read(`${HEAD}\n`)).reason).toBe("no_rows");
  });

  it("refuses what is not UTF-8 text, not CSV or too large", () => {
    expect(refusal(() => readIntakeFile(customer, new Uint8Array([0xff, 0xfe, 0x41]))).reason).toBe(
      "not_text",
    );
    expect(refusal(() => read(`${HEAD}\nC-1,a\0b,FIRM,\n`)).reason).toBe("not_text");
    for (const row of ['C-1,"open,FIRM,', 'C-1,a"b,FIRM,', 'C-1,"a"b,FIRM,', "C-1\rC-2,a,FIRM,"]) {
      const e = refusal(() => read(`${HEAD}\nC-0,a,FIRM,\n${row}\n`));
      expect([e.reason, e.rowNo]).toEqual(["not_csv", 2]);
    }
    const two = bytes(`${HEAD}\nC-1,a,FIRM,\nC-2,a,FIRM,\n`);
    expect(refusal(() => readIntakeFile(customer, two, { maxRows: 1 })).reason).toBe(
      "too_many_rows",
    );
    expect(refusal(() => readIntakeFile(customer, two, { maxBytes: 10 })).reason).toBe("too_large");
  });

  it("refuses a file with an Aadhaar number, and names the place but not the number", () => {
    const e = refusal(() => read(`${HEAD}\nC-1,a,FIRM,\nC-2,id ${AADHAAR_LIKE},FIRM,\n`));
    expect([e.reason, e.rowNo, e.column]).toEqual(["aadhaar", 2, "full_name"]);
    expect(JSON.stringify([e.message, e])).not.toContain(AADHAAR_LIKE);
    // Also in a row that has a cell too many.
    expect(refusal(() => read(`${HEAD}\nC-2,a,FIRM,,${AADHAAR_LIKE}\n`)).reason).toBe("aadhaar");
    // An account number is another number, in its own column only.
    const l = (row: string) =>
      readIntakeFile(loan, bytes(`account_no,customer_old_id,amount\n${row}\n`));
    expect(l(`${AADHAAR_LIKE},C-1,1.00`)).toHaveLength(1);
    expect(refusal(() => l(`1,${AADHAAR_LIKE},1.00`)).column).toBe("customer_old_id");
    expect(refusal(() => l(`${AADHAAR_LIKE},C-1,1.00,x`)).reason).toBe("aadhaar");
  });

  it("reads a large file, and a hostile one, in linear time", () => {
    const start = performance.now();
    const rows = read(`${HEAD}\n${"C-1,name of a person,FIRM,\n".repeat(150_000)}`);
    expect(rows).toHaveLength(150_000);
    expect(() => read(`${HEAD}\nC-1,"${'""'.repeat(2_000_000)}`)).toThrow(IntakeFileError);
    expect(() => read(`${HEAD}\n${",".repeat(4_000_000)}`)).toThrow(IntakeFileError);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 30_000);
});

describe("checking a batch", () => {
  it("knows each type", () => {
    const fits = intakeCellFits;
    const cases: [Parameters<typeof fits>[0], string[], string[]][] = [
      [{ kind: "date" }, ["2024-02-29"], ["2023-02-29", "29/02/2024", "2024-2-9"]],
      [
        { kind: "datetime" },
        ["2024-02-29T10:30Z", "2024-02-29T10:30:59+05:30"],
        ["2024-02-29T10:30", "2024-02-30T10:30Z", "2024-02-29T24:00Z", "2024-02-29T10:61Z"],
      ],
      [{ kind: "amount" }, ["0.00", "1234.50"], ["1234.5", "1,234.50", "-1.00", "1e3"]],
      [{ kind: "decimal", scale: 2 }, ["9", "9.75"], ["9.755", ".5", "9."]],
      [{ kind: "integer", min: -5, max: 10 }, ["-5", "10"], ["11", "-6", "1.0", ""]],
      [{ kind: "text", max: 3 }, ["abc"], ["abcd", "  "]],
      [{ kind: "code", values: ["A"] }, ["A"], ["a", "toString"]],
      [{ kind: "pattern", re: /^a+$/, max: 3 }, ["aaa"], ["aaaa", "b"]],
    ];
    for (const [type, yes, no] of cases) {
      for (const v of yes) expect([type.kind, v, fits(type, v)]).toEqual([type.kind, v, true]);
      for (const v of no) expect([type.kind, v, fits(type, v)]).toEqual([type.kind, v, false]);
    }
  });

  it("finds wrong rows, doubles and links to nobody, and never repeats a value", () => {
    const customers = read(
      `${HEAD}\nC-1,Asha Rao,PERSON,\nC-1,Second One,FIRM,\nC-3,Third,NEITHER,\nC-4,short\n`,
    );
    const loans = readIntakeFile(
      loan,
      bytes("account_no,customer_old_id,amount\n100000000001,C-1,5.00\n100000000002,C-9,five\n"),
    );
    const r = checkIntakeFiles([
      { template: customer, rows: customers },
      { template: loan, rows: loans },
    ]);
    expect(r.findings).toEqual([
      { template: "customer", rowNo: 1, code: "required", column: "born_on" },
      { template: "customer", rowNo: 2, code: "double", column: "old_id" },
      { template: "customer", rowNo: 3, code: "type", column: "kind" },
      { template: "customer", rowNo: 4, code: "cells" },
      { template: "loan", rowNo: 2, code: "type", column: "amount" },
      { template: "loan", rowNo: 2, code: "no_such_record", column: "customer_old_id" },
    ]);
    expect(r.rows).toEqual({ customer: 4, loan: 2 });
    expect(r.total).toBe(6);
    expect(JSON.stringify(r)).not.toMatch(/Asha|C-9|NEITHER|five/);
    const alone = checkIntakeFiles([{ template: loan, rows: loans }]);
    expect(alone.counts.loan).toEqual({ type: 1, file_missing: 2 });
  });

  it("counts everything, and lists a limited number", () => {
    const rows = Array.from({ length: INTAKE_MAX_LISTED + 7 }, (_, i) => ({
      rowNo: i + 1,
      values: null,
    }));
    const r = checkIntakeFiles([{ template: customer, rows }]);
    expect([r.findings.length, r.total, r.counts.customer!.cells]).toEqual([
      INTAKE_MAX_LISTED,
      INTAKE_MAX_LISTED + 7,
      INTAKE_MAX_LISTED + 7,
    ]);
  });
});
