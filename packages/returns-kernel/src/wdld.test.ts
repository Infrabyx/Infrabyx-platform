// The WD/LD writer (RBI/DOR/2025-26/358, Annex I and II; R1-D-469): bytes, rows, findings and
// refusals. The layout is the platform's reading and `unproven` until a CIC accepts a test file.
import { canonicalDigest } from "@infrabyx/crypto";
import { describe, expect, it } from "vitest";
import {
  ReturnsKernelError,
  checkFormatPack,
  loadFormatPacks,
  selectFormatPack,
  wdldCycle,
  wdldFanOut,
  wdldFile,
  type WdldFileInput,
  type WdldRecord,
} from "./index.js";

const packs = loadFormatPacks(canonicalDigest);
const pack = selectFormatPack(packs, "wdld", "2026-11-30");

function refused(fn: () => unknown, reason: string): ReturnsKernelError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ReturnsKernelError);
    expect((e as ReturnsKernelError).reason).toBe(reason);
    return e as ReturnsKernelError;
  }
  throw new Error(`expected a ${reason} refusal`);
}

const company: WdldRecord = {
  branch: "Pune Main",
  state: "Maharashtra",
  borrowerName: "Acme Fabrication Private Limited",
  borrowerKind: "non_individual",
  borrowerPan: "AAACA1234A",
  borrowerAddress: "Plot 7, MIDC, Pune 411019",
  outstandingPaise: 1_234_567_890n,
  thresholdAmountPaise: 1_250_000_000n,
  assetClass: "DOUBT",
  assetClassMonth: "2025-03",
  otherMembers: ["XYZB", "PQRF"],
  directors: [
    { name: "Asha Rao", din: "01234567", pan: "ABCPR1234K", role: "whole_time" },
    { name: "Vikram Iyer", din: "07654321", role: "independent" },
  ],
  guarantors: [{ name: "Rao Holdings Limited", cin: "U65999MH2010PLC123456", pan: "AAACR9876Q" }],
};

const input = (over: Partial<WdldFileInput> = {}): WdldFileInput => ({
  pack,
  annex: "I",
  suit: "suit_filed",
  reportingMonth: "2026-11",
  memberName: "Example Finance Limited",
  records: [company],
  ...over,
});

const ANNEX_I_HEADER =
  "Reporting Cycle,Member ID,Member Name,Member Branch,STATE,Borrower Name,Borrower PAN," +
  "Borrower Address,Outstanding Amount,Suit Status,Asset Classification,Asset Classification Date," +
  "Other Member,Director/Promoter Name,Director/Promoter DIN,Director/Promoter PAN,Guarantor Name," +
  "Guarantor CIN,Guarantor PAN";
const ANNEX_II_HEADER =
  "Reporting Cycle,Member ID,Member Name,Member Branch,STATE,Borrower Name,Borrower PAN," +
  "Borrower Address,Outstanding Amount,Suit Status,Other Member,Director/Promoter Name," +
  "Director/Promoter DIN,Director/Promoter PAN,Guarantor Name,Guarantor CIN,Guarantor PAN";
const BORROWER_I =
  'NOV26,M001,Example Finance Limited,Pune Main,Maharashtra,Acme Fabrication Private Limited,AAACA1234A,"Plot 7, MIDC, Pune 411019",123,01,DOUBT,MAR25,"XYZB, PQRF"';
const BORROWER_II =
  'NOV26,M001,Example Finance Limited,Pune Main,Maharashtra,Acme Fabrication Private Limited,AAACA1234A,"Plot 7, MIDC, Pune 411019",123,02,"XYZB, PQRF"';

describe("WD/LD files (RBI/DOR/2025-26/358 Annex I and II, @IPB-03)", () => {
  it("writes the month as MMMYY and picks the pack in force from 28 November 2025", () => {
    expect(wdldCycle("2026-11")).toBe("NOV26");
    expect(wdldCycle("2027-01")).toBe("JAN27");
    refused(() => wdldCycle("2026-13"), "input_invalid");
    expect(pack.id).toBe("rbi-wdld-358");
    refused(() => selectFormatPack(packs, "wdld", "2025-11-27"), "pack_not_in_force");
    refused(
      () => wdldFile({ ...input({ reportingMonth: "2025-10" }), cic: "cibil", memberId: "M001" }),
      "pack_not_in_force",
    );
  });

  it("writes Annex I: a header, one row per whole-time director, then per guarantor; ₹ lakh rounded half up", () => {
    const f = wdldFile({ ...input(), cic: "cibil", memberId: "M001" });
    expect(f.fileName).toBe("LD-SF-NOV26-M001.csv");
    expect(f.lines).toEqual([
      ANNEX_I_HEADER,
      `${BORROWER_I},Asha Rao,01234567,ABCPR1234K,,,`,
      `${BORROWER_I},,,,Rao Holdings Limited,U65999MH2010PLC123456,AAACR9876Q`,
    ]);
    expect(new TextDecoder().decode(f.bytes)).toBe(f.lines.join("\r\n"));
    expect(f.bytes[0]).toBe("R".charCodeAt(0));
    expect({ borrowers: f.borrowers, rows: f.rows }).toEqual({ borrowers: 1, rows: 2 });
    // The independent director is left out of Annex I (its notes), with a warning.
    expect(f.findings).toEqual([
      { code: "director_left_out", severity: "warning", record: 1, field: 14, line: 2 },
    ]);
    const half = wdldFile({
      ...input({ records: [{ ...company, outstandingPaise: "1235000000", directors: [] }] }),
      cic: "cibil",
      memberId: "M001",
    });
    expect(half.lines[1]).toContain(`"Plot 7, MIDC, Pune 411019",124,01,`);
  });

  it("writes Annex II with suit status 02 and every director, saying which are not whole-time (para 5(15))", () => {
    const { assetClass: _a, assetClassMonth: _m, thresholdAmountPaise: _t, ...wd } = company;
    const f = wdldFile({
      ...input({ annex: "II", suit: "non_suit_filed", records: [wd] }),
      cic: "crif",
      memberId: "M001",
    });
    expect(f.fileName).toBe("WD-NSF-NOV26-M001.csv");
    expect(f.lines).toEqual([
      ANNEX_II_HEADER,
      `${BORROWER_II},Asha Rao,01234567,ABCPR1234K,,,`,
      `${BORROWER_II},Vikram Iyer (independent director),07654321,,,,`,
      `${BORROWER_II},,,,Rao Holdings Limited,U65999MH2010PLC123456,AAACR9876Q`,
    ]);
    expect(f.findings).toEqual([]);
  });

  it("gives a Government undertaking the legend in place of its directors (Annex I)", () => {
    const f = wdldFile({
      ...input({
        records: [{ ...company, governmentUndertaking: "India", guarantors: [] }],
      }),
      cic: "cibil",
      memberId: "M001",
    });
    // The blank in Annex I's note ('Govt. of ____ undertaking') filled with the government's name.
    expect(f.lines.slice(1)).toEqual([`${BORROWER_I},Govt. of India undertaking,,,,,`]);
    expect(f.findings.map((x) => x.code)).toEqual(["director_left_out", "director_left_out"]);
    const blank = wdldFile({
      ...input({
        records: [{ ...company, governmentUndertaking: " ", directors: [], guarantors: [] }],
      }),
      cic: "cibil",
      memberId: "M001",
    });
    expect(blank.findings).toEqual([
      { code: "required_missing", severity: "error", record: 1, field: 14, line: 2 },
    ]);
  });

  it("checks para 11(2)'s threshold amount, not the reported outstanding, against ₹1 crore, unrounded", () => {
    const at = (outstandingPaise: string, thresholdAmountPaise: string, suit = "suit_filed") =>
      wdldFile({
        ...input({
          suit: suit as WdldFileInput["suit"],
          records: [
            { ...company, outstandingPaise, thresholdAmountPaise, directors: [], guarantors: [] },
          ],
        }),
        cic: "cibil",
        memberId: "M001",
      });
    const { thresholdAmountPaise: _t, ...noThreshold } = company;
    // Outstanding ₹95 lakh, with unapplied interest ₹1 crore exactly: reported, field 9 is 95.
    const exact = at("950000000", "1000000000", "non_suit_filed");
    expect(exact.findings).toEqual([]);
    expect(exact.lines[1]).toContain(`"Plot 7, MIDC, Pune 411019",95,02,DOUBT,`);
    // ₹99,99,999.99 would round to 100 lakh, but the threshold is compared before rounding.
    expect(at("1000000000", "999999999").findings).toEqual([
      { code: "below_threshold", severity: "error", record: 1, field: 9, line: 2 },
    ]);
    // A suit filed for ₹1.5 crore on an outstanding of ₹80 lakh.
    expect(at("800000000", "1500000000").findings).toEqual([]);
    expect(
      refused(
        () =>
          wdldFile({
            ...input({ records: [noThreshold] }),
            cic: "cibil",
            memberId: "M001",
          }),
        "input_invalid",
      ).field,
    ).toBe("records[0].thresholdAmountPaise");
  });

  it("writes one row for a borrower with neither a director nor a guarantor, in both annexes", () => {
    const alone = { ...company, directors: [], guarantors: [] };
    const I = wdldFile({ ...input({ records: [alone] }), cic: "cibil", memberId: "M001" });
    expect(I.lines.slice(1)).toEqual([`${BORROWER_I},,,,,,`]);
    const { assetClass: _a, assetClassMonth: _m, thresholdAmountPaise: _t, ...wd } = alone;
    const II = wdldFile({
      ...input({ annex: "II", suit: "non_suit_filed", records: [wd] }),
      cic: "cibil",
      memberId: "M001",
    });
    expect(II.lines.slice(1)).toEqual([`${BORROWER_II},,,,,,`]);
    expect([I.rows, II.rows, I.findings.length, II.findings.length]).toEqual([1, 1, 0, 0]);
  });

  it("takes field 11's codes by file: DOUBT or LOSS when not suit-filed; also SUBST and STD when suit-filed", () => {
    const code = (assetClass: string, suit: WdldFileInput["suit"]) =>
      wdldFile({
        ...input({ suit, records: [{ ...company, assetClass, directors: [], guarantors: [] }] }),
        cic: "cibil",
        memberId: "M001",
      }).findings.map((x) => `${x.field}:${x.code}`);
    for (const c of ["DOUBT", "LOSS", "SUBST", "STD"]) expect(code(c, "suit_filed")).toEqual([]);
    for (const c of ["DOUBT", "LOSS"]) expect(code(c, "non_suit_filed")).toEqual([]);
    // Refused, never dropped: the row stays in the file with an error.
    for (const c of ["SUBST", "STD"])
      expect(code(c, "non_suit_filed")).toEqual(["11:asset_class_invalid"]);
    // Field 12's "SUBSTD" is a slip in the annex: field 11's SUBST governs.
    expect(code("SUBSTD", "suit_filed")).toEqual(["11:too_long", "11:asset_class_invalid"]);
  });

  it("checks every PAN as exactly 10 characters, AAAAA9999A, in both annexes", () => {
    const pans = (annex: "I" | "II", pan: string) => {
      const r = {
        ...company,
        borrowerPan: pan,
        directors: [{ name: "Asha Rao", pan, role: "whole_time" as const }],
        guarantors: [{ name: "Rao Holdings Limited", pan }],
      };
      const { assetClass: _a, assetClassMonth: _m, thresholdAmountPaise: _t, ...wd } = r;
      return wdldFile({
        ...input(
          annex === "I" ? { records: [r] } : { annex: "II", suit: "non_suit_filed", records: [wd] },
        ),
        cic: "cibil",
        memberId: "M001",
      })
        .findings.filter((x) => x.code === "pan_invalid")
        .map((x) => x.field);
    };
    expect(pans("I", "ABCPR1234K")).toEqual([]);
    expect(pans("II", "ABCPR1234K")).toEqual([]);
    for (const pan of ["ABCPR1234", "ABCPR1234KK", "ABCP12345K"]) {
      expect(pans("I", pan)).toEqual([7, 16, 19]);
      expect(pans("II", pan)).toEqual([7, 14, 18]);
    }
  });

  it("fans out to every CIC named, the files differing only in member ID and name", () => {
    const out = wdldFanOut({ ...input(), members: { experian: "E9", cibil: "C1" } });
    expect(Object.keys(out)).toEqual(["cibil", "experian"]);
    expect(out.cibil?.fileName).toBe("LD-SF-NOV26-C1.csv");
    expect(out.experian?.lines[1]?.split(",")[1]).toBe("E9");
    expect(out.cibil?.lines.map((l) => l.replace(",C1,", ","))).toEqual(
      out.experian?.lines.map((l) => l.replace(",E9,", ",")),
    );
  });

  it("returns data defects as findings that name the record, line and field, never the value", () => {
    const bad: WdldRecord = {
      branch: "",
      state: "Maharashtra",
      borrowerName: "Abc",
      borrowerKind: "non_individual",
      borrowerPan: "abcde1234f",
      outstandingPaise: 1_000_000_000n,
      thresholdAmountPaise: 999_999_999n,
      assetClass: "SUBST",
      assetClassMonth: "2025-03",
      directors: [{ name: "=X", din: "123", pan: "ABCDE1234F", role: "whole_time" }],
      guarantors: [{ name: "G", cin: "L123", pan: "ABCDE12345" }],
    };
    const f = wdldFile({
      ...input({ suit: "non_suit_filed", records: [company, bad] }),
      cic: "cibil",
      memberId: "M001",
    });
    const at = (line: number) =>
      f.findings.filter((x) => x.line === line).map((x) => `${x.field}:${x.code}`);
    expect(at(2)).toEqual(["14:director_left_out"]);
    expect(at(4)).toEqual([
      "4:required_missing",
      "6:name_too_short",
      "7:pan_invalid",
      "9:below_threshold",
      "11:asset_class_invalid",
      "14:formula_lead",
      "15:din_invalid",
    ]);
    expect(at(5)).toEqual(["17:name_too_short", "18:cin_invalid", "19:pan_invalid"]);
    expect(f.findings.every((x) => x.record !== undefined)).toBe(true);
    const text = JSON.stringify(f.findings);
    for (const value of ["abcde1234f", "=X", "L123", "Abc"]) expect(text).not.toContain(value);
    const long = wdldFile({
      ...input({
        records: [
          {
            ...company,
            state: "x".repeat(36),
            branch: "a\u0000b",
            outstandingPaise: "1".repeat(17),
          },
        ],
      }),
      cic: "cibil",
      memberId: "M001",
    });
    expect(long.findings.filter((x) => x.line === 2).map((x) => `${x.field}:${x.code}`)).toEqual([
      "4:control_character",
      "5:too_long",
      "9:too_long",
      "14:director_left_out",
    ]);
    expect(long.lines[1]?.split(",")[3]).toBe("a b");
  });

  it("quotes a cell holding a comma or a quote (RFC 4180)", () => {
    const f = wdldFile({
      ...input({
        records: [
          { ...company, borrowerName: 'Acme "Steel", Pune', directors: [], guarantors: [] },
        ],
      }),
      cic: "cibil",
      memberId: "M001",
    });
    expect(f.lines[1]).toContain(',"Acme ""Steel"", Pune",');
  });

  it("refuses a malformed call: a number for an amount, Annex I fields in Annex II, a bad member ID", () => {
    const call = (over: Partial<WdldFileInput>, memberId = "M001") =>
      wdldFile({ ...input(over), cic: "cibil", memberId });
    expect(
      refused(
        () => call({ records: [{ ...company, outstandingPaise: 1e10 as unknown as bigint }] }),
        "input_invalid",
      ).field,
    ).toBe("records[0].outstandingPaise");
    expect(refused(() => call({ annex: "II" }), "input_invalid").field).toBe(
      "records[0].assetClass",
    );
    const { assetClass: _a, assetClassMonth: _m, ...withThreshold } = company;
    expect(
      refused(() => call({ annex: "II", records: [withThreshold] }), "input_invalid").field,
    ).toBe("records[0].thresholdAmountPaise");
    expect(refused(() => call({}, "M-001"), "input_invalid").field).toBe("memberId");
    expect(refused(() => call({ memberName: "" }), "input_invalid").field).toBe("memberName");
    expect(
      refused(
        () =>
          call({
            records: [{ ...company, directors: [{ name: "A B", role: "chair" as "nominee" }] }],
          }),
        "input_invalid",
      ).field,
    ).toBe("records[0].directors[0].role");
    expect(
      refused(
        () => call({ pack: packs.find((p) => p.kind === "commercial") as never }),
        "input_invalid",
      ).field,
    ).toBe("pack");
  });

  it("refuses a WD/LD pack whose annex fields are not the writer's", () => {
    const data = structuredClone({ ...pack, sha256: undefined }) as Record<string, unknown>;
    delete data.sha256;
    const annexes = data.annexes as { II: { fields: { key: string }[] } };
    annexes.II.fields = annexes.II.fields.slice(0, -1);
    expect(
      refused(() => checkFormatPack(data, canonicalDigest(data), canonicalDigest), "pack_invalid")
        .field,
    ).toBe("annexes.II.fields");
  });
});
