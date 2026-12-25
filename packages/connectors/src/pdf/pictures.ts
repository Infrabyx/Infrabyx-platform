// PDF adapter `pdf-pictures` (IPB-01 PDF; LawDocs PR-LD-29; R1-D-643; guide §7mw): what a person gets who
// may see a document but not have it. Every page is drawn as a picture and the pictures are the answer, so
// nothing that is not to be seen on the page is in it: no text behind a black bar, no other page, no
// earlier version, attachment, name of an author or script. A comment that shows on the page is drawn.
//   * `drawPages` gives one picture for each page, for a viewer; `extractPages`, `redact` and `watermark`
//     give a PDF made of such pictures. The other `PdfPort` methods are unsupported.
//   * The mark is drawn into the picture, across the page and at its foot. It cannot be taken off as an
//     object can; somebody who works at it can still paint it out, or photograph the screen.
//   * The price: the text cannot be selected, searched or read out by a screen reader.
//   * `draw.ts` opens the file in a thread of its own. Any page that cannot be drawn refuses the whole
//     call: a copy never lacks a page in silence.
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { default as SharpType } from "sharp";
import { PortError } from "@infrabyx/contracts/errors";
import {
  DocFileRef,
  isValidStorageKey,
  resolvePdfTextLimits,
  type AdapterDescriptor,
  type BucketClass,
  type PdfPort,
  type PdfRegion,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import { Turns } from "../turns.js";
import type { DrawJob, DrawMessage, DrawnPage } from "./draw.js";
import type { MarkPlan } from "./mark-core.js";
import { PDF_MARK_MAX } from "./mark.js";
import { PDF_GAPS_WORKER_TASK, PDF_MARK_WORKER_TASK, type PdfGaps } from "./parse.js";
import { inPdfWorker, pdfMemoryMb, readPdf } from "./worker.js";

const PORT = "PDF";
const ADAPTER = "pdf-pictures";
/** The optional packages a product installs to use this adapter, at the versions of the guide (§7mw). */
export const PDF_PICTURE_PACKAGES = ["@hyzyla/pdfium", "sharp"] as const;
/** The longer side of a drawn page, in dots: a little over A4 at 300 dots an inch. */
const LONG_SIDE = 3600;

export interface PdfPictureLimits {
  /** Largest file (default 50 MiB). */
  maxBytes: number;
  /** Pages in one call (default 100): send a longer file in parts. */
  maxPages: number;
  /** One page, and the opening of the file (default 30 s). */
  pageMs: number;
  /** The whole call, without the wait for its turn (default 240 s). */
  fileMs: number;
  /** The wait for its turn (default 60 s). */
  waitMs: number;
  /** All pictures of one call together, as stored (default 200 MiB). */
  maxOutputBytes: number;
  /** The program that opens the file (default 512 MiB, 64 to 2048). */
  memoryMb: number;
  /** Files at once in this process, over all adapters of this kind (default 2). */
  atOnce: number;
}
const LIMITS: PdfPictureLimits = {
  maxBytes: 50 * 1024 * 1024,
  maxPages: 100,
  pageMs: 30_000,
  fileMs: 240_000,
  waitMs: 60_000,
  maxOutputBytes: 200 * 1024 * 1024,
  memoryMb: 512,
  atOnce: 2,
};

export interface PdfPicturesOptions {
  /** Where files are read from and written to (the tenant's STORAGE). */
  storage: StoragePort;
  /** The mark's text as glyphs: `pdfMarkPlan` of `@infrabyx/export`. Without it nothing can be marked. */
  font?: (text: string) => MarkPlan;
  /** STORAGE bucket class of the copies (default `CONFIDENTIAL`). */
  bucketClass?: BucketClass;
  /** Dots for each inch of paper: 72 to 300 (default 150). */
  dpi?: number;
  limits?: Partial<PdfPictureLimits>;
  /** The `sharp` module's default export, for products that bundle it themselves. */
  sharp?: unknown;
}
export interface DrawPagesOptions {
  /** Pages to draw, counted from 1; all of them when absent. */
  pages?: number[];
  /** What to draw across every page and at its foot, such as who is looking and when. */
  mark?: string;
  /** What to black out before anything is written. */
  regions?: PdfRegion[];
  /** `jpeg` (default) is smaller; `png` keeps every dot. */
  format?: "jpeg" | "png";
}
/** A picture of one page, in STORAGE. */
export interface PagePicture {
  page: number;
  picture: DocFileRef;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

const UNSUPPORTED = [
  "merge",
  "split",
  "stamp",
  "sign",
  "toPdfA",
  "linearise",
  "extractText",
] as const;

/** `draw.ts` beside this file (`.ts` when the source runs under the tests, `.js` once built). */
const WORKER_URL = new URL(`./draw${extname(fileURLToPath(import.meta.url))}`, import.meta.url);
const turns = new Turns();

interface Encoded {
  page: number;
  widthPt: number;
  heightPt: number;
  width: number;
  height: number;
  bytes: Uint8Array;
}

export class PdfPictures implements PdfPort {
  readonly descriptor: AdapterDescriptor;
  private readonly l: PdfPictureLimits;
  private readonly dpi: number;

  constructor(private readonly o: PdfPicturesOptions) {
    this.l = { ...LIMITS, ...o.limits };
    for (const [k, v] of Object.entries(this.l))
      if (!(Number.isSafeInteger(v) && v >= (k === "memoryMb" ? 64 : 1)))
        throw new RangeError(`PdfPictures limits.${k} is not a usable whole number`);
    // The program itself cannot use more than 2 GiB.
    if (this.l.memoryMb > 2048) throw new RangeError("PdfPictures limits.memoryMb is at most 2048");
    this.dpi = o.dpi ?? 150;
    if (!(this.dpi >= 72 && this.dpi <= 300))
      throw new RangeError("dpi is a number from 72 to 300");
    this.descriptor = {
      port: PORT,
      adapter: ADAPTER,
      residency: "IN",
      maxDataClass: "REGULATED",
      capabilities: Object.fromEntries(
        [...UNSUPPORTED, ...(o.font ? [] : ["watermark"])].map((m) => [m, "unsupported"]),
      ),
    };
  }

  /** Whether the optional packages are installed. */
  async health(): Promise<PortHealth> {
    const started = Date.now();
    let status: PortHealth["status"] = "up";
    const at = createRequire(import.meta.url);
    try {
      at.resolve("@hyzyla/pdfium/pdfium.wasm");
      if (!this.o.sharp) at.resolve("sharp");
    } catch {
      status = "down";
    }
    return { status, latency_ms: Date.now() - started, checked_at: new Date().toISOString() };
  }

  /** One picture for each page, in the order asked for. */
  async drawPages(
    file: DocFileRef,
    outputPrefix: string,
    o: DrawPagesOptions = {},
  ): Promise<PagePicture[]> {
    const format = o.format ?? "jpeg";
    const key = this.outputKey(outputPrefix, format === "png" ? "png" : "jpg");
    const drawn = await this.draw(file, { ...o, format });
    const out: PagePicture[] = [];
    const mime = `image/${format}` as const;
    for (const p of drawn)
      out.push({
        page: p.page,
        picture: await this.store(key(), p.bytes, mime),
        mime,
        width: p.width,
        height: p.height,
      });
    return out;
  }

  /** A PDF of pictures of these pages, in the order given. Nothing of any other page is in it. */
  async extractPages(file: DocFileRef, pages: number[], outputPrefix: string): Promise<DocFileRef> {
    if (!pages.length) throw refused("pages_invalid", "name at least one page");
    return this.pdf(file, outputPrefix, { pages });
  }

  /** A PDF of pictures of all pages, with these places black. What stood there is not in it. */
  async redact(file: DocFileRef, regions: PdfRegion[], outputPrefix: string): Promise<DocFileRef> {
    if (!regions.length) throw refused("region_invalid", "name at least one place to black out");
    return this.pdf(file, outputPrefix, { regions });
  }

  /** A PDF of pictures of all pages, each with this text across it and at its foot. */
  async watermark(file: DocFileRef, text: string, outputPrefix: string): Promise<DocFileRef> {
    return this.pdf(file, outputPrefix, { mark: text });
  }

  /** Any of these together: some pages, places blacked out and a mark, as one PDF of pictures. */
  async pdf(
    file: DocFileRef,
    outputPrefix: string,
    o: Omit<DrawPagesOptions, "format"> = {},
  ): Promise<DocFileRef> {
    const key = this.outputKey(outputPrefix, "pdf");
    const drawn = await this.draw(file, { ...o, format: "jpeg" });
    return this.store(key(), pdfOfPictures(drawn), "application/pdf");
  }

  async pageCount(raw: DocFileRef): Promise<number> {
    const body = await readPdf(this.o.storage, DocFileRef.parse(raw), this.l.maxBytes, ADAPTER);
    return this.inTurn(() => this.thread(body, async (count) => count));
  }

  // ---- drawing

  private async draw(raw: DocFileRef, o: DrawPagesOptions): Promise<Encoded[]> {
    const file = DocFileRef.parse(raw);
    const mark = o.mark === undefined ? null : this.markPlan(o.mark);
    // A list that is there but empty, or `null` from a request, is a mistake: without it the copy would
    // show everything.
    if (o.regions !== undefined && !(Array.isArray(o.regions) && o.regions.length))
      throw refused("region_invalid", "name at least one place to black out");
    const regions = o.regions ?? [];
    for (const r of regions) checkRegion(r);
    if (
      o.pages !== undefined &&
      !(
        Array.isArray(o.pages) &&
        o.pages.length &&
        o.pages.every((p) => Number.isSafeInteger(p) && p >= 1)
      )
    )
      throw refused("pages_invalid", "pages are whole numbers from 1");
    if (o.pages && new Set(o.pages).size !== o.pages.length)
      throw refused("pages_invalid", "a page is named twice");
    const sharp = await this.sharp();
    const body = await readPdf(this.o.storage, file, this.l.maxBytes, ADAPTER);
    return this.inTurn(async () => {
      const until = Date.now() + this.l.fileMs;
      const gaps = await this.gaps(body, o.pages, until);
      return this.thread(
        body,
        async (count, next) => {
          const pages = o.pages ?? Array.from({ length: count }, (_, i) => i + 1);
          if (pages.length > this.l.maxPages)
            throw this.fail("IPB-SEC-013", "too_many_pages", "too many pages for one call");
          // A place on a page that is not there, or not in the copy, is a mistake: say so.
          if (pages.some((p) => p > count) || regions.some((r) => !pages.includes(r.page)))
            throw refused("no_such_page", "the file, or the copy, has no such page");
          if (gaps) {
            if (gaps.pageCount !== count || pages.some((p) => gaps.unreadable.includes(p)))
              throw this.refusal("damaged");
            if (pages.some((p) => gaps.tooLarge.includes(p))) throw this.refusal("memory");
            if (pages.some((p) => gaps.fontMissing.includes(p)))
              throw this.fail(
                "IPB-SEC-010",
                "font_missing",
                "a page needs a font that is not in it",
              );
          }
          // One only: a file can have a page of another size each time.
          let stencil: { size: string; dots: Uint8Array } = { size: "", dots: new Uint8Array() };
          let total = 0;
          const out: Encoded[] = [];
          for (const n of pages) {
            const p = await next(n);
            for (const r of regions) if (r.page === n) blackOut(p, r);
            if (mark) {
              const size = [p.widthPt, p.heightPt, p.width, p.height].join();
              if (stencil.size !== size)
                stencil = { size, dots: await this.stencil(p, mark, until) };
              press(p.rgba, stencil.dots);
            }
            const { rgba, ...rest } = p;
            const raw = sharp(rgba, {
              raw: { width: p.width, height: p.height, channels: 4 },
              limitInputPixels: LONG_SIDE * LONG_SIDE,
            }).removeAlpha();
            const bytes = await (
              o.format === "png"
                ? raw.png({ compressionLevel: 9 })
                : raw.jpeg({ quality: 85, chromaSubsampling: "4:4:4" })
            ).toBuffer();
            total += bytes.length;
            if (total > this.l.maxOutputBytes)
              throw this.fail("IPB-SEC-013", "output_too_large", "the pictures are too large");
            out.push({ ...rest, bytes: new Uint8Array(bytes) });
          }
          return out;
        },
        until,
      );
    });
  }

  /**
   * What the drawing program would leave out without a word: pages that the tree does not count,
   * drawings that are lost, and letters whose font is not in the file. `null` for a file with a
   * password that opens without one: this parser does not read it.
   */
  private async gaps(
    body: Uint8Array,
    pages: number[] | undefined,
    until: number,
  ): Promise<PdfGaps | null> {
    const { timeoutMs, ...limits } = resolvePdfTextLimits();
    try {
      return await inPdfWorker<PdfGaps>(
        {
          task: PDF_GAPS_WORKER_TASK,
          body,
          limits: { ...limits, maxFileBytes: this.l.maxBytes, maxPages: 100_000 },
          ...(pages ? { pages } : {}),
        },
        {
          memoryMb: pdfMemoryMb(),
          timeoutMs: Math.max(Math.min(timeoutMs, until - Date.now()), 1),
          adapter: ADAPTER,
        },
      );
    } catch (e) {
      if (!(e instanceof PortError) || e.code !== "IPB-SEC-010") throw e;
      if (e.meta?.["reason"] === "encrypted") return null;
      throw this.refusal("damaged");
    }
  }

  /** The mark alone on a white page of this size, drawn like the page itself. */
  private async stencil(p: DrawnPage, plan: MarkPlan, until: number): Promise<Uint8Array> {
    const { timeoutMs, ...limits } = resolvePdfTextLimits();
    const marked = await inPdfWorker<Uint8Array>(
      {
        task: PDF_MARK_WORKER_TASK,
        body: blankPdf(p.widthPt, p.heightPt),
        limits,
        plan: { ...plan, id: new Uint8Array(16), across: true },
      },
      { memoryMb: pdfMemoryMb(), timeoutMs, adapter: ADAPTER },
    );
    const s = await this.thread(marked, (_count, next) => next(1), until);
    if (s.width !== p.width || s.height !== p.height)
      throw this.fail("IPB-PORT-002", "mark_failed", "the mark could not be drawn");
    // A mark that left no trace is no mark.
    if (s.rgba.every((v) => v === 255))
      throw this.fail("IPB-PORT-002", "mark_failed", "the mark could not be drawn");
    return s.rgba;
  }

  private markPlan(text: string): MarkPlan {
    if (!this.o.font) throw unsupported("watermark");
    const line = text.trim();
    if (!line || line.length > PDF_MARK_MAX || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(line))
      throw refused("text_invalid", `the text is one line of at most ${PDF_MARK_MAX} characters`);
    return this.o.font(line);
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (!(await turns.take(this.l.atOnce, this.l.waitMs)))
      throw this.fail("IPB-PORT-002", "busy", "too many files are being drawn: try again");
    try {
      return await work();
    } finally {
      turns.done();
    }
  }

  /** One thread with the file open: `work` asks for its pages, one after another. */
  private async thread<T>(
    body: Uint8Array,
    work: (count: number, next: (page: number) => Promise<DrawnPage>) => Promise<T>,
    until = Date.now() + this.l.fileMs,
  ): Promise<T> {
    const bytes = new Uint8Array(body).buffer;
    const job: DrawJob = {
      task: "infrabyx-pdf-draw",
      ...{ bytes, dpi: this.dpi, longSide: LONG_SIDE, memoryMb: this.l.memoryMb },
    };
    const worker = new Worker(WORKER_URL, {
      workerData: job,
      transferList: [bytes],
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true,
      // The program's own memory is limited in `draw.ts`; this is the thread's JavaScript.
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
    });
    let answer: ((m: DrawMessage | PortError) => void) | null = null;
    let last: PortError | null = null;
    const stop = (e: PortError) => {
      last ??= e;
      answer?.(last);
    };
    worker.on("message", (m: DrawMessage) => answer?.(m));
    worker.once("error", (e: Error & { code?: string }) =>
      stop(this.refusal(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "damaged")),
    );
    worker.once("exit", () => stop(this.refusal("damaged")));
    /** The thread's next message, within the page's and the call's time. */
    const wait = async (ask?: number): Promise<DrawMessage> => {
      if (last) throw last;
      let timer: NodeJS.Timeout | undefined;
      const m = await new Promise<DrawMessage | PortError>((resolve) => {
        answer = resolve;
        timer = setTimeout(
          () => resolve(this.fail("IPB-SEC-013", "timeout", "the file took too long to draw")),
          Math.max(Math.min(this.l.pageMs, until - Date.now()), 0),
        );
        if (ask !== undefined) worker.postMessage(ask);
      });
      clearTimeout(timer);
      answer = null;
      if (m instanceof PortError) throw m;
      if (m.kind === "refused") throw this.refusal(m.reason);
      return m;
    };
    try {
      const open = await wait();
      if (open.kind !== "open") throw this.refusal("damaged");
      return await work(open.count, async (page) => {
        const m = await wait(page);
        const p = m.kind === "page" ? m.page : null;
        if (p?.page !== page || p.rgba.length !== p.width * p.height * 4)
          throw this.fail("IPB-PORT-002", "answer_page", "the program's answer is wrong");
        return p;
      });
    } finally {
      await worker.terminate();
    }
  }

  private refusal(reason: "not_installed" | "damaged" | "memory"): PortError {
    if (reason === "not_installed")
      return this.fail("IPB-PORT-002", reason, `install ${PDF_PICTURE_PACKAGES.join(" and ")}`);
    return reason === "memory"
      ? this.fail("IPB-SEC-013", reason, "the file needs more memory than it may have")
      : this.fail("IPB-SEC-010", reason, "the file, or a page of it, could not be drawn");
  }

  private fail(
    code: "IPB-PORT-002" | "IPB-SEC-010" | "IPB-SEC-013",
    reason: string,
    detail: string,
  ): PortError {
    return new PortError(code, PORT, { adapter: ADAPTER, detail, meta: { reason } });
  }

  private async sharp(): Promise<typeof SharpType> {
    if (this.o.sharp) return this.o.sharp as typeof SharpType;
    try {
      return (await import("sharp")).default;
    } catch {
      throw this.refusal("not_installed");
    }
  }

  // ---- storing

  /** Gives a new key at each call; checked before any work is done. */
  private outputKey(prefix: string, ending: string): () => string {
    const key = () => `${prefix.replace(/\/$/, "")}/${ulid()}.${ending}`;
    if (!isValidStorageKey(key()))
      throw refused(
        "output_prefix_invalid",
        "the output prefix must be tenant/<tenant id>/<module>",
      );
    return key;
  }

  private async store(
    storageKey: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<DocFileRef> {
    const sha256 = sha256Hex(body);
    await this.o.storage.put(storageKey, body, {
      contentType,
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
  async toPdfA(): Promise<DocFileRef> {
    throw unsupported("toPdfA");
  }
  async linearise(): Promise<DocFileRef> {
    throw unsupported("linearise");
  }
}

/** A place in parts of the page. Numbers in points or dots would black out the wrong place. */
function checkRegion(r: PdfRegion): void {
  const ok =
    Number.isSafeInteger(r.page) &&
    r.page >= 1 &&
    // Text in place of a number, as a request can bring it, would black out nothing.
    [r.x, r.y, r.width, r.height].every((v) => Number.isFinite(v)) &&
    [r.x, r.y].every((v) => v >= 0 && v < 1) &&
    [r.width, r.height].every((v) => v > 0 && v <= 1);
  // A little over the edge is rounding; more is a mistake in the unit.
  if (!ok || r.x + r.width > 1.001 || r.y + r.height > 1.001)
    throw refused("region_invalid", "a place is given in parts of the page, from 0 to 1");
}

/** Blackens the place and one dot around it, so that no letter's edge stays. */
function blackOut(p: DrawnPage, r: PdfRegion): void {
  const x0 = Math.max(Math.floor(r.x * p.width) - 1, 0);
  const y0 = Math.max(Math.floor(r.y * p.height) - 1, 0);
  const x1 = Math.min(Math.ceil((r.x + r.width) * p.width) + 1, p.width);
  const y1 = Math.min(Math.ceil((r.y + r.height) * p.height) + 1, p.height);
  for (let y = y0; y < y1; y++)
    for (let i = (y * p.width + x0) * 4; i < (y * p.width + x1) * 4; i += 4)
      p.rgba.fill(0, i, i + 3);
}

/** Presses the mark into the page: darker on a light dot, lighter on a dark one, so it always shows. */
function press(page: Uint8Array, stencil: Uint8Array): void {
  for (let i = 0; i < page.length; i += 4) {
    const ink = 255 - stencil[i]!;
    if (ink === 0) continue;
    const light = page[i]! + page[i + 1]! + page[i + 2]! > 382;
    for (let c = i; c < i + 3; c++) {
      const v = page[c]!;
      page[c] = Math.round(v + ((light ? 0 : 255) - v) * (ink / 255));
    }
  }
}

const latin1 = (s: string) => Buffer.from(s, "latin1");
const pt = (n: number) => String(Math.round(n * 100) / 100);

/** A PDF of these objects, from 1 (the catalog) on. */
function pdfFile(objects: Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [latin1("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  let at = parts[0]!.length;
  const offsets: number[] = [];
  const add = (b: Uint8Array) => {
    parts.push(b);
    at += b.length;
  };
  objects.forEach((o, i) => {
    offsets.push(at);
    add(latin1(`${i + 1} 0 obj\n`));
    add(o);
    add(latin1("\nendobj\n"));
  });
  const start = at;
  const rows = offsets.map((v) => `${String(v).padStart(10, "0")} 00000 n \n`).join("");
  const size = objects.length + 1;
  add(
    latin1(
      `xref\n0 ${size}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${size} /Root 1 0 R >>\n` +
        `startxref\n${start}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}

function blankPdf(width: number, height: number): Uint8Array {
  return pdfFile([
    latin1("<< /Type /Catalog /Pages 2 0 R >>"),
    latin1("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"),
    latin1(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << >> >>`),
  ]);
}

/** Each picture on a page of its own, as large as the page was. */
function pdfOfPictures(pages: readonly Encoded[]): Uint8Array {
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  return pdfFile([
    latin1("<< /Type /Catalog /Pages 2 0 R >>"),
    latin1(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`),
    ...pages.flatMap((p, i) => {
      const [w, h] = [pt(p.widthPt), pt(p.heightPt)];
      const content = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
      return [
        latin1(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${4 + i * 3} 0 R ` +
            `/Resources << /XObject << /P ${5 + i * 3} 0 R >> >> >>`,
        ),
        latin1(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
        Buffer.concat([
          latin1(
            `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ` +
              `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
              `/Length ${p.bytes.length} >>\nstream\n`,
          ),
          p.bytes,
          latin1("\nendstream"),
        ]),
      ];
    }),
  ]);
}

function refused(reason: string, detail: string): PortError {
  return new PortError("IPB-PORT-001", PORT, { adapter: ADAPTER, detail, meta: { reason } });
}

function unsupported(method: string): PortError {
  return new PortError("IPB-PORT-001", PORT, {
    adapter: ADAPTER,
    detail: `${method} is not offered by the pdf-pictures adapter as it is set up`,
    meta: { reason: "unsupported", method },
  });
}
