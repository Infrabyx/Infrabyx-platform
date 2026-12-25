// The check of plain text and CSV files (PR-EQ-055, R1-D-638). The bytes are kept as they are;
// what makes them another kind of file, or unreadable as text, is refused.
import { UPLOAD_TEXT_MAX_BYTES, type UploadRefusalReason } from "@infrabyx/contracts/ports";

export type TextCheck =
  { ok: true; findings: string[] } | { ok: false; reason: UploadRefusalReason; findings: string[] };

/** The text of the bytes with what it was written in; null when it is no text. */
function decode(b: Uint8Array): { text: string; findings: string[] } | null {
  const as = (label: string, b2 = b) => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(b2);
    } catch {
      return null;
    }
  };
  let text: string | null;
  let findings: string[] = [];
  if (b[0] === 0xff && b[1] === 0xfe) [text, findings] = [as("utf-16le"), ["utf_16"]];
  else if (b[0] === 0xfe && b[1] === 0xff) [text, findings] = [as("utf-16be"), ["utf_16"]];
  else {
    text = as("utf-8");
    if (text === null) [text, findings] = [as("windows-1252"), ["windows_1252"]];
  }
  // The mark that old programs put at the end of a text.
  if (text?.endsWith("\x1a")) text = text.slice(0, -1);
  // A tab, line ends and a form feed are text; every other control character is not.
  // eslint-disable-next-line no-control-regex
  if (text === null || /[\0-\x08\x0b\x0e-\x1f\x7f-\x84\x86-\x9f]/.test(text)) return null;
  return { text, findings };
}

/** What a browser takes for a web page by its first characters (WHATWG MIME sniffing §7.1), and scripts. */
const STARTS_AS_MARKUP =
  /^[\s\uFEFF]*<(?:!doctype html|html|head|script|iframe|h1|div|font|table|a|style|title|b|body|br|p|svg|!--|\?xml|\?php)(?:[\s/>]|$)|^[\s\uFEFF]*(?:<!--|<\?)/i;

/**
 * Text that a program opens as another kind of document: a PDF (its readers look for the start in the
 * first 1,024 bytes), RTF, PostScript, and a SYLK table, which can hold commands. Many a CSV begins with
 * `ID;` as the name of its first column, so a SYLK table is known by a cell or a name in it as well.
 */
const OTHER_DOCUMENT =
  /^[\s\S]{0,1024}%PDF-|^[\s\uFEFF]*(?:\{\\rtf|%!PS)|^\uFEFF?ID;[\s\S]*?[\r\n](?:[CF];(?:[^\r\n]*;)?(?:[XY]\d|K["\d-]|E[A-Z]+\()|NN;N)/;

/** A cell that a spreadsheet would run as a formula when the file is opened in one. */
const FORMULA = /(?:^|[,;\t\r\n])[ "']*(?:[=@]|[+-](?![\d.,\s]*(?:["']|[,;\t\r\n]|$)))/;

export function checkText(b: Uint8Array, csv: boolean): TextCheck {
  if (b.length > UPLOAD_TEXT_MAX_BYTES) return { ok: false, reason: "too_large", findings: [] };
  const d = decode(b);
  if (!d) return { ok: false, reason: "text_unreadable", findings: [] };
  if (STARTS_AS_MARKUP.test(d.text)) return { ok: false, reason: "polyglot", findings: ["markup"] };
  if (OTHER_DOCUMENT.test(d.text))
    return { ok: false, reason: "polyglot", findings: ["other_document"] };
  const findings = [...d.findings];
  if (csv && FORMULA.test(d.text)) findings.push("formula_cells");
  return { ok: true, findings };
}
