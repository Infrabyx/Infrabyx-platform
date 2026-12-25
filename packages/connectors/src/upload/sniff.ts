// Type sniffing for the upload pipeline (IPB-02-44: magic bytes must agree with the declared type;
// PR-FBX-56, R1-D-292). The sniffed type is decided from the bytes alone; a file that also reads
// as markup (a PNG/HTML polyglot, a script after a JPEG's end) is refused before anything else.
import type { UploadKind } from "@infrabyx/contracts/ports";
import { brands } from "./boxes.js";
import { id3End, MP4_BRANDS, mpegFrame } from "./recording.js";

export type SniffedType =
  | "png"
  | "jpeg"
  | "webp"
  | "avif"
  | "tiff"
  | "heic"
  | "gif"
  | "svg"
  | "pdf"
  | "zip"
  | "ole"
  | "mp3"
  | "wav"
  | "mp4"
  | "unknown";

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

/** The type the bytes are, from their first bytes (and, for SVG, the root element). */
export function sniffType(b: Uint8Array): SniffedType {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === "PNG" && b[4] === 0x0d) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE") return "wav";
  if (b.length >= 12 && ascii(b, 4, 8) === "ftyp") {
    const [main = "", ...others] = brands(b);
    if (/^avi[fs]/.test(ascii(b, 8, 12))) return "avif";
    if (/^(hei[cxms]|hev[cxms])$/.test(main)) return "heic";
    if (/^m[is]f1$/.test(main) && others.some((x) => /^hei[cxms]$/.test(x))) return "heic";
    if (MP4_BRANDS.test(main)) return "mp4";
    return "unknown";
  }
  if (b.length >= 8 && /^(II\*\0|MM\0\*)$/.test(ascii(b, 0, 4))) return "tiff";
  if (b.length >= 6 && /^GIF8[79]a$/.test(ascii(b, 0, 6))) return "gif";
  if (b.length >= 5 && ascii(b, 0, 5) === "%PDF-") return "pdf";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)
    return "zip";
  if (b.length >= 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((x, i) => b[i] === x))
    return "ole";
  const tag = id3End(b);
  // (FF FE begins a text in UTF-16.)
  if (tag > 0 || (b[1] !== 0xfe && mpegFrame(b, 0) > 0)) return "mp3";
  if (isSvgText(b)) return "svg";
  return "unknown";
}

/** SVG: UTF-8 text whose first element, after an XML declaration and comments, is `<svg`. */
function isSvgText(b: Uint8Array): boolean {
  let text: string;
  try {
    // Not fatal: the 64 KB cut may split a multi-byte character; the root element decides.
    text = new TextDecoder("utf-8").decode(b.subarray(0, 64 * 1024));
  } catch {
    return false;
  }
  const head = text
    .replace(/^\uFEFF/, "")
    .replace(/^\s*<\?xml[^>]*\?>/, "")
    .replace(/^(\s*(<!--[\s\S]*?-->|<!DOCTYPE svg[^>]*>))*/i, "")
    .trimStart();
  return /^<svg[\s>]/i.test(head);
}

/** The sniffed types each kind may be. */
export const KIND_SNIFFS: Readonly<Record<UploadKind, readonly SniffedType[]>> = {
  raster: ["png", "jpeg", "webp", "avif", "tiff", "heic"],
  svg: ["svg"],
  pdf: ["pdf"],
  office: ["zip", "ole"],
  text: ["unknown"],
  mail: ["unknown"],
  recording: ["mp3", "wav", "mp4"],
  archive: ["zip"],
};

/** The declared raster types' sniffed formats. */
export const RASTER_SNIFF: Readonly<Record<string, SniffedType>> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/tiff": "tiff",
  "image/heic": "heic",
  "image/heif": "heic",
};

/** The declared recordings' sniffed formats. */
export const RECORDING_SNIFF: Readonly<Record<string, SniffedType>> = {
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "mp4",
  "video/mp4": "mp4",
};

/**
 * Markup a browser or interpreter would run, anywhere in a binary file: the second reading of a
 * polyglot (IPB-02-AT-16's PNG with embedded HTML). A tag counts only where a parser would see one:
 * its name ends. Without that, one clean photo of 5 MB in a hundred was refused, because its
 * compressed pixels hold `<svg` by chance (R1-D-638).
 */
const TAG = /<(?:html|script|body|iframe|object|embed|svg|\?php)|<!doctype|javascript:/g;
const ENDS = new Set(["\t", "\n", "\f", "\r", " ", "/", ">", undefined]);
/** What an SVG needs to do anything: a handler, a link, or an animation that sets one. */
const SVG_ACTS = /on[a-z]{3,32}\s*=|href|attributename|xmlns/;

/** Whether the bytes carry markup a second parser would run (labels of what was found). */
export function polyglotMarkers(b: Uint8Array): string[] {
  // Latin-1 keeps one character per byte, so case folding is exact; chunked with an overlap, so a
  // very large file never exceeds the engine's string limit and no marker is split unseen.
  const found = new Set<string>();
  const d = new TextDecoder("latin1");
  const step = 16 * 1024 * 1024;
  let svg = false;
  for (let i = 0; i < b.length; i += step) {
    const text = d.decode(b.subarray(i, Math.min(b.length, i + step + 32))).toLowerCase();
    let from = svg ? 0 : -1;
    for (const m of text.matchAll(TAG)) {
      const next = text[m.index + m[0].length];
      if (m[0] === "<!doctype" || m[0] === "javascript:") found.add(m[0]);
      // Cut off by the end of this piece: the next one holds it whole.
      else if (next === undefined && i + step + 32 < b.length) continue;
      else if (!ENDS.has(next)) continue;
      else if (m[0] !== "<svg") found.add(m[0]);
      else if (from < 0) from = m.index;
    }
    if (from >= 0) {
      svg = true;
      if (SVG_ACTS.test(text.slice(from))) found.add("<svg");
    }
  }
  return [...found].sort();
}

/** Bytes after a raster's own end (PNG `IEND`, JPEG `EOI`): data no image decoder reads. */
export function trailingBytes(b: Uint8Array, kind: SniffedType): number {
  if (kind === "png") {
    // Walk the chunks: length, type, data, CRC.
    let i = 8;
    while (i + 12 <= b.length) {
      const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
      const type = ascii(b, i + 4, i + 8);
      i += 12 + len;
      if (type === "IEND") return Math.max(0, b.length - i);
    }
    return 0;
  }
  if (kind === "jpeg") {
    for (let i = b.length - 2; i >= 2; i--)
      if (b[i] === 0xff && b[i + 1] === 0xd9) return b.length - (i + 2);
  }
  return 0;
}
