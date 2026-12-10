// The consumer (TUDF) writer and checker, and the commercial named-fields level, against the
// oracle's golden outputs (test/fixtures/cic/consumer, cic/commercial/norm.json; plan §3.4): byte
// for byte, cleaned records field for field, findings and corrections by code and position.
import { readFileSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import { consumerRecordsFromCsv } from "./__tests__/csv.js";
import { normCommercialFields } from "./commercial/named.js";
import {
  ReturnsKernelError,
  amount,
  checkConsumerFile,
  cleanConsumerRecord,
  cleanName,
  commercialFieldNames,
  commercialFile,
  commercialRecordFromFields,
  consumerFanOut,
  consumerFile,
  consumerHeader,
  d8,
  loadFormatPacks,
  phone,
  pyFixed2,
  readConsumerFile,
  selectFormatPack,
  splitWords,
  stateCode,
  tlv,
  type CellValue,
  type CommercialDataSegment,
  type CommercialFormatPack,
  type ConsumerFormatPack,
  type ConsumerRecord,
  type Finding,
  validateConsumerRecord,
} from "./index.js";

const FIX = new URL("../test/fixtures/cic/", import.meta.url);
const text = (f: string) => readFileSync(new URL(f, FIX), "utf8");
const bytes = (f: string) => new Uint8Array(readFileSync(new URL(f, FIX)));
const json = <T>(f: string) => JSON.parse(text(f)) as T;
const CODES = JSON.parse(
  readFileSync(new URL("../test/oracle-codes.json", import.meta.url), "utf8"),
) as {
  consumerFindings: [string, string][];
  consumerCorrections: [string, string][];
  consumerCorrectionFields: Record<string, string>;
  commercialNorm: [string, string][];
};

type Raw = string | { n: string } | { d: string } | null;
const cell = (c: Raw): CellValue =>
  c === null || typeof c === "string"
    ? c
    : "n" in c
      ? new Decimal(c.n)
      : { date: c.d.slice(0, 10) };

const packs = loadFormatPacks(canonicalDigest);
const consumer375 = packs.find((p) => p.id === "ucrf-consumer-3.75") as ConsumerFormatPack;
const commercial311 = packs.find((p) => p.id === "ucrf-commercial-3.11") as CommercialFormatPack;
/**
 * The fixtures were made with the 3.75 field list on a date reported of 30 Nov 2026, before 3.75 is
 * in force (3.74 is then; R1-D-409); the test lifts the dates to keep the oracle's catalogues.
 */
const always = { from: null, until: null };
const PACK: ConsumerFormatPack = {
  ...consumer375,
  effective: { cics: { cibil: always, crif: always, equifax: always, experian: always } },
};

/** The fixture's rows as records, blank rows dropped as the oracle's `read_table` drops them. */
const recordsOf = (folder: string): ConsumerRecord[] =>
  consumerRecordsFromCsv(text(`consumer/${folder}/input.csv`));

function codeOf(table: [string, string][], message: string, field?: string): string {
  for (const [re, code] of table) {
    const [f, m] = re.includes(": ") ? (re.split(": ") as [string, string]) : [undefined, re];
    if ((f === undefined || f === field) && new RegExp(`^${m}`).test(message)) return code;
  }
  throw new Error(`no code for the oracle's message ${field ?? ""}: ${message}`);
}

type Result = {
  corrections: [string, string, string, string | null, string, string][];
  duplicates: [number, string][];
  file: string;
  findings: [number, string, string, string, string][];
  records: Record<string, unknown>[];
  summary: Record<string, number>;
};

const shape = (f: readonly Finding[]) => f.map((x) => [x.record, x.code, x.severity]);
const oracleFindings = (f: Result["findings"], offset: number) =>
  f.map(([row, , sev, field, msg]) => [
    row - offset,
    codeOf(CODES.consumerFindings, msg, field),
    sev === "REJECT" ? "error" : "warning",
  ]);

const CASES = [
  ["test-cic", "2026-12-03T10:15:00", false],
  ["half-up", "2026-12-03T10:16:30", false],
  ["record-per-line", "2026-12-03T10:17:00", true],
  ["rules", "2026-12-03T10:18:00", false],
] as const;

describe("the consumer file, as the oracle's run_consumer", () => {
  for (const [folder, createdAt, recordPerLine] of CASES)
    it(`${folder}: byte for byte, records, findings, duplicates and corrections`, () => {
      const want = json<Result>(`consumer/${folder}/result.json`);
      const got = consumerFile({
        pack: PACK,
        cic: "cibil",
        member: { id: "NB12345671", shortName: "ILLUSTRATIVE FIN" },
        referenceDate: "2026-11-30",
        createdAt,
        cycle: "ME",
        recordPerLine,
        records: recordsOf(folder),
      });
      expect(got.fileName).toBe(want.file);
      expect(
        Buffer.from(got.bytes).equals(Buffer.from(bytes(`consumer/${folder}/${want.file}`))),
      ).toBe(true);
      expect(
        got.records.map(({ record, ...r }) => ({
          row: record + 1,
          ...r,
          ids: r.ids.map((x) => [...x]),
          phones: r.phones.map((x) => [...x]),
        })),
      ).toEqual(want.records);
      expect(shape(got.findings)).toEqual(oracleFindings(want.findings, 1));
      expect(got.duplicates).toEqual(want.duplicates.map(([row]) => row - 1));
      expect(got.corrections.map((c) => [c.record, c.field, c.action])).toEqual(
        want.corrections.map(([row, , field, , , what]) => [
          Number(row) - 1,
          CODES.consumerCorrectionFields[field] ?? field,
          codeOf(CODES.consumerCorrections, what),
        ]),
      );
      expect(got.records.length).toBe(want.summary.written);
      expect(got.rejected.length).toBe(want.summary.rejected);
      expect(got.duplicates.length).toBe(want.summary.duplicates);
      expect(got.findings.filter((f) => f.severity === "warning").length).toBe(
        want.summary.warnings,
      );
      expect(got.corrections.length).toBe(want.summary.corrections);
      expect(got.liveUse).toBe("unproven");
      for (const f of got.findings)
        expect(Object.keys(f).sort()).toEqual(
          ["code", "field", "record", "segment", "severity"].filter((k) => k in f),
        );
    });

  it("half up: ₹1,00,000.50 is 100001 and the interest rate keeps Python's '%.2f' (15.125 is 15.12)", () => {
    const got = consumerFile({
      pack: PACK,
      cic: "cibil",
      member: { id: "NB12345671", shortName: "ILLUSTRATIVE FIN" },
      referenceDate: "2026-11-30",
      createdAt: "2026-12-03T10:16:30",
      cycle: "ME",
      records: recordsOf("half-up"),
    });
    const hu1 = got.records.find((r) => r.account_no === "HU0001");
    expect([hu1?.sanctioned, hu1?.balance, hu1?.emi, hu1?.interest_rate]).toEqual([
      "100001",
      "80001",
      "4601",
      "15.12",
    ]);
    expect(got.records.find((r) => r.account_no === "HU0002")?.interest_rate).toBe("17.38");
  });

  it("fans out to each CIC named: the member ID, short name, TL member code and file name differ", () => {
    const records = recordsOf("test-cic");
    const out = consumerFanOut({
      pack: PACK,
      members: {
        cibil: { id: "NB12345671", shortName: "ILLUSTRATIVE FIN" },
        experian: { id: "EX00012345" },
      },
      referenceDate: "2026-11-30",
      createdAt: "2026-12-03T10:15:00",
      cycle: "ME",
      records,
    });
    expect(Object.keys(out)).toEqual(["cibil", "experian"]);
    expect(
      Buffer.from(out.cibil!.bytes).equals(
        Buffer.from(bytes("consumer/test-cic/NB12345671-03122026-101500.txt")),
      ),
    ).toBe(true);
    expect(out.experian!.fileName).toBe("EX00012345-03122026-101500.txt");
    const t = Buffer.from(out.experian!.bytes).toString("ascii");
    expect(t.slice(0, 52)).toBe(`TUDF12${"EX00012345".padEnd(30)}${"".padEnd(16)}`);
    expect(t).toContain("TL04T0010110EX00012345");
    expect(t).not.toContain("NB12345671");
  });

  it("refuses a pack not in force, a JavaScript number, an unknown field and a bad date and time", () => {
    const base = {
      pack: consumer375,
      cic: "cibil" as const,
      member: { id: "NB12345671" },
      referenceDate: "2026-11-30",
      createdAt: "2026-12-03T10:15:00",
      cycle: "ME",
      records: [] as ConsumerRecord[],
    };
    const reason = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof ReturnsKernelError ? e.reason : String(e);
      }
      return "none";
    };
    expect(reason(() => consumerFile(base))).toBe("pack_not_in_force");
    expect(reason(() => consumerFile({ ...base, referenceDate: "2027-03-01" }))).toBe("none");
    const p = { ...base, pack: PACK };
    expect(
      reason(() => consumerFile({ ...p, records: [{ sanctioned: 5 as unknown as CellValue }] })),
    ).toBe("input_invalid");
    expect(
      reason(() => consumerFile({ ...p, records: [{ salary: "1" } as unknown as ConsumerRecord] })),
    ).toBe("input_invalid");
    expect(reason(() => consumerFile({ ...p, createdAt: "2026-12-03 10:15" }))).toBe(
      "input_invalid",
    );
    expect(reason(() => consumerFile({ ...p, cycle: "Q1" }))).toBe("input_invalid");
    expect(reason(() => consumerFile({ ...p, member: { id: "NB-1" } }))).toBe("input_invalid");
    const empty = consumerFile(p);
    expect(Buffer.from(empty.bytes).toString("ascii")).toBe(
      `${consumerHeader(PACK, "NB12345671", "", "2026-11-30", "ME")}TRLR`,
    );
  });

  it("writes a character outside ASCII as '?', as the oracle's file does", () => {
    const [row] = recordsOf("test-cic");
    const got = consumerFile({
      pack: PACK,
      cic: "cibil",
      member: { id: "NB12345671" },
      referenceDate: "2026-11-30",
      createdAt: "2026-12-03T10:15:00",
      cycle: "ME",
      records: [{ ...row, email: "sür@example.com" }],
    });
    expect(Buffer.from(got.bytes).toString("latin1")).toContain("EC03C010115s?r@example.com");
  });

  it("reads a credit card as a card (10), never as a car (01), whatever else its name holds (#256 (b))", () => {
    const [row] = recordsOf("test-cic");
    const typeOf = (product: string) =>
      cleanConsumerRecord(PACK, { ...row, account_type: product }, 1, "NB12345671", "30112026")
        .record.account_type;
    for (const p of ["Credit Card", "GOLD CREDIT CARD", "Personal Credit Card", "credit card"])
      expect(typeOf(p), p).toBe("10");
    expect(typeOf("Car Loan")).toBe("01");
    expect(typeOf("Used Car Loan")).toBe("32");
    expect(typeOf("Gold Loan")).toBe("07");
  });
});

describe("the consumer file checker, as the oracle's check", () => {
  it("reads a file holding the rejected records too and finds what the oracle finds", () => {
    const want = json<{
      header: Record<string, string>;
      findings: Result["findings"];
      records: number;
    }>("consumer/check/findings.json");
    const file = bytes("consumer/check/unchecked.txt");
    const read = readConsumerFile(file, PACK);
    expect(read.header).toEqual({
      tag: want.header.tag,
      version: want.header.version,
      memberId: want.header.member_id,
      shortName: want.header.short_name,
      cycle: want.header.cycle,
      dateReported: want.header.date_reported,
    });
    expect(read.records.length).toBe(want.records);
    expect(shape(checkConsumerFile(file, { pack: PACK }))).toEqual(
      oracleFindings(want.findings, 0),
    );
  });

  it("reads the rules file, with an ID type outside the catalogue, and finds every rule the oracle finds", () => {
    const want = json<{ findings: Result["findings"]; records: number }>(
      "consumer/rules-check/findings.json",
    );
    const file = bytes("consumer/rules-check/unchecked.txt");
    expect(readConsumerFile(file, PACK).records.length).toBe(want.records);
    const got = checkConsumerFile(file, { pack: PACK });
    expect(shape(got)).toEqual(oracleFindings(want.findings, 0));
    // with the writer's findings on the same rows (an identifier over 30 is cut to 30 in the file)
    const written = consumerFile({
      pack: PACK,
      cic: "cibil",
      member: { id: "NB12345671" },
      referenceDate: "2026-11-30",
      createdAt: "2026-12-03T10:18:00",
      cycle: "ME",
      records: recordsOf("rules"),
    });
    const codes = new Set([...got, ...written.findings].map((f) => f.code));
    for (const [, code] of CODES.consumerFindings) expect(codes.has(code), code).toBe(true);
  });

  it("reads back each written file with no finding but the warnings the writer gave", () => {
    for (const [folder] of CASES) {
      const want = json<Result>(`consumer/${folder}/result.json`);
      const found = checkConsumerFile(bytes(`consumer/${folder}/${want.file}`), { pack: PACK });
      expect(found.every((f) => f.severity === "warning")).toBe(true);
    }
  });

  it("reports a file that is not a consumer file, and a malformed tag, as findings", () => {
    expect(checkConsumerFile(new TextEncoder().encode("HD|x|"), { pack: PACK })).toEqual([
      { code: "file_not_consumer", severity: "error" },
    ]);
    const head = consumerHeader(PACK, "NB12345671", "", "2026-11-30", "ME");
    const bad = checkConsumerFile(new TextEncoder().encode(`${head}PN03N0101X5ABCES02**TRLR`), {
      pack: PACK,
    });
    expect(bad[0]).toEqual({ code: "tlv_malformed", severity: "error", record: 1, segment: "PN" });
  });
});

describe("the oracle's cleaning helpers (helpers.json)", () => {
  const h = json<{
    amount: [Raw, boolean, string][];
    d8: [Raw, string][];
    clean_name: [string, string][];
    phone: [Raw, string][];
    state_code: [string, string][];
    split_words: [string, number, number, string[]][];
    tlv: [string, string, string][];
    header: string;
  }>("consumer/helpers.json");
  it("amount: whole rupees, half up", () => {
    for (const [v, neg, want] of h.amount)
      expect(amount(cell(v), neg), JSON.stringify(v)).toBe(want);
  });
  it("d8: the usual date forms", () => {
    for (const [v, want] of h.d8) expect(d8(cell(v)), JSON.stringify(v)).toBe(want);
  });
  it("names, telephones, States, words, tags and the header", () => {
    for (const [v, want] of h.clean_name) expect(cleanName(v)).toBe(want);
    for (const [v, want] of h.phone) expect(phone(cell(v))).toBe(want);
    for (const [v, want] of h.state_code) expect(stateCode(PACK, v), v).toBe(want);
    for (const [s, n, p, want] of h.split_words) expect(splitWords(s, n, p)).toEqual(want);
    for (const [t, v, want] of h.tlv) expect(tlv(t, v)).toBe(want);
    expect(consumerHeader(PACK, "NB12345671", "ILLUSTRATIVE FIN", "2026-11-30", "ME")).toBe(
      h.header,
    );
  });
  it("'%.2f' on the double's exact value, a tie to the even hundredth", () => {
    expect(
      ["15.125", "17.375", "2.675", "0.125", "18.5", "9.25", "1e2", "0.005", "1.005"].map(pyFixed2),
    ).toEqual(["15.12", "17.38", "2.67", "0.12", "18.50", "9.25", "100.00", "0.01", "1.00"]);
  });
});

describe("the commercial named-fields level, as the oracle's norm (norm.json)", () => {
  const cases = json<
    {
      segment: CommercialDataSegment;
      in: Raw[];
      out: string[];
      findings: [string, string, string][];
    }[]
  >("commercial/norm.json");
  it("formats each field and finds what the oracle finds", () => {
    for (const c of cases) {
      const spec = commercial311.segments[c.segment].fields;
      const got = normCommercialFields(commercial311, c.segment, c.in.map(cell));
      expect([c.segment, ...got.fields], c.segment).toEqual(c.out);
      expect(got.findings.map((f) => [f.field, f.code, f.severity])).toEqual(
        c.findings.map(([sev, name, msg]) => [
          spec.find((f) => f.name === name)?.no,
          codeOf(CODES.commercialNorm, msg),
          sev === "REJECT" ? "error" : "warning",
        ]),
      );
    }
  });

  it("takes the fields by the pack's names and gives a row the writer writes", () => {
    const c = cases[0]!;
    const spec = commercial311.segments.CR.fields;
    const fields = Object.fromEntries(
      c.in
        .map((v, i) => [spec[i]!.name, cell(v)] as const)
        .filter(([n, v], i) => i > 0 && v !== "" && n !== "Filler"),
    );
    const { record, findings } = commercialRecordFromFields({
      pack: commercial311,
      accountKey: "TL0001",
      segment: "CR",
      fields,
    });
    expect(findings).toEqual([]);
    expect(["CR", ...record.fields]).toEqual(c.out);
    expect(commercialFieldNames(commercial311, "CR")).toContain("Account Status Date");
    expect(commercialFieldNames(commercial311, "AS")).not.toContain("Filler");
    expect(() =>
      commercialRecordFromFields({
        pack: commercial311,
        accountKey: "TL0001",
        segment: "CR",
        fields: { "Sanctioned Amount": "1" },
      }),
    ).toThrow(ReturnsKernelError);
    expect(() =>
      commercialRecordFromFields({
        pack: commercial311,
        accountKey: "TL0001",
        segment: "CR",
        fields: { "Written Off Amount": 5 as unknown as CellValue },
      }),
    ).toThrow(/JavaScript number/);
    const bs = commercialRecordFromFields({
      pack: commercial311,
      accountKey: "TL0001",
      segment: "BS",
      fields: {
        "Borrower’s Name": "Illustrative Traders",
        "Borrower’s Legal Constitution": "11",
        "Business Category": "01",
        "Business/ Industry Type": "01",
        "Class of Activity 1": "01111",
      },
    });
    const as = commercialRecordFromFields({
      pack: commercial311,
      accountKey: "TL0001",
      segment: "AS",
      fields: { "Borrower Office Location Type": "01", Country: "079" },
    });
    const file = commercialFile({
      pack: selectFormatPack(packs, "commercial", "2027-03-31"),
      cic: "cibil",
      memberId: "NB12345671",
      createdOn: "2027-04-02",
      referenceDate: "2027-03-31",
      cycle: "ME",
      records: [bs.record, as.record, record],
    });
    expect(file.lines.length).toBe(5);
    expect(file.lines[3]).toBe(`${c.out.join("|")}|`);
  });
});

describe("Consumer 3.74: the catalogues before 3.75 (R1-D-409)", () => {
  const consumer374 = packs.find((p) => p.id === "ucrf-consumer-3.74") as ConsumerFormatPack;
  const CATALOGUE = ["account_type_invalid", "ownership_invalid", "facility_status_unknown"];
  const findings = (
    pack: ConsumerFormatPack,
    account_type: string,
    ownership: string,
    fs: string,
  ) =>
    validateConsumerRecord(pack, { account_type, ownership, facility_status: fs }, 1, "30112026")
      .filter((f) => CATALOGUE.includes(f.code))
      .map((f) => [f.code, f.severity]);

  it("accepts account types 40 to 43 and ownership 2, refuses 83, 6 and 7, warns on 18 and 19", () => {
    for (const t of ["40", "41", "42", "43"]) {
      expect(findings(consumer374, t, "2", "17")).toEqual([]);
      expect(findings(consumer375, t, "1", "")).toEqual([["account_type_invalid", "error"]]);
    }
    expect(findings(consumer375, "05", "2", "")).toEqual([["ownership_invalid", "error"]]);
    expect(findings(consumer374, "83", "6", "18")).toEqual([
      ["account_type_invalid", "error"],
      ["ownership_invalid", "error"],
      ["facility_status_unknown", "warning"],
    ]);
    expect(findings(consumer374, "05", "7", "19")).toEqual([
      ["ownership_invalid", "error"],
      ["facility_status_unknown", "warning"],
    ]);
    expect(findings(consumer375, "83", "7", "19")).toEqual([]);
  });

  it("is the pack the kernel chooses for a date reported before 1 March 2027", () => {
    expect(selectFormatPack(packs, "consumer", "2027-02-28").id).toBe("ucrf-consumer-3.74");
    expect(consumer374.headerLength).toBe(consumer375.headerLength);
    expect(consumer374.segments).toEqual(consumer375.segments);
  });
});
