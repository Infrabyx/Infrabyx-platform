// The worker of the `tesseract` adapter (PR-OH-39; R1-D-620; threat model §3.334). It opens one file that
// a stranger sent, so everything here runs in a thread with an empty environment that its parent ends at
// the deadline. PDFium (which draws the pages) and Tesseract (which reads them) are WebAssembly: a fault
// in their C++ stays in their own memory, with no file, network or process of the host in reach.
// Runs as `.ts` under the tests and as `.js` once built, so it imports nothing of this package at run time.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import type { OcrLine, OcrPage, OcrUnreadableReason } from "@infrabyx/contracts/ports";

/** What the packages of `OCR_PACKAGES` answer; they are optional, so their types are written here. */
interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}
interface PdfPage {
  getOriginalSize(): { originalWidth: number; originalHeight: number };
  getObjectCount(): number;
  render(o: { scale: number; colorSpace: "Gray"; render: "bitmap" }): Promise<Bitmap>;
  close(): void;
  pageIdx: number;
}
interface PdfDocument {
  getPageCount(): number;
  getPage(index: number): PdfPage;
}
interface PdfLibrary {
  loadDocument(b: Uint8Array): Promise<PdfDocument>;
  module: { _FPDFPage_GetAnnotCount(page: number): number };
}
interface Tesseract {
  FS: { writeFile(path: string, b: Uint8Array): void };
  TessBaseAPI: new () => {
    Init(dir: string, langs: string, engine: number): number;
    SetPageSegMode(mode: number): void;
    SetImageFile(exif: number, angle: number): number;
    Recognize(monitor: null): number;
    GetTSVText(page: number): string;
  };
}

export const OCR_WORKER_TASK = "infrabyx-ocr";
export interface OcrJob {
  task: typeof OCR_WORKER_TASK;
  bytes: ArrayBuffer;
  pdf: boolean;
  langs: string[];
  /** Pages to read; null for all. */
  pages: number[] | null;
  maxPages: number;
  /** For each of the two WebAssembly programs. */
  memoryMb: number;
}
export type OcrRefusalReason =
  "not_installed" | "damaged" | "memory" | "no_such_page" | "too_many_pages";
export type OcrWorkerMessage =
  /** The file is open; these pages follow, one message each. */
  | { kind: "open"; pages: number[] }
  | { kind: "page"; page: OcrPage }
  /** The programs' memory can no longer be trusted: read what is left in a new worker. */
  | { kind: "again" }
  | { kind: "refused"; reason: OcrRefusalReason };

/**
 * How sure the reader must be of a page's words on the whole. Measured: printed pages are above 0.9 down
 * to 55 dots an inch, a drawing "read" as text is at 0.5, and print that stands on its head comes out as
 * other letters and numbers at up to 0.76, in one short line even at 0.9. So a page is TEXT from 0.8, and
 * under 0.93 it is turned and read again: upside down always, on its side while nothing reached 0.8. The
 * surest reading counts.
 */
const FLOOR = 0.8;
const SURE = 0.93;
/** The turns, as the EXIF orientation that asks for each: none, upside down, a quarter right, a quarter left. */
const TURNS = [1, 3, 6, 8] as const;
type Turn = (typeof TURNS)[number];
/** A point of the turned page, as a point of the page as it was sent (both as parts of its sides). */
const BACK: Record<Turn, (x: number, y: number) => [number, number]> = {
  1: (x, y) => [x, y],
  3: (x, y) => [1 - x, 1 - y],
  6: (x, y) => [y, 1 - x],
  8: (x, y) => [1 - y, x],
};
/** The longer side of a drawn page: a little over A4 at 300 dots an inch. */
const LONG_SIDE = 3600;

interface Reading {
  lines: OcrLine[];
  /** The mean confidence, weighted by letters; 0 without a letter. */
  sure: number;
}
/** Tesseract's table as lines in reading order, each with its place. */
function linesOf(tsv: string, turn: Turn): Reading {
  const size = /^1\t1\t0\t0\t0\t0\t0\t0\t(\d+)\t(\d+)\t/m.exec(tsv);
  if (!size) throw new Error("the reader gave no table");
  const [width, height] = [Number(size[1]), Number(size[2])];
  const lines = new Map<
    string,
    { words: string[]; conf: number; x0: number; y0: number; x1: number; y1: number }
  >();
  let sum = 0;
  let letters = 0;
  for (const row of tsv.split("\n")) {
    const c = row.split("\t");
    if (c.length < 12 || c[0] !== "5") continue;
    const text = c.slice(11).join(" ").trim();
    const conf = Math.min(Number(c[10]) / 100, 1);
    if (!text || !(conf >= 0)) continue;
    const [x, y, w, h] = c.slice(6, 10).map(Number) as [number, number, number, number];
    const key = c.slice(1, 5).join(".");
    const l = lines.get(key) ?? { words: [], conf: 0, x0: x, y0: y, x1: x + w, y1: y + h };
    l.words.push(text);
    l.conf += conf;
    l.x0 = Math.min(l.x0, x);
    l.y0 = Math.min(l.y0, y);
    l.x1 = Math.max(l.x1, x + w);
    l.y1 = Math.max(l.y1, y + h);
    lines.set(key, l);
    const n = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
    sum += n * conf;
    letters += n;
  }
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  const part = (n: number, of: number) => Math.min(Math.max(n / of, 0), 1);
  const found = [...lines.values()].map((l) => {
    const [ax, ay] = BACK[turn](part(l.x0, width), part(l.y0, height));
    const [bx, by] = BACK[turn](part(l.x1, width), part(l.y1, height));
    const [x, y] = [Math.min(ax, bx), Math.min(ay, by)];
    return {
      text: l.words.join(" "),
      box: {
        x: round(x),
        y: round(y),
        width: round(Math.abs(ax - bx)),
        height: round(Math.abs(ay - by)),
      },
      confidence: Math.round((l.conf / l.words.length) * 1000) / 1000,
    };
  });
  return { lines: found, sure: letters ? sum / letters : 0 };
}

/** Whether every point of the drawn page has the shade of its paper, but for a trace. */
function noInk(b: Uint8Array): boolean {
  const counts = new Float64Array(256);
  for (const v of b) counts[v]!++;
  const paper = counts.indexOf(Math.max(...counts));
  return counts.every((n, shade) => n === 0 || Math.abs(shade - paper) <= 12);
}

/** Set when a program asked for more memory than it may have; it may go on with a hole in its answer. */
let overMemory = false;
/** Both programs grow their memory through this one function of the host. */
function capMemory(bytes: number): void {
  const grow = WebAssembly.Memory.prototype.grow;
  WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, pages: number) {
    if (this.buffer.byteLength + pages * 65_536 > bytes) {
      overMemory = true;
      throw new RangeError("over the memory limit");
    }
    return grow.call(this, pages);
  };
}

async function run(job: OcrJob, send: (m: OcrWorkerMessage) => void): Promise<void> {
  capMemory(job.memoryMb * 1024 * 1024);
  const at = createRequire(import.meta.url);
  let core: (o: object) => Promise<Tesseract>;
  let wasm: Uint8Array;
  let data: [string, Uint8Array][];
  type Pdfium = { PDFiumLibrary: { init(o: object): Promise<PdfLibrary> } };
  let pdfium: Pdfium | null = null;
  let pdfWasm: Uint8Array | null = null;
  try {
    core = at("tesseract.js-core/tesseract-core-simd-lstm.js") as typeof core;
    wasm = readFileSync(at.resolve("tesseract.js-core/tesseract-core-simd-lstm.wasm"));
    data = job.langs.map((l) => [
      l,
      gunzipSync(
        readFileSync(at.resolve(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`)),
      ),
    ]);
    if (job.pdf) {
      const name = "@hyzyla/pdfium";
      pdfium = (await import(name)) as Pdfium;
      pdfWasm = readFileSync(at.resolve("@hyzyla/pdfium/pdfium.wasm"));
    }
  } catch {
    return send({ kind: "refused", reason: "not_installed" });
  }

  const bytes = new Uint8Array(job.bytes);
  let pdf: PdfLibrary | null = null;
  let doc: PdfDocument | null = null;
  let count = 1;
  if (pdfium) {
    try {
      const lib = await (pdfium as Pdfium).PDFiumLibrary.init({ wasmBinary: pdfWasm });
      pdf = lib;
      doc = await lib.loadDocument(bytes);
      count = doc.getPageCount();
    } catch {
      count = 0;
    }
    if (overMemory) return send({ kind: "refused", reason: "memory" });
    if (!(count > 0)) return send({ kind: "refused", reason: "damaged" });
  }
  if ((job.pages?.length ?? count) > job.maxPages)
    return send({ kind: "refused", reason: "too_many_pages" });
  const pages = job.pages ?? Array.from({ length: count }, (_, i) => i + 1);
  if (pages.some((p) => p > count)) return send({ kind: "refused", reason: "no_such_page" });
  send({ kind: "open", pages });

  const quiet = () => undefined;
  const tess = await core({ wasmBinary: wasm, print: quiet, printErr: quiet });
  for (const [l, b] of data) tess.FS.writeFile(`/${l}.traineddata`, b);
  const api = new tess.TessBaseAPI();
  // 1: the neural reader, the only one in this build.
  if (api.Init("/", job.langs.join("+"), 1) !== 0) throw new Error("the reader did not start");

  const read = (turn: Turn): Reading => {
    // 3: find the blocks itself. It often finds lines that lie on their side, too.
    api.SetPageSegMode(3);
    if (api.SetImageFile(turn, 0) !== 0) throw new Error("the picture could not be opened");
    if (api.Recognize(null) !== 0) throw new Error("the picture could not be read");
    return linesOf(api.GetTSVText(0), turn);
  };
  const readPage = async (page: number): Promise<OcrPage> => {
    if (doc && pdf) {
      const p = doc.getPage(page - 1);
      const { originalWidth: w, originalHeight: h } = p.getOriginalSize();
      const scale = LONG_SIDE / Math.max(w, h);
      if (!(Math.min(w, h) * scale >= 1)) throw new Error("the page has no size");
      const b = await p.render({ scale, colorSpace: "Gray", render: "bitmap" });
      // Nothing drawn and nothing there to draw. A picture that could not be decoded leaves the page white
      // too, so white alone never says that a page is empty.
      const things = p.getObjectCount() + pdf.module._FPDFPage_GetAnnotCount(p.pageIdx);
      p.close();
      if (noInk(b.data))
        return things === 0
          ? { page, outcome: "BLANK" }
          : { page, outcome: "UNREADABLE", reason: "no_words" };
      tess.FS.writeFile(
        "/input",
        Buffer.concat([Buffer.from(`P5\n${b.width} ${b.height}\n255\n`), b.data]),
      );
    } else tess.FS.writeFile("/input", bytes);
    let best: Reading = { lines: [], sure: 0 };
    for (const turn of TURNS) {
      const r = read(turn);
      if (r.sure > best.sure) best = r;
      if (best.sure >= SURE || (turn !== 1 && best.sure >= FLOOR)) break;
    }
    return best.sure >= FLOOR
      ? { page, outcome: "TEXT", lines: best.lines }
      : { page, outcome: "UNREADABLE", reason: "no_words" };
  };

  for (const page of pages) {
    let reason: OcrUnreadableReason | null = null;
    let done: OcrPage | null = null;
    try {
      done = await readPage(page);
    } catch {
      reason = "damaged";
    }
    if (overMemory) reason = "memory";
    send({
      kind: "page",
      page: reason || !done ? { page, outcome: "UNREADABLE", reason: reason ?? "damaged" } : done,
    });
    if (reason) return send({ kind: "again" });
  }
}

const job = workerData as OcrJob | null;
if (!isMainThread && parentPort && job?.task === OCR_WORKER_TASK) {
  const port = parentPort;
  // A failure outside a page ends the thread with an error, which the parent never takes for an answer.
  await run(job, (m) => port.postMessage(m));
}
