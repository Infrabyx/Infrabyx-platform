import { describe, expect, it } from "vitest";
import { Sha256Stream, randomBytes, sha256Hex } from "./index.js";

describe("Sha256Stream (PR-UDF-166)", () => {
  it("answers the same digest as sha256Hex, however the bytes are cut", () => {
    const b = randomBytes(10_000);
    for (const cut of [1, 63, 64, 65, 4_096, 20_000]) {
      const h = new Sha256Stream();
      for (let at = 0; at < b.byteLength; at += cut) h.update(b.subarray(at, at + cut));
      expect(h.hex()).toBe(sha256Hex(b));
    }
    expect(new Sha256Stream().hex()).toBe(sha256Hex(new Uint8Array(0)));
  });
});
