// PR-LD-72 (R1-D-768): the rules travel with the code that a bundler takes along.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MASK_RULES_FILE } from "./mask-rules.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("@IPB-02 the masking rules", () => {
  it("are the same in the module and in mask.rules.json", () => {
    const { $comment: _, ...file } = JSON.parse(read("../mask.rules.json"));
    expect(MASK_RULES_FILE).toEqual(file);
  });

  it("are not read by a path when the module loads", () => {
    expect(read("./mask.ts")).not.toMatch(/createRequire|readFileSync|import\.meta/);
  });
});
