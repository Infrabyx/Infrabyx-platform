// The commercial code lists (PR-FBX-101, R1-D-522): whether a value is in a list, and a file's coded
// fields checked against the lists of its pack. Separate from `checkCommercialLines`, which keeps the
// oracle's checks and findings exactly; the CICs reject a record whose coded field holds a value outside
// the catalogue, so a product runs both before it files.
import type { Finding } from "../findings.js";
import type { CommercialCodeList, CommercialFormatPack, CommercialSegmentId } from "../packs.js";
import { pyStrip } from "../python.js";

/** Whether `value` is a code of `list`: one of its values, a code it also accepts, or in one of its ranges. */
export function isCommercialCode(list: CommercialCodeList, value: string): boolean {
  if (Object.hasOwn(list.values, value) || Object.hasOwn(list.alsoAccepted ?? {}, value))
    return true;
  return (list.ranges ?? []).some(
    (r) =>
      value.length === r.from.length &&
      value.length === r.to.length &&
      r.from <= value &&
      value <= r.to,
  );
}

export interface CheckCommercialCodesOptions {
  readonly pack: CommercialFormatPack;
}

/**
 * Checks each coded field of a commercial file's lines against the pack's code lists: a field that is not
 * blank and holds no code of its list is an error, `code_unknown`, with its line, segment and field (never the
 * value). A blank field is left to the CIC's own rule for it. A pack with no code lists gives one warning,
 * `code_lists_not_held`, and no other finding.
 */
export function checkCommercialCodes(
  lines: readonly string[],
  options: CheckCommercialCodesOptions,
): Finding[] {
  const lists = Object.values(options.pack.codes ?? {});
  if (lists.length === 0) return [{ code: "code_lists_not_held", severity: "warning" }];
  const bySegment = new Map<string, { no: number; list: CommercialCodeList }[]>();
  for (const list of lists)
    for (const ref of list.fields) {
      const [seg, no] = ref.split(".") as [CommercialSegmentId, string];
      const refs = bySegment.get(seg) ?? [];
      refs.push({ no: Number(no), list });
      bySegment.set(seg, refs);
    }
  for (const refs of bySegment.values()) refs.sort((a, b) => a.no - b.no);
  const findings: Finding[] = [];
  lines.forEach((raw, i) => {
    const s = pyStrip(raw).split("|");
    const seg = s[0] ?? "";
    for (const { no, list } of bySegment.get(seg) ?? []) {
      const v = pyStrip(s[no - 1] ?? "");
      if (v !== "" && !isCommercialCode(list, v))
        findings.push({
          code: "code_unknown",
          severity: "error",
          line: i + 1,
          segment: seg,
          field: no,
        });
    }
  });
  return findings;
}
