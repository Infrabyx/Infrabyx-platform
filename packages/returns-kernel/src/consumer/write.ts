// The consumer (TUDF) file writer, byte-identical to the oracle's `run_consumer` (`cic_tools.py`;
// plan §3.3): each row cleaned and validated, a record with an error left out and listed for
// correction at source, identical records written once, the rest sorted by account number and
// ownership (borrower, then co-borrower, then guarantor) and written as tag-length-value segments
// between the header of 146 characters and `TRLR`. Unproven for live use until each CIC accepts a
// test upload of a product's file (owner, R1-D-401 (7)).
import { formatD8, toDate } from "../cleaning.js";
import { ReturnsKernelError } from "../errors.js";
import type { Finding } from "../findings.js";
import { CICS, calendarDate, inForce, type Cic, type ConsumerFormatPack } from "../packs.js";
import { compareCodePoints, ddmmyyyy } from "../python.js";
import {
  cleanConsumerRecord,
  type ConsumerCleanRecord,
  type ConsumerCorrection,
  type ConsumerRecord,
} from "./clean.js";
import { readConsumerText } from "./check.js";
import { validateConsumerRecord, type ConsumerFieldsRead } from "./validate.js";

export interface ConsumerMember {
  /** The member ID the CIC gave (header, file name; its first ten characters are the TL member code). */
  readonly id: string;
  /** The member's short name in the header (16 characters at most are written). */
  readonly shortName?: string;
  /** The TL member code, where it is not the member ID's first ten characters. */
  readonly code?: string;
}

export interface ConsumerFileInput {
  /** The consumer pack in force for the reference date at each CIC the file is for. */
  readonly pack: ConsumerFormatPack;
  /** The date reported (the reference date), YYYY-MM-DD. */
  readonly referenceDate: string;
  /** When the file is made, YYYY-MM-DDTHH:MM:SS (the file name's date and time). */
  readonly createdAt: string;
  /** The reporting cycle in the header, one of the pack's. */
  readonly cycle: string;
  /** Each record on a line of its own (CRLF), only where the CIC has agreed it. */
  readonly recordPerLine?: boolean;
  /** One row per borrower, co-borrower or guarantor of each account. */
  readonly records: readonly ConsumerRecord[];
}

export interface ConsumerFile {
  readonly cic: Cic;
  readonly memberId: string;
  /** `<member ID>-<DDMMYYYY>-<HHMMSS>.txt`. */
  readonly fileName: string;
  /** ASCII: a character outside it is written `?`, as the oracle writes. */
  readonly bytes: Uint8Array;
  /** The records written, cleaned, in file order. */
  readonly records: readonly ConsumerCleanRecord[];
  /** The records left out (an error finding), by position in the input, from 1. */
  readonly rejected: readonly number[];
  /** Records identical to one written before them, written once, by position. */
  readonly duplicates: readonly number[];
  /** Every record's findings, in input order: errors (left out) and warnings. */
  readonly findings: readonly Finding[];
  /** What the cleaning changed, by record, field and action. */
  readonly corrections: readonly ConsumerCorrection[];
  /** The consumer writer is unproven until the CIC accepts a test upload (owner, R1-D-401 (7)). */
  readonly liveUse: "unproven";
}

const MEMBER = /^[A-Za-z0-9]{1,30}$/;
const OWN_ORDER: Readonly<Record<string, number>> = {
  "1": 0,
  "4": 1,
  "7": 2,
  "3": 3,
  "6": 4,
  "5": 5,
};
const CREATED = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

/** Python's `len()`, slicing and `ljust` count characters (code points). */
const chars = (s: string) => [...s];
const cut = (s: string, n: number) => chars(s).slice(0, n).join("");
const ljust = (s: string, n: number) => s + " ".repeat(Math.max(0, n - chars(s).length));

/** A tag, its length in two digits (more where longer) and its value; nothing for an empty value. */
export function tlv(tag: string, value: string): string {
  return value === "" ? "" : `${tag}${String(chars(value).length).padStart(2, "0")}${value}`;
}

/** The TUDF header: 146 characters (the pack's `headerLength`). */
export function consumerHeader(
  pack: ConsumerFormatPack,
  memberId: string,
  shortName: string,
  referenceDate: string,
  cycle: string,
): string {
  const d = toDate({ date: calendarDate(referenceDate, "referenceDate") });
  const h = `TUDF12${ljust(cut(memberId, 30), 30)}${ljust(cut(shortName, 16), 16)}${ljust(cut(cycle, 2), 2)}${d ? formatD8(d) : ""}${" ".repeat(31)}00000${" ".repeat(48)}`;
  if (chars(h).length !== pack.headerLength)
    throw new ReturnsKernelError(
      "input_invalid",
      `the header is not ${pack.headerLength} characters`,
      "pack",
    );
  return h;
}

function field(r: ConsumerCleanRecord, key: string): string {
  const v = (r as unknown as Record<string, unknown>)[key];
  return typeof v === "string" ? v : "";
}

/** One record's segments: PN, ID (8 at most), PT (10 at most), EC, PA, TL and `ES02**`. */
export function consumerRecordText(pack: ConsumerFormatPack, r: ConsumerCleanRecord): string {
  const seg = pack.segments;
  let s = `PN03N01${seg.PN.map((f) => tlv(f.tag, field(r, f.key))).join("")}`;
  r.ids.slice(0, 8).forEach(([typ, v], n) => {
    s += `ID03I${String(n + 1).padStart(2, "0")}${tlv("01", typ)}${tlv("02", cut(v, 30))}`;
  });
  r.phones.slice(0, 10).forEach(([p, t], n) => {
    s += `PT03T${String(n + 1).padStart(2, "0")}${tlv("01", cut(p, 20))}${tlv("03", t)}`;
  });
  if (r.email) s += `EC03C01${tlv("01", cut(r.email, 70))}`;
  s += `PA03A01${seg.PA.map((f) => tlv(f.tag, field(r, f.key))).join("")}`;
  s += `TL04T001${seg.TL.map((f) => tlv(f.tag, field(r, f.key))).join("")}`;
  return `${s}ES02**`;
}

/** The oracle's `sort_dedupe`: account number, ownership order, names; identical records kept once. */
function sortDedupe(recs: readonly ConsumerCleanRecord[]): {
  kept: ConsumerCleanRecord[];
  dup: ConsumerCleanRecord[];
} {
  const key = (r: ConsumerCleanRecord) =>
    [r.account_no, OWN_ORDER[r.ownership] ?? 9, r.name1, r.name2] as const;
  const sorted = [...recs].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (
      compareCodePoints(x[0], y[0]) ||
      x[1] - y[1] ||
      compareCodePoints(x[2], y[2]) ||
      compareCodePoints(x[3], y[3])
    );
  });
  const seen = new Set<string>();
  const kept: ConsumerCleanRecord[] = [];
  const dup: ConsumerCleanRecord[] = [];
  for (const r of sorted) {
    const { record: _ignored, ...rest } = r;
    const k = JSON.stringify(
      Object.keys(rest)
        .sort()
        .map((f) => [f, (rest as Record<string, unknown>)[f]]),
    );
    (seen.has(k) ? dup : kept).push(r);
    seen.add(k);
  }
  return { kept, dup };
}

/** ASCII bytes, each other character `?` (Python's `encoding='ascii', errors='replace'`). */
function ascii(text: string): Uint8Array {
  const out: number[] = [];
  for (const c of text) {
    const n = c.codePointAt(0) as number;
    out.push(n < 128 ? n : 0x3f);
  }
  return Uint8Array.from(out);
}

interface Built {
  readonly records: readonly ConsumerCleanRecord[];
  readonly rejected: readonly number[];
  readonly duplicates: readonly number[];
  readonly findings: readonly Finding[];
  readonly corrections: readonly ConsumerCorrection[];
}

function memberOf(m: ConsumerMember, at: string): { id: string; shortName: string; code: string } {
  if (typeof m !== "object" || m === null || typeof m.id !== "string" || !MEMBER.test(m.id))
    throw new ReturnsKernelError("input_invalid", "must be 1 to 30 letters or digits", `${at}.id`);
  if (m.shortName !== undefined && typeof m.shortName !== "string")
    throw new ReturnsKernelError("input_invalid", "must be a string", `${at}.shortName`);
  if (m.code !== undefined && (typeof m.code !== "string" || !/^[A-Za-z0-9]{1,10}$/.test(m.code)))
    throw new ReturnsKernelError(
      "input_invalid",
      "must be 1 to 10 letters or digits",
      `${at}.code`,
    );
  return { id: m.id, shortName: m.shortName ?? "", code: m.code ?? m.id.slice(0, 10) };
}

function checkInput(input: ConsumerFileInput): void {
  if (input?.pack?.kind !== "consumer")
    throw new ReturnsKernelError("input_invalid", "must be a consumer format pack", "pack");
  calendarDate(input.referenceDate, "referenceDate");
  const m = typeof input.createdAt === "string" ? CREATED.exec(input.createdAt) : null;
  if (!m || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4]) > 59)
    throw new ReturnsKernelError("input_invalid", "must be YYYY-MM-DDTHH:MM:SS", "createdAt");
  calendarDate(m[1] as string, "createdAt");
  if (typeof input.cycle !== "string" || !input.pack.cycles.includes(input.cycle))
    throw new ReturnsKernelError(
      "input_invalid",
      `must be one of the pack's cycles (${input.pack.cycles.join(", ")})`,
      "cycle",
    );
  if (!Array.isArray(input.records as unknown))
    throw new ReturnsKernelError("input_invalid", "must be an array", "records");
}

function build(input: ConsumerFileInput, memberCode: string): Built {
  const reported = ddmmyyyy(input.referenceDate);
  const findings: Finding[] = [];
  const corrections: ConsumerCorrection[] = [];
  const good: ConsumerCleanRecord[] = [];
  const rejected: number[] = [];
  input.records.forEach((row, i) => {
    const { record, corrections: c } = cleanConsumerRecord(
      input.pack,
      row,
      i + 1,
      memberCode,
      reported,
    );
    corrections.push(...c);
    const f = validateConsumerRecord(input.pack, record as unknown as ConsumerFieldsRead, i + 1, {
      date: input.referenceDate,
    });
    findings.push(...f);
    if (f.some((x) => x.severity === "error")) rejected.push(i + 1);
    else good.push(record);
  });
  const { kept, dup } = sortDedupe(good);
  return { records: kept, rejected, duplicates: dup.map((r) => r.record), findings, corrections };
}

function render(
  input: ConsumerFileInput,
  b: Built,
  cic: Cic,
  member: { id: string; shortName: string },
): ConsumerFile {
  const sep = input.recordPerLine === true ? "\r\n" : "";
  const text =
    consumerHeader(input.pack, member.id, member.shortName, input.referenceDate, input.cycle) +
    sep +
    b.records.map((r) => consumerRecordText(input.pack, r)).join(sep) +
    sep +
    "TRLR";
  const back = readConsumerText(input.pack, text);
  if (back.records.length !== b.records.length)
    throw new ReturnsKernelError(
      "input_invalid",
      "the file read back does not hold the records written",
      "records",
    );
  const [, date, hh, mi, ss] = CREATED.exec(input.createdAt) as RegExpExecArray;
  return {
    cic,
    memberId: member.id,
    fileName: `${member.id}-${ddmmyyyy(date as string)}-${hh}${mi}${ss}.txt`,
    bytes: ascii(text),
    records: b.records,
    rejected: b.rejected,
    duplicates: b.duplicates,
    findings: b.findings,
    corrections: b.corrections,
    liveUse: "unproven",
  };
}

function assertInForce(pack: ConsumerFormatPack, referenceDate: string, cic: Cic): void {
  if (!inForce(pack.effective.cics[cic], referenceDate))
    throw new ReturnsKernelError(
      "pack_not_in_force",
      `${pack.id} is not in force on ${referenceDate} at ${cic}`,
      "pack",
    );
}

/** The consumer file for one CIC and member. */
export function consumerFile(
  input: ConsumerFileInput & { readonly cic: Cic; readonly member: ConsumerMember },
): ConsumerFile {
  if (!CICS.includes(input.cic))
    throw new ReturnsKernelError("input_invalid", `unknown CIC ${String(input.cic)}`, "cic");
  checkInput(input);
  const member = memberOf(input.member, "member");
  assertInForce(input.pack, input.referenceDate, input.cic);
  return render(input, build(input, member.code), input.cic, member);
}

/** The member at each CIC a consumer file goes to; a CIC left out gets no file. */
export type ConsumerMembers = Partial<Readonly<Record<Cic, ConsumerMember>>>;

/**
 * One consumer file per CIC named, in the order CIBIL, CRIF High Mark, Equifax, Experian. The files
 * differ in the header's member ID and short name, the TL member code and the file name.
 */
export function consumerFanOut(
  input: ConsumerFileInput & { readonly members: ConsumerMembers },
): Partial<Record<Cic, ConsumerFile>> {
  checkInput(input);
  if (typeof input.members !== "object" || input.members === null)
    throw new ReturnsKernelError("input_invalid", "must be an object", "members");
  for (const k of Object.keys(input.members))
    if (!CICS.includes(k as Cic))
      throw new ReturnsKernelError("input_invalid", `unknown CIC ${k}`, "members");
  const named = CICS.filter((c) => input.members[c] !== undefined);
  if (named.length === 0)
    throw new ReturnsKernelError("input_invalid", "must name at least one CIC", "members");
  const members = named.map(
    (c) => [c, memberOf(input.members[c] as ConsumerMember, `members.${c}`)] as const,
  );
  for (const [cic] of members) assertInForce(input.pack, input.referenceDate, cic);
  const out: Partial<Record<Cic, ConsumerFile>> = {};
  for (const [cic, m] of members) out[cic] = render(input, build(input, m.code), cic, m);
  return out;
}
