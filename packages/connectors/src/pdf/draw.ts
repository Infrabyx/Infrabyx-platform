// The worker of the `pdf-pictures` adapter (LawDocs PR-LD-29; R1-D-643; threat model §3.347): draws the
// pages of one file, one at a time, each when its parent asks. The file can be a stranger's, so it is
// opened in a thread with an empty environment that the parent ends at the deadline. PDFium is
// WebAssembly: a fault in its C++ stays in its own memory, with no file, network or process in reach.
// Runs as `.ts` under the tests and as `.js` once built, so it imports nothing of this package at run time.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

/** What `@hyzyla/pdfium` answers; the package is optional, so its types are written here. */
interface PdfPage {
  getOriginalSize(): { originalWidth: number; originalHeight: number };
  render(o: {
    scale: number;
    width: number;
    height: number;
    colorSpace: "RGBA";
    render: "bitmap";
    renderFormFields: boolean;
  }): Promise<{ width: number; height: number; data: Uint8Array }>;
  close(): void;
}
interface PdfLibrary {
  loadDocument(b: Uint8Array): Promise<{ getPageCount(): number; getPage(i: number): PdfPage }>;
}

export const DRAW_WORKER_TASK = "infrabyx-pdf-draw";
export interface DrawJob {
  task: typeof DRAW_WORKER_TASK;
  bytes: ArrayBuffer;
  /** Dots for each inch, less where the longer side would pass `longSide`. */
  dpi: number;
  longSide: number;
  memoryMb: number;
}
/** A page as it is seen, in points and in dots; four bytes for each dot (red, green, blue, 255). */
export interface DrawnPage {
  page: number;
  widthPt: number;
  heightPt: number;
  width: number;
  height: number;
  rgba: Uint8Array;
}
export type DrawMessage =
  | { kind: "open"; count: number }
  | { kind: "page"; page: DrawnPage }
  | { kind: "refused"; reason: "not_installed" | "damaged" | "memory" };

/** Set when the program asked for more memory than it may have; it may go on with a hole in its answer. */
let overMemory = false;
function capMemory(bytes: number): void {
  const grow = WebAssembly.Memory.prototype.grow;
  WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, pages: number) {
    if (this.buffer.byteLength + pages * 65_536 > bytes) {
      overMemory = true;
      throw new RangeError("over the memory limit");
    }
    return grow.call(this, pages);
  };
  // Past 2 GiB the program refuses by itself, without asking, and goes on: watch its own answer too.
  const start = WebAssembly.instantiate.bind(WebAssembly) as (
    code: BufferSource,
    imports: Record<string, Record<string, unknown>>,
  ) => Promise<WebAssembly.WebAssemblyInstantiatedSource>;
  const watched = (code: BufferSource, imports: Record<string, Record<string, unknown>>) => {
    let seen = false;
    for (const part of Object.values(imports)) {
      const ask = part["emscripten_resize_heap"];
      if (typeof ask !== "function") continue;
      seen = true;
      part["emscripten_resize_heap"] = (size: number) => {
        const ok = (ask as (n: number) => unknown)(size);
        if (!ok) overMemory = true;
        return ok;
      };
    }
    if (!seen) throw new Error("this build of the program cannot be watched");
    return start(code, imports);
  };
  WebAssembly.instantiate = watched as typeof WebAssembly.instantiate;
}

const job = workerData as DrawJob | null;
if (!isMainThread && parentPort && job?.task === DRAW_WORKER_TASK) {
  const port = parentPort;
  const send = (m: DrawMessage, give: ArrayBuffer[] = []) => port.postMessage(m, give);
  capMemory(job.memoryMb * 1024 * 1024);
  let lib: PdfLibrary | null = null;
  try {
    const name = "@hyzyla/pdfium";
    const { PDFiumLibrary } = (await import(name)) as {
      PDFiumLibrary: { init(o: object): Promise<PdfLibrary> };
    };
    const wasm = createRequire(import.meta.url).resolve("@hyzyla/pdfium/pdfium.wasm");
    lib = await PDFiumLibrary.init({ wasmBinary: readFileSync(wasm) });
  } catch {
    send({ kind: "refused", reason: overMemory ? "memory" : "not_installed" });
  }
  if (lib) {
    try {
      const doc = await lib.loadDocument(new Uint8Array(job.bytes));
      const count = doc.getPageCount();
      if (!(count > 0)) throw new Error("no page");
      const draw = async (page: number) => {
        const p = doc.getPage(page - 1);
        const { originalWidth: w, originalHeight: h } = p.getOriginalSize();
        const scale = Math.min(job.dpi / 72, job.longSide / Math.max(w, h));
        if (!(Math.min(w, h) > 0)) throw new Error("the page has no size");
        const dots = (side: number) => Math.max(Math.round(side * scale), 1);
        const b = await p.render({
          // Dots, not a scale: the library would cut the page to whole points first.
          scale: 1,
          width: dots(w),
          height: dots(h),
          colorSpace: "RGBA",
          render: "bitmap",
          // What somebody typed into a form is part of the page as it is seen.
          renderFormFields: true,
        });
        p.close();
        if (overMemory) throw new Error("over the memory limit");
        const rgba = new Uint8Array(b.data);
        send(
          {
            kind: "page",
            page: { page, widthPt: w, heightPt: h, width: b.width, height: b.height, rgba },
          },
          [rgba.buffer],
        );
      };
      port.on("message", (page: number) => {
        draw(page).catch(() =>
          send({ kind: "refused", reason: overMemory ? "memory" : "damaged" }),
        );
      });
      send({ kind: "open", count });
    } catch {
      send({ kind: "refused", reason: overMemory ? "memory" : "damaged" });
    }
  }
}
