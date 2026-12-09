// The commercial (UCRF) file writer and its fan-out to the four CICs, byte-identical to the oracle's
// `cic_commercial.py` `build` and `fanout` (plan §3.3; R1-D-403 (3)).
import { ReturnsKernelError } from "../errors.js";
import type { Finding } from "../findings.js";
import { CICS, calendarDate, inForce, type Cic, type CommercialFormatPack } from "../packs.js";
import { ddmmyyyy } from "../python.js";
import { cleanCell, cleanText, excelSort, type CellValue } from "./cells.js";
import { checkCommercialLines } from "./check.js";

export type CommercialDataSegment = "BS" | "AS" | "RS" | "CR" | "GS" | "SS" | "CD";
const FLAG: Readonly<Record<CommercialDataSegment, number>> = {
  BS: 1,
  AS: 2,
  RS: 3,
  CR: 4,
  GS: 5,
  SS: 6,
  CD: 7,
};

/**
 * One segment row: the account it belongs to (the workbook's `A/c No.`), its segment, and its fields
 * from field 2 on (the kernel writes the segment identifier). Fewer fields than the segment has are
 * padded with empty ones; more are refused. A row whose fields are all empty is skipped, as the
 * oracle skips an empty workbook row.
 */
export interface CommercialRecord {
  readonly accountKey: string;
  readonly segment: CommercialDataSegment;
  readonly fields: readonly CellValue[];
}

export interface CommercialFileInput {
  /** The commercial pack in force for the reference date at each CIC the file is for. */
  readonly pack: CommercialFormatPack;
  /** HD field 4: the date the file is created and certified (YYYY-MM-DD). */
  readonly createdOn: string;
  /** HD field 5: the reporting (cycle) date (YYYY-MM-DD). */
  readonly referenceDate: string;
  /** HD field 6: the reporting cycle, one of the pack's (`W1`, `W2`, `W3`, `ME`, …). */
  readonly cycle: string;
  /** HD field 3, where the member ID changed. */
  readonly previousMemberId?: string;
  /** Segment rows in workbook order: the BS rows, then AS, RS, CR, GS, SS and CD, each in row order. */
  readonly records: readonly CommercialRecord[];
}

export interface CommercialFile {
  readonly cic: Cic;
  readonly memberId: string;
  /** `Commercial-<cycle>-<DDMMYYYY>-<member ID>.<tap|txt>`. */
  readonly fileName: string;
  readonly lines: readonly string[];
  /** UTF-8, lines joined by CRLF, none after the last. */
  readonly bytes: Uint8Array;
  /** The TS counts: borrower (BS) and credit facility (CR) segments. */
  readonly borrowers: number;
  readonly facilities: number;
  /** `checkCommercialLines` over the file for this member. */
  readonly findings: readonly Finding[];
}

const MEMBER = /^[A-Za-z0-9]{1,10}$/;

function memberIdOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !MEMBER.test(value))
    throw new ReturnsKernelError("input_invalid", "must be 1 to 10 letters or digits", field);
  return value;
}

interface Prepared {
  readonly header: readonly string[];
  readonly accounts: ReadonlyMap<string, readonly { flag: number; fields: readonly string[] }[]>;
  readonly order: readonly string[];
}

function prepare(input: CommercialFileInput): Prepared {
  const { pack } = input;
  if (pack?.kind !== "commercial")
    throw new ReturnsKernelError("input_invalid", "must be a commercial format pack", "pack");
  const created = calendarDate(input.createdOn, "createdOn");
  const reference = calendarDate(input.referenceDate, "referenceDate");
  if (typeof input.cycle !== "string" || !pack.cycles.includes(input.cycle))
    throw new ReturnsKernelError(
      "input_invalid",
      `must be one of the pack's cycles (${pack.cycles.join(", ")})`,
      "cycle",
    );
  const previous =
    input.previousMemberId === undefined
      ? ""
      : memberIdOf(input.previousMemberId, "previousMemberId");
  const records: readonly CommercialRecord[] = input.records;
  if (!Array.isArray(records as unknown))
    throw new ReturnsKernelError("input_invalid", "must be an array", "records");
  const accounts = new Map<string, { flag: number; fields: string[] }[]>();
  records.forEach((r, i) => {
    const at = `records[${i}]`;
    const flag = FLAG[r?.segment];
    if (!Object.hasOwn(FLAG, r?.segment) || flag === undefined)
      throw new ReturnsKernelError("input_invalid", "unknown segment", `${at}.segment`);
    const width = pack.segments[r.segment].fields.length;
    if (!Array.isArray(r.fields as unknown) || r.fields.length > width - 1)
      throw new ReturnsKernelError(
        "input_invalid",
        `must be an array of at most ${width - 1} fields (field 2 on)`,
        `${at}.fields`,
      );
    const cells = r.fields.map((c, k) => cleanCell(c, `${at}.fields[${k}]`));
    if (!cells.some((c) => c !== "")) return;
    const account = typeof r.accountKey === "string" ? cleanText(r.accountKey) : "";
    if (!account)
      throw new ReturnsKernelError(
        "input_invalid",
        "must be a non-blank string",
        `${at}.accountKey`,
      );
    const fields = [r.segment, ...cells, ...Array<string>(width - 1 - cells.length).fill("")];
    const rows = accounts.get(account) ?? [];
    rows.push({ flag, fields });
    accounts.set(account, rows);
  });
  return {
    header: ["HD", "", previous, ddmmyyyy(created), ddmmyyyy(reference), input.cycle],
    accounts,
    order: excelSort([...accounts.keys()]),
  };
}

function render(p: Prepared, memberId: string): { lines: string[]; nb: number; nc: number } {
  const header = [...p.header];
  header[1] = memberId;
  const lines = [`${header.join("|")}|`];
  let nb = 0;
  let nc = 0;
  for (const account of p.order) {
    const rows = [...(p.accounts.get(account) ?? [])].sort((a, b) => a.flag - b.flag);
    for (const r of rows) {
      lines.push(`${r.fields.join("|")}|`);
      if (r.fields[0] === "BS") nb++;
      if (r.fields[0] === "CR") nc++;
    }
  }
  lines.push(`TS|${nb}|${nc}|`);
  return { lines, nb, nc };
}

export function assertInForce(pack: CommercialFormatPack, referenceDate: string, cic: Cic): void {
  if (!inForce(pack.effective.cics[cic], referenceDate))
    throw new ReturnsKernelError(
      "pack_not_in_force",
      `${pack.id} is not in force on ${referenceDate} at ${cic}`,
      "pack",
    );
}

export function fileOf(
  input: CommercialFileInput,
  cic: Cic,
  memberId: string,
  lines: readonly string[],
  nb: number,
  nc: number,
): CommercialFile {
  return {
    cic,
    memberId,
    fileName: `Commercial-${input.cycle}-${ddmmyyyy(input.referenceDate)}-${memberId}.${input.pack.fileExtensions[cic]}`,
    lines,
    bytes: new TextEncoder().encode(lines.join("\r\n")),
    borrowers: nb,
    facilities: nc,
    findings: checkCommercialLines(lines, { pack: input.pack, memberId }),
  };
}

/** The lines of a commercial file for one member, without the checks (used by the incremental files). */
export function commercialLines(input: CommercialFileInput, memberId: string): string[] {
  return render(prepare(input), memberIdOf(memberId, "memberId")).lines;
}

/** The commercial file for one CIC and member ID. */
export function commercialFile(
  input: CommercialFileInput & { readonly cic: Cic; readonly memberId: string },
): CommercialFile {
  if (!CICS.includes(input.cic))
    throw new ReturnsKernelError("input_invalid", `unknown CIC ${String(input.cic)}`, "cic");
  const memberId = memberIdOf(input.memberId, "memberId");
  const p = prepare(input);
  assertInForce(input.pack, input.referenceDate, input.cic);
  const { lines, nb, nc } = render(p, memberId);
  return fileOf(input, input.cic, memberId, lines, nb, nc);
}

/** The member ID at each CIC a file goes to; a CIC left out gets no file. */
export type CommercialMembers = Partial<Readonly<Record<Cic, string>>>;

export function membersOf(members: CommercialMembers): [Cic, string][] {
  if (typeof members !== "object" || members === null)
    throw new ReturnsKernelError("input_invalid", "must be an object", "members");
  for (const k of Object.keys(members))
    if (!CICS.includes(k as Cic))
      throw new ReturnsKernelError("input_invalid", `unknown CIC ${k}`, "members");
  const out = CICS.filter((c) => members[c] !== undefined).map(
    (c) => [c, memberIdOf(members[c], `members.${c}`)] as [Cic, string],
  );
  if (out.length === 0)
    throw new ReturnsKernelError("input_invalid", "must name at least one CIC", "members");
  return out;
}

/**
 * One file per CIC named, in the order CIBIL, CRIF High Mark, Equifax, Experian. The files differ only
 * in the HD member ID, the file name and the extension.
 */
export function commercialFanOut(
  input: CommercialFileInput & { readonly members: CommercialMembers },
): Partial<Record<Cic, CommercialFile>> {
  const members = membersOf(input.members);
  const p = prepare(input);
  for (const [cic] of members) assertInForce(input.pack, input.referenceDate, cic);
  const out: Partial<Record<Cic, CommercialFile>> = {};
  for (const [cic, memberId] of members) {
    const { lines, nb, nc } = render(p, memberId);
    out[cic] = fileOf(input, cic, memberId, lines, nb, nc);
  }
  return out;
}
