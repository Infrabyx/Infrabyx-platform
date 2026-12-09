// The commercial file's named-fields level (plan §3.2): a segment's fields given by their names in
// the pack, formatted as the oracle's `cic_tools.norm` formats them (dates as DDMMYYYY, numbers as
// whole rupees rounded half up, owner R1-D-401 (2), codes with leading zeros kept, text without
// `|`, `~`, `^` or control characters) and checked for blanks, dates, numbers and lengths. The
// result is a segment row for `commercialFile`. The level Finbyx's adapter fills from the loan book.
import { Decimal } from "decimal.js";
import { amount, d8, pyStr } from "../cleaning.js";
import { ReturnsKernelError } from "../errors.js";
import type { Finding } from "../findings.js";
import type { CommercialFormatPack } from "../packs.js";
import { PY_WS, pyStrip } from "../python.js";
import type { CellValue } from "./cells.js";
import type { CommercialDataSegment, CommercialRecord } from "./write.js";

const DATA = new Set<string>(["BS", "AS", "RS", "CR", "GS", "SS", "CD"]);
// eslint-disable-next-line no-control-regex -- the oracle replaces the control characters
const CONTROL = /[|~^\x00-\x1f]/g;
const WS_RUN = new RegExp(`${PY_WS}+`, "gu");

/**
 * One segment row's values in the pack's field order (field 1, the segment identifier, first), as
 * the oracle's `norm`: the formatted fields from field 2 on, and the findings. Fewer values than
 * fields are padded with blanks.
 */
export function normCommercialFields(
  pack: CommercialFormatPack,
  segment: CommercialDataSegment,
  values: readonly (CellValue | undefined)[],
): { fields: string[]; findings: Finding[] } {
  const spec = pack.segments[segment].fields;
  const out: string[] = [];
  const findings: Finding[] = [];
  spec.forEach((f, i) => {
    const raw = values[i];
    const add = (code: string, error: boolean) =>
      findings.push({ code, severity: error ? "error" : "warning", segment, field: f.no });
    if (f.no === 1) {
      out.push(segment);
      return;
    }
    let s: string;
    if (raw === null || raw === undefined || raw === "") s = "";
    else if (f.type === "date") {
      s = d8(raw);
      if (!s) add("date_invalid", f.required);
    } else if (f.type === "numeric") {
      s = typeof raw === "string" && /^0\d+$/.test(pyStrip(raw)) ? pyStrip(raw) : amount(raw, true);
      if (s === "") add("number_invalid", f.required);
    } else {
      const text = Decimal.isDecimal(raw) && raw.isInteger() ? raw.toFixed(0) : pyStr(raw);
      s = pyStrip(text.replace(CONTROL, " ").replace(WS_RUN, " "));
    }
    if (s === "" && f.required) add("required_blank", true);
    if (f.max && [...s].length > f.max) add("too_long", f.required);
    out.push(s);
  });
  return { fields: out.slice(1), findings };
}

const NAMES = new WeakMap<object, Map<string, number>>();

function namesOf(pack: CommercialFormatPack, segment: CommercialDataSegment): Map<string, number> {
  const fields = pack.segments[segment].fields;
  let m = NAMES.get(fields);
  if (!m) {
    m = new Map();
    const seen = new Map<string, number>();
    for (const f of fields) seen.set(f.name, (seen.get(f.name) ?? 0) + 1);
    for (const f of fields) if (f.no > 1 && seen.get(f.name) === 1) m.set(f.name, f.no);
    NAMES.set(fields, m);
  }
  return m;
}

/** The names a segment's fields may be given by in a pack: every field but the identifier and fillers. */
export function commercialFieldNames(
  pack: CommercialFormatPack,
  segment: CommercialDataSegment,
): string[] {
  if (!DATA.has(segment))
    throw new ReturnsKernelError("input_invalid", "unknown segment", "segment");
  return [...namesOf(pack, segment).keys()];
}

/**
 * A commercial segment row from fields named as the pack names them (`"Sanctioned Amount/ Notional
 * Amount of Contract"`, `"Account Status Date"`, …). A name the pack does not have is refused, so a
 * field renamed in a later pack fails loudly instead of being left out. Returns the row for
 * `commercialFile` and the findings (an `error` where the oracle's `norm` says `REJECT`).
 */
export function commercialRecordFromFields(input: {
  readonly pack: CommercialFormatPack;
  readonly accountKey: string;
  readonly segment: CommercialDataSegment;
  readonly fields: Readonly<Record<string, CellValue>>;
}): { record: CommercialRecord; findings: Finding[] } {
  const { pack, segment } = input;
  if (pack?.kind !== "commercial")
    throw new ReturnsKernelError("input_invalid", "must be a commercial format pack", "pack");
  if (!DATA.has(segment))
    throw new ReturnsKernelError("input_invalid", "unknown segment", "segment");
  if (typeof input.fields !== "object" || input.fields === null)
    throw new ReturnsKernelError("input_invalid", "must be an object", "fields");
  const names = namesOf(pack, segment);
  const values: (CellValue | undefined)[] = [segment];
  for (const [name, v] of Object.entries(input.fields)) {
    const no = names.get(name);
    if (no === undefined)
      throw new ReturnsKernelError(
        "input_invalid",
        `${segment} has no field of this name in ${pack.id}`,
        `fields.${name}`,
      );
    if (typeof v === "number")
      throw new ReturnsKernelError(
        "input_invalid",
        "a JavaScript number is refused; pass a Decimal or a string",
        `fields.${name}`,
      );
    values[no - 1] = v;
  }
  const { fields, findings } = normCommercialFields(pack, segment, values);
  return { record: { accountKey: input.accountKey, segment, fields }, findings };
}
