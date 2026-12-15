// PR-FBX-906 (R1-D-454): `@infrabyx/testing` hands products the DPoP test device, so their tests
// make sign-in, refresh and API proofs without `node:crypto` (IPB-12-05).
import { describe, expect, it } from "vitest";
import { MemoryReplayStore, verifyDpopProof } from "@infrabyx/crypto";
import { dpopTestDevice } from "./index.js";

describe("dpopTestDevice from @infrabyx/testing", () => {
  it("makes a proof the platform verifies, bound to its thumbprint and access token", async () => {
    const d = dpopTestDevice();
    const url = "https://api.example.test/v1/me";
    const r = await verifyDpopProof(d.proof({ htm: "GET", htu: url, accessToken: "tok" }), {
      method: "GET",
      url,
      accessToken: "tok",
      jkt: d.thumbprint,
      replay: new MemoryReplayStore(),
    });
    expect(r).toMatchObject({ ok: true, jkt: d.thumbprint });
  });
});
