// What a person does with a line of the import's report, and what the answer does to the rows. A line is
// answered by a value, or by a person's word; never by a guess.
import { ReturnsKernelError } from "../errors.js";
import { isCommercialCode } from "../commercial/codes.js";
import type { CommercialDataSegment } from "../commercial/write.js";
import type { CommercialFormatPack } from "../packs.js";
import {
  NPA,
  closeFacility,
  importDay,
  isDays,
  isNil,
  restateFacility,
  unlikely,
  type SegmentRows,
  type SourceImport,
} from "./import.js";
import type { ImportReportLine } from "./report.js";
import { COMMERCIAL_DATA_SEGMENTS as SEGMENTS } from "./workbook.js";

export interface ImportAnswer {
  /** The line's place in the report, from 1. */
  readonly line: number;
  /** The value to write; null or left out for a person's word that the line stands. */
  readonly value?: string | null;
  /** Why; needed where `importAnswerNeedsReason` says so. */
  readonly reason?: string | null;
}

/** A word that lets a STOP pass, leaves a row out, or leaves a usual field blank, says why. */
export const importAnswerNeedsReason = (x: ImportReportLine): boolean =>
  x.need === "stop" || ["new_field_blank", "row_unread", "pan_missing"].includes(x.code);

const refuse = (message: string, field: string): never => {
  throw new ReturnsKernelError("input_invalid", message, field);
};

/** The field a value goes to: a closing without a day is named at the status, and takes the day. */
const target = (x: ImportReportLine): string =>
  x.code === "loan_closed_undated" || x.code === "new_closed_undated" ? "CR.26" : (x.field ?? "");
/** These take whole days past due, and give the class from them. */
const TAKES_DAYS: readonly ImportReportLine["code"][] = ["days_not_number", "overdue_without_days"];
/** The code list of a field, by the pack; the pack counts a segment's identifier as field 1. */
const codesOf = (pack: CommercialFormatPack, seg: string, place: number) =>
  Object.values(pack.codes ?? {}).find((c) => c.fields.includes(`${seg}.${place + 1}`));

/** A given value as the file holds it, or a refusal that says what is wanted. */
function valueOf(
  pack: CommercialFormatPack,
  x: ImportReportLine,
  given: string,
  at: string,
): string {
  const v = given.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!v || v.length > 200 || /[|\p{Cc}]/u.test(v))
    return refuse("give a value of at most 200 characters, without the sign |", at);
  if (TAKES_DAYS.includes(x.code)) {
    if (!/^\d{1,3}$/.test(v)) return refuse("give whole days, up to 999", at);
    return Number(v) ? `1${v.padStart(3, "0")}` : "0001";
  }
  const [seg = "", place = ""] = target(x).split(".");
  const field = SEGMENTS.includes(seg as CommercialDataSegment)
    ? pack.segments[seg as CommercialDataSegment].fields[Number(place)]
    : undefined;
  if (!field) return refuse("the line names no field of the pack", at);
  if (x.field === "CR.01" && !/^[A-Za-z0-9/_-]+$/.test(v))
    return refuse("an account number has letters, digits, /, - and _", at);
  if (field.type === "date") return importDay(v) ?? refuse("give a day as DD-MM-YYYY", at);
  if (field.type === "numeric" && !/^\d+$/.test(v))
    return refuse("give a whole number, as digits only", at);
  if (field.max && [...v].length > field.max)
    return refuse(`the field takes at most ${field.max} characters`, at);
  const codes = codesOf(pack, seg, Number(place));
  if (codes && !isCommercialCode(codes, v)) return refuse("give a code of the catalogue", at);
  return v;
}

/** Each answer checked against its line: the value as the file holds it, or null for a person's word. */
function checked(
  pack: CommercialFormatPack,
  report: readonly ImportReportLine[],
  answers: readonly ImportAnswer[],
): ReadonlyMap<number, string | null> {
  const out = new Map<number, string | null>();
  for (const [i, a] of answers.entries()) {
    const at = `answers[${i}]`;
    const x = Number.isInteger(a.line) ? report[a.line - 1] : undefined;
    if (!x) return refuse("names no line of the report", `${at}.line`);
    if (out.has(a.line)) return refuse("answers a line twice", `${at}.line`);
    if (x.takes === "none") return refuse("the line is only to read", `${at}.line`);
    if (x.takes === "source")
      return refuse("only a corrected raw file closes the line", `${at}.line`);
    const given = a.value ?? null;
    if (given === null) {
      if (x.takes === "value") return refuse("the line needs a value", `${at}.value`);
      if (importAnswerNeedsReason(x) && !a.reason?.trim()) return refuse("say why", `${at}.reason`);
      out.set(a.line, null);
    } else {
      if (x.takes === "word" || !x.account || !x.field)
        return refuse("the line takes a person's word, not a value", `${at}.value`);
      out.set(a.line, valueOf(pack, x, given, `${at}.value`));
    }
  }
  return out;
}

/** The lines, from 1, that still keep the file from being made: every one that is not a note or answered. */
export function openImportLines(
  pack: CommercialFormatPack,
  report: readonly ImportReportLine[],
  answers: readonly ImportAnswer[],
): number[] {
  const done = checked(pack, report, answers);
  return report.flatMap((x, i) => (x.need === "note" || done.has(i + 1) ? [] : [i + 1]));
}

/** The fields whose change moves the class date and the buckets. */
const ARREARS = [14, 16, 17, 18, 19, 20, 21];

interface Facility {
  readonly before: readonly string[];
  readonly given: ReadonlyMap<number, string>;
  /** The overdue amount is of this raw file or was given now, so it is not dropped. */
  readonly owed: boolean;
  /** A line that asks for the overdue amount is still open, so the file is too. */
  readonly asked: boolean;
  readonly at: string;
}

/**
 * What follows from the values given for a facility, by the rules of the import itself: its days give the
 * class, the class its day, and the overdue amount its bucket. Values that contradict each other are refused.
 */
function restate(
  source: Pick<SourceImport, "referenceDate" | "buckets">,
  cr: string[],
  { before, given, owed, asked, at }: Facility,
): void {
  const [y = "", m = "", d = ""] = source.referenceDate.split("-");
  const date = `${d}${m}${y}`;
  const [was = "", now = ""] = [before[14], cr[14]];
  if (given.has(26) && unlikely(cr[26] ?? "", cr[3] ?? "", date))
    refuse("a loan is closed after its first day and not after the reference date", at);
  if (cr[25] === "02" && !isNil(cr[10] ?? ""))
    refuse("a loan closed by payment has no balance: correct the raw file", at);
  if (!ARREARS.some((i) => given.has(i))) return;
  if (NPA.includes(was) && isDays(now))
    refuse("an NPA is upgraded to standard only after all arrears are paid, never to days", at);
  if (isDays(now) && isNil(cr[16] ?? "") && !asked)
    refuse("days past due have an overdue amount: give both, or correct the raw file", at);
  if (now === "0001" && !isNil(cr[16] ?? "")) {
    // standard: an amount carried from the last file goes; one of this file or of a person contradicts it
    if (owed) refuse("an overdue amount has days past due: correct the raw file", at);
    cr[16] = "0";
  }
  restateFacility(cr, was, date, source.buckets);
}

/** The rows with every value given; a new account number last, as the other answers name the old one. */
export function applyImportAnswers(
  pack: CommercialFormatPack,
  source: SourceImport,
  answers: readonly ImportAnswer[],
): SegmentRows {
  const { rows, report } = source;
  const out = new Map(
    SEGMENTS.flatMap((s) =>
      rows[s] ? [[s, rows[s].map(([account, f]) => ({ account, f: [...f] }))] as const] : [],
    ),
  );
  const done = checked(pack, report, answers);
  const given = [...done].flatMap(([line, value]) => {
    const x = report[line - 1] as ImportReportLine;
    return value === null ? [] : [{ x, value, at: `answers of line ${line}` }];
  });
  const rowOf = (x: ImportReportLine, at: string): string[] =>
    out
      .get((x.field ?? "").slice(0, 2) as CommercialDataSegment)
      ?.find((r) => r.account === x.account)?.f ?? refuse("the account is not among the rows", at);
  const names = new Map<string, string>();
  const facilities = new Map<string[], Facility & { readonly given: Map<number, string> }>();
  const places = new Set<string>();
  const closings: (readonly [string[], string])[] = [];
  for (const { x, value, at } of given) {
    if (x.code === "new_number") {
      names.set(x.account ?? "", value);
      continue;
    }
    const f = rowOf(x, at);
    const [seg, place] = [target(x).slice(0, 2), Number(target(x).slice(3))];
    // two lines can ask for one field; two answers to it are one too many
    const key = `${x.account} ${target(x)}`;
    if (places.has(key)) refuse("the field was already given in another line", at);
    places.add(key);
    if (seg === "CR") {
      const facility = facilities.get(f) ?? {
        before: [...f],
        given: new Map(),
        owed:
          source.overdueRead.includes(x.account ?? "") ||
          // a person said that the amount of the last file stands
          report.some(
            (l, i) =>
              l.account === x.account && l.code === "overdue_carried" && done.get(i + 1) === null,
          ),
        asked: report.some(
          (l, i) =>
            l.account === x.account && l.field === "CR.16" && l.need !== "note" && !done.has(i + 1),
        ),
        at,
      };
      facility.given.set(place, value);
      facilities.set(f, facility);
    }
    // the State of the borrower's office is also that of the related party, where both came from one cell
    const related = seg === "AS" && place === 8 ? out.get("RS") : undefined;
    for (const r of related ?? []) if (r.account === x.account && r.f[30] === f[8]) r.f[30] = value;
    f[place] = value;
    if (x.code === "closed_date_unread") closings.push([f, value]);
  }
  for (const [f, seen] of facilities) {
    const facility = { ...seen, owed: seen.owed || !isNil(seen.given.get(16) ?? "") };
    // the day a loan was closed, once it can be read, closes it as the raw file said
    const on = closings.find(([g]) => g === f)?.[1];
    if (on !== undefined) {
      if (!isNil(f[10] ?? "") || (facility.owed && !isNil(f[16] ?? "")))
        refuse("a loan closed by payment has no balance: correct the raw file", facility.at);
      closeFacility(f, on);
    }
    restate(source, f, facility);
  }
  if (names.size) {
    const all = [...new Set([...out.values()].flat().map((r) => r.account))].map(
      (a) => names.get(a) ?? a,
    );
    if (new Set(all).size !== all.length)
      refuse("two loans would have the same account number", "answers");
    // the number of a loan of the last file, a closed one too, is not another loan's
    const known = new Set(source.known);
    if ([...names.values()].some((to) => known.has(to)))
      refuse("the last file has a loan of this account number", "answers");
    for (const [seg, rs] of out)
      for (const r of rs) {
        const to = names.get(r.account);
        if (to === undefined) continue;
        if (seg === "CR") r.f[1] = to;
        r.account = to;
      }
  }
  return Object.fromEntries(
    [...out].map(([s, rs]) => [s, rs.map((r) => [r.account, r.f] as const)]),
  );
}
