// PR-FBX-944: the fingerprint of a file, against the known values of FIPS 180-4.
import { describe, expect, it } from "vitest";
import { FINGERPRINT_MAX_BYTES, fingerprintOf } from "./fingerprint-browser.js";

describe("the fingerprint of a file in the browser (PR-FBX-944)", () => {
  it("is the SHA-256 in lower-case hexadecimal", async () => {
    expect(await fingerprintOf(new Blob(["abc"]))).toEqual({
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
  });

  it("says why there is none", async () => {
    expect(await fingerprintOf(new Blob([]))).toEqual({ fault: "empty" });
    expect(await fingerprintOf(new Blob(["abcd"]), { maxBytes: 3 })).toEqual({
      fault: "too_large",
    });
    expect(await fingerprintOf(new Blob(["abc"]), { crypto: {} as Crypto })).toEqual({
      fault: "unavailable",
    });
    const gone = { size: 3, arrayBuffer: () => Promise.reject(new Error("moved")) } as Blob;
    expect(await fingerprintOf(gone)).toEqual({ fault: "unreadable" });
  });

  it("does not read a file above the limit", async () => {
    let read = false;
    const huge = {
      size: FINGERPRINT_MAX_BYTES + 1,
      arrayBuffer: () => ((read = true), Promise.resolve(new ArrayBuffer(0))),
    } as Blob;
    expect(await fingerprintOf(huge)).toEqual({ fault: "too_large" });
    expect(read).toBe(false);
  });
});
