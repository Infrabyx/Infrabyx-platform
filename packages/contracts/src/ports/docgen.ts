// DOCGEN and PDF ports (IPB-01 DOCGEN, PDF; Finbyx PR-FBX-29, R1-D-52). Interfaces and fakes only;
// the in-cluster reference adapters (IPB-01: docxtemplater and Gotenberg for DOCGEN; pdf-lib,
// pdfcpu and Gotenberg for PDF) come in a later minor. Every input and output is a STORAGE object
// by key and SHA-256; the ports are pure functions over them.
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { DocFileRef, OutputPrefix } from "./doc-file.js";
import { classed } from "./payload-class.js";
import type { PdfTextRequest, PdfTextResult } from "./pdf-text.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const confidential = <T extends z.ZodType>(s: T): T => classed(s, "CONFIDENTIAL");

export const RENDER_FORMATS = ["pdf", "pdfa", "docx", "html", "odt"] as const;
export type RenderFormat = (typeof RENDER_FORMATS)[number];

export const RenderRequest = z
  .object({
    templateId: internal(z.string().min(1).max(120)),
    /** Template data; CONFIDENTIAL by default (it may hold personal data). */
    data: confidential(z.record(z.string(), z.unknown())),
    format: internal(z.enum(RENDER_FORMATS)),
    outputPrefix: internal(OutputPrefix),
  })
  .strict();

export const HtmlRenderRequest = z
  .object({
    html: confidential(z.string().min(1).max(5_000_000)),
    format: internal(z.enum(["pdf", "pdfa"])),
    outputPrefix: internal(OutputPrefix),
  })
  .strict();

/** An HTML page whose PDF is given back and kept nowhere (PR-OH-45, R1-D-664). */
export const HtmlBytesRequest = HtmlRenderRequest.omit({ outputPrefix: true });

/** A PDF that is stored nowhere: the caller has the only copy. */
export interface RenderedBytes {
  bytes: Uint8Array;
  sha256: string;
  format: "pdf" | "pdfa";
  pageCount: number | null;
  adapter: string;
}

export interface RenderedDocument {
  file: DocFileRef;
  format: RenderFormat;
  pageCount: number | null;
  /** The template version that rendered it. */
  templateVersion: string | null;
  adapter: string;
}

export interface TemplateInfo {
  templateId: string;
  version: string;
  formats: RenderFormat[];
}

export interface DocgenPort extends Port {
  render(req: z.infer<typeof RenderRequest>, call?: PortCall): Promise<RenderedDocument>;
  renderBatch(reqs: z.infer<typeof RenderRequest>[], call?: PortCall): Promise<RenderedDocument[]>;
  /** HTML to PDF or PDF/A (Finbyx's `DocumentRenderPort`). */
  renderHtml(req: z.infer<typeof HtmlRenderRequest>, call?: PortCall): Promise<RenderedDocument>;
  /**
   * The same page to PDF or PDF/A, given back as bytes (PR-OH-45): nothing is written to STORAGE,
   * for a paper that the product seals with a key of its own. Optional: adapters without it stay valid.
   */
  renderHtmlBytes?(req: z.infer<typeof HtmlBytesRequest>, call?: PortCall): Promise<RenderedBytes>;
  previewHtml(templateId: string, data: Record<string, unknown>): Promise<string>;
  listTemplates(tenantId: string): Promise<TemplateInfo[]>;
  /** Checks a template file for syntax and unknown fields; returns the problems found. */
  validateTemplate(file: DocFileRef): Promise<{ valid: boolean; problems: string[] }>;
}

export const PageRange = z
  .object({ from: z.number().int().positive(), to: z.number().int().positive() })
  .strict()
  .refine((r) => r.from <= r.to, "from no later than to");

/**
 * A place on a page as it is seen, in parts of its sides from 0 to 1, from its upper left corner: the
 * same as an OCR line's `box`.
 */
export interface PdfRegion {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const oneLine = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s), "one line of text");

/** Files to join into one PDF, in their order (PR-EQ-063, R1-D-663). */
export const PdfBundleRequest = z
  .object({
    /** PDF, JPEG or PNG: what a file is, its first bytes say. */
    files: z
      .array(
        z
          .object({
            file: DocFileRef,
            /** Its bookmark in the joined file. */
            title: confidential(oneLine(500).optional()),
            /** An index of the product's own, whose links may lead to the other files (`links`). */
            index: internal(z.boolean().optional()),
          })
          .strict(),
      )
      .min(1)
      .max(500),
    /**
     * In a file with `index`, a link to this address followed by a number leads to that file, counted
     * from 0: `https://bundle.invalid/` and 2 is the third one.
     */
    links: internal(z.string().min(8).max(200).optional()),
    /**
     * One or two lines in a strip that is added below each page, so that nothing is covered. `{page}`
     * and `{pages}` stand for the page's number and the number of pages.
     */
    strip: confidential(z.array(oneLine(200)).min(1).max(2).optional()),
    title: confidential(oneLine(500).optional()),
    outputPrefix: internal(OutputPrefix),
  })
  .strict();
export interface PdfBundled {
  file: DocFileRef;
  pageCount: number;
  /** The first page of each file, counted from 1, in the order of the request. */
  starts: number[];
}

export interface PdfPort extends Port {
  merge(files: DocFileRef[], outputPrefix: string): Promise<DocFileRef>;
  split(
    file: DocFileRef,
    ranges: z.infer<typeof PageRange>[],
    outputPrefix: string,
  ): Promise<DocFileRef[]>;
  /**
   * A line of text or a picture (JPEG or PNG) or both at one place. `x` and `y` are where its upper left
   * corner is, in parts of the page's sides from 0 to 1, from the upper left corner of the page as it is
   * seen (as `PdfRegion`). `size` is the text's, in points (default 10); `width` the picture's, in parts
   * of the page's width (default 0.2). What would leave the page is refused.
   */
  stamp(
    file: DocFileRef,
    mark: { text?: string; image?: DocFileRef; size?: number; width?: number },
    position: { page: number; x: number; y: number },
    outputPrefix: string,
  ): Promise<DocFileRef>;
  /** PAdES through the KMS port (IPB-01); the key never leaves KMS. */
  sign(
    file: DocFileRef,
    keyRef: string,
    visibleField: { page: number; x: number; y: number; width: number; height: number } | null,
    outputPrefix: string,
  ): Promise<DocFileRef>;
  /** What stood in these places must not be in the answer, neither to see nor to find in the file. */
  redact(file: DocFileRef, regions: PdfRegion[], outputPrefix: string): Promise<DocFileRef>;
  toPdfA(file: DocFileRef, outputPrefix: string): Promise<DocFileRef>;
  extractPages(file: DocFileRef, pages: number[], outputPrefix: string): Promise<DocFileRef>;
  watermark(file: DocFileRef, text: string, outputPrefix: string): Promise<DocFileRef>;
  linearise(file: DocFileRef, outputPrefix: string): Promise<DocFileRef>;
  pageCount(file: DocFileRef): Promise<number>;
  /**
   * Text per page from a text PDF (PR-LDC-39, R1-D-160; `pdf-text.ts`). Only for a file the AV port
   * scanned `CLEAN` (`req.scan`, checked against the bytes read), under limits capped by the platform
   * maxima; a page with no text layer is `needsOcr`. Optional: adapters without it stay valid.
   */
  extractText?(req: PdfTextRequest, call?: PortCall): Promise<PdfTextResult>;
  /**
   * Joins PDF, JPEG and PNG files with bookmarks, a strip for the page's number and links from an index
   * (PR-EQ-063). Nothing of a file is taken over but how its pages look: no script, link, attached file,
   * form logic or signature. A file that cannot be read refuses the whole call and names itself in
   * `meta.file`, counted from 0. Optional: adapters without it stay valid.
   */
  bundle?(req: z.infer<typeof PdfBundleRequest>, call?: PortCall): Promise<PdfBundled>;
}
