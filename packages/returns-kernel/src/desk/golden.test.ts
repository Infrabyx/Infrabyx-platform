// The golden tests of the returns desk (PR-OH-53 with LDC-64): each part against what the owner's own tool or
// workbook gives on invented companies. One set of fixtures, shared with ComplyCl; never edited by hand
// (test/fixtures/README.md).
import { readFileSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";
import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  LATE_REPORT_COLUMNS,
  balancesSheet,
  broughtForwardStatus,
  commercialFanOut,
  commercialFile,
  commercialIncremental,
  consumerPrecheck,
  dnbs02Working,
  importSourceData,
  incrementalReasonsCsv,
  lateReport,
  lateReportRows,
  loadDeskPacks,
  loadFormatPacks,
  nilRollForward,
  readCommercialFile,
  readCommercialWorkbook,
  recordsOfRows,
  returnEventState,
  returnLines,
  selectDeskPack,
  selectFormatPack,
  type ConsumerFormatPack,
  type Dnbs02Figure,
  type Dnbs02Input,
  type Dnbs02Scale,
  type Dnbs02Target,
  type ImportFindingCode,
  type ImportMapping,
  type LateReportLine,
  type ReturnEvent,
  type ReturnKind,
  type ReturnProfile,
  type ReturnsFiled,
  type SheetCell,
  type WorkbookSheets,
} from "../index.js";

const golden = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../test/desk-fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as T;
type Raw = string | number | boolean | null;
type RawSheets = Record<string, Raw[][]>;
/** The fixtures hold numbers as JSON; a product's reader gives a Decimal. */
const cells = (sheets: RawSheets): WorkbookSheets =>
  Object.fromEntries(
    Object.entries(sheets).map(([k, rows]) => [
      k,
      rows.map((r) => r.map((v): SheetCell => (typeof v === "number" ? new Decimal(v) : v))),
    ]),
  );
const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("the fixture changed");
  return v;
};
const text = (b: Uint8Array) => new TextDecoder().decode(b);

const desk = loadDeskPacks(canonicalDigest);
const formats = loadFormatPacks(canonicalDigest);
const RULES = selectDeskPack(desk, "rules", "2026-12-30");
const DNBS02 = selectDeskPack(desk, "dnbs02", "2026-12-30");

interface GoldenLine {
  sheet: string;
  row: number;
  due: string | null;
  filed: string | null;
  status: string | null;
  subs?: (string | null)[];
}
type GoldenProfile = Omit<ReturnProfile, "assetsCrore" | "groupAssetsCrore"> & {
  assetsCrore: number | null;
  groupAssetsCrore: number | null;
};
/** The tool names a layer and a category by its words; the kernel by its code. */
const codeOf = (names: Readonly<Record<string, string>>, name: string | null) =>
  name === null ? null : must(Object.entries(names).find(([, words]) => words === name))[0];
const profileOf = (p: GoldenProfile): ReturnProfile => ({
  ...p,
  layer: codeOf(RULES.layers, p.layer),
  category: codeOf(RULES.categories, p.category),
  assetsCrore: p.assetsCrore === null ? null : String(p.assetsCrore),
  groupAssetsCrore: p.groupAssetsCrore === null ? null : String(p.groupAssetsCrore),
});

describe("which return applies, when it is due and its status", () => {
  const { trackers } = golden<{
    trackers: {
      kind: ReturnKind;
      inputs: GoldenProfile;
      lines: GoldenLine[];
      variants: { inputs: GoldenProfile; lines: (string | null)[][] }[];
    }[];
  }>("statuses");
  let compared = 0;
  describe.each(trackers)("$kind", (t) => {
    const own = t.lines.filter((x) => x.sheet !== "Brought Forward");
    const filed: ReturnsFiled = {
      calendar: new Map(
        own.flatMap((x) => (x.sheet === "Calendar" && x.filed ? [[x.row, x.filed] as const] : [])),
      ),
      submissions: new Map(own.flatMap((x) => (x.subs ? [[x.row, x.subs] as const] : []))),
    };
    it("every line of the worked example", () => {
      const got = returnLines(RULES, t.kind, profileOf(t.inputs), filed);
      expect(got.map(({ unanswered: _u, notBefore: _n, ...x }) => x)).toEqual(
        own.map(({ subs: _s, ...x }) => x),
      );
      compared += got.length;
    });
    it("other profiles and other days", () => {
      for (const [n, v] of t.variants.entries()) {
        const got = returnLines(RULES, t.kind, profileOf(v.inputs), filed);
        expect(
          got.map((x) => [x.status, x.ref, x.due]),
          `variant ${n}`,
        ).toEqual(v.lines.slice(0, own.length));
        compared += got.length;
      }
    });
    it("what is brought forward from an earlier year", () => {
      for (const [n, x] of t.lines.entries()) {
        if (x.sheet !== "Brought Forward") continue;
        expect(broughtForwardStatus(x.due, x.filed, t.inputs.asOf)).toBe(x.status);
        for (const v of t.variants)
          expect(broughtForwardStatus(x.due, x.filed, v.inputs.asOf)).toBe(v.lines[n]?.[0]);
      }
    });
  });
  it("compared every line of the fixture", () => {
    expect(compared).toBeGreaterThan(15_000);
  });
});

describe("the events", () => {
  it.each(
    golden<
      {
        kind: ReturnKind;
        asOf: string;
        holidays: string[];
        events: (ReturnEvent & {
          type: string;
          code: string | null;
          due: string | null;
          status: string;
          chk: number | null;
          closed: number | null;
        })[];
      }[]
    >("events"),
  )("$kind", ({ kind, asOf, holidays, events }) => {
    expect(events.length).toBeGreaterThan(0);
    const book = must(RULES.books.find((b) => b.kind === kind));
    for (const { type, code, due, status, chk, closed, ...event } of events) {
      // one log has no column for the code: its events by their name, and the rest is "as asked"
      const named = code ?? type.split(" ")[0];
      const item =
        book.items.find((i) => i.code === named && i.type === "Event") ??
        must(book.items.find((i) => i.rule === "R"));
      const got = returnEventState({ pack: RULES, kind, code: item.code, event, asOf, holidays });
      expect([type, got.due, got.status]).toEqual([type, due, status]);
      if (chk !== null) expect([got.beforeApproval, got.closed]).toEqual([!!chk, !!closed]);
    }
  });
});

describe("the late and unfiled report", () => {
  it.each(
    golden<
      {
        asOn: string | null;
        columns: string[];
        rows: string[][];
        books: {
          kind: ReturnKind;
          asOf: string;
          lines: (LateReportLine & { subs?: LateReportLine["submissions"] })[];
        }[];
      }[]
    >("late"),
  )("as on $asOn", (g) => {
    expect([...LATE_REPORT_COLUMNS]).toEqual(g.columns);
    const rows = lateReport(
      g.books.flatMap((b) =>
        lateReportRows(
          "Worked Example",
          b.kind,
          b.lines.map(({ subs, ...x }) => (subs ? { ...x, submissions: subs } : x)),
          b.asOf,
        ),
      ),
    );
    expect(rows.map((r) => r.map((c) => (c === null ? "" : String(c))))).toEqual(g.rows);
  });
});

describe("the commercial segment workbook", () => {
  const g = golden<{
    members: Record<"cibil" | "crif" | "equifax" | "experian", string>;
    cases: Record<
      string,
      { cells: RawSheets; files: Record<string, { name: string; text: string }>; errors: number }
    >;
    incremental: { files: Record<string, string>; reasons: string };
  }>("cic-commercial");
  const pack = (on: string) => selectFormatPack(formats, "commercial", on);
  const inputOf = (name: string) => {
    const w = readCommercialWorkbook(cells(must(g.cases[name]).cells), pack("2026-11-30"));
    expect(w.issues).toEqual([]);
    const header = must(w.header);
    return { pack: pack(header.referenceDate), ...header, records: w.records, members: g.members };
  };
  it.each(Object.keys(g.cases))("%s: the four files, their names and their checks", (name) => {
    const want = must(g.cases[name]);
    const files = Object.entries(commercialFanOut(inputOf(name)));
    expect(files).toHaveLength(4);
    for (const [cic, f] of files) {
      expect(f.fileName).toBe(want.files[cic]?.name);
      expect(text(f.bytes)).toBe(want.files[cic]?.text);
      expect(f.findings.filter((x) => x.severity === "error")).toHaveLength(want.errors);
    }
  });
  it("the weekly file and its reasons", () => {
    const month = must(commercialFanOut(inputOf("month-end")).cibil);
    const r = commercialIncremental({ ...inputOf("weekly"), previous: month.bytes });
    for (const [cic, f] of Object.entries(r.files))
      expect(text(f.bytes)).toBe(g.incremental.files[cic]);
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(incrementalReasonsCsv(r))).toBe(
      g.incremental.reasons,
    );
  });
});

describe("the import of source data", () => {
  const g = golden<{
    member: string;
    previous: string;
    cases: Record<
      string,
      {
        cycle: string;
        date: string;
        cells: RawSheets;
        report: string[][];
        file: string;
        empty?: RawSheets;
      }
    >;
  }>("cic-import");
  const mappings = golden<Record<string, ImportMapping>>("mappings");
  const previousLines = readCommercialFile(new TextEncoder().encode(g.previous));
  const iso = (d: string) => `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
  /** Lines the kernel adds: the tool passes these in silence (R1-D-788). Each stands here by name. */
  const ours: readonly ImportFindingCode[] = [
    "ledger_short_matched",
    "row_unread",
    "closed_day_unlikely",
    "overdue_without_days",
    "bucket_differs",
    "class_unknown",
    "class_differs",
    "status_unknown",
    "balance_blank",
    "sanctioned_unread",
    "new_field_copied",
    "remark_unread",
    "overdue_with_days",
    "overdue_carried",
    "bucket_npa",
    "closed_before_with_balance",
    "ledger_name_differs",
    "class_blank",
  ];
  const added: Readonly<Record<string, readonly string[]>> = {
    balances: ["6 LN002 CR.18 bucket_differs"],
    tally: ["13 LN002 CR.16 overdue_carried", "13 LN002 CR.18 bucket_differs"],
    loans: [
      "4 LN002 CR.14 class_differs",
      "4 LN002 CR.16 overdue_carried",
      "6 LN004 CR.14 class_differs",
      "17 LN008 CR.14 class_unknown",
      "17 LN008 CR.16 overdue_with_days",
      "13 LN20260010 AS.06 new_field_copied",
      "12 LN20260011 AS.06 new_field_copied",
      "14 LN20260012 AS.06 new_field_copied",
      "15 LN20260013 AS.06 new_field_copied",
    ],
  };
  // three findings of the tool name a value or a column in their words; the kernel names neither
  const words = (s: string) => s.replace(/ \(NPA\)$/, "");
  describe.each(Object.keys(g.cases))("%s", (name) => {
    const c = must(g.cases[name]);
    const referenceDate = iso(c.date);
    const pack = selectFormatPack(formats, "commercial", referenceDate);
    const run = importSourceData({
      pack,
      sheets: cells(c.cells),
      mapping: must(mappings[name]),
      previousLines,
      referenceDate,
    });
    it("the report, line for line", () => {
      expect(
        run.report
          .filter((r) => !ours.includes(r.code))
          .map((r) => [
            String(r.row ?? "-"),
            r.account ?? "-",
            r.field ?? "-",
            r.finding,
            r.action,
          ]),
      ).toEqual(
        c.report.map(([row, account, field, finding, , action]) => [
          row,
          account,
          field,
          words(must(finding)),
          action,
        ]),
      );
      expect(c.report.length).toBeGreaterThan(9);
    });
    it("the lines the tool does not have, and no other", () => {
      expect(
        run.report
          .filter((r) => ours.includes(r.code))
          .map((r) => [r.row, r.account, r.field, r.code].join(" ")),
      ).toEqual(added[name] ?? []);
    });
    it("the file, byte for byte", () => {
      const made = commercialFile({
        pack,
        createdOn: referenceDate,
        referenceDate,
        cycle: c.cycle,
        memberId: g.member,
        cic: "cibil",
        records: recordsOfRows(run.rows),
      } as Parameters<typeof commercialFile>[0]);
      expect(text(made.bytes)).toBe(c.file);
    });
  });
  it("the balances sheet, cell for cell, up to its empty rows", () => {
    const want = must(must(g.cases.balances).empty?.Balances).slice(0, 12);
    const made = balancesSheet({
      previousLines,
      referenceDate: "2026-12-31",
      lender: "Fictitious Finance",
    });
    expect(
      made.map((r) =>
        Array.from({ length: 11 }, (_, i) => {
          const v = r[i] ?? null;
          return Decimal.isDecimal(v) ? v.toNumber() : v;
        }),
      ),
    ).toEqual(want);
  });
});

describe("the DNBS-02 working", () => {
  interface Case {
    in: {
      profile: Raw[];
      ledgers: Raw[][];
      splits: Raw[][];
      manual: Record<string, Raw>;
      previous: Record<string, Raw>;
    };
    out: { ledgers: Raw[][]; cells: Record<string, Raw[]>; leverage: Raw[][]; checks: Raw[][] };
  }
  const str = (v: Raw | undefined) => String(v ?? "");
  const target = ([part, line, column]: Raw[]): Dnbs02Target | null =>
    part || line ? { part: str(part), line: str(line), column: str(column) } : null;
  const texts = (o: Record<string, Raw>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, str(v)]));
  const input = ({ in: c }: Case): Dnbs02Input => ({
    company: str(c.profile[0]),
    quarterEnd: str(c.profile[2]).slice(0, 10),
    scale: (c.profile[4] || null) as Dnbs02Scale | null,
    review: str(c.profile[6]),
    large: str(c.profile[7]),
    limit: str(c.profile[8]),
    ledgers: c.ledgers.map((l) => ({
      name: str(l[0]),
      amount: str(l[2]),
      side: l[3] === "Dr" || l[3] === "Cr" ? l[3] : null,
      proposed: target(l.slice(4, 7)),
      decision: l[7] === "Accept" ? "ACCEPT" : l[7] === "Change" ? "CHANGE" : null,
      changed: target(l.slice(8, 11)),
      books: l[12] ? str(l[12]) : null,
    })),
    splits: c.splits.map((s) => ({
      ledger: str(s[0]),
      to: must(target(s.slice(1, 4))),
      amount: str(s[4]),
    })),
    manual: texts(c.manual),
    previous: texts(c.previous),
  });
  const shown = (v: Dnbs02Figure | null): Raw =>
    v === null ? "" : Decimal.isDecimal(v) ? v.toDecimalPlaces(6).toNumber() : v;
  it.each(Object.entries(golden<Record<string, Case>>("dnbs02")))("%s", (_name, g) => {
    const w = dnbs02Working(DNBS02, input(g));
    expect(
      w.ledgers.map((l) => [
        shown(l.signed),
        l.key,
        l.key ? (l.line ?? "Key not found") : "",
        shown(l.split),
        shown(l.carried),
      ]),
    ).toEqual(g.out.ledgers);
    expect(
      Object.fromEntries(
        [...w.cells].map(([k, c]) => [
          k,
          [c.ledgers, ...[c.mapped, c.scaled, c.final, c.movement, c.fraction].map(shown), c.flag],
        ]),
      ),
    ).toEqual(g.out.cells);
    expect(w.leverage.map((x) => [shown(x.now), shown(x.before)])).toEqual(g.out.leverage);
    expect(w.checks.map((x) => [shown(x.value), x.result])).toEqual(g.out.checks);
  });
});

describe("the NIL DNBS-13", () => {
  type Case = Record<"previous" | "quarterEnd" | "signed" | "fileName" | "made", string>;
  it.each(Object.entries(golden<Record<string, Case>>("dnbs13")))("%s", (_name, g) => {
    const r = nilRollForward({
      return: "DNBS-13",
      previous: new Uint8Array(Buffer.from(g.previous, "base64")),
      referenceDate: g.quarterEnd,
      signedOn: g.signed,
    });
    expect(r.fileName).toBe(g.fileName);
    expect(Buffer.from(r.bytes).toString("base64")).toBe(g.made);
  });
});

describe("the consumer pre-check", () => {
  const pack = must(
    formats.find(
      (p): p is ConsumerFormatPack => p.kind === "consumer" && p.formatVersion === "3.75",
    ),
  );
  // the tool's words without the values they quote
  const unquoted = (s: string) =>
    s
      .replace(/^PAN \S+ is/, "PAN is")
      .replace(/^(Mobile|Telephone) number \S+ is/, "$1 number is")
      .replace(/^(PIN code) \d+( does not belong to) State code \d+$/, "$1$2 the State code")
      .replace(/(for )(credit facility status) \d\d$/, "$1the $2 given");
  // the tool counts the row of a guarantor too, the kernel the main borrower's only (R1-D-788)
  const uncounted = (s: string) => s.replace(/^(Account number appears on) \d+/, "$1");
  it.each(
    Object.entries(
      golden<
        Record<string, { sheets: RawSheets; records: number; rejected: number; report: string[][] }>
      >("consumer-precheck"),
    ),
  )("%s", (_name, c) => {
    const r = consumerPrecheck(pack, cells(c.sheets));
    expect([r.records, r.rejected]).toEqual([c.records, c.rejected]);
    const mine = r.findings.map((f) => [
      String(f.row),
      f.account,
      f.severity === "error" ? "Would be rejected" : "Warning",
      f.field,
      uncounted(f.reason),
    ]);
    const key = (x: string[]) => x.join("|");
    expect(mine.map(key).sort()).toEqual(
      c.report.map((x) => key([...x.slice(0, 4), uncounted(unquoted(x[4] ?? ""))])).sort(),
    );
  });
});
