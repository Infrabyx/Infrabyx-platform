// A line of text as glyphs, with the bundled fonts to embed (PR-UDF-139, R1-D-611): what the PDF
// adapter `pdf-mark` of `@infrabyx/connectors` draws at the foot of every page of a copy. The same
// fonts and the same refusals as `toPdf`: `shaping_required` for the Indic scripts, whose letters
// need shaping, and `char_unsupported` for a character the fonts do not have.
import { fontAt, glyphs } from "./pdf.js";

export interface PdfMarkFont {
  name: string;
  file: Uint8Array;
  /** Metrics in thousandths of the font size. */
  bbox: number[];
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
}
export interface PdfMarkPlan {
  fonts: PdfMarkFont[];
  /** Each character: its font, glyph, width in thousandths of the size, and code point. */
  glyphs: Array<readonly [font: number, gid: number, width: number, cp: number]>;
}

export function pdfMarkPlan(text: string): PdfMarkPlan {
  const g = glyphs(text, { bold: false, italic: false, underline: false });
  const own = [...new Set(g.fonts)];
  return {
    fonts: own.map((i) => {
      const f = fontAt(i);
      const k = (v: number) => Math.round((v * 1000) / f.unitsPerEm);
      return {
        name: f.postScriptName,
        file: new Uint8Array(f.bytes),
        bbox: f.bbox.map(k),
        ascent: k(f.ascent),
        descent: k(f.descent),
        capHeight: k(f.capHeight),
        italicAngle: f.italicAngle,
      };
    }),
    glyphs: g.gids.map((gid, i) => {
      const f = fontAt(g.fonts[i]!);
      const width = Math.round((f.advance(gid) * 1000) / f.unitsPerEm);
      return [own.indexOf(g.fonts[i]!), gid, width, g.cps[i]!] as const;
    }),
  };
}
