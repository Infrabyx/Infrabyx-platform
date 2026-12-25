// The Office check of the upload pipeline (IPB-02-44: Office files scanned for macros and refused
// unless the route allows them; PR-FBX-56, R1-D-292). An OOXML file is a zip: its central
// directory names every part, and `[Content_Types].xml` and the `.rels` files say what each part
// is, so a VBA project renamed away from `vbaProject.bin` is still found. Legacy OLE documents
// (`.doc`, `.xls`, `.ppt`) cannot be checked part by part and count as macro-bearing. Fail closed:
// a damaged zip, an encrypted entry or an entry that inflates past the limits is refused.
import { UPLOAD_MAX_INFLATED_BYTES } from "@infrabyx/contracts/ports";
import { entries, read } from "./zip.js";

export type OfficeCheck =
  { ok: true; macros: string[] } | { ok: false; reason: "office_unreadable" | "inflation_limit" };

const MACRO_PART =
  /(^|\/)(vbaProject\.bin|vbaData\.xml|vbaProjectSignature\.bin)$|(^|\/)(activeX|embeddings)\/|(^|\/)oleObject[^/]*\.bin$/i;
const MACRO_TYPE =
  /ms-office\.vbaProject|ms-office\.activeX|macroEnabled|vbaData|ms-excel\.(sheet\.binary\.)?macro|ms-excel\.intlmacrosheet|\.xlm\b/i;
const MACRO_REL =
  /\/relationships\/(vbaProject|activeXControl|activeXControlBinary|wordVbaData|xlMacrosheet|xlIntlMacrosheet|oleObject|package|attachedTemplate|frame|subDocument)\b/i;

/** XML character and entity references decoded, so an escaped type cannot hide (`vba&#80;roject`). */
function decodeXml(t: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return t
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) =>
      String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)),
    )
    .replace(/&#([0-9]+);?/g, (_m, d: string) =>
      String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)),
    )
    .replace(/&(amp|lt|gt|quot|apos);/g, (_m, e: string) => named[e]!);
}

/**
 * Checks one OOXML package: every part name, `[Content_Types].xml` and every `.rels` file. `macros`
 * lists what was found (labels, never content): a VBA project, ActiveX controls, Excel 4 macro
 * sheets or a macro-enabled main part.
 */
export function checkOoxml(bytes: Uint8Array): OfficeCheck {
  const list = entries(bytes);
  if (!list || !list.some((e) => e.name.toLowerCase() === "[content_types].xml"))
    return { ok: false, reason: "office_unreadable" };
  const total = list.reduce((n, e) => n + e.size, 0);
  if (total > UPLOAD_MAX_INFLATED_BYTES) return { ok: false, reason: "inflation_limit" };
  const macros = new Set<string>();
  const budget = { left: UPLOAD_MAX_INFLATED_BYTES };
  for (const e of list) {
    if (MACRO_PART.test(e.name)) {
      const n = e.name.toLowerCase();
      macros.add(
        n.includes("activex")
          ? "activex"
          : /embeddings\/|oleobject/.test(n)
            ? "embedded_object"
            : "vba_project",
      );
    }
    // Every entry is inflated once within the limits, so a zip bomb anywhere in the file is found.
    const body = read(bytes, e, budget);
    if (body === "limit") return { ok: false, reason: "inflation_limit" };
    if (body === "unreadable") return { ok: false, reason: "office_unreadable" };
    const lower = e.name.toLowerCase();
    if (lower === "[content_types].xml" || lower.endsWith(".rels")) {
      // Only UTF-8 is read; a UTF-16 (or other) part could carry a type this check cannot see.
      if (body.includes(0)) return { ok: false, reason: "office_unreadable" };
      let raw: string;
      try {
        raw = new TextDecoder("utf-8", { fatal: true }).decode(body);
      } catch {
        return { ok: false, reason: "office_unreadable" };
      }
      if (/<!ENTITY|<!DOCTYPE/i.test(raw)) return { ok: false, reason: "office_unreadable" };
      const text = decodeXml(raw);
      if (MACRO_TYPE.test(text)) macros.add("macro_content_type");
      if (MACRO_REL.test(text)) macros.add("macro_relationship");
    }
  }
  return { ok: true, macros: [...macros].sort() };
}
