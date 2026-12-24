// PDF adapter `pdf-mark` (IPB-01 PDF; Udofin PR-UDF-139; R1-D-611; guide §7md): `watermark` puts a
// line of text at the foot of every page, `toPdfA` makes a PDF/A-2b of a file that is not one. The
// other `PdfPort` methods are declared unsupported (`IPB-PORT-001`, reason `unsupported`).
//   * `watermark` adds to the file and changes none of its bytes (`mark-core.ts`), so a PDF/A stays
//     a PDF/A. It runs in the worker of `parse.ts` under the same limits as `pdf-text`. An encrypted
//     file, and one whose cross-reference data is broken, is refused rather than repaired.
//   * It is a notice, not a protection: whoever holds the copy can remove the line, and a digital
//     signature in the file will be shown as changed after signing.
//   * The text is set in the fonts the product gives (`font`: `pdfMarkPlan` of `@infrabyx/export`),
//     which refuses a character it cannot draw. The text is never logged or quoted.
//   * `toPdfA` needs a `converter` (the `gotenberg` adapter's `convertPdf`); without one it is
//     refused as unsupported. Convert first, then mark: a conversion draws the pages anew.
import { PortError } from "@infrabyx/contracts/errors";
import {
  DocFileRef,
  isValidStorageKey,
  resolvePdfTextLimits,
  type AdapterDescriptor,
  type BucketClass,
  type PdfPort,
  type PdfTextLimits,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import type { MarkPlan } from "./mark-core.js";
import { PDF_MARK_WORKER_TASK } from "./parse.js";
import { inPdfWorker, pdfMemoryMb, readPdf } from "./worker.js";

export type { MarkFontPlan, MarkGlyph, MarkPlan } from "./mark-core.js";

const PORT = "PDF";
const ADAPTER = "pdf-mark";
/** The longest text of a mark, in characters. */
export const PDF_MARK_MAX = 300;

export interface PdfMarkOptions {
  /** Where files are read from and written to (the tenant's STORAGE). */
  storage: StoragePort;
  /** The text as glyphs, with the fonts to embed: `pdfMarkPlan` of `@infrabyx/export`. */
  font: (text: string) => MarkPlan;
  /** Makes a PDF/A-2b of a PDF: the `gotenberg` adapter has it. */
  converter?: { convertPdf(pdf: Uint8Array): Promise<Uint8Array> };
  /** STORAGE bucket class of the copies (default `CONFIDENTIAL`). */
  bucketClass?: BucketClass;
  /** Limits for reading the file, capped by the platform maxima. */
  limits?: PdfTextLimits;
  /** The worker's heap in MiB (default 256, at most 512). */
  memoryMb?: number;
}

const UNSUPPORTED = [
  "merge",
  "split",
  "stamp",
  "sign",
  "redact",
  "extractPages",
  "linearise",
  "pageCount",
  "extractText",
] as const;

export class PdfMarker implements PdfPort {
  readonly descriptor: AdapterDescriptor;
  private readonly memoryMb: number;

  constructor(private readonly o: PdfMarkOptions) {
    this.memoryMb = pdfMemoryMb(o.memoryMb);
    this.descriptor = {
      port: PORT,
      adapter: ADAPTER,
      residency: "IN",
      maxDataClass: "REGULATED",
      capabilities: Object.fromEntries(
        [...UNSUPPORTED, ...(o.converter ? [] : ["toPdfA"])].map((m) => [m, "unsupported"]),
      ),
    };
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  async watermark(raw: DocFileRef, text: string, outputPrefix: string): Promise<DocFileRef> {
    const file = DocFileRef.parse(raw);
    const line = text.trim();
    if (!line || line.length > PDF_MARK_MAX || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(line))
      throw refused("text_invalid", `the text is one line of at most ${PDF_MARK_MAX} characters`);
    const plan = this.o.font(line);
    const key = this.outputKey(outputPrefix);
    const { timeoutMs, ...limits } = resolvePdfTextLimits(this.o.limits);
    const body = await readPdf(this.o.storage, file, limits.maxFileBytes, ADAPTER);
    const id = Buffer.from(sha256Hex(`${file.sha256}\n${key}\n${line}`), "hex").subarray(0, 16);
    const out = await inPdfWorker<Uint8Array>(
      { task: PDF_MARK_WORKER_TASK, body, limits, plan: { ...plan, id: new Uint8Array(id) } },
      { memoryMb: this.memoryMb, timeoutMs, adapter: ADAPTER },
    );
    return this.store(key, out);
  }

  async toPdfA(raw: DocFileRef, outputPrefix: string): Promise<DocFileRef> {
    if (!this.o.converter) throw unsupported("toPdfA");
    const file = DocFileRef.parse(raw);
    const key = this.outputKey(outputPrefix);
    const { maxFileBytes } = resolvePdfTextLimits(this.o.limits);
    const body = await readPdf(this.o.storage, file, maxFileBytes, ADAPTER);
    return this.store(key, await this.o.converter.convertPdf(body));
  }

  private outputKey(prefix: string): string {
    const key = `${prefix.replace(/\/$/, "")}/${ulid()}.pdf`;
    if (!isValidStorageKey(key))
      throw refused(
        "output_prefix_invalid",
        "the output prefix must be tenant/<tenant id>/<module>",
      );
    return key;
  }

  private async store(storageKey: string, body: Uint8Array): Promise<DocFileRef> {
    const sha256 = sha256Hex(body);
    await this.o.storage.put(storageKey, body, {
      contentType: "application/pdf",
      bucketClass: this.o.bucketClass ?? "CONFIDENTIAL",
      sha256,
    });
    return { storageKey, sha256 };
  }

  async merge(): Promise<DocFileRef> {
    throw unsupported("merge");
  }
  async split(): Promise<DocFileRef[]> {
    throw unsupported("split");
  }
  async stamp(): Promise<DocFileRef> {
    throw unsupported("stamp");
  }
  async sign(): Promise<DocFileRef> {
    throw unsupported("sign");
  }
  async redact(): Promise<DocFileRef> {
    throw unsupported("redact");
  }
  async extractPages(): Promise<DocFileRef> {
    throw unsupported("extractPages");
  }
  async linearise(): Promise<DocFileRef> {
    throw unsupported("linearise");
  }
  async pageCount(): Promise<number> {
    throw unsupported("pageCount");
  }
}

function refused(reason: string, detail: string): PortError {
  return new PortError("IPB-PORT-001", PORT, { adapter: ADAPTER, detail, meta: { reason } });
}

function unsupported(method: string): PortError {
  return new PortError("IPB-PORT-001", PORT, {
    adapter: ADAPTER,
    detail: `${method} is not offered by the pdf-mark adapter`,
    meta: { reason: "unsupported", method },
  });
}
