// The commercial file checker, as the oracle's `check_lines` (plan §3.3): HD first and TS last, the
// TS counts, the field count of each segment (from the pack), DDMMYYYY dates and the creation date
// not before the reporting date, PAN and PIN patterns, non-ASCII characters (a warning), a blank
// name or account number, and each borrower with an AS and a CR segment.
import type { Finding } from "../findings.js";
import type { CommercialFormatPack, CommercialSegmentId } from "../packs.js";
import { pyStrip, pyStrptimeDMY } from "../python.js";

const DATA_SEGMENTS = new Set(["BS", "AS", "RS", "CR", "GS", "SS", "CD"]);
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PIN = /^[0-9]{6}$/;
/** The CR dates the oracle checks: sanction (field 4), asset classification (16), account status (27). */
const CR_DATES = [4, 16, 27] as const;

/**
 * A file's lines, as the oracle's `read_file` reads them: UTF-8 with an optional byte order mark,
 * undecodable bytes replaced, CRLF, LF or CR line ends, blank lines dropped.
 */
export function readCommercialFile(bytes: Uint8Array): string[] {
  const text = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(bytes);
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => pyStrip(l) !== "");
}

/** The number of fields a segment carries in the pack; HD and TS are written without their filler. */
function expectedFields(pack: CommercialFormatPack, seg: CommercialSegmentId): number {
  const n = pack.segments[seg].fields.length;
  return seg === "HD" || seg === "TS" ? n - 1 : n;
}

export interface CheckCommercialOptions {
  readonly pack: CommercialFormatPack;
  /** The member ID the header must carry, where the file is for one CIC. */
  readonly memberId?: string;
}

/**
 * Checks a commercial file's lines. Errors come first, then warnings, each in line order, as the
 * oracle reports them. Findings never carry a value.
 */
export function checkCommercialLines(
  lines: readonly string[],
  options: CheckCommercialOptions,
): Finding[] {
  const { pack, memberId } = options;
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const err = (f: Omit<Finding, "severity">) => errors.push({ ...f, severity: "error" });
  if (lines.length === 0) return [{ code: "file_empty", severity: "error" }];
  const segs = lines.map((l) => l.split("|"));
  const first = segs[0] as string[];
  const last = segs[segs.length - 1] as string[];
  if (first[0] !== "HD") err({ code: "hd_not_first", line: 1 });
  else {
    if (memberId !== undefined && first[1] !== memberId)
      err({ code: "hd_member_mismatch", line: 1, segment: "HD", field: 2 });
    const created = first.length > 3 ? pyStrptimeDMY(first[3] as string) : null;
    const reporting = first.length > 4 ? pyStrptimeDMY(first[4] as string) : null;
    if (first.length > 3 && created === null)
      err({ code: "date_invalid", line: 1, segment: "HD", field: 4 });
    if (first.length > 4 && reporting === null)
      err({ code: "date_invalid", line: 1, segment: "HD", field: 5 });
    if (created !== null && reporting !== null && created < reporting)
      err({ code: "hd_created_before_reporting", line: 1, segment: "HD", field: 4 });
  }
  if (last[0] !== "TS") err({ code: "ts_not_last", line: lines.length });
  const nb = segs.filter((s) => s[0] === "BS").length;
  const nc = segs.filter((s) => s[0] === "CR").length;
  if (last[0] === "TS" && (last[1] !== String(nb) || last[2] !== String(nc)))
    err({ code: "ts_counts", line: lines.length, segment: "TS" });

  let cur: number | null = null;
  let have = new Set<string>();
  const close = () => {
    if (cur === null) return;
    for (const need of ["AS", "CR"])
      if (!have.has(need)) err({ code: "borrower_segment_missing", line: cur, segment: need });
  };
  lines.forEach((raw, i) => {
    const n = i + 1;
    const s = segs[i] as string[];
    const seg = s[0] as string;
    if (!Object.hasOwn(pack.segments, seg)) {
      err({ code: "segment_unknown", line: n });
      return;
    }
    const terminated = raw.endsWith("|");
    if (!terminated) err({ code: "line_unterminated", line: n, segment: seg });
    const nf = terminated ? s.length - 1 : s.length;
    if (nf !== expectedFields(pack, seg as CommercialSegmentId))
      err({ code: "field_count", line: n, segment: seg });
    if (Array.from(raw).some((ch) => (ch.codePointAt(0) as number) > 126))
      warnings.push({ code: "non_ascii", severity: "warning", line: n, segment: seg });
    if (seg === "BS") {
      close();
      cur = n;
      have = new Set();
      if (s.length > 7 && s[7] && !PAN.test(s[7]))
        err({ code: "pan_invalid", line: n, segment: "BS", field: 8 });
      if (s.length > 3 && !s[3]) err({ code: "name_blank", line: n, segment: "BS", field: 4 });
    } else if (DATA_SEGMENTS.has(seg)) have.add(seg);
    if (seg === "AS" && s.length > 9 && s[9] && !PIN.test(s[9]))
      err({ code: "pin_invalid", line: n, segment: "AS", field: 10 });
    if (seg === "CR") {
      for (const no of CR_DATES) {
        const v = s[no - 1];
        if (s.length > no - 1 && v && pyStrptimeDMY(v) === null)
          err({ code: "date_invalid", line: n, segment: "CR", field: no });
      }
      if (s.length > 1 && !s[1]) err({ code: "account_blank", line: n, segment: "CR", field: 2 });
    }
  });
  close();
  return [...errors, ...warnings];
}

/** Checks a commercial file's bytes (`readCommercialFile`, then `checkCommercialLines`). */
export function checkCommercialFile(bytes: Uint8Array, options: CheckCommercialOptions): Finding[] {
  return checkCommercialLines(readCommercialFile(bytes), options);
}
