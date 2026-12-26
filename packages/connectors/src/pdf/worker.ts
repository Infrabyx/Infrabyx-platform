// What the PDF adapters share: reading a file from STORAGE and the isolated worker that parses it
// (`parse.ts`; threat model §3.129).
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { Worker } from "node:worker_threads";
import { PortError } from "@infrabyx/contracts/errors";
import {
  STORAGE_HASH_MISMATCH,
  STORAGE_INTEGRITY_ERROR,
  isStorageIntegrityError,
  type DocFileRef,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";
import type { BundleJob } from "./bundle-core.js";
import type { MarkJob } from "./mark-core.js";
import type { PdfParseLimits, WorkerReply } from "./parse.js";

const PORT = "PDF";
/** The worker's V8 old-generation heap: the default and the most an adapter may give it. */
export const PDF_MEMORY_MB = { default: 256, max: 512 } as const;
export function pdfMemoryMb(asked: number = PDF_MEMORY_MB.default): number {
  return Math.max(32, Math.min(Number.isFinite(asked) ? asked : 0, PDF_MEMORY_MB.max));
}

/** `parse.ts` beside this file (`.ts` when the source runs under the tests, `.js` once built). */
const WORKER_URL = new URL(`./parse${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

/** The file's bytes, within `maxBytes` and matching its SHA-256; every failure a `PortError`. */
export async function readPdf(
  storage: StoragePort,
  file: DocFileRef,
  maxBytes: number,
  adapter: string,
): Promise<Uint8Array> {
  let body: Uint8Array;
  try {
    body = (await storage.get(file.storageKey)).body;
  } catch (e) {
    if (storageKeyUnavailable(e))
      throw new PortError("IPB-KMS-001", PORT, {
        adapter,
        detail: "the file's storage key is disabled or no longer granted",
        meta: { reason: "storage_key_unavailable" },
      });
    // PR-UDF-080 (R1-D-269): a tampered object is not an outage either.
    if (isStorageIntegrityError(e))
      throw new PortError(STORAGE_INTEGRITY_ERROR, PORT, {
        adapter,
        detail: "the file failed STORAGE's integrity check",
        meta: { reason: STORAGE_HASH_MISMATCH },
      });
    throw new PortError("IPB-PORT-002", PORT, {
      adapter,
      detail: "the file could not be read from storage",
      meta: { reason: "unavailable" },
    });
  }
  if (body.length > maxBytes)
    throw refusal(adapter, "IPB-SEC-013", "limit", `the file is over ${maxBytes} bytes`);
  if (sha256Hex(body) !== file.sha256)
    throw refusal(adapter, "IPB-SEC-015", "hash_mismatch", "the bytes are not the file's own");
  return body;
}

/** One worker per call: resource limits, an empty environment, terminated at the deadline. */
export function inPdfWorker<T>(
  job: {
    task: string;
    body: Uint8Array;
    limits: PdfParseLimits;
    plan?: MarkJob;
    pages?: number[];
    files?: Uint8Array[];
    bundle?: BundleJob;
  },
  o: { memoryMb: number; timeoutMs: number; adapter: string },
): Promise<T> {
  // Copies that are handed over whole, so that the worker holds the only one.
  const [copy, ...files] = [job.body, ...(job.files ?? [])].map((b) => new Uint8Array(b)) as [
    Uint8Array<ArrayBuffer>,
    ...Uint8Array<ArrayBuffer>[],
  ];
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    /** The file that is being read, when there are several. */
    let current: number | undefined;
    const worker = new Worker(WORKER_URL, {
      workerData: { ...job, body: undefined, bytes: copy.buffer, files },
      transferList: [copy, ...files].map((b) => b.buffer),
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true,
      resourceLimits: {
        maxOldGenerationSizeMb: o.memoryMb,
        maxYoungGenerationSizeMb: 32,
        codeRangeSizeMb: 16,
        stackSizeMb: 4,
      },
    });
    const done = (err: Error | null, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (err) reject(err);
      else resolve(value as T);
    };
    const no = (
      code: "IPB-SEC-010" | "IPB-SEC-013",
      reason: string,
      detail: string,
      file?: number,
    ) => done(refusal(o.adapter, code, reason, detail, file));
    const timer = setTimeout(
      () => no("IPB-SEC-013", "timeout", `the parse took over ${o.timeoutMs} ms`, current),
      o.timeoutMs,
    );
    worker.on("message", (m: WorkerReply<T> | { file: number }) => {
      if (!("ok" in m)) current = m.file;
      else if (m.ok) done(null, m.result);
      else no(m.code, m.reason, m.detail, m.file);
    });
    worker.once("error", (e: Error & { code?: string }) =>
      e.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? no("IPB-SEC-013", "memory", `the parse needed over ${o.memoryMb} MiB`, current)
        : no("IPB-SEC-010", "malformed", "the file could not be parsed", current),
    );
    worker.once("exit", () =>
      no("IPB-SEC-010", "malformed", "the parser stopped without an answer", current),
    );
  });
}

/**
 * PR-UDF-067: a STORAGE read refused because the object's named tenant key is disabled or no
 * longer granted (IPB-KMS-001 `storage_key_unavailable`, PR-UDF-058) is not a storage outage. It is
 * passed on as that code and fixed label only: not the key reference, the vendor's error name or
 * its cause.
 */
function storageKeyUnavailable(e: unknown): boolean {
  const err = e as { code?: unknown; meta?: { reason?: unknown } } | null | undefined;
  return err?.code === "IPB-KMS-001" && err.meta?.reason === "storage_key_unavailable";
}

export function refusal(
  adapter: string,
  code: "IPB-SEC-010" | "IPB-SEC-013" | "IPB-SEC-015",
  reason: string,
  detail: string,
  file?: number,
): PortError {
  const meta = { reason, ...(file === undefined ? {} : { file }) };
  return new PortError(code, PORT, { adapter, detail, meta });
}
