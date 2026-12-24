// The five fakes of PR-LD-08, PR-LD-09 and PR-OH-32 against their contract cases (R1-D-604).
import { describe, expect, it } from "vitest";
import { marketingDifference } from "@infrabyx/contracts/ports";
import { defineContractSuite } from "../contract.js";
import {
  crmMarketingContractCases,
  everyMarketingPerson,
  FakeCrmMarketing,
} from "./crm-marketing.js";
import { FakeOcr, FakeTranslate, ocrContractCases, translateContractCases } from "./language.js";
import { FakeSearch, FakeVector, searchContractCases, vectorContractCases } from "./search.js";

const tenants = ["tnt_a", "tnt_b"] as const;
defineContractSuite("SEARCH", () => new FakeSearch(), searchContractCases({ tenants }));
defineContractSuite("VECTOR", () => new FakeVector(), vectorContractCases({ tenants }));

const file = { storageKey: "tenant/tnt_a/uploads/scan.pdf", sha256: "a".repeat(64) };
const ocr = () => {
  const f = new FakeOcr();
  f.put(file.sha256, [["Lease deed", "First line"], ["दूसरा पृष्ठ"], "no_words"]);
  return f;
};
defineContractSuite(
  "OCR",
  ocr,
  ocrContractCases({ file, languages: ["en", "hi"], words: ["Lease", "दूसरा"], unreadable: 3 }),
);
defineContractSuite("TRANSLATE", () => new FakeTranslate(), translateContractCases());
defineContractSuite(
  "CRM_MARKETING",
  () => new FakeCrmMarketing(),
  crmMarketingContractCases({
    sayNo: async (p, ref, channel) => void (p as FakeCrmMarketing).unsubscribe(ref, channel),
  }),
);

describe("the fakes", () => {
  it("a forgotten term is reported", async () => {
    const t = new FakeTranslate();
    t.forgets.add("Arbitrator");
    const term = { from: "Arbitrator", to: "मध्यस्थ" };
    const r = await t.translate({
      texts: ["The Arbitrator decides."],
      from: "en",
      to: "hi",
      domain: "legal",
      terms: [term],
    });
    expect(r.missing).toEqual([[term]]);
  });

  it("everybody read back shows what to remove, refuse and put", async () => {
    const p = new FakeCrmMarketing();
    const at = (n: number) => ({
      ref: `per_${String(n)}`,
      email: `p${String(n)}@example.com`,
      lists: ["news"],
      consent: { email: "cns" },
    });
    await p.put([at(1), at(2), at(3)]);
    const wanted = [
      { ...at(1), lists: ["news", "events"] },
      { ref: "per_2", mobile: "+919900000002", lists: ["news"], consent: { sms: "cns" } },
      at(4),
    ];
    expect(marketingDifference(wanted, await everyMarketingPerson(p))).toEqual({
      remove: ["per_3"],
      refuse: [{ ref: "per_2", channel: "email" }],
      put: ["per_1", "per_4"],
    });
  });
});
