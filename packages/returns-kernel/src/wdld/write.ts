// The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358: Annex I (large defaulters of
// ₹1 crore and above, para 11) and Annex II (wilful defaulters, para 12), suit-filed and non-suit-filed
// in separate files, to every CIC. Fields as the annexes print them; the file layout is the platform's
// reading (R1-D-469), `unproven` until a CIC accepts a test file. Data defects are findings, never
// thrown, and a finding names the record, line and field, never the value.
import { ReturnsKernelError } from "../errors.js";
import type { Finding } from "../findings.js";
import { CICS, inForce, type Cic, type WdldAnnex, type WdldFormatPack } from "../packs.js";
import { pyStrip } from "../python.js";
import { membersOf, type CommercialMembers } from "../commercial/write.js";

export type WdldSuit = "suit_filed" | "non_suit_filed";
/** A director's office: Annex I reports whole-time directors only; Annex II reports all, saying which. */
export type WdldDirectorRole = "whole_time" | "independent" | "nominee" | "non_whole_time";

export interface WdldDirector {
  readonly name: string;
  readonly din?: string;
  readonly pan?: string;
  readonly role: WdldDirectorRole;
}

export interface WdldGuarantor {
  readonly name: string;
  /** For a legal entity only (Annex I field 18, Annex II field 16). */
  readonly cin?: string;
  readonly pan?: string;
}

/** One borrower: its file rows are one per director, then one per guarantor (or one, with neither). */
export interface WdldRecord {
  readonly branch: string;
  /** The state's name, as the annex's STATE field (35 characters). */
  readonly state: string;
  readonly borrowerName: string;
  /** The annexes' minimum name length: 2 for an individual, 4 for any other borrower. */
  readonly borrowerKind: "individual" | "non_individual";
  readonly borrowerPan?: string;
  readonly borrowerAddress?: string;
  /**
   * The reported amount outstanding in paise, as a `bigint` or a string of digits (a JavaScript
   * `number` is refused); field 9 carries it in ₹ lakh, rounded half up.
   */
  readonly outstandingPaise: bigint | string;
  /**
   * Annex I only, and required there: the amount para 11(2) compares with ₹1 crore, in paise as for
   * `outstandingPaise`. For a non-suit-filed account it is the outstanding plus unapplied interest;
   * for a suit-filed account, the amount for which the suit was filed. The product supplies it; the
   * writer compares it unrounded, before field 9 is rounded (owner, 15 Dec 2026; R1-D-472 (a)).
   */
  readonly thresholdAmountPaise?: bigint | string;
  /** Annex I only: the asset classification (DOUBT, LOSS; suit-filed also SUBST, STD). */
  readonly assetClass?: string;
  /** Annex I only: the month of that classification, YYYY-MM. */
  readonly assetClassMonth?: string;
  /** Other lenders to the borrower, by abbreviation. */
  readonly otherMembers?: readonly string[];
  readonly directors?: readonly WdldDirector[];
  /**
   * Annex I only: for a Government undertaking, the government's name (`India`, or a State's). The
   * director field then carries the legend `Govt. of <name> undertaking`, filling the blank Annex I's
   * note prints, in place of directors (owner, 15 Dec 2026; R1-D-472 (c)). A blank name is a
   * `required_missing` finding.
   */
  readonly governmentUndertaking?: string;
  readonly guarantors?: readonly WdldGuarantor[];
}

export interface WdldFileInput {
  /** The WD/LD pack in force on the last day of the reporting month at each CIC the file is for. */
  readonly pack: WdldFormatPack;
  readonly annex: WdldAnnex;
  readonly suit: WdldSuit;
  /** The reporting month, YYYY-MM; the file's Reporting Cycle is its MMMYY form (`NOV26`). */
  readonly reportingMonth: string;
  /** The member's name as registered with the CICs (200 characters). */
  readonly memberName: string;
  readonly records: readonly WdldRecord[];
}

export interface WdldFile {
  readonly cic: Cic;
  readonly memberId: string;
  /** `<LD|WD>-<SF|NSF>-<MMMYY>-<member ID>.csv`. */
  readonly fileName: string;
  /** The header row (the annex's field names), then one line per row. */
  readonly lines: readonly string[];
  /** UTF-8 without a byte order mark, lines joined by CRLF, none after the last. */
  readonly bytes: Uint8Array;
  readonly borrowers: number;
  readonly rows: number;
  readonly findings: readonly Finding[];
}

export type WdldMembers = CommercialMembers;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** A month (YYYY-MM) in the annexes' MMMYY form: `2026-11` is `NOV26`. */
export function wdldCycle(month: string, field = "reportingMonth"): string {
  const m = typeof month === "string" ? MONTH.exec(month) : null;
  if (!m) throw new ReturnsKernelError("input_invalid", "must be a month as YYYY-MM", field);
  return `${MONTHS[Number(m[2]) - 1]}${(m[1] as string).slice(2)}`;
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const CLEAN: readonly (readonly [string, string])[] = [
  [" ", " "],
  ["​", ""],
  ["﻿", ""],
  ["–", "-"],
  ["—", "-"],
  ["‘", "'"],
  ["’", "'"],
  ["“", '"'],
  ["”", '"'],
  ["‟", '"'],
];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

interface Cleaned {
  readonly text: string;
  readonly control: boolean;
}

function clean(value: unknown, field: string): Cleaned {
  if (value === undefined || value === null) return { text: "", control: false };
  if (typeof value !== "string")
    throw new ReturnsKernelError("input_invalid", "must be a string", field);
  let t = value;
  for (const [a, b] of CLEAN) t = t.split(a).join(b);
  const control = CONTROL.test(t);
  t = t.replace(new RegExp(CONTROL.source, "g"), " ").replace(/[\r\n\t]/g, " ");
  return { text: pyStrip(t), control };
}

const MEMBER = /^[A-Za-z0-9]{1,10}$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const DIN = /^\d{8}$/;
const CIN = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/;
const LAKH = 10_000_000n;

function paiseOf(value: unknown, field: string): bigint {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "string" && /^\d{1,30}$/.test(value)) return BigInt(value);
  throw new ReturnsKernelError(
    "input_invalid",
    typeof value === "number"
      ? "a JavaScript number is refused; pass a bigint or a string of digits (paise)"
      : "must be a non-negative bigint or a string of digits (paise)",
    field,
  );
}

const ROLE_LABEL: Readonly<Record<WdldDirectorRole, string>> = {
  whole_time: "",
  independent: "independent director",
  nominee: "nominee director",
  non_whole_time: "non-whole-time director",
};

function arrayOf<T>(value: unknown, field: string): readonly T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new ReturnsKernelError("input_invalid", "must be an array", field);
  return value as T[];
}

function objectAt(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new ReturnsKernelError("input_invalid", "must be an object", field);
  return value as Record<string, unknown>;
}

/** A cell as RFC 4180 writes it: quoted when it holds a comma or a quote, a quote doubled. */
function csvCell(text: string): string {
  return /[",]/.test(text) ? `"${text.split('"').join('""')}"` : text;
}

interface Row {
  readonly record: number;
  readonly cells: Readonly<Record<string, string>>;
  readonly base: boolean;
  readonly control: readonly string[];
}

interface Prepared {
  readonly cycle: string;
  readonly referenceDate: string;
  readonly rows: readonly Row[];
  readonly borrowers: number;
  readonly findings: readonly Finding[];
}

const BASE_KEYS = new Set([
  "reporting_cycle",
  "member_id",
  "member_name",
  "member_branch",
  "state",
  "borrower_name",
  "borrower_pan",
  "borrower_address",
  "outstanding_lakh",
  "suit_status",
  "asset_class",
  "asset_class_date",
  "other_members",
]);

function prepare(input: WdldFileInput): Prepared {
  const { pack } = input;
  if (pack?.kind !== "wdld")
    throw new ReturnsKernelError("input_invalid", "must be a WD/LD format pack", "pack");
  if (input.annex !== "I" && input.annex !== "II")
    throw new ReturnsKernelError("input_invalid", "must be I or II", "annex");
  if (input.suit !== "suit_filed" && input.suit !== "non_suit_filed")
    throw new ReturnsKernelError("input_invalid", "must be suit_filed or non_suit_filed", "suit");
  const cycle = wdldCycle(input.reportingMonth);
  if (!pack.cycles.includes("ME"))
    throw new ReturnsKernelError("input_invalid", "the pack has no month-end cycle", "pack");
  const annex = pack.annexes[input.annex];
  const member = clean(input.memberName, "memberName").text;
  const memberMax = annex.fields.find((f) => f.key === "member_name")?.max ?? 0;
  if (!member || [...member].length > memberMax)
    throw new ReturnsKernelError(
      "input_invalid",
      `must be 1 to ${memberMax} characters`,
      "memberName",
    );
  const suitCode = input.suit === "suit_filed" ? "01" : "02";
  const annexI = input.annex === "I";
  const threshold = annex.thresholdPaise === undefined ? null : BigInt(annex.thresholdPaise);
  const no = (key: string) => annex.fields.find((f) => f.key === key)?.no;
  const records = arrayOf<WdldRecord>(input.records, "records");
  const rows: Row[] = [];
  const findings: Finding[] = [];
  records.forEach((raw, i) => {
    const at = `records[${i}]`;
    const r = objectAt(raw, at);
    const record = i + 1;
    if (r.borrowerKind !== "individual" && r.borrowerKind !== "non_individual")
      throw new ReturnsKernelError(
        "input_invalid",
        "must be individual or non_individual",
        `${at}.borrowerKind`,
      );
    if (!annexI)
      for (const k of [
        "assetClass",
        "assetClassMonth",
        "governmentUndertaking",
        "thresholdAmountPaise",
      ])
        if (r[k] !== undefined)
          throw new ReturnsKernelError("input_invalid", "is for Annex I only", `${at}.${k}`);
    const paise = paiseOf(r.outstandingPaise, `${at}.outstandingPaise`);
    // Para 11(2): the threshold amount (with unapplied interest, or the suit amount) against ₹1 crore,
    // exactly and before field 9 is rounded to ₹ lakh.
    if (
      threshold !== null &&
      paiseOf(r.thresholdAmountPaise, `${at}.thresholdAmountPaise`) < threshold
    )
      findings.push({
        code: "below_threshold",
        severity: "error",
        record,
        field: no("outstanding_lakh") as number,
      });
    const control: string[] = [];
    const text = (key: string, value: unknown, field: string) => {
      const c = clean(value, field);
      if (c.control) control.push(key);
      return c.text;
    };
    const others = arrayOf<unknown>(r.otherMembers, `${at}.otherMembers`)
      .map((m, k) => text("other_members", m, `${at}.otherMembers[${k}]`))
      .filter((m) => m !== "");
    const base: Record<string, string> = {
      reporting_cycle: cycle,
      member_id: "",
      member_name: member,
      member_branch: text("member_branch", r.branch, `${at}.branch`),
      state: text("state", r.state, `${at}.state`),
      borrower_name: text("borrower_name", r.borrowerName, `${at}.borrowerName`),
      borrower_pan: text("borrower_pan", r.borrowerPan, `${at}.borrowerPan`),
      borrower_address: text("borrower_address", r.borrowerAddress, `${at}.borrowerAddress`),
      outstanding_lakh: ((paise + LAKH / 2n) / LAKH).toString(),
      suit_status: suitCode,
      other_members: others.join(", "),
    };
    if (annexI) {
      base.asset_class = text("asset_class", r.assetClass, `${at}.assetClass`);
      base.asset_class_date =
        r.assetClassMonth === undefined
          ? ""
          : wdldCycle(r.assetClassMonth as string, `${at}.assetClassMonth`);
    }
    const parts: Record<string, string>[] = [];
    const directors = arrayOf<unknown>(r.directors, `${at}.directors`);
    const government =
      annexI && r.governmentUndertaking !== undefined
        ? text("director_name", r.governmentUndertaking, `${at}.governmentUndertaking`)
        : null;
    directors.forEach((d0, k) => {
      const dAt = `${at}.directors[${k}]`;
      const d = objectAt(d0, dAt);
      if (!Object.hasOwn(ROLE_LABEL, d.role as string))
        throw new ReturnsKernelError(
          "input_invalid",
          "must be whole_time, independent, nominee or non_whole_time",
          `${dAt}.role`,
        );
      const role = d.role as WdldDirectorRole;
      const name = text("director_name", d.name, `${dAt}.name`);
      const din = text("director_din", d.din, `${dAt}.din`);
      const pan = text("director_pan", d.pan, `${dAt}.pan`);
      // Annex I: a director other than whole-time is not included; for a Government undertaking the
      // legend stands in for every director. Annex II reports each, saying which (para 5(15)).
      if (annexI && (role !== "whole_time" || government !== null)) {
        findings.push({
          code: "director_left_out",
          severity: "warning",
          record,
          field: no("director_name") as number,
        });
        return;
      }
      const label = ROLE_LABEL[role];
      parts.push({
        director_name: label && name ? `${name} (${label})` : name,
        director_din: din,
        director_pan: pan,
      });
    });
    if (government !== null) {
      if (government === "")
        findings.push({
          code: "required_missing",
          severity: "error",
          record,
          field: no("director_name") as number,
        });
      parts.unshift({
        director_name: government ? `Govt. of ${government} undertaking` : "",
        director_din: "",
        director_pan: "",
      });
    }
    arrayOf<unknown>(r.guarantors, `${at}.guarantors`).forEach((g0, k) => {
      const gAt = `${at}.guarantors[${k}]`;
      const g = objectAt(g0, gAt);
      parts.push({
        guarantor_name: text("guarantor_name", g.name, `${gAt}.name`),
        guarantor_cin: text("guarantor_cin", g.cin, `${gAt}.cin`),
        guarantor_pan: text("guarantor_pan", g.pan, `${gAt}.pan`),
      });
    });
    if (parts.length === 0) parts.push({});
    parts.forEach((p, k) => {
      const cells: Record<string, string> = {};
      for (const f of annex.fields) cells[f.key] = p[f.key] ?? base[f.key] ?? "";
      rows.push({ record, cells, base: k === 0, control: k === 0 ? control : [] });
    });
  });
  return {
    cycle,
    referenceDate: lastDay(input.reportingMonth),
    rows,
    borrowers: records.length,
    findings,
  };
}

function checkRows(
  input: WdldFileInput,
  p: Prepared,
  memberId: string,
): { lines: string[]; findings: Finding[] } {
  const annex = input.pack.annexes[input.annex];
  const codes = input.pack.codes.asset_class[input.suit];
  const lines = [annex.fields.map((f) => csvCell(f.name)).join(",")];
  const findings: Finding[] = [];
  const recordLine = new Map<number, number>();
  p.rows.forEach((row, k) => {
    const line = k + 2;
    if (!recordLine.has(row.record)) recordLine.set(row.record, line);
    const cells: Readonly<Record<string, string>> = { ...row.cells, member_id: memberId };
    lines.push(annex.fields.map((f) => csvCell(cells[f.key] ?? "")).join(","));
    const add = (code: string, field: number, severity: Finding["severity"] = "error") =>
      findings.push({ code, severity, line, record: row.record, field });
    for (const f of annex.fields) {
      if (BASE_KEYS.has(f.key) && !row.base) continue;
      const v = cells[f.key] ?? "";
      if (row.control.includes(f.key)) add("control_character", f.no, "warning");
      if (v === "") {
        if (f.required) add("required_missing", f.no);
        continue;
      }
      if ([...v].length > f.max) add("too_long", f.no);
      if (/^[=+\-@]/.test(v)) add("formula_lead", f.no, "warning");
      switch (f.rule) {
        case "pan":
          if (!PAN.test(v)) add("pan_invalid", f.no);
          break;
        case "din":
          if (!DIN.test(v)) add("din_invalid", f.no);
          break;
        case "cin":
          if (!CIN.test(v)) add("cin_invalid", f.no);
          break;
        case "borrower_name": {
          const r = input.records[row.record - 1];
          if ([...v].length < (r?.borrowerKind === "individual" ? 2 : 4))
            add("name_too_short", f.no);
          break;
        }
        case "person_name":
          if ([...v].length < 2) add("name_too_short", f.no);
          break;
        case "asset_class":
          if (!codes.includes(v)) add("asset_class_invalid", f.no);
          break;
        default:
          break;
      }
    }
  });
  const earlier = p.findings.map((f) => ({
    ...f,
    ...(f.record === undefined ? {} : { line: recordLine.get(f.record) as number }),
  }));
  const all = [...earlier, ...findings].sort(
    (a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.field ?? 0) - (b.field ?? 0),
  );
  return { lines, findings: all };
}

function assertInForce(pack: WdldFormatPack, referenceDate: string, cic: Cic): void {
  if (!inForce(pack.effective.cics[cic], referenceDate))
    throw new ReturnsKernelError(
      "pack_not_in_force",
      `${pack.id} is not in force on ${referenceDate} at ${cic}`,
      "pack",
    );
}

function fileOf(input: WdldFileInput, p: Prepared, cic: Cic, memberId: string): WdldFile {
  const { lines, findings } = checkRows(input, p, memberId);
  const list = input.annex === "I" ? "LD" : "WD";
  const suit = input.suit === "suit_filed" ? "SF" : "NSF";
  return {
    cic,
    memberId,
    fileName: `${list}-${suit}-${p.cycle}-${memberId}.${input.pack.layout.fileExtension}`,
    lines,
    bytes: new TextEncoder().encode(lines.join(input.pack.layout.lineEnd)),
    borrowers: p.borrowers,
    rows: p.rows.length,
    findings,
  };
}

/** The WD/LD file for one CIC and member ID. */
export function wdldFile(
  input: WdldFileInput & { readonly cic: Cic; readonly memberId: string },
): WdldFile {
  if (!CICS.includes(input.cic))
    throw new ReturnsKernelError("input_invalid", `unknown CIC ${String(input.cic)}`, "cic");
  if (typeof input.memberId !== "string" || !MEMBER.test(input.memberId))
    throw new ReturnsKernelError("input_invalid", "must be 1 to 10 letters or digits", "memberId");
  const p = prepare(input);
  assertInForce(input.pack, p.referenceDate, input.cic);
  return fileOf(input, p, input.cic, input.memberId);
}

/**
 * One file per CIC named, in the order CIBIL, CRIF High Mark, Equifax, Experian (paras 11 and 12:
 * "to all CICs"). The files differ only in the member ID and the file name.
 */
export function wdldFanOut(
  input: WdldFileInput & { readonly members: WdldMembers },
): Partial<Record<Cic, WdldFile>> {
  const members = membersOf(input.members);
  const p = prepare(input);
  for (const [cic] of members) assertInForce(input.pack, p.referenceDate, cic);
  const out: Partial<Record<Cic, WdldFile>> = {};
  for (const [cic, memberId] of members) out[cic] = fileOf(input, p, cic, memberId);
  return out;
}
