// The weekly incremental files (W1, W2, W3), as the oracle's `incremental` (plan §3.3): RBI (NBFCs -
// Credit Information Reporting) Directions, 2025, para 10(2)(iii), in force from 1 July 2026. Files as
// on the 9th, 16th and 23rd carry only (a) accounts opened, (b) accounts whose relationship ended,
// (c) accounts changed and (d) accounts overdue, found by comparing with the previous cycle's file.
// The month-end file is the full file (para 10(2)(ii)): an incremental call for `ME` is refused.
import { ReturnsKernelError } from "../errors.js";
import type { Finding } from "../findings.js";
import type { Cic } from "../packs.js";
import { compareCodePoints, ddmmyyyy, pyFloat, pyStrip } from "../python.js";
import { readCommercialFile } from "./check.js";
import {
  assertInForce,
  commercialLines,
  fileOf,
  membersOf,
  type CommercialFile,
  type CommercialFileInput,
  type CommercialMembers,
} from "./write.js";

/** The CR fields that move with the reporting date (asset classification date, account status date). */
const ROLLING_CR = [15, 26] as const;
const OPEN_STATUS = new Set(["", "01"]);

export type IncrementalReasonCode = "a_opened" | "b_ended" | "c_changed" | "d_overdue";

export interface IncrementalAccount {
  readonly accountKey: string;
  /** Whether the account is in the incremental file. */
  readonly reported: boolean;
  readonly reason?: IncrementalReasonCode;
  /** The oracle's words, as the reasons CSV carries them. */
  readonly text: string;
}

export interface CommercialIncremental {
  readonly files: Partial<Record<Cic, CommercialFile>>;
  /** Every account of the current records, in file order. */
  readonly accounts: readonly IncrementalAccount[];
  /**
   * Accounts open in the previous file and absent now: each must be reported with its closing status,
   * never dropped. Each is also an `account_missing` error in `findings`.
   */
  readonly missing: readonly string[];
  readonly findings: readonly Finding[];
  /** `Commercial-<cycle>-<DDMMYYYY> incremental reasons.csv`. */
  readonly reasonsFileName: string;
}

/** Upload-file lines as account number to that borrower's lines (BS first), as the oracle's `groups`. */
function groups(lines: readonly string[]): Map<string, string[]> {
  const out: string[][] = [];
  let cur: string[] | null = null;
  for (const l of lines) {
    const seg = l.split("|", 1)[0];
    if (seg === "HD" || seg === "TS") continue;
    if (seg === "BS") {
      cur = [];
      out.push(cur);
    }
    if (cur !== null) cur.push(l);
  }
  const keyed = new Map<string, string[]>();
  out.forEach((g, i) => {
    const cr = g.find((x) => x.startsWith("CR|"));
    const acc = cr === undefined ? `#${i}` : (cr.split("|")[1] as string);
    keyed.set(acc, [...(keyed.get(acc) ?? []), ...g]);
  });
  return keyed;
}

function stable(g: readonly string[]): string[] {
  return g
    .map((l) => {
      const f = l.split("|");
      if (f[0] === "CR") for (const i of ROLLING_CR) if (f.length > i) f[i] = "";
      return f.map(pyStrip).join("|");
    })
    .sort(compareCodePoints);
}

function num(v: string | undefined): number {
  const n = pyFloat(v || "0");
  return n === null ? 0 : n;
}

const crs = (g: readonly string[]) => g.filter((x) => x.startsWith("CR|")).map((x) => x.split("|"));
const ended = (c: readonly string[]) => c.length > 25 && !OPEN_STATUS.has(c[25] as string);

const TEXT: Readonly<Record<IncrementalReasonCode, string>> = {
  a_opened: "(a) opened since the last reference date",
  b_ended: "(b) relationship ended since the last reference date",
  c_changed: "(c) changed since the last reference date: ",
  d_overdue: "(d) overdue",
};

function reasons(
  cur: Map<string, string[]>,
  prev: Map<string, string[]>,
): { why: Map<string, { code: IncrementalReasonCode; text: string }>; missing: string[] } {
  const why = new Map<string, { code: IncrementalReasonCode; text: string }>();
  for (const [acc, g] of cur) {
    const c = crs(g);
    const overdue = c.some(
      (x) =>
        x.length > 21 &&
        (num(x[16]) > 0 ||
          ((x[14] as string).length === 4 && (x[14] as string)[0] === "1") ||
          x[14] === "0007" ||
          x[14] === "0008" ||
          x.slice(17, 22).some((v) => num(v) > 0)),
    );
    const closed = c.some(ended);
    const before = prev.get(acc);
    if (before === undefined) {
      why.set(acc, { code: "a_opened", text: TEXT.a_opened });
      continue;
    }
    const p = crs(before);
    const a = stable(g);
    const b = stable(before);
    if (closed && !p.some(ended)) why.set(acc, { code: "b_ended", text: TEXT.b_ended });
    else if (a.length !== b.length || a.some((x, i) => x !== b[i])) {
      const sa = new Set(a);
      const sb = new Set(b);
      const diff = [...sa].filter((x) => !sb.has(x)).concat([...sb].filter((x) => !sa.has(x)));
      const segs = [...new Set(diff.map((x) => x.split("|")[0] as string))].sort(compareCodePoints);
      const bal = c.length !== p.length || c.some((x, i) => x[10] !== p[i]?.[10]);
      why.set(acc, {
        code: "c_changed",
        text: `${TEXT.c_changed}${bal ? "balance; " : ""}segments ${segs.join(", ")}`,
      });
    } else if (overdue) why.set(acc, { code: "d_overdue", text: TEXT.d_overdue });
  }
  const missing = [...prev.keys()].filter(
    (a) => !cur.has(a) && !crs(prev.get(a) as string[]).some(ended),
  );
  return { why, missing };
}

/**
 * The incremental file for each CIC named, against the previous cycle's file (its bytes, as filed:
 * any member's), and every account's reason. The reasons are the same for every CIC.
 */
export function commercialIncremental(
  input: CommercialFileInput & {
    readonly members: CommercialMembers;
    readonly previous: Uint8Array;
  },
): CommercialIncremental {
  if (typeof input.cycle === "string" && input.cycle.toUpperCase() === "ME")
    throw new ReturnsKernelError(
      "not_allowed",
      "the month-end file is the full file (para 10(2)(ii)): use commercialFanOut",
      "cycle",
    );
  if (!(input.previous instanceof Uint8Array))
    throw new ReturnsKernelError("input_invalid", "must be the previous file's bytes", "previous");
  const members = membersOf(input.members);
  const prev = groups(readCommercialFile(input.previous));
  let accounts: IncrementalAccount[] = [];
  let missing: string[] = [];
  const files: Partial<Record<Cic, CommercialFile>> = {};
  for (const [cic, memberId] of members) {
    const lines = commercialLines(input, memberId);
    assertInForce(input.pack, input.referenceDate, cic);
    const cur = groups(lines);
    const r = reasons(cur, prev);
    const body = [...cur].filter(([acc]) => r.why.has(acc)).flatMap(([, g]) => g);
    const nb = body.filter((l) => l.startsWith("BS|")).length;
    const nc = body.filter((l) => l.startsWith("CR|")).length;
    files[cic] = fileOf(
      input,
      cic,
      memberId,
      [lines[0] as string, ...body, `TS|${nb}|${nc}|`],
      nb,
      nc,
    );
    accounts = [...cur.keys()].map((acc) => {
      const w = r.why.get(acc);
      return w
        ? { accountKey: acc, reported: true, reason: w.code, text: w.text }
        : { accountKey: acc, reported: false, text: "No change and not overdue" };
    });
    missing = r.missing;
  }
  return {
    files,
    accounts,
    missing,
    findings: missing.map(() => ({ code: "account_missing", severity: "error" as const })),
    reasonsFileName: `Commercial-${input.cycle}-${ddmmyyyy(input.referenceDate)} incremental reasons.csv`,
  };
}

const MISSING_TEXT =
  "In the previous file as an open account, absent from this workbook: report it with its closing status, do not drop it";

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * The reasons CSV, byte-identical to the oracle's: UTF-8 with a byte order mark, CRLF, one row per
 * account in file order, then one per missing account.
 */
export function incrementalReasonsCsv(result: CommercialIncremental): Uint8Array {
  const rows = [
    ["Account number", "Reported", "Reason (para 10(2)(iii))"],
    ...result.accounts.map((a) => [a.accountKey, a.reported ? "Yes" : "No", a.text]),
    ...result.missing.map((a) => [a, "MISSING", MISSING_TEXT]),
  ];
  return new TextEncoder().encode(
    `\ufeff${rows.map((r) => r.map(csvField).join(",")).join("\r\n")}\r\n`,
  );
}
