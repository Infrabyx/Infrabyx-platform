// PDF adapter `pdf-bundle` (IPB-01 PDF; Equator PR-EQ-063; R1-D-663; guide §7nc): joins PDF, JPEG and
// PNG files into one PDF (`bundle`, and `merge` without anything added), and puts a line of text or a
// picture at one place of a page (`stamp`). The other `PdfPort` methods are unsupported.
//   * `bundle` writes a new file from what draws the pages, taken over by name (`bundle-core.ts`): no
//     script, link, attached file, form logic, comment or author of a file is in it. Its signatures are
//     not either: keep the files as they were sent beside it.
//   * `stamp` adds to the file and changes none of its bytes, as `pdf-mark` does. A signature in it will
//     be shown as changed after signing.
//   * The files come from people nobody knows. Give only what the AV port called clean. They are read in
//     the worker of `parse.ts` under its limits, and few joins run at once in a process.
//   * IPB-01 names `pdf-lib` for this. It had its last release in 2021 and has no limits; the reader that
//     is here already has them, so nothing is added.
import { PortError } from "@infrabyx/contracts/errors";
import {
  DocFileRef,
  PdfBundleRequest,
  isValidStorageKey,
  resolvePdfTextLimits,
  type AdapterDescriptor,
  type BucketClass,
  type PdfBundled,
  type PdfPort,
  type PdfTextLimits,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { Turns } from "../turns.js";
import type { BundleJob, Bundled } from "./bundle-core.js";
import type { MarkPlan } from "./mark-core.js";
import { PDF_MARK_MAX } from "./mark.js";
import {
  PDF_BUNDLE_WORKER_TASK,
  PDF_GAPS_WORKER_TASK,
  PDF_MARK_WORKER_TASK,
  type PdfGaps,
} from "./parse.js";
import { PDF_MEMORY_MB, inPdfWorker, pdfMemoryMb, readPdf } from "./worker.js";

const PORT = "PDF";
const ADAPTER = "pdf-bundle";
const MIB = 1024 * 1024;

export interface PdfBundleOptions {
  /** Where files are read from and written to (the tenant's STORAGE). */
  storage: StoragePort;
  /** Text as glyphs: `pdfMarkPlan` of `@infrabyx/export`. Without it no strip and no text of a stamp. */
  font?: (text: string) => MarkPlan;
  /** STORAGE bucket class of what is written (default `CONFIDENTIAL`). */
  bucketClass?: BucketClass;
  /** Limits for reading each file, capped by the platform maxima; `timeoutMs` is for the whole call. */
  limits?: PdfTextLimits;
  /** Pages of a joined file (default 5,000), and all files together, as they are and joined (default 250 MiB). */
  maxPages?: number;
  maxTotalBytes?: number;
  /** The worker's heap in MiB (default and most 512). */
  memoryMb?: number;
  /** Joins at once in this process, over all adapters of this kind (default 1), and the wait for one. */
  atOnce?: number;
  waitMs?: number;
  /** The time that is written into a joined file; the present one by default. */
  now?: () => Date;
}

const UNSUPPORTED = [
  "split",
  "sign",
  "redact",
  "toPdfA",
  "extractPages",
  "watermark",
  "linearise",
  "extractText",
] as const;
const turns = new Turns();

export class PdfBundler implements PdfPort {
  readonly descriptor: AdapterDescriptor = {
    port: PORT,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
    capabilities: Object.fromEntries(UNSUPPORTED.map((m) => [m, "unsupported" as const])),
  };
  private readonly memoryMb: number;

  constructor(private readonly o: PdfBundleOptions) {
    this.memoryMb = pdfMemoryMb(o.memoryMb ?? PDF_MEMORY_MB.max);
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  async merge(files: DocFileRef[], outputPrefix: string): Promise<DocFileRef> {
    return (await this.bundle({ files: files.map((file) => ({ file })), outputPrefix })).file;
  }

  async bundle(raw: Parameters<NonNullable<PdfPort["bundle"]>>[0]): Promise<PdfBundled> {
    const req = PdfBundleRequest.parse(raw);
    const key = this.outputKey(req.outputPrefix);
    const plan = req.strip && this.plan([...new Set(`${req.strip.join("")}0123456789`)].join(""));
    const maxTotal = this.o.maxTotalBytes ?? 250 * MIB;
    return this.inTurn(async () => {
      const { timeoutMs, ...limits } = this.limits();
      const files: Uint8Array[] = [];
      let total = 0;
      for (const [i, { file }] of req.files.entries()) {
        const body = await this.read(file, limits.maxFileBytes, i);
        total += body.length;
        if (total > maxTotal)
          throw this.error("IPB-SEC-013", "limit", `the files are over ${maxTotal} bytes`);
        files.push(body);
      }
      const bundle: BundleJob = {
        parts: req.files.map((f) => ({
          ...(f.title === undefined ? {} : { title: f.title }),
          ...(f.index ? { index: true } : {}),
        })),
        ...(req.links === undefined ? {} : { links: req.links }),
        ...(req.strip === undefined ? {} : { strip: req.strip }),
        ...(plan ? { plan } : {}),
        ...(req.title === undefined ? {} : { title: req.title }),
        at: `D:${(this.o.now?.() ?? new Date()).toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`,
        id: idOf([...req.files.map((f) => f.file.sha256), key]),
        maxPages: this.o.maxPages ?? 5_000,
        maxOutputBytes: maxTotal,
      };
      const r = await inPdfWorker<Bundled>(
        { task: PDF_BUNDLE_WORKER_TASK, body: new Uint8Array(), files, limits, bundle },
        { memoryMb: this.memoryMb, timeoutMs, adapter: ADAPTER },
      );
      return {
        file: await this.store(key, r.pdf),
        pageCount: r.pageCount,
        starts: r.starts,
      };
    });
  }

  async stamp(
    raw: DocFileRef,
    mark: Parameters<PdfPort["stamp"]>[1],
    position: Parameters<PdfPort["stamp"]>[2],
    outputPrefix: string,
  ): Promise<DocFileRef> {
    const file = DocFileRef.parse(raw);
    const text = mark.text?.trim() ?? "";
    if (!text && !mark.image)
      throw this.error("IPB-PORT-001", "mark_empty", "nothing to put there");
    if (text.length > PDF_MARK_MAX || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text))
      throw this.error(
        "IPB-PORT-001",
        "text_invalid",
        `the text is one line of at most ${PDF_MARK_MAX} characters`,
      );
    const { page, x, y } = position;
    const { size = 10, width = 0.2 } = mark;
    const part = (v: number) => v >= 0 && v <= 1;
    if (!Number.isInteger(page) || page < 1 || !part(x) || !part(y) || !(width > 0 && width <= 1))
      throw this.error(
        "IPB-PORT-001",
        "position_invalid",
        "a page from 1 on, and places in parts of its sides from 0 to 1",
      );
    if (!(size >= 4 && size <= 72))
      throw this.error("IPB-PORT-001", "position_invalid", "a size from 4 to 72 points");
    const plan = text ? this.plan(text) : { fonts: [], glyphs: [] };
    const key = this.outputKey(outputPrefix);
    return this.inTurn(async () => {
      const { timeoutMs, ...limits } = this.limits();
      const body = await readPdf(this.o.storage, file, limits.maxFileBytes, ADAPTER);
      const image = mark.image && DocFileRef.parse(mark.image);
      const picture = image && (await readPdf(this.o.storage, image, limits.maxFileBytes, ADAPTER));
      const at = {
        page,
        x,
        y,
        size,
        ...(picture ? { picture: { bytes: new Uint8Array(picture), width } } : {}),
      };
      const id = idOf([file.sha256, key, text, image?.sha256 ?? ""]);
      const out = await inPdfWorker<Uint8Array>(
        { task: PDF_MARK_WORKER_TASK, body, limits, plan: { ...plan, id, at } },
        { memoryMb: this.memoryMb, timeoutMs, adapter: ADAPTER },
      );
      return this.store(key, out);
    });
  }

  /** The pages of a PDF, so that an index can name them before the files are joined. */
  async pageCount(raw: DocFileRef): Promise<number> {
    const file = DocFileRef.parse(raw);
    return this.inTurn(async () => {
      const { timeoutMs, ...limits } = this.limits();
      const body = await readPdf(this.o.storage, file, limits.maxFileBytes, ADAPTER);
      const { pageCount } = await inPdfWorker<PdfGaps>(
        { task: PDF_GAPS_WORKER_TASK, body, limits, pages: [] },
        { memoryMb: this.memoryMb, timeoutMs, adapter: ADAPTER },
      );
      return pageCount;
    });
  }

  private limits() {
    return resolvePdfTextLimits({ maxPages: 2_000, timeoutMs: 90_000, ...this.o.limits });
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (!(await turns.take(this.o.atOnce ?? 1, this.o.waitMs ?? 60_000)))
      throw this.error("IPB-PORT-002", "busy", "other files are being joined");
    try {
      return await work();
    } finally {
      turns.done();
    }
  }

  /** The file's bytes; a refusal says which of the files it is about. */
  private async read(file: DocFileRef, maxBytes: number, i: number): Promise<Uint8Array> {
    try {
      return await readPdf(this.o.storage, file, maxBytes, ADAPTER);
    } catch (e) {
      if (!(e instanceof PortError)) throw e;
      throw new PortError(e.code, PORT, {
        adapter: ADAPTER,
        detail: e.message,
        meta: { ...e.meta, file: i },
      });
    }
  }

  private plan(text: string): MarkPlan {
    if (!this.o.font)
      throw this.error("IPB-PORT-001", "font_missing", "text needs `font` (pdfMarkPlan)");
    return this.o.font(text);
  }

  private outputKey(prefix: string): string {
    const key = `${prefix.replace(/\/$/, "")}/${ulid()}.pdf`;
    if (!isValidStorageKey(key))
      throw this.error(
        "IPB-PORT-001",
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

  private error(
    code: "IPB-PORT-001" | "IPB-PORT-002" | "IPB-SEC-013",
    reason: string,
    detail: string,
  ): PortError {
    return new PortError(code, PORT, { adapter: ADAPTER, detail, meta: { reason } });
  }
  private no(method: string): PortError {
    return new PortError("IPB-PORT-001", PORT, {
      adapter: ADAPTER,
      detail: `${method} is not offered by the pdf-bundle adapter`,
      meta: { reason: "unsupported", method },
    });
  }

  async split(): Promise<DocFileRef[]> {
    throw this.no("split");
  }
  async sign(): Promise<DocFileRef> {
    throw this.no("sign");
  }
  async redact(): Promise<DocFileRef> {
    throw this.no("redact");
  }
  async toPdfA(): Promise<DocFileRef> {
    throw this.no("toPdfA");
  }
  async extractPages(): Promise<DocFileRef> {
    throw this.no("extractPages");
  }
  async watermark(): Promise<DocFileRef> {
    throw this.no("watermark");
  }
  async linearise(): Promise<DocFileRef> {
    throw this.no("linearise");
  }
}

const idOf = (parts: readonly string[]): Uint8Array =>
  new Uint8Array(Buffer.from(sha256Hex(parts.join("\n")), "hex").subarray(0, 16));
