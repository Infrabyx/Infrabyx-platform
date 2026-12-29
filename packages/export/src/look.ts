// How a paper looks, the same words for `toPdf`, `toDocx` and `blocksToHtml` (Udofin PR-UDF-156, LawDocs
// PR-LD-43; R1-D-665): a face with or without serifs, the size of its text, the space between its
// lines, one colour and a logo. A look never changes what a paper says, and what cannot be read is
// refused: a colour too pale for text, a logo without words for those who do not see it.
import { inflateSync } from "node:zlib";
import { OfficeExportError } from "./ooxml.js";

export interface PaperLogo {
  /** A PNG of 8 bits, not interlaced, or a JPEG that is grey or red, green and blue; at most 1 MiB. */
  bytes: Uint8Array;
  /** What it says to somebody who does not see it. */
  alt: string;
  /** In points: 12 to 96 (default 36). A logo wider than the text is made smaller. */
  height?: number;
  /**
   * `first` (default): at the top of the first page. `every`: in the head of each page (PR-LDC-90),
   * 12 to 30 points high (default 24), and on a cover page above its title.
   */
  on?: "first" | "every";
}
export const PAPER_FACES = ["sans", "serif", "plex"] as const;
export type PaperFace = (typeof PAPER_FACES)[number];
export interface PaperLook {
  /**
   * `serif` for an agreement or a deed; `plex` for the drawing of IBM Plex Sans (R1-D-698); `sans` is
   * the default.
   */
  face?: PaperFace;
  /** The size of the running text in points: 8 to 14 (default 10.5); headings and tables follow it. */
  textSize?: number;
  /** The space from line to line, in parts of the text's size: 1.1 to 2 (default 1.35). */
  lineSpacing?: number;
  /** `#RRGGBB` for the headings and the line under the logo; dark enough to be read on white. */
  colour?: string;
  /** The fill of a table's header row (PR-LDC-90): `#RRGGBB`, light enough for black text. */
  headerFill?: string;
  /** At the top of the first page, or in the head of every page. */
  logo?: PaperLogo;
}

const bad = (why: string) => new OfficeExportError("look_invalid", why);
export const PAPER_TEXT_SIZE = 10.5;
export const PAPER_LINE_SPACING = 1.35;

export interface ResolvedLook {
  face: PaperFace;
  /** Undefined where the caller chose nothing, so that a paper without a look stays as it was. */
  textSize?: number;
  lineSpacing?: number;
  /** Six hexadecimal digits. */
  colour?: string;
  /** Six hexadecimal digits. */
  headerFill?: string;
  logo?: PaperPicture & { alt: string; points: number; every: boolean };
}

/** The look, checked. */
export function resolveLook(look: PaperLook = {}): ResolvedLook {
  const { face = "sans", textSize, lineSpacing, colour, headerFill, logo } = look;
  if (!PAPER_FACES.includes(face)) throw bad(`the face is one of ${PAPER_FACES.join(", ")}`);
  const within = (v: number | undefined, lo: number, hi: number, what: string) => {
    if (v !== undefined && !(v >= lo && v <= hi)) throw bad(`${what} is ${lo} to ${hi}`);
  };
  within(textSize, 8, 14, "the size of the text in points");
  within(lineSpacing, 1.1, 2, "the space between lines");
  const every = logo?.on === "every";
  if (logo && !["first", "every", undefined].includes(logo.on))
    throw bad('a logo is on the "first" page or on "every" page');
  within(logo?.height, 12, every ? 30 : 96, "the height of the logo in points");
  if (headerFill !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(headerFill)) throw bad("a colour is #RRGGBB");
    if (21 / contrastOnWhite(headerFill) < 7)
      throw bad("the fill of a header row is too dark for black text (7 to 1, IPB-06)");
  }
  if (colour !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(colour)) throw bad("a colour is #RRGGBB");
    if (contrastOnWhite(colour) < 4.5)
      throw bad("the colour is too pale to be read on white (4.5 to 1, IPB-06)");
  }
  if (logo && !logo.alt?.trim()) throw bad("a logo needs words for those who do not see it");
  return {
    face,
    ...(textSize === undefined ? {} : { textSize }),
    ...(lineSpacing === undefined ? {} : { lineSpacing }),
    ...(colour === undefined ? {} : { colour: colour.slice(1).toLowerCase() }),
    ...(headerFill === undefined ? {} : { headerFill: headerFill.slice(1).toLowerCase() }),
    ...(logo
      ? {
          logo: {
            ...readLogo(logo.bytes),
            alt: logo.alt.trim(),
            points: logo.height ?? (every ? 24 : 36),
            every,
          },
        }
      : {}),
  };
}

export const channels = (hex: string): [number, number, number] =>
  [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

function contrastOnWhite(colour: string): number {
  const [r, g, b] = channels(colour.slice(1)).map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

export interface PaperPicture {
  mime: "image/png" | "image/jpeg";
  bytes: Uint8Array;
  width: number;
  height: number;
  /** For a PDF: a JPEG as it is, or the dots of a PNG, and how much of each dot is there. */
  grey: boolean;
  dots?: Buffer;
  mask?: Buffer;
}
const MAX_LOGO_BYTES = 1024 * 1024;
const MAX_LOGO_DOTS = 4_000_000;

function readLogo(bytes: Uint8Array): PaperPicture {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > MAX_LOGO_BYTES) throw bad("a logo is at most 1 MiB");
  let p: PaperPicture | null;
  try {
    p = b[0] === 0xff && b[1] === 0xd8 ? jpegLogo(b) : pngLogo(b);
  } catch (e) {
    if (e instanceof OfficeExportError) throw e;
    p = null;
  }
  if (!p) throw bad("a logo is a PNG of 8 bits, not interlaced, or a JPEG that is not CMYK");
  return p;
}
const sized = (width: number, height: number) => {
  if (!(width > 0 && height > 0 && width * height <= MAX_LOGO_DOTS))
    throw bad(`a logo has at most ${MAX_LOGO_DOTS} dots`);
  return { width, height };
};

function jpegLogo(b: Buffer): PaperPicture | null {
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const kind = b[i + 1]!;
    if (kind === 0xff) i++;
    else if (kind >= 0xc0 && kind <= 0xc2) {
      const parts = b[i + 9]!;
      if (b[i + 4] !== 8 || (parts !== 1 && parts !== 3)) return null;
      const size = sized(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      return { mime: "image/jpeg", bytes: b, ...size, grey: parts === 1 };
    } else i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

function pngLogo(b: Buffer): PaperPicture | null {
  if (b.toString("latin1", 1, 4) !== "PNG" || b.toString("latin1", 12, 16) !== "IHDR") return null;
  const { width, height } = sized(b.readUInt32BE(16), b.readUInt32BE(20));
  const [depth, type, , , woven] = [...b.subarray(24, 29)];
  const samples = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type!];
  if (depth !== 8 || woven || !samples) return null;
  let palette: Buffer | undefined;
  let clear: Buffer | undefined;
  const packed: Buffer[] = [];
  for (let i = 8; i + 12 <= b.length;) {
    const size = b.readUInt32BE(i);
    const kind = b.toString("latin1", i + 4, i + 8);
    const body = b.subarray(i + 8, i + 8 + size);
    if (kind === "PLTE") palette = body;
    if (kind === "tRNS") clear = body;
    if (kind === "IDAT") packed.push(body);
    i += size + 12;
  }
  if (type === 3 && !palette) return null;
  const row = width * samples;
  const raw = inflateSync(Buffer.concat(packed), { maxOutputLength: (row + 1) * height });
  if (raw.length < (row + 1) * height) return null;
  const flat = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const how = raw[y * (row + 1)]!;
    if (how > 4) return null;
    for (let x = 0; x < row; x++) {
      const left = x >= samples ? flat[y * row + x - samples]! : 0;
      const up = y ? flat[(y - 1) * row + x]! : 0;
      const corner = y && x >= samples ? flat[(y - 1) * row + x - samples]! : 0;
      const near = left + up - corner;
      const [a, c, d] = [Math.abs(near - left), Math.abs(near - up), Math.abs(near - corner)];
      const guess = [0, left, up, (left + up) >> 1, a <= c && a <= d ? left : c <= d ? up : corner];
      flat[y * row + x] = raw[y * (row + 1) + 1 + x]! + guess[how]!;
    }
  }
  const grey = type === 0 || type === 4;
  const colours = grey ? 1 : 3;
  const dots = Buffer.alloc(width * height * colours);
  const seeThrough = type === 4 || type === 6 || (type === 3 && clear);
  const mask = seeThrough ? Buffer.alloc(width * height) : undefined;
  for (let i = 0; i < width * height; i++) {
    const at = i * samples;
    for (let c = 0; c < colours; c++)
      dots[i * colours + c] = type === 3 ? palette![flat[at]! * 3 + c]! : flat[at + c]!;
    if (mask) mask[i] = type === 3 ? (clear![flat[at]!] ?? 255) : flat[at + samples - 1]!;
  }
  return { mime: "image/png", bytes: b, width, height, grey, dots, ...(mask ? { mask } : {}) };
}
