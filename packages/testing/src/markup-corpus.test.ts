import { describe, expect, it } from "vitest";
import { markupCorpusCases } from "./markup-corpus.js";

describe("the markup corpus", () => {
  for (const kind of ["html", "svg"] as const)
    for (const c of markupCorpusCases(kind)) {
      it(`${kind}: fails a cleaner that does nothing: ${c.name}`, async () => {
        await expect(c.run((markup) => markup)).rejects.toThrow();
      });
      it(`${kind}: accepts a refusal: ${c.name}`, () => c.run(() => null));
    }
});
