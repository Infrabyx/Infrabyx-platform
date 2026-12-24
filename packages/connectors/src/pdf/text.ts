// PDF adapter `pdf-text` (IPB-01 PDF; IPB-02-44; LawDocsComply PR-LDC-39, R1-D-117, R1-D-160;
// R1-plan M89; threat model §3.129): `extractText` only, in-process, with no dependency. The other
// `PdfPort` methods are the file-operation adapters' (pdf-lib, pdfcpu, Gotenberg) and are declared
// unsupported here (`IPB-PORT-001`, reason `unsupported`).
//   * AV first: the request carries the AV port's result, and nothing is read unless it is `CLEAN`
//     for the file's SHA-256 (`assertScannedClean`); the bytes read from STORAGE must hash to it too,
//     so a file swapped after its scan is refused (`IPB-SEC-015`).
//   * A STORAGE read refused because the object's named tenant key is disabled or no longer granted
//     is `IPB-KMS-001` (reason `storage_key_unavailable`, PR-UDF-067); a read STORAGE refuses for
//     integrity is `IPB-STOR-005` (reason `hash_mismatch`, PR-UDF-080, R1-D-269); any other read
//     failure is `IPB-PORT-002` (reason `unavailable`).
//   * Isolated: the parse (`parse.ts`) runs in a `worker_thread` with V8 heap and stack limits, an
//     empty environment and no inherited flags, and is terminated at its deadline, so a hostile file
//     can neither hang nor exhaust the calling process. A worker that runs out of memory or time is
//     `IPB-SEC-013` (reason `memory` or `timeout`).
//   * Bounded: limits as asked, capped by the platform maxima (`resolvePdfTextLimits`).
//   * Never fetches, executes or writes anything; the file's content is never logged or quoted.
import { PortError } from "@infrabyx/contracts/errors";
import {
  PdfTextRequest,
  assertScannedClean,
  resolvePdfTextLimits,
  type AdapterDescriptor,
  type DocFileRef,
  type PdfPort,
  type PdfTextResult,
  type PortCall,
  type PortHealth,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { PDF_TEXT_WORKER_TASK, type ParsedPdf } from "./parse.js";
import { PDF_MEMORY_MB, inPdfWorker, pdfMemoryMb, readPdf } from "./worker.js";

const PORT = "PDF";
const ADAPTER = "pdf-text";
/** The worker's V8 old-generation heap: the default and the most an adapter may give it. */
export const PDF_TEXT_MEMORY_MB = PDF_MEMORY_MB;

export interface PdfTextOptions {
  /** Where uploads are read from (the tenant's STORAGE). */
  storage: StoragePort;
  /** The worker's heap in MiB (default 256, at most 512). */
  memoryMb?: number;
}

const UNSUPPORTED = [
  "merge",
  "split",
  "stamp",
  "sign",
  "redact",
  "toPdfA",
  "extractPages",
  "watermark",
  "linearise",
  "pageCount",
] as const;

export class PdfTextExtractor implements PdfPort {
  readonly descriptor: AdapterDescriptor = {
    port: PORT,
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "REGULATED",
    capabilities: Object.fromEntries(UNSUPPORTED.map((m) => [m, "unsupported" as const])),
  };
  private readonly memoryMb: number;

  constructor(private readonly o: PdfTextOptions) {
    this.memoryMb = pdfMemoryMb(o.memoryMb);
  }

  async health(): Promise<PortHealth> {
    // In-process: nothing to reach. Each call starts its own worker.
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  async extractText(raw: PdfTextRequest, _call?: PortCall): Promise<PdfTextResult> {
    const req = PdfTextRequest.parse(raw);
    assertScannedClean(req.scan, req.file.sha256, PORT, ADAPTER);
    const limits = resolvePdfTextLimits(req.limits);
    const body = await readPdf(this.o.storage, req.file, limits.maxFileBytes, ADAPTER);
    const { timeoutMs, ...parse } = limits;
    const r = await inPdfWorker<ParsedPdf>(
      { task: PDF_TEXT_WORKER_TASK, body, limits: { ...parse, order: req.order ?? "drawn" } },
      { memoryMb: this.memoryMb, timeoutMs, adapter: ADAPTER },
    );
    return {
      pages: r.pages.map((p) => ({ index: p.index, text: p.text, needsOcr: p.needsOcr })),
      pageCount: r.pageCount,
      ...(r.truncated ? { truncated: true } : {}),
    };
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
  async toPdfA(): Promise<DocFileRef> {
    throw unsupported("toPdfA");
  }
  async extractPages(): Promise<DocFileRef> {
    throw unsupported("extractPages");
  }
  async watermark(): Promise<DocFileRef> {
    throw unsupported("watermark");
  }
  async linearise(): Promise<DocFileRef> {
    throw unsupported("linearise");
  }
  async pageCount(): Promise<number> {
    throw unsupported("pageCount");
  }
}

function unsupported(method: string): PortError {
  return new PortError("IPB-PORT-001", PORT, {
    adapter: ADAPTER,
    detail: `${method} is not offered by the pdf-text adapter (text extraction only)`,
    meta: { reason: "unsupported", method },
  });
}
