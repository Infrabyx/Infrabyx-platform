// The stages of a deployment with a key for stored hashes (R1-D-656).
import { describe, expect, it } from "vitest";
import { BlindIndexer, localBlindIndexRoot } from "./blind-index-keys.js";
import { keptHash, keptHashes, valueHasher } from "./kept-hash.js";

const T = "tnt_a";
const PLAIN = "a".repeat(64);
const keys = (current: string, previous?: string) =>
  new BlindIndexer({
    product: "ipb",
    scope: "value-hash",
    current: localBlindIndexRoot(current),
    ...(previous ? { previous: localBlindIndexRoot(previous) } : {}),
  });
const under = (version: string) => keys(version).index(T, PLAIN).value;

describe("stored hashes", () => {
  it("without a key the plain hash is written and found", () => {
    expect(keptHash(undefined, T, PLAIN)).toBe(PLAIN);
    expect(keptHashes(undefined, T, PLAIN)).toEqual([PLAIN]);
  });

  it("the first step writes the plain hash and finds both", () => {
    const h = valueHasher(keys("1"), { readOnly: true });
    expect(keptHash(h, T, PLAIN)).toBe(PLAIN);
    expect(keptHashes(h, T, PLAIN)).toEqual([PLAIN, under("1")]);
  });

  it("the second step writes under the key and finds both", () => {
    for (const h of [valueHasher(keys("1")), keys("1")]) {
      expect(keptHash(h, T, PLAIN)).toBe(under("1"));
      expect(keptHashes(h, T, PLAIN)).toEqual([under("1"), PLAIN]);
    }
  });

  it("finds rows under the next key and under every older one, each form once", () => {
    const h = valueHasher(keys("2", "1"), { also: [keys("3"), keys("1")] });
    expect(keptHash(h, T, PLAIN)).toBe(under("2"));
    expect(keptHashes(h, T, PLAIN)).toEqual([under("2"), under("1"), under("3"), PLAIN]);
  });
});
