// The OCR and TRANSLATE fakes (LawDocs PR-LD-09; R1-D-604). `FakeOcr` answers the pages a test gives it
// for a file's SHA-256; `FakeTranslate` puts the target language before the text and applies the terms.
import { PortError } from "@infrabyx/contracts/errors";
import {
  OcrRequest,
  TranslateRequest,
  missingTerms,
  type AdapterDescriptor,
  type OcrPage,
  type OcrPort,
  type OcrText,
  type OcrUnreadableReason,
  type PortHealth,
  type TranslatePort,
  type Translation,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";

const up = async (): Promise<PortHealth> => ({
  status: "up",
  latency_ms: 0,
  checked_at: new Date().toISOString(),
});

export class FakeOcr implements OcrPort {
  readonly descriptor: AdapterDescriptor = {
    port: "OCR",
    adapter: "fake-ocr",
    residency: "IN",
    maxDataClass: "REGULATED",
  };
  readonly health = up;
  /** Files that reached the reader. */
  calls = 0;
  private readonly files = new Map<string, OcrPage[]>();

  /**
   * The pages this file has: each as lines of text from the top, none for a blank page, or the reason
   * why the page cannot be read.
   */
  put(
    sha256: string,
    pages: readonly (readonly string[] | OcrUnreadableReason)[],
    confidence = 0.98,
  ): void {
    this.files.set(
      sha256,
      pages.map((lines, i): OcrPage => {
        const page = i + 1;
        if (typeof lines === "string") return { page, outcome: "UNREADABLE", reason: lines };
        if (!lines.length) return { page, outcome: "BLANK" };
        const box = (j: number) => ({
          x: 0.1,
          y: 0.05 + (0.9 * j) / lines.length,
          width: 0.8,
          height: 0.8 / lines.length,
        });
        return {
          page,
          outcome: "TEXT",
          lines: lines.map((text, j) => ({ text, box: box(j), confidence })),
        };
      }),
    );
  }

  async extractText(raw: OcrRequest): Promise<OcrText> {
    const req = OcrRequest.parse(raw);
    if (req.scan.verdict !== "CLEAN" || req.scan.file.sha256 !== req.file.sha256)
      throw new PortError(req.scan.verdict === "INFECTED" ? "IPB-SEC-011" : "IPB-SEC-015", "OCR", {
        detail: "the file has no CLEAN scan of these bytes",
      });
    const pages = this.files.get(req.file.sha256);
    if (!pages) throw new PortError("IPB-SEC-010", "OCR", { detail: "not a readable scan" });
    if (req.pages?.some((n) => n > pages.length))
      throw new PortError("IPB-PORT-001", "OCR", { detail: "the file has no such page" });
    this.calls += 1;
    return {
      pages: structuredClone(pages.filter((p) => !req.pages || req.pages.includes(p.page))),
      adapter: this.descriptor.adapter,
      vendorRef: newId("ocr"),
    };
  }
}

export class FakeTranslate implements TranslatePort {
  readonly descriptor: AdapterDescriptor = {
    port: "TRANSLATE",
    adapter: "fake-translate",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  readonly health = up;
  /** Terms the fake forgets, to test what a product does with `missing`. */
  readonly forgets = new Set<string>();

  async translate(raw: TranslateRequest): Promise<Translation> {
    const req = TranslateRequest.parse(raw);
    const terms = [...(req.terms ?? [])].sort((a, b) => b.from.length - a.from.length);
    const texts = req.texts.map((t) => {
      const out = terms
        .filter((x) => !this.forgets.has(x.from))
        .reduce((s, x) => s.replaceAll(x.from, x.to), t);
      return `[${req.to}] ${terms.filter((x) => this.forgets.has(x.from)).reduce((s, x) => s.replaceAll(x.from, "…"), out)}`;
    });
    return {
      texts,
      missing: req.texts.map((t, i) => missingTerms(t, texts[i]!, req.terms ?? [])),
      notAuthoritative: true,
      adapter: this.descriptor.adapter,
      vendorRef: newId("trn"),
    };
  }
  /** By script only: Devanagari is `hi`, Tamil `ta`, everything else `en`. */
  async detect(text: string): Promise<{ language: string; confidence: number }> {
    const language = /\p{Script=Devanagari}/u.test(text)
      ? "hi"
      : /\p{Script=Tamil}/u.test(text)
        ? "ta"
        : "en";
    return { language, confidence: 0.9 };
  }
}
