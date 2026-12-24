// OCR reference adapter `tesseract` (Operations Hub PR-OH-39 with LawDocs PR-LD-09; R1-D-620; threat
// model §3.334): English and Hindi, read inside the product's own process. No vendor, no account, no
// server, and no file leaves the cluster.
//   * The file is read from STORAGE by reference, only after a CLEAN scan of exactly these bytes.
//   * `read.ts` opens it in a thread of its own, as WebAssembly. A page over its limit of time or memory
//     ends that thread; the pages after it are read in a new one. A few files at once, the rest wait.
//   * A page that could not be read is `UNREADABLE`. When the reader itself fails, the call throws: there
//     is no path on which a failure looks like an empty page.
//   * Off behind `ai.ocr.tesseract.enabled`. Never logged: the text, the file's name or its hash.
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { PortError } from "@infrabyx/contracts/errors";
import {
  OcrRequest,
  ocrTextProblem,
  type AdapterDescriptor,
  type OcrPage,
  type OcrPort,
  type OcrText,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId, sha256Hex } from "@infrabyx/crypto";
import type { OcrJob, OcrWorkerMessage } from "./read.js";

const PORT = "OCR";
const ADAPTER = "tesseract";
/** The languages this reader knows, by the port's language tag. */
export const TESSERACT_LANGUAGES: Readonly<Record<string, string>> = { en: "eng", hi: "hin" };
/** The optional packages a product installs to use this adapter, at the versions of the guide (§7mi). */
export const OCR_PACKAGES = [
  "tesseract.js-core",
  "@tesseract.js-data/eng",
  "@tesseract.js-data/hin",
  "@hyzyla/pdfium",
] as const;

export interface TesseractOcrLimits {
  /** Largest file (default 25 MiB). */
  maxBytes: number;
  /** Pages in one call (default 50): send a longer file in parts. */
  maxPages: number;
  /** One page, and the opening of the file (default 30 s). */
  pageMs: number;
  /** The whole file, without the wait for its turn (default 240 s). */
  fileMs: number;
  /** The wait for its turn (default 60 s). */
  waitMs: number;
  /** Each of the two programs that open the file (default 512 MiB, at least 64). */
  memoryMb: number;
  /** Files at once in this process, over all adapters that share a limit (default 2). */
  atOnce: number;
}
const LIMITS: TesseractOcrLimits = {
  maxBytes: 25 * 1024 * 1024,
  maxPages: 50,
  pageMs: 30_000,
  fileMs: 240_000,
  waitMs: 60_000,
  memoryMb: 512,
  atOnce: 2,
};

export interface TesseractOcrOptions {
  /** Where the files are read from (the tenant's STORAGE). */
  storage: StoragePort;
  /** `ai.ocr.tesseract.enabled` (off by default). */
  enabled: () => Promise<boolean> | boolean;
  limits?: Partial<TesseractOcrLimits>;
}

/** `read.ts` beside this file (`.ts` when the source runs under the tests, `.js` once built). */
const WORKER_URL = new URL(`./read${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

/** The kinds of file the reader takes, by their first bytes. */
function kindOf(b: Uint8Array): "pdf" | "image" | null {
  const head = Buffer.from(b.subarray(0, 8)).toString("latin1");
  if (head.startsWith("%PDF-")) return "pdf";
  return head === "\x89PNG\r\n\x1a\n" || head.startsWith("\xff\xd8\xff") ? "image" : null;
}

// Files being read in this process, whichever adapter asked: the memory they use is shared by all.
let reading = 0;
const waiting: (() => void)[] = [];

export class TesseractOcr implements OcrPort {
  readonly descriptor: AdapterDescriptor = {
    port: PORT,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
    capabilities: {
      extractFields: "unsupported",
      extractTables: "unsupported",
      classify: "unsupported",
    },
  };
  private readonly l: TesseractOcrLimits;

  constructor(private readonly o: TesseractOcrOptions) {
    this.l = { ...LIMITS, ...o.limits };
    for (const [k, v] of Object.entries(this.l))
      if (!(Number.isSafeInteger(v) && v >= (k === "memoryMb" ? 64 : 1)))
        throw new RangeError(`TesseractOcr limits.${k} is not a usable whole number`);
  }

  /** Whether the optional packages are installed. */
  async health(): Promise<PortHealth> {
    const started = Date.now();
    let status: PortHealth["status"] = "up";
    const at = createRequire(import.meta.url);
    try {
      for (const p of OCR_PACKAGES) at.resolve(`${p}/package.json`);
    } catch {
      status = "down";
    }
    return {
      status,
      latency_ms: Date.now() - started,
      checked_at: new Date().toISOString(),
    };
  }

  private refuse(
    code:
      | "IPB-PORT-001"
      | "IPB-PORT-002"
      | "IPB-SEC-010"
      | "IPB-SEC-011"
      | "IPB-SEC-013"
      | "IPB-SEC-015",
    detail: string,
    reason: string,
  ): PortError {
    return new PortError(code, PORT, { adapter: ADAPTER, detail, meta: { reason } });
  }

  async extractText(raw: OcrRequest, _call?: PortCall): Promise<OcrText> {
    if (!(await this.o.enabled()))
      throw this.refuse("IPB-PORT-001", "ai.ocr.tesseract.enabled is off", "disabled");
    const req = OcrRequest.parse(raw);
    const { file, scan } = req;
    if (
      scan.verdict !== "CLEAN" ||
      scan.file.sha256 !== file.sha256 ||
      scan.file.storageKey !== file.storageKey
    )
      throw this.refuse(
        scan.verdict === "INFECTED" ? "IPB-SEC-011" : "IPB-SEC-015",
        "the file has no CLEAN scan of these bytes",
        "scan",
      );
    const langs = [...new Set(req.languages.map((l) => TESSERACT_LANGUAGES[l.split("-")[0]!]))];
    if (!langs.every((l) => l !== undefined))
      throw this.refuse("IPB-PORT-001", "this reader knows English and Hindi only", "language");

    const { body } = await this.o.storage.get(file.storageKey);
    if (sha256Hex(body) !== file.sha256)
      throw this.refuse("IPB-SEC-015", "the bytes are not the file's", "hash_mismatch");
    if (body.byteLength > this.l.maxBytes)
      throw this.refuse("IPB-SEC-013", "the file is over the reader's limit", "too_large");
    const kind = kindOf(body);
    if (!kind) throw this.refuse("IPB-SEC-010", "not a PDF, PNG or JPEG file", "type");

    const pages = req.pages ? [...new Set(req.pages)].sort((a, b) => a - b) : null;
    await this.turn();
    let read: OcrPage[];
    try {
      read = await this.read(body, kind === "pdf", langs, pages);
    } finally {
      reading--;
      waiting.shift()?.();
    }
    const answer: OcrText = { pages: read, adapter: ADAPTER, vendorRef: newId("ocr") };
    const problem = ocrTextProblem(pages ? { pages } : {}, answer);
    if (problem)
      throw this.refuse("IPB-PORT-002", "the reader's answer is wrong", `answer_${problem}`);
    return answer;
  }

  /** Waits until fewer than `atOnce` files are being read. */
  private async turn(): Promise<void> {
    const until = Date.now() + this.l.waitMs;
    while (reading >= this.l.atOnce) {
      const left = until - Date.now();
      let wake!: () => void;
      const woken = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), Math.max(left, 0));
        wake = () => {
          clearTimeout(timer);
          resolve(true);
        };
        waiting.push(wake);
      });
      if (!woken) {
        const i = waiting.indexOf(wake);
        if (i >= 0) waiting.splice(i, 1);
        throw this.refuse("IPB-PORT-002", "too many files are being read: try again", "busy");
      }
    }
    reading++;
  }

  /** Every page asked for, over as many threads as its bad pages make necessary. */
  private async read(
    body: Uint8Array,
    pdf: boolean,
    langs: string[],
    asked: number[] | null,
  ): Promise<OcrPage[]> {
    const until = Date.now() + this.l.fileMs;
    const out: OcrPage[] = [];
    let left = asked;
    do {
      const r = await this.thread(body, pdf, langs, left, until);
      out.push(...r.pages);
      left = r.left;
      // The file's own time is over: nobody looked at the pages that remain.
      if (left.length && Date.now() >= until)
        return [
          ...out,
          ...left.map((page): OcrPage => ({ page, outcome: "UNREADABLE", reason: "timeout" })),
        ];
    } while (left.length);
    return out;
  }

  /** One thread: the pages it finished, and those that still need one. */
  private thread(
    body: Uint8Array,
    pdf: boolean,
    langs: string[],
    pages: number[] | null,
    until: number,
  ): Promise<{ pages: OcrPage[]; left: number[] }> {
    const bytes = new Uint8Array(body).buffer;
    const { memoryMb, maxPages, pageMs } = this.l;
    const job: OcrJob = {
      task: "infrabyx-ocr",
      ...{ bytes, pdf, langs, pages, maxPages, memoryMb },
    };
    return new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_URL, {
        workerData: job,
        transferList: [bytes],
        env: {},
        execArgv: [],
        stdout: true,
        stderr: true,
        // The programs' own memory is limited in `read.ts`; this is the thread's JavaScript.
        resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
      });
      const done: OcrPage[] = [];
      let left: number[] | null = null;
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const end = (how: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate().then(how, how);
      };
      const finish = () => end(() => resolve({ pages: done, left: left ?? [] }));
      const fail = (e: PortError) => end(() => reject(e));
      /** The page in hand ended the thread; without an open file it is the file's fault. */
      const lost = (reason: "timeout" | "memory" | "damaged") => {
        // The end of a thread that has already answered takes no page with it.
        if (settled) return;
        const page = left?.shift();
        if (page === undefined)
          return fail(
            reason === "damaged"
              ? this.refuse("IPB-PORT-002", "the reader stopped without an answer", "stopped")
              : this.refuse("IPB-SEC-013", "the file could not be opened in its limits", reason),
          );
        done.push({ page, outcome: "UNREADABLE", reason });
        finish();
      };
      const clock = () => {
        clearTimeout(timer);
        timer = setTimeout(
          () => lost("timeout"),
          Math.max(Math.min(pageMs, until - Date.now()), 0),
        );
      };
      clock();
      worker.on("message", (m: OcrWorkerMessage) => {
        if (settled) return;
        if (m.kind === "open") {
          left = [...m.pages];
          clock();
        } else if (m.kind === "page") {
          // One answer for each page, in order: anything else is not this reader's.
          if (left?.shift() !== m.page.page)
            return fail(this.refuse("IPB-PORT-002", "the reader's answer is wrong", "answer_page"));
          done.push(m.page);
          if (left.length) clock();
          else finish();
        } else if (m.kind === "again") finish();
        else fail(this.refused(m.reason));
      });
      worker.once("error", (e: Error & { code?: string }) =>
        lost(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "damaged"),
      );
      worker.once("exit", () => lost("damaged"));
    });
  }

  private refused(reason: (OcrWorkerMessage & { kind: "refused" })["reason"]): PortError {
    switch (reason) {
      case "not_installed":
        return this.refuse("IPB-PORT-002", `install ${OCR_PACKAGES.join(", ")}`, reason);
      case "damaged":
        return this.refuse("IPB-SEC-010", "the file could not be opened", reason);
      case "no_such_page":
        return this.refuse("IPB-PORT-001", "the file has fewer pages", reason);
      default:
        return this.refuse("IPB-SEC-013", "the file is over the reader's limits", reason);
    }
  }
}
