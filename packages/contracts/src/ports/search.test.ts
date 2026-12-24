// Words and terms (PR-LD-08), OCR answers and locked terms (PR-LD-09), a person's consent (PR-OH-32).
import { describe, expect, it } from "vitest";
import { PORT_CATALOGUE, R1_PORTS } from "./catalogue.js";
import { portDefaultDataClass } from "./common.js";
import { MarketingPerson } from "./crm-marketing.js";
import { ocrTextProblem, ocrUnreadPages, type OcrText } from "./ocr.js";
import { payloadClass } from "./payload-class.js";
import { OcrRequest } from "./ocr.js";
import { SearchDoc, SearchQuery, searchTerms, searchWords } from "./search.js";
import { missingTerms, TranslateRequest } from "./translate.js";
import { VectorCollection, VectorItem } from "./vector.js";

describe("the ports of PR-LD-08, PR-LD-09 and PR-OH-32", () => {
  it("are defined, and every field has its data class", () => {
    for (const p of ["SEARCH", "VECTOR", "OCR", "TRANSLATE", "CRM_MARKETING"] as const) {
      expect(PORT_CATALOGUE[p].interfaceDefined, p).toBe(true);
      expect(R1_PORTS).toContain(p);
    }
    expect(portDefaultDataClass("OCR")).toBe("REGULATED");
    expect(portDefaultDataClass("SEARCH")).toBe("CONFIDENTIAL");
    for (const s of [SearchDoc, SearchQuery, VectorItem, VectorCollection, MarketingPerson])
      expect(payloadClass(s).unannotated).toEqual([]);
    expect(payloadClass(OcrRequest).unannotated).toEqual([]);
    expect(payloadClass(TranslateRequest).unannotated).toEqual([]);
    expect(payloadClass(MarketingPerson).recipientFields).toEqual(["email", "mobile"]);
  });
});

describe("searchWords", () => {
  it("keeps the words of every script whole", () => {
    expect(searchWords("Lease-Deed, §138(1)")).toEqual(["lease", "deed", "138", "1"]);
    expect(searchWords("किराया समझौता")).toEqual(["किराया", "समझौता"]);
    expect(searchWords("धारा १३८")).toEqual(["धारा", "138"]);
    expect(searchWords("ஒப்பந்தம் ௧௨")).toEqual(["ஒப்பந்தம்", "12"]);
    expect(searchWords("हिन्दी")).toEqual(searchWords("हिंदी"));
    expect(searchWords("चाँद")).toEqual(searchWords("चांद"));
    // क़ as one letter or as two; a joiner inside a word; full-width letters.
    expect(searchWords("\u0958")).toEqual(searchWords("\u0915\u093c"));
    expect(searchWords("क्\u200dष")).toEqual(searchWords("क्ष"));
    expect(searchWords("ＡＢＣ")).toEqual(["abc"]);
    expect(searchWords("…'!\\")).toEqual([]);
    expect(searchWords("x".repeat(500))[0]).toHaveLength(100);
  });

  it("a query is words and phrases, at most twenty words", () => {
    expect(searchTerms('rent "each  Month" due')).toEqual([["rent"], ["each", "month"], ["due"]]);
    expect(searchTerms('"" "!" ')).toEqual([]);
    expect(searchTerms('open "quote')).toEqual([["open"], ["quote"]]);
    expect(searchTerms("a ".repeat(100))).toHaveLength(20);
  });
});

describe("answers", () => {
  const page = (n: number, over = {}) => ({
    page: n,
    outcome: "TEXT" as const,
    lines: [
      { text: "x", box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 }, confidence: 0.9, ...over },
    ],
  });
  const text = (...pages: OcrText["pages"]): OcrText => ({ pages, adapter: "a", vendorRef: "v" });
  it("OCR: a page not asked for, a box off the page or a false confidence is a problem", () => {
    expect(ocrTextProblem({}, text(page(1), page(2)))).toBeNull();
    expect(ocrTextProblem({ pages: [2] }, text(page(2)))).toBeNull();
    expect(ocrTextProblem({ pages: [2] }, text(page(1)))).toBe("page");
    expect(ocrTextProblem({ pages: [1, 2] }, text(page(1)))).toBe("page");
    expect(ocrTextProblem({}, text(page(1), page(1)))).toBe("page");
    const off = { box: { x: 0.8, y: 0.1, width: 0.5, height: 0.1 } };
    expect(ocrTextProblem({}, text(page(1, off)))).toBe("box");
    expect(ocrTextProblem({}, text(page(1, { confidence: 98 })))).toBe("confidence");
  });
  it("OCR: a page that could not be read is never one where nothing was found", () => {
    const blank = { page: 2, outcome: "BLANK" as const };
    const unread = { page: 3, outcome: "UNREADABLE" as const, reason: "no_words" as const };
    const r = text(page(1), blank, unread);
    expect(ocrTextProblem({}, r)).toBeNull();
    expect(ocrUnreadPages(r)).toEqual([3]);
    expect(ocrUnreadPages(text(page(1), blank))).toEqual([]);
    expect(ocrTextProblem({}, text({ page: 1, outcome: "TEXT", lines: [] }))).toBe("empty");
    expect(ocrTextProblem({}, text(page(1, { text: " " })))).toBe("empty");
  });
  it("a locked term is looked for as a whole word", () => {
    const t = [{ from: "act", to: "अधिनियम" }];
    expect(missingTerms("The Act applies", "अधिनियम लागू", t)).toEqual([]);
    expect(missingTerms("The Act applies", "कानून लागू", t)).toEqual(t);
    expect(missingTerms("The contract applies", "अनुबंध लागू", t)).toEqual([]);
    expect(missingTerms("a.b (c)", "x", [{ from: "a.b (c)", to: "y" }])).toHaveLength(1);
  });
  it("a person goes to the provider only with consent for each address", () => {
    const p = { ref: "per_1", email: "a@example.com", lists: [], consent: { email: "cns_1" } };
    expect(MarketingPerson.safeParse(p).success).toBe(true);
    for (const bad of [
      { ...p, consent: {} },
      { ...p, email: undefined },
      { ...p, mobile: "+919900000001" },
      { ...p, consent: { sms: "cns_1" } },
      { ...p, pan: "ABCDE1234F" },
    ])
      expect(MarketingPerson.safeParse(bad).success).toBe(false);
  });
});
