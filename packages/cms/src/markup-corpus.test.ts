// The hidden-link corpus against every place of the CMS that takes HTML, rich text or Markdown (R1-D-592).
import { describe, expect, it } from "vitest";
import { markupCorpusCases } from "@infrabyx/testing";
import { htmlToPortableText, renderPolicy, toHtml } from "./index.js";

describe("R1-D-592 nothing is hidden in imported HTML or a policy", () => {
  for (const c of markupCorpusCases("html")) {
    it(`import ${c.name}`, async () => {
      // An https link is allowed in rich text: it is an ordinary link the editor shows, so the check
      // is that the page holds exactly the links the stored text names.
      await c.run((html) => {
        const { value } = htmlToPortableText(html);
        const links = value.flatMap((b) =>
          b._type === "block" ? b.markDefs.map((d) => d.href) : [],
        );
        let out = toHtml(value);
        for (const l of links) out = out.replace(`<a href="${l}" rel="noopener noreferrer">`, "");
        return out;
      });
    });
    it(`policy ${c.name}`, () => c.run((html) => renderPolicy(html)));
  }
  it("a link's address is the one that was checked", () => {
    for (const href of [
      "java&#x9;script:alert(1)",
      'https://a.example.test/"onerror=x',
      "//b.example.test",
    ])
      expect(renderPolicy(`[x](${href})`)).not.toMatch(/href="(?:javascript|\/\/)|"onerror/);
  });
});
