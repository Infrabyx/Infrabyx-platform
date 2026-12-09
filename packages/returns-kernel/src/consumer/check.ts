// The consumer (TUDF) file read back and checked, as the oracle's `parse_consumer` and its `check`
// command (plan §3.3): the header, then each record between `ES02**` markers, its segments and
// tags, then the validation of every record against the header's date reported.
import type { Finding } from "../findings.js";
import type { ConsumerFormatPack } from "../packs.js";
import { pyStrip } from "../python.js";
import { validateConsumerRecord, type ConsumerFieldsRead } from "./validate.js";

export interface ConsumerFileHeader {
  readonly tag: string;
  readonly version: string;
  readonly memberId: string;
  readonly shortName: string;
  readonly cycle: string;
  /** DDMMYYYY, as the header carries it. */
  readonly dateReported: string;
}

/** A record read back: the fields by the pack's keys, the identifiers, telephones and e-mail. */
export interface ConsumerRecordRead extends ConsumerFieldsRead {
  readonly ids: readonly (readonly [string, string])[];
  readonly phones: readonly (readonly [string, string])[];
  readonly date_reported: string;
}

export interface ConsumerFileRead {
  readonly header: ConsumerFileHeader | null;
  readonly records: readonly ConsumerRecordRead[];
  /** Defects that stop a record, or the file, being read: never a value. */
  readonly findings: readonly Finding[];
}

const SEGMENTS = new Set(["PN", "ID", "PT", "EC", "PA", "TL", "TH"]);

/** Reads a consumer file's text (CR and LF ignored). A file that is not a consumer file has no records. */
export function readConsumerText(pack: ConsumerFormatPack, raw: string): ConsumerFileRead {
  const text = raw.replace(/\r/g, "").replace(/\n/g, "");
  if (!["TUDF", "CONS"].includes(text.slice(0, 4)) || !text.endsWith("TRLR"))
    return {
      header: null,
      records: [],
      findings: [{ code: "file_not_consumer", severity: "error" }],
    };
  const cps = [...text];
  const at = (a: number, b: number) => cps.slice(a, b).join("");
  const header: ConsumerFileHeader = {
    tag: at(0, 4),
    version: at(4, 6),
    memberId: pyStrip(at(6, 36)),
    shortName: pyStrip(at(36, 52)),
    cycle: pyStrip(at(52, 54)),
    dateReported: at(54, 62),
  };
  const keys: Record<string, Record<string, string>> = {};
  for (const [s, fields] of Object.entries(pack.segments))
    keys[s] = Object.fromEntries(fields.map((f) => [f.tag, f.key]));
  const body = cps.slice(146, cps.length - 4).join("");
  const records: ConsumerRecordRead[] = [];
  const findings: Finding[] = [];
  body
    .split("ES02**")
    .filter((c) => c)
    .forEach((chunk, i) => {
      const c = [...chunk];
      const r: Record<string, unknown> = { date_reported: header.dateReported };
      const ids: Record<string, string>[] = [];
      const phones: Record<string, string>[] = [];
      let pos = 0;
      let seg: string | null = null;
      let cur: Record<string, string> = {};
      while (pos < c.length) {
        const tag = c.slice(pos, pos + 2).join("");
        const len = c.slice(pos + 2, pos + 4).join("");
        if (!/^\d\d$/.test(len)) {
          findings.push({
            code: "tlv_malformed",
            severity: "error",
            record: i + 1,
            ...(seg ? { segment: seg } : {}),
          });
          break;
        }
        const val = c.slice(pos + 4, pos + 4 + Number(len)).join("");
        pos += 4 + Number(len);
        if (SEGMENTS.has(tag) && /^[A-Z]\d{2,3}$/.test(val)) {
          seg = tag;
          cur = {};
          if (seg === "ID") ids.push(cur);
          else if (seg === "PT") phones.push(cur);
          continue;
        }
        if (seg === "ID" || seg === "PT") cur[tag] = val;
        else if (seg === "EC") r.email = val;
        else {
          const k = seg === null ? undefined : keys[seg];
          if (k && Object.hasOwn(k, tag)) r[k[tag] as string] = val;
        }
      }
      r.ids = ids.map((x) => [x["01"] ?? "", x["02"] ?? ""]);
      r.phones = phones.map((x) => [x["01"] ?? "", x["03"] ?? ""]);
      records.push(r as ConsumerRecordRead);
    });
  return { header, records, findings };
}

/** Bytes as the oracle reads them: ASCII, each other byte the replacement character. */
function decodeAscii(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : "\ufffd";
  return s;
}

/** Reads a consumer file's bytes back into its header and records (the oracle's `parse_consumer`). */
export function readConsumerFile(bytes: Uint8Array, pack: ConsumerFormatPack): ConsumerFileRead {
  return readConsumerText(pack, decodeAscii(bytes));
}

/**
 * Checks a consumer file as the oracle's `check`: each record read back and validated against the
 * header's date reported. Findings name the record's position in the file, never a value.
 */
export function checkConsumerFile(
  bytes: Uint8Array,
  options: { readonly pack: ConsumerFormatPack },
): Finding[] {
  const read = readConsumerFile(bytes, options.pack);
  const out: Finding[] = [...read.findings];
  read.records.forEach((r, i) =>
    out.push(...validateConsumerRecord(options.pack, r, i + 1, r.date_reported)),
  );
  return out;
}
