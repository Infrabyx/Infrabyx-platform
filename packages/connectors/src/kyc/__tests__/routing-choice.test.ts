// The KYC router with a choice from the settings (R1-D-760): what a vendor began stays there, whatever
// the settings say by then, and a customer's data goes to nobody that was not chosen.
import { describe, expect, it } from "vitest";
import { PortError } from "@infrabyx/contracts/errors";
import type { KycPort } from "@infrabyx/contracts/ports";
import { MemoryBankAccountVerifyStore } from "../bank-account.js";
import { kycMethodRouter, kycTakenBy } from "../routing.js";
import { MemoryKycScoreCheckStore } from "../score-checks.js";

const T = "tnt_a";
const setup = () => {
  const calls: string[] = [];
  const scoreChecks = new MemoryKycScoreCheckStore();
  const bankChecks = new MemoryBankAccountVerifyStore();
  const down = new Set<string>();
  const off = new Set<string>();
  const adapter = (name: string): KycPort => {
    const act = (fn: string) => async () => {
      if (off.has(name))
        throw new PortError("IPB-PORT-001", "KYC", { meta: { reason: "adapter_disabled" } });
      calls.push(`${name}.${fn}`);
      if (down.has(name)) throw new PortError("IPB-PORT-002", "KYC", { detail: "down" });
      return { adapter: name };
    };
    return {
      descriptor: { port: "KYC", adapter: name, residency: "IN", maxDataClass: "REGULATED" },
      verifyPan: act("pan"),
      aadhaarOtpRequest: act("otp"),
      aadhaarOtpVerify: act("otp-verify"),
      // Keeps the key before it asks, as the platform's adapters do.
      faceMatch: async (
        r: { a: object; b: object },
        c: { tenantId: string; idempotencyKey: string },
      ) => {
        if (c?.idempotencyKey)
          await scoreChecks.reserve({
            tenantId: c.tenantId,
            adapter: name,
            method: "face_match",
            idempotencyKey: c.idempotencyKey,
            files: [r.a, r.b],
          } as never);
        return act("face")();
      },
    } as unknown as KycPort;
  };
  let chosen: string[] | undefined;
  const router = kycMethodRouter({
    adapters: [adapter("one"), adapter("two")],
    chosen: async () => chosen,
    takenBy: kycTakenBy({ scoreChecks, bankChecks }),
  });
  return { router, calls, down, off, choose: (c: string[] | undefined) => (chosen = c) };
};
const face = { a: { storageKey: "a", sha256: "1" }, b: { storageKey: "b", sha256: "2" } } as never;

describe("a choice that changes between two calls", () => {
  it("sends a retry with the same key to the vendor that has it, and a new key to the new one", async () => {
    const s = setup();
    const call = { tenantId: T, idempotencyKey: "face-1" };
    for (const [was, is] of [
      [["one"], ["two"]],
      [["one"], undefined],
      [undefined, ["two"]],
    ] as const) {
      const key = { ...call, idempotencyKey: `${JSON.stringify([was, is])}` };
      s.choose(was && [...was]);
      expect((await s.router.faceMatch(face, key)).adapter).toBe("one");
      s.choose(is && [...is]);
      expect((await s.router.faceMatch(face, key)).adapter).toBe("one");
    }
    s.choose(["two"]);
    expect((await s.router.faceMatch(face, call)).adapter).toBe("two");
    // The key of one tenant says nothing about another's.
    s.choose(["one"]);
    expect((await s.router.faceMatch(face, { ...call, tenantId: "tnt_b" })).adapter).toBe("one");
    await expect(s.router.faceMatch(face, { idempotencyKey: "k" })).rejects.toMatchObject({
      meta: { reason: "no_tenant" },
    });
  });

  it("asks for the vendor's name where a second step could go to the wrong one", async () => {
    const s = setup();
    s.choose(["one"]);
    const start = (await s.router.aadhaarOtpRequest!({} as never)) as { adapter: string };
    s.choose(["two"]);
    await expect(s.router.aadhaarOtpVerify!({} as never)).rejects.toMatchObject({
      meta: { reason: "adapter_needed" },
    });
    await s.router.at(start.adapter).aadhaarOtpVerify!({} as never);
    expect(s.calls).toEqual(["one.otp", "one.otp-verify"]);
    expect(() => s.router.at("three")).toThrow(/not built here/);
  });
});

describe("a chosen vendor that fails", () => {
  it("ends the call: a PAN goes to no second vendor; one that is off is passed over", async () => {
    const s = setup();
    s.choose(["one", "two"]);
    s.down.add("one");
    await expect(s.router.verifyPan({} as never)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    expect(s.calls).toEqual(["one.pan"]);
    s.off.add("one");
    expect((await s.router.verifyPan({} as never)).adapter).toBe("two");
  });

  it("moves on as before while nobody has chosen", async () => {
    const s = setup();
    s.down.add("one");
    expect((await s.router.verifyPan({} as never)).adapter).toBe("two");
  });

  it("is not built without the memory of who took a key", () => {
    expect(() => kycMethodRouter({ adapters: [], chosen: async () => undefined })).toThrow(
      /takenBy/,
    );
  });
});
