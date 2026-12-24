// Runs `checkPdf` in a worker of its own (owner, 24 Dec 2026; PR-LD-26, R1-D-597): a hostile upload
// can use up neither the memory nor the time of the process that serves people, and only a few files
// are checked at once in one process. Past a limit the file is refused (`inflation_limit`).
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { PDF_CHECK_WORKER_TASK, type PdfCheck } from "./pdf.js";

/** The limits of the PDF check: the defaults, and the most an option may set. */
export const PDF_CHECK_LIMITS = {
  /** Memory of one check in MiB, unpacked data included. */
  memoryMb: { default: 640, max: 1024 },
  timeoutMs: { default: 10_000, max: 30_000 },
  /** Checks running at once in this process; further files wait for their turn. */
  atOnce: { default: 2, max: 16 },
} as const;

export interface PdfCheckLimits {
  memoryMb?: number;
  timeoutMs?: number;
  atOnce?: number;
}

/** The JavaScript heap; the unpacked bytes are outside it and are measured on their own. */
const HEAP_MB = 128;
const MEASURE_MS = 50;
/** `pdf.ts` beside this file, which holds the entry (`.ts` when the source runs under the tests, `.js` once built). */
const WORKER_URL = new URL(`./pdf${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

const within = (v: number | undefined, l: { default: number; max: number }): number =>
  v === undefined || !Number.isFinite(v) || v < 1 ? l.default : Math.min(Math.floor(v), l.max);

let running = 0;
const waiting: Array<() => void> = [];

/**
 * `checkPdf` in a worker, at most `atOnce` at a time. A file that reaches a limit is refused. It
 * rejects only when the worker cannot start: that is a fault of the installation, not of the file.
 */
export async function checkPdfIsolated(
  bytes: Uint8Array,
  limits: PdfCheckLimits = {},
): Promise<PdfCheck> {
  const atOnce = within(limits.atOnce, PDF_CHECK_LIMITS.atOnce);
  while (running >= atOnce) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await inWorker(
      bytes,
      within(limits.memoryMb, PDF_CHECK_LIMITS.memoryMb),
      within(limits.timeoutMs, PDF_CHECK_LIMITS.timeoutMs),
    );
  } finally {
    running--;
    // Every one waiting looks again: their limits may differ.
    for (const go of waiting.splice(0)) go();
  }
}

function inWorker(bytes: Uint8Array, memoryMb: number, timeoutMs: number): Promise<PdfCheck> {
  const copy = new Uint8Array(bytes);
  return new Promise<PdfCheck>((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: { task: PDF_CHECK_WORKER_TASK, bytes: copy.buffer },
      transferList: [copy.buffer],
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB, maxYoungGenerationSizeMb: 32 },
    });
    let over = false;
    const end = (settle: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearInterval(measure);
      // The next check starts when this worker's memory is given back, not before.
      void worker.terminate().then(settle, settle);
    };
    const refuse = () => end(() => resolve({ ok: false, reason: "inflation_limit" }));
    const timer = setTimeout(refuse, timeoutMs);
    let asking = false;
    const measure = setInterval(() => {
      if (asking) return;
      asking = true;
      worker.getHeapStatistics().then(
        (h) => {
          asking = false;
          if (h.total_heap_size + h.external_memory > memoryMb * 1024 * 1024) refuse();
        },
        // The worker has ended: its answer or its error is on the way.
        () => undefined,
      );
    }, MEASURE_MS);
    worker.once("message", (r: PdfCheck) => end(() => resolve(r)));
    worker.once("error", (e: Error & { code?: string }) =>
      e.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? refuse()
        : end(() => reject(new Error("the PDF check could not run in its worker", { cause: e }))),
    );
    worker.once("exit", () =>
      end(() => reject(new Error("the PDF check's worker ended without an answer"))),
    );
  });
}
