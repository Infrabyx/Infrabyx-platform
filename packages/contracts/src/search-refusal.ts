// Protected identifier patterns that search and saved filters refuse (IPB-07-17, `IPB-UX-003`;
// Finbyx PR-FBX-09, R1-D-32). One function for the browser, the server and the saved-view store,
// so an Aadhaar number, a VID, a card number or a PAN never reaches a search index, a log, history,
// analytics or a stored filter. The refusal carries the pattern class only, never the text.
// `verhoeffValid` lives with the shared no-Aadhaar rule (`./aadhaar.js`, PR-UDF-042) and is
// re-exported here unchanged for the callers that import it from this module.
import { verhoeffValid } from "./aadhaar.js";

export { verhoeffValid };

export const SEARCH_PATTERN_CLASSES = ["aadhaar_pattern", "pan_pattern", "card_pattern"] as const;
export type SearchPatternClass = (typeof SEARCH_PATTERN_CLASSES)[number];

export interface SearchRefusal {
  code: "IPB-UX-003";
  patternClass: SearchPatternClass;
  /**
   * "Search by name or reference instead" (IPB-07-17); a message key for products' catalogues. The
   * second one says that a person's PAN is inside the GSTIN they typed.
   */
  messageKey: "ui.search.refused" | "ui.search.refused_gstin";
}

/** True when the digit string passes the Luhn check (payment card numbers). */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** The zero of each script's digits used in India, and the Arabic ones; each runs zero to nine. */
const SCRIPT_ZEROS = [
  0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66,
];

/** Digits of those scripts as 0 to 9, so an identifier typed on such a keyboard is read as one. */
const asciiDigits = (q: string): string =>
  q.replace(/\p{Nd}/gu, (d) => {
    const cp = d.codePointAt(0)!;
    const zero = SCRIPT_ZEROS.find((z) => cp >= z && cp <= z + 9);
    return zero === undefined ? d : String(cp - zero);
  });

/** What people put between the groups of a number: a space, a full stop, a dash of any kind. */
const SEP = "[ ._\\-\\u00b7\\u2010-\\u2015\\u2212]{0,3}";
/** Numbers in the groups a card or an Aadhaar number is printed in, the longest first. */
const GROUPED = [
  [4, 4, 4, 4, 3],
  [4, 4, 4, 4],
  [4, 6, 5],
  [4, 6, 4],
  [4, 4, 4],
].map((g) => new RegExp(`(?<!\\d)${g.map((n) => `\\d{${n}}`).join(SEP)}(?!\\d)`, "g"));

/**
 * A court's case number (CNR): four letters for the court, then twelve digits that end in the year,
 * together or as `MHAU01-001234-2023` (PR-LD-31). Only this exact form is let through. Letters before
 * a number are otherwise no reason to let it pass, or "id234567890124" would.
 */
const CASE_NUMBER =
  /(?<![\p{L}\p{N}])(?!AADH|ADHA|ADHR|UIDA|UIDN)[A-Z]{4}\d{2}(-?)\d{6}\1(?:19[5-9]\d|20[0-4]\d)(?![\p{L}\p{N}])/giu;

/** Every digit run that could be an identifier, read with what separates its groups removed. */
function digitCandidates(q: string): string[] {
  const out = new Set<string>();
  for (const run of q.match(/\d[\d -]*\d/g) ?? []) out.add(run.replace(/[ -]/g, ""));
  // One inside a longer run ("2345 6789 0123 99"), or written with full stops ("4111.1111.1111.1111").
  for (const shape of GROUPED) for (const m of q.matchAll(shape)) out.add(m[0].replace(/\D/g, ""));
  return [...out];
}

/** A GSTIN: the state, a PAN, and three characters; its parts may stand apart. */
const GSTIN = /(?<![A-Z0-9])\d{2}[ -]?([A-Z]{5})\d{4}[A-Z][ -]?[A-Z0-9]Z[A-Z0-9](?![A-Z0-9])/gi;
/** The same with a person's PAN (fourth letter `P`), also when its end is not typed yet. */
const PERSON_GSTIN =
  /(?<![A-Z0-9])\d{2}[ -]?[A-Z]{3}P[A-Z]\d{4}[A-Z](?:[ -]?[A-Z0-9]{1,3})?(?![A-Z0-9])/i;

const refuse = (
  patternClass: SearchPatternClass,
  messageKey: SearchRefusal["messageKey"] = "ui.search.refused",
): SearchRefusal => ({ code: "IPB-UX-003", patternClass, messageKey });

/**
 * Why `text` may not be searched or stored as a filter, or null when it may. IPB-07-17 refuses
 * twelve digits that are Verhoeff-valid or match `\d{4}\s?\d{4}\s?\d{4}`; the pattern covers every
 * twelve-digit run, so every one is refused. A Verhoeff-valid sixteen-digit Aadhaar VID is refused
 * as an Aadhaar, a Luhn-valid run of 13 to 19 digits as a card, and `[A-Z]{5}\d{4}[A-Z]` as a PAN,
 * whatever the caller's role: IPB-07-17 has no exception.
 *
 * Two longer identifiers hold such a pattern and may be searched: a court's case number, and the GSTIN
 * of a company, a firm or another body. A GSTIN with a person's PAN inside is refused, with a message
 * of its own (owner, 25 Dec 2026, OWNER-QUESTIONS #356; PR-LD-31).
 */
export function searchRefusal(text: string): SearchRefusal | null {
  const q = asciiDigits(text.normalize("NFKC")).replace(CASE_NUMBER, " ; ");
  for (const digits of digitCandidates(q)) {
    if (digits.length === 12) return refuse("aadhaar_pattern");
    if (digits.length === 16 && verhoeffValid(digits)) return refuse("aadhaar_pattern");
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits))
      return refuse("card_pattern");
  }
  if (PERSON_GSTIN.test(q)) return refuse("pan_pattern", "ui.search.refused_gstin");
  // What is left of a GSTIN written in parts is not a PAN of its own.
  if (/(^|[^A-Z0-9])[A-Z]{5}\d{4}[A-Z]($|[^A-Z0-9])/i.test(q.replace(GSTIN, " ; ")))
    return refuse("pan_pattern");
  return null;
}
