// The OCR and TRANSLATE contract cases (LawDocs PR-LD-09; R1-D-604), for every adapter.
import { expect } from "vitest";
import {
  ocrTextProblem,
  ocrUnreadPages,
  type OcrPort,
  type OcrRequest,
  type TranslatePort,
} from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";

export { FakeOcr, FakeTranslate } from "@infrabyx/fakes";

export interface OcrFixture {
  /** A scan of at least two pages, with its CLEAN scan. */
  file: OcrRequest["file"];
  languages: string[];
  /** A word on each page, from page 1. */
  words: string[];
  /** A page after those that shows something no reader can turn into words. */
  unreadable: number;
}

export function ocrContractCases(f: OcrFixture): Array<ContractCase<OcrPort>> {
  const clean = { verdict: "CLEAN" as const, file: f.file };
  const req = { file: f.file, scan: clean, languages: f.languages };
  return [
    {
      name: "answers each page with its lines, their places and a confidence",
      method: "extractText",
      async run(p) {
        const r = await p.extractText(req);
        expect(ocrTextProblem({}, r)).toBeNull();
        expect(r.vendorRef).toBeTruthy();
        f.words.forEach((w, i) => {
          const p = r.pages.find((x) => x.page === i + 1);
          expect(p?.outcome === "TEXT" && p.lines.map((l) => l.text).join("\n")).toContain(w);
        });
      },
    },
    {
      name: "says that a page could not be read, never that nothing is on it",
      method: "extractText",
      async run(p) {
        const r = await p.extractText({ ...req, pages: [f.unreadable] });
        expect(r.pages).toMatchObject([{ page: f.unreadable, outcome: "UNREADABLE" }]);
        expect(ocrUnreadPages(r)).toEqual([f.unreadable]);
      },
    },
    {
      name: "reads only the pages asked for, with their own numbers",
      method: "extractText",
      async run(p) {
        const r = await p.extractText({ ...req, pages: [2] });
        expect(ocrTextProblem({ pages: [2] }, r)).toBeNull();
        expect(r.pages.map((x) => x.page)).toEqual([2]);
      },
    },
    {
      name: "refuses a file without a CLEAN scan of exactly these bytes",
      method: "extractText",
      async run(p) {
        await expect(
          p.extractText({ ...req, scan: { verdict: "INFECTED", file: f.file } }),
        ).rejects.toMatchObject({ code: "IPB-SEC-011" });
        await expect(
          p.extractText({
            ...req,
            scan: { verdict: "CLEAN", file: { ...f.file, sha256: "0".repeat(64) } },
          }),
        ).rejects.toMatchObject({ code: "IPB-SEC-015" });
      },
    },
  ];
}

export function translateContractCases(): Array<ContractCase<TranslatePort>> {
  return [
    {
      name: "translates each text in order, marked as a machine's, and reports lost terms",
      method: "translate",
      async run(p) {
        const terms = [{ from: "Arbitrator", to: "मध्यस्थ" }];
        const texts = ["The Arbitrator decides.", "Rent is due."];
        const r = await p.translate({ texts, from: "en", to: "hi", domain: "legal", terms });
        expect(r.texts).toHaveLength(2);
        expect(r.notAuthoritative).toBe(true);
        expect(r.missing).toHaveLength(2);
        expect(r.missing[1]).toEqual([]);
        // Either the fixed word is there, or the adapter says that it is not.
        expect(r.texts[0]!.includes("मध्यस्थ")).toBe(r.missing[0]!.length === 0);
      },
    },
    {
      name: "refuses a translation into the same language",
      method: "translate",
      async run(p) {
        await expect(
          p.translate({ texts: ["x"], from: "en", to: "en", domain: "general" }),
        ).rejects.toThrow();
      },
    },
    {
      name: "names the language of a text",
      method: "detect",
      async run(p) {
        expect((await p.detect("यह किराया समझौता है")).language).toBe("hi");
        expect((await p.detect("This is a lease agreement")).language).toBe("en");
      },
    },
  ];
}
