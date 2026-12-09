// The commercial writer, checker, fan-out and incremental files against the oracle's golden outputs
// (test/fixtures/cic/commercial; plan §3.4): byte for byte, and findings by code and position.
import { readFileSync, readdirSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  ReturnsKernelError,
  checkCommercialFile,
  checkCommercialLines,
  cleanCell,
  commercialFanOut,
  commercialFile,
  commercialIncremental,
  excelSort,
  incrementalReasonsCsv,
  loadFormatPacks,
  readCommercialFile,
  selectFormatPack,
  type CellValue,
  type CommercialDataSegment,
  type CommercialFileInput,
  type Finding,
} from "./index.js";

const DIR = new URL("../test/fixtures/cic/commercial/", import.meta.url);
const bytes = (f: string) => new Uint8Array(readFileSync(new URL(f, DIR)));
const json = <T>(f: string) => JSON.parse(readFileSync(new URL(f, DIR), "utf8")) as T;

type Raw = string | { n: string } | { d: string } | null;
const cell = (c: Raw): CellValue =>
  c === null || typeof c === "string"
    ? c
    : "n" in c
      ? new Decimal(c.n)
      : { date: c.d.slice(0, 10) };

const packs = loadFormatPacks(canonicalDigest);
const iso = (ddmmyyyy: string) =>
  `${ddmmyyyy.slice(4)}-${ddmmyyyy.slice(2, 4)}-${ddmmyyyy.slice(0, 2)}`;

/** A fixture workbook (`input.json`) as the writer's input; the pack is the one in force. */
function inputOf(f: string): CommercialFileInput {
  const w = json<{
    header: (string | null)[];
    rows: { accountKey: string; segment: string; cells: Raw[] }[];
  }>(f);
  const referenceDate = iso(w.header[4] as string);
  return {
    pack: selectFormatPack(packs, "commercial", referenceDate),
    createdOn: iso(w.header[3] as string),
    referenceDate,
    cycle: w.header[5] as string,
    records: w.rows.map((r) => {
      expect(r.cells[0]).toBe(r.segment);
      return {
        accountKey: r.accountKey,
        segment: r.segment as CommercialDataSegment,
        fields: r.cells.slice(1).map(cell),
      };
    }),
  };
}

const MEMBERS = {
  cibil: "NB12345671",
  crif: "HM00012345",
  equifax: "EQ00012345",
  experian: "EX00012345",
} as const;

/** The oracle's message as the kernel's finding (code and position; the value is never carried). */
function finding(msg: string, severity: Finding["severity"], lines: number): Finding {
  const f = (code: string, line?: number, segment?: string, field?: number): Finding => ({
    code,
    severity,
    ...(line === undefined ? {} : { line }),
    ...(segment === undefined ? {} : { segment }),
    ...(field === undefined ? {} : { field }),
  });
  let m: RegExpExecArray | null;
  if (msg === "file is empty") return f("file_empty");
  if (msg === "line 1 is not HD") return f("hd_not_first", 1);
  if (msg === "last line is not TS") return f("ts_not_last", lines);
  if (msg.startsWith("TS says ")) return f("ts_counts", lines, "TS");
  if (msg.startsWith("HD member ID ")) return f("hd_member_mismatch", 1, "HD", 2);
  if (msg === "HD date of creation is earlier than the reporting date")
    return f("hd_created_before_reporting", 1, "HD", 4);
  if (msg.startsWith("HD date of creation ")) return f("date_invalid", 1, "HD", 4);
  if (msg.startsWith("HD reporting date ")) return f("date_invalid", 1, "HD", 5);
  if ((m = /^borrower starting line (\d+): no (\w+) segment$/.exec(msg)))
    return f("borrower_segment_missing", Number(m[1]), m[2]);
  if ((m = /^line (\d+): unknown segment /.exec(msg))) return f("segment_unknown", Number(m[1]));
  m = /^line (\d+) \((\w+)\): (.*)$/.exec(msg);
  if (!m) throw new Error(`unmapped oracle message: ${msg}`);
  const [line, seg, rest] = [Number(m[1]), m[2] as string, m[3] as string];
  const table: [RegExp, string, number?][] = [
    [/^does not end with/, "line_unterminated"],
    [/^\d+ fields, expected \d+$/, "field_count"],
    [/^non-ASCII/, "non_ascii"],
    [/^PAN /, "pan_invalid", 8],
    [/^borrower name is blank$/, "name_blank", 4],
    [/^PIN /, "pin_invalid", 10],
    [/^sanction date /, "date_invalid", 4],
    [/^asset classification date /, "date_invalid", 16],
    [/^account status date /, "date_invalid", 27],
    [/^account number is blank$/, "account_blank", 2],
  ];
  const hit = table.find(([re]) => re.test(rest));
  if (!hit) throw new Error(`unmapped oracle message: ${msg}`);
  return f(hit[1], line, seg, hit[2]);
}

const oracleFindings = (r: { errors: string[]; warnings: string[] }, lines: number) => [
  ...r.errors.map((e) => finding(e, "error", lines)),
  ...r.warnings.map((w) => finding(w, "warning", lines)),
];

describe("commercial cells and order", () => {
  it("cleans a cell as the oracle's _s", () => {
    for (const c of json<{ in: Raw; out: string }[]>("clean.json"))
      expect(cleanCell(cell(c.in), "cell"), JSON.stringify(c.in)).toBe(c.out);
  });

  it("refuses a JavaScript number, a non-finite Decimal and an impossible date", () => {
    for (const v of [5, new Decimal(Infinity), { date: "2026-02-30" }, true])
      expect(() => cleanCell(v as CellValue, "cell")).toThrow(ReturnsKernelError);
  });

  it("sorts accounts as Excel's A to Z (the oracle's _excel_key)", () => {
    const s = json<{ keys: string[]; sorted: string[] }>("excel-sort.json");
    expect(excelSort(s.keys)).toEqual(s.sorted);
  });

  it("reads a file as the oracle's read_file", () => {
    const r = json<{ bytes: string; lines: string[] }>("read-file.json");
    expect(readCommercialFile(new Uint8Array(Buffer.from(r.bytes, "base64")))).toEqual(r.lines);
  });
});

describe("commercial file", () => {
  const me = inputOf("me/input.json");

  it("is byte-identical to the oracle's build, with its checks", () => {
    const f = commercialFile({ ...me, cic: "cibil", memberId: MEMBERS.cibil });
    expect(me.pack.id).toBe("ucrf-commercial-3.10");
    expect(f.fileName).toBe("Commercial-ME-30112026-NB12345671.tap");
    expect(Buffer.from(f.bytes).equals(Buffer.from(bytes("me/build-NB12345671.tap")))).toBe(true);
    expect([f.borrowers, f.facilities]).toEqual([7, 7]);
    const checks = json<Record<string, { errors: string[]; warnings: string[] }>>("me/checks.json");
    expect(f.findings).toEqual(oracleFindings(checks[f.fileName]!, f.lines.length));
  });

  it("fans out to the four CICs as the oracle's fanout", () => {
    const files = commercialFanOut({ ...me, members: MEMBERS });
    const names = readdirSync(new URL("me/fanout/", DIR)).sort();
    expect(
      Object.values(files)
        .map((f) => f.fileName)
        .sort(),
    ).toEqual(names);
    const checks = json<Record<string, { errors: string[]; warnings: string[] }>>("me/checks.json");
    for (const f of Object.values(files)) {
      expect(
        Buffer.from(f.bytes).equals(Buffer.from(bytes(`me/fanout/${f.fileName}`))),
        f.fileName,
      ).toBe(true);
      expect(f.findings).toEqual(oracleFindings(checks[f.fileName]!, f.lines.length));
      expect(checkCommercialFile(f.bytes, { pack: me.pack, memberId: f.memberId })).toEqual(
        f.findings,
      );
    }
  });

  it("renders the defective workbook as the oracle and finds every defect", () => {
    const d = inputOf("defective/input.json");
    const cases = json<
      {
        case: string;
        member: string | null;
        lines: string[];
        errors: string[];
        warnings: string[];
      }[]
    >("checks.json");
    const rendered = cases.find((c) => c.case === "rendered")!;
    const f = commercialFile({ ...d, cic: "cibil", memberId: MEMBERS.cibil });
    expect(f.lines).toEqual(rendered.lines);
    expect(f.findings).toEqual(oracleFindings(rendered, rendered.lines.length));
  });

  it("checks each line-level defect as the oracle's check_lines", () => {
    const pack = selectFormatPack(packs, "commercial", "2026-11-30");
    const cases = json<
      {
        case: string;
        member: string | null;
        lines: string[];
        errors: string[];
        warnings: string[];
      }[]
    >("checks.json");
    expect(cases.length).toBeGreaterThanOrEqual(10);
    for (const c of cases) {
      const found = checkCommercialLines(c.lines, {
        pack,
        ...(c.member ? { memberId: c.member } : {}),
      });
      expect(found, c.case).toEqual(oracleFindings(c, c.lines.length));
    }
  });

  it("refuses a pack not in force, an unknown cycle, too many fields and a blank account", () => {
    const later = selectFormatPack(packs, "commercial", "2027-03-01");
    const refuse = (fn: () => unknown, reason: string) => {
      try {
        fn();
      } catch (e) {
        expect((e as ReturnsKernelError).reason).toBe(reason);
        return;
      }
      throw new Error("not refused");
    };
    refuse(
      () => commercialFile({ ...me, pack: later, cic: "cibil", memberId: MEMBERS.cibil }),
      "pack_not_in_force",
    );
    refuse(
      () => commercialFile({ ...me, cycle: "XX", cic: "cibil", memberId: MEMBERS.cibil }),
      "input_invalid",
    );
    refuse(() => commercialFile({ ...me, cic: "cibil", memberId: "NB|1" }), "input_invalid");
    refuse(
      () =>
        commercialFile({
          ...me,
          records: [{ accountKey: "1", segment: "SS", fields: Array(7).fill("x") }],
          cic: "cibil",
          memberId: MEMBERS.cibil,
        }),
      "input_invalid",
    );
    refuse(
      () =>
        commercialFile({
          ...me,
          records: [{ accountKey: " ", segment: "SS", fields: ["1"] }],
          cic: "cibil",
          memberId: MEMBERS.cibil,
        }),
      "input_invalid",
    );
    refuse(() => commercialFanOut({ ...me, members: {} }), "input_invalid");
    refuse(
      () => commercialFanOut({ ...me, members: { cibil: MEMBERS.cibil, other: "X" } as never }),
      "input_invalid",
    );
  });
});

describe("commercial incremental files (para 10(2)(iii))", () => {
  const w1 = inputOf("w1/input.json");
  const previous = bytes("me/build-NB12345671.tap");

  it("writes the full file as the oracle", () => {
    const f = commercialFile({ ...w1, cic: "cibil", memberId: MEMBERS.cibil });
    expect(Buffer.from(f.bytes).equals(Buffer.from(bytes("w1/full-NB12345671.tap")))).toBe(true);
  });

  it("writes the four incremental files, the reasons and the CSV byte for byte", () => {
    const r = commercialIncremental({ ...w1, members: MEMBERS, previous });
    const dir = "w1/incremental/";
    const names = readdirSync(new URL(dir, DIR)).sort();
    expect([...Object.values(r.files).map((f) => f.fileName), r.reasonsFileName].sort()).toEqual(
      names,
    );
    for (const f of Object.values(r.files))
      expect(Buffer.from(f.bytes).equals(Buffer.from(bytes(dir + f.fileName))), f.fileName).toBe(
        true,
      );
    expect(
      Buffer.from(incrementalReasonsCsv(r)).equals(Buffer.from(bytes(dir + r.reasonsFileName))),
    ).toBe(true);
    const want = json<{ missing: string[]; reasons: Record<string, string>; total: number }>(
      "w1/reasons.json",
    );
    expect(r.accounts.length).toBe(want.total);
    expect(
      Object.fromEntries(r.accounts.filter((a) => a.reported).map((a) => [a.accountKey, a.text])),
    ).toEqual(want.reasons);
    expect(
      r.accounts
        .filter((a) => a.reported)
        .map((a) => a.reason)
        .sort(),
    ).toEqual(["a_opened", "b_ended", "c_changed", "c_changed", "d_overdue"]);
    expect(r.missing).toEqual(want.missing);
    expect(r.findings).toEqual([{ code: "account_missing", severity: "error" }]);
  });

  it("refuses a month-end cycle: the month-end file is the full file (para 10(2)(ii))", () => {
    const me = inputOf("me/input.json");
    expect(() =>
      commercialIncremental({ ...me, members: { cibil: MEMBERS.cibil }, previous }),
    ).toThrow(/para 10\(2\)\(ii\)/);
  });
});
