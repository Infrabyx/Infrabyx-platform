// OCR port (IPB-01 §01.4.4.2; LawDocs PR-LD-09; R1-D-604): the text of a scan, with the page and the
// place of each line. The adapter `tesseract` reads English and Hindi inside the product (PR-OH-39,
// R1-D-620); a vendor's adapter needs an account, which is the owner's decision. The file comes from STORAGE by reference and is read
// only after a CLEAN scan of exactly these bytes. Files are REGULATED by default (an identity document may
// be among them), so an adapter works in India and its vendor deletes the copy within 24 hours.
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { DocFileRef } from "./doc-file.js";
import { ScanProof } from "./file-scan.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
/** A language tag, such as `hi` or `en-IN`. */
export const LanguageTag = z.string().regex(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/);

export const OcrRequest = z
  .object({
    file: DocFileRef,
    scan: ScanProof,
    /** The languages to expect, the likeliest first. */
    languages: internal(z.array(LanguageTag).min(1).max(5)),
    /** Pages to read, from 1; left out, all. For example those `extractText` marked `needsOcr`. */
    pages: internal(z.array(z.number().int().min(1).max(5_000)).min(1).max(500).optional()),
  })
  .strict();
export type OcrRequest = z.infer<typeof OcrRequest>;

/** A place on the page as parts of its width and height (0 to 1), from the top left. */
export interface OcrBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface OcrLine {
  text: string;
  box: OcrBox;
  /** 0 to 1. A product sends a low one to a person (`ai.ocr.human_review_below`). */
  confidence: number;
}
/** Why a page gave no text the reader stands by; never its content. */
export const OCR_UNREADABLE_REASONS = [
  // Something is on the page, but no words came out of it, or none above the adapter's own floor.
  "no_words",
  "damaged",
  "too_large",
  "timeout",
  "memory",
] as const;
export type OcrUnreadableReason = (typeof OCR_UNREADABLE_REASONS)[number];

/**
 * One page. `BLANK` says that the page is empty, and only an adapter that measured it may say so.
 * `UNREADABLE` says that nobody knows what the page holds: a person has to look at it. The two are
 * different types, so that "could not be read" is never taken for "nothing found" (PR-OH-39).
 */
export type OcrPage =
  | {
      page: number;
      outcome: "TEXT";
      /** In reading order, at least one. */
      lines: OcrLine[];
    }
  | { page: number; outcome: "BLANK" }
  | { page: number; outcome: "UNREADABLE"; reason: OcrUnreadableReason };
export interface OcrText {
  pages: OcrPage[];
  adapter: string;
  vendorRef: string;
}
export interface OcrField {
  name: string;
  /** Null when the document does not show it: a value is never guessed. */
  value: string | null;
  confidence: number;
  page: number | null;
  box: OcrBox | null;
}
export interface OcrTable {
  page: number;
  box: OcrBox;
  /** Rows of cells; every row has the same number. */
  rows: string[][];
  confidence: number;
}

export interface OcrPort extends Port {
  extractText(req: OcrRequest, call?: PortCall): Promise<OcrText>;
  /** The fields of a known form; `schemaId` is the adapter's. */
  extractFields?(req: OcrRequest & { schemaId: string }, call?: PortCall): Promise<OcrField[]>;
  extractTables?(req: OcrRequest, call?: PortCall): Promise<OcrTable[]>;
  /** What kind of document it is, as the adapter's own code. */
  classify?(req: OcrRequest, call?: PortCall): Promise<{ kind: string; confidence: number }>;
}

/** An answer that keeps the port's promises: pages asked for, boxes on the page, true confidences. */
export function ocrTextProblem(req: Pick<OcrRequest, "pages">, r: OcrText): string | null {
  const asked = req.pages && new Set(req.pages);
  const seen = new Set<number>();
  for (const p of r.pages) {
    if (seen.has(p.page) || (asked && !asked.has(p.page))) return "page";
    seen.add(p.page);
    if (p.outcome !== "TEXT") continue;
    if (!p.lines.some((l) => l.text.trim())) return "empty";
    for (const l of p.lines) {
      const { x, y, width, height } = l.box;
      if (![x, y, width, height].every((n) => n >= 0 && n <= 1)) return "box";
      if (x + width > 1.001 || y + height > 1.001) return "box";
      if (!(l.confidence >= 0 && l.confidence <= 1)) return "confidence";
    }
  }
  return asked && seen.size !== asked.size ? "page" : null;
}

/** The pages a person must look at. "Not found" may be said of a file only when this is empty. */
export function ocrUnreadPages(r: Pick<OcrText, "pages">): number[] {
  return r.pages.filter((p) => p.outcome === "UNREADABLE").map((p) => p.page);
}
