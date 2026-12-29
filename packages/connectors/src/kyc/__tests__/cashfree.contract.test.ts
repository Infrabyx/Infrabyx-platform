// The KYC contract cases against `cashfree-kyc` (R1-D-758), hermetic: the stub has the shapes of
// Cashfree's published SDK. The last part is the swap: one check, one setting, another vendor.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KycFileRef } from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";
import {
  defineContractSuite,
  kycContractCases,
  KYC_FAKE_FIXTURES,
  MemoryStorage,
  startCashfreeKycStub,
  startIdfyKycStub,
  type CashfreeKycStub,
  type IdfyKycStub,
  type KycFixtures,
} from "@infrabyx/testing";
import { CashfreeKyc, mapCashfreeLiveness, mapCashfreePan } from "../cashfree.js";
import { IdfyKyc } from "../idfy.js";
import { kycMethodRouter } from "../routing.js";

let cf: CashfreeKycStub;
let idfy: IdfyKycStub;
let fixtures: KycFixtures;
const storage = new MemoryStorage();
let n = 0;
const put = async (body: Buffer): Promise<KycFileRef> => {
  const key = `tenant/tnt_kyc/kyc/01JB00000000000000000000${String(++n).padStart(2, "0")}.jpg`;
  await storage.put(key, body, { bucketClass: "REGULATED", contentType: "image/jpeg" });
  return { storageKey: key, sha256: sha256Hex(body) };
};
let enabled = true;
const make = (over: Partial<ConstructorParameters<typeof CashfreeKyc>[0]> = {}) =>
  new CashfreeKyc({
    storage,
    enabled: () => enabled,
    clientId: () => cf.clientId,
    clientSecret: () => cf.clientSecret,
    currentTenant: () => "tnt_kyc",
    baseUrl: cf.url,
    allowLoopbackHttp: true,
    ...over,
  });

const first = () =>
  new IdfyKyc({
    storage,
    enabled: () => true,
    accountId: () => idfy.accountId,
    apiKey: () => idfy.apiKey,
    baseUrl: idfy.url,
    allowLoopbackHttp: true,
  });

beforeAll(async () => {
  cf = await startCashfreeKycStub();
  idfy = await startIdfyKycStub();
  fixtures = {
    ...KYC_FAKE_FIXTURES,
    pan: cf.pan,
    faces: {
      a: await put(cf.faces.a),
      same: await put(cf.faces.same),
      other: await put(cf.faces.other),
    },
    frames: await Promise.all(cf.frames.map(put)),
    scores: {
      configuredMode: "passive",
      modes: ["passive"],
      refusing: () => ({ port: make(), mode: "active_gesture", vendorCalls: cf.livenessChecks }),
      livenessVendorCalls: () => cf.livenessChecks(),
      faceMatchVendorCalls: () => cf.faceMatches(),
      offScaleNext: () => cf.scoreOnce(87),
    },
  };
});
afterAll(async () => {
  await cf?.close();
  await idfy?.close();
});

describe("@IPB-01-15 KYC hermetic leg (Cashfree stub)", () => {
  const cases = kycContractCases(
    new Proxy({} as KycFixtures, { get: (_t, k) => fixtures[k as keyof KycFixtures] }),
  );
  defineContractSuite("KYC", () => make(), cases, { leg: "hermetic" });
});

describe("R1-D-758 cashfree-kyc", () => {
  it("is off until its setting is on: nothing leaves", async () => {
    enabled = false;
    try {
      const before = cf.requests.length;
      await expect(make().verifyPan({ pan: cf.pan.pan, name: "x" })).rejects.toMatchObject({
        meta: { reason: "adapter_disabled" },
      });
      expect((await make().health()).status).toBe("down");
      expect(cf.requests.length).toBe(before);
    } finally {
      enabled = true;
    }
  });

  it("gives the status and the match of the name, and nothing else that came back", async () => {
    const r = await make().verifyPan({ pan: cf.pan.pan, name: "asha rao", dob: "1990-01-01" });
    expect(r).toMatchObject({ status: "valid", nameMatch: "match", adapter: "cashfree-kyc" });
    // `/pan` takes no date of birth: its absence must show.
    expect(Object.keys(r).sort()).toEqual([
      "adapter",
      "checkedAt",
      "modelVersion",
      "nameMatch",
      "status",
      "vendorRef",
    ]);
    expect(cf.requests.at(-1)!.json()).toEqual({ pan: cf.pan.pan, name: "asha rao" });
    expect(mapCashfreePan({ valid: true }, "Asha").nameMatch).toBe("mismatch");
    expect(() => mapCashfreePan({ status: "VALID" }, "Asha")).toThrow();
  });

  it("scores no living face as 0, and refuses a status that the vendor does not document", async () => {
    const [frame] = fixtures.frames;
    cf.livenessStatusOnce("MULTIPLE_FACES_DETECTED");
    expect(await make().livenessCheck({ frames: [frame!] })).toMatchObject({
      score: 0,
      passed: false,
    });
    expect(mapCashfreeLiveness({ status: "SUCCESS", liveness: false, liveness_score: 0.9 })).toBe(
      0,
    );
    expect(() =>
      mapCashfreeLiveness({ status: "NEW", liveness: true, liveness_score: 1 }),
    ).toThrow();
  });

  it("sends only an image it has checked: not a changed one, not another kind, not too large", async () => {
    const p = make();
    const before = cf.requests.length;
    const pdf = await put(Buffer.from("%PDF-1.7"));
    const big = await put(Buffer.concat([cf.faces.a, Buffer.alloc(10 * 1024 * 1024)]));
    const { a, same } = fixtures.faces;
    for (const [b, reason] of [
      [{ ...same, sha256: "0".repeat(64) }, "hash_mismatch"],
      [pdf, "file_unsupported"],
      [big, "file_unsupported"],
    ] as const)
      await expect(p.faceMatch({ a, b })).rejects.toMatchObject({ meta: { reason } });
    expect(cf.requests.length).toBe(before);
  });

  it("says that a wrong key is our fault, and never repeats a paid check by itself", async () => {
    const before = cf.requests.length;
    await expect(
      make({ clientSecret: () => "wrong" }).verifyPan({ pan: cf.pan.pan, name: "x" }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-PORT-/) as string });
    cf.failNext(1);
    await expect(make().verifyPan({ pan: cf.pan.pan, name: "x" })).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
    expect(cf.requests.length).toBe(before + 2);
  });
});

describe("answers that are none, and photos that are wrong", () => {
  let answer = { status: 200, body: "" };
  let asked = 0;
  const server = createServer((_q, r) => {
    asked++;
    r.writeHead(answer.status, { "content-type": "application/json" }).end(answer.body);
  });
  let baseUrl = "";
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((ok) => server.close(ok)));

  it("never quotes the vendor's text, and fails as a vendor's fault", async () => {
    for (const body of ["<html>Asha Rao AAAPZ1234C</html>", "null", "[]", '"Asha Rao"', ""]) {
      answer = { status: 200, body };
      const e: unknown = await make({ baseUrl })
        .verifyPan({ pan: cf.pan.pan, name: cf.pan.name })
        .catch((x: unknown) => x);
      expect(e, body).toMatchObject({ code: "IPB-PORT-002" });
      expect(`${String(e)} ${JSON.stringify(e)}`, body).not.toMatch(/Asha|AAAPZ/);
    }
  });

  it("checks every photo before the first one is paid for", async () => {
    const bad = { ...fixtures.frames[2]!, sha256: "0".repeat(64) };
    const frames = [fixtures.frames[0]!, fixtures.frames[1]!, bad];
    const before = [cf.livenessChecks(), idfy.requests.length];
    for (const p of [make(), first()])
      await expect(p.livenessCheck({ frames })).rejects.toMatchObject({
        meta: { reason: "hash_mismatch" },
      });
    expect([cf.livenessChecks(), idfy.requests.length]).toEqual(before);
  });

  it("is not up without credentials, which Cashfree also answers with 400", async () => {
    answer = { status: 400, body: '{"message":"x-client-id is missing"}' };
    asked = 0;
    expect((await make({ baseUrl, clientId: () => "" }).health()).status).toBe("down");
    expect(asked).toBe(0);
    expect((await make({ baseUrl }).health()).status).toBe("up");
  });
});

describe("the swap of one vendor for another (group C)", () => {
  it("a PAN check goes to the other vendor by the order alone, also when the first is down", async () => {
    const via = (pan: string[]) => kycMethodRouter({ adapters: [first(), make()], order: { pan } });
    const ask = { pan: cf.pan.pan, name: cf.pan.name };
    for (const order of [
      ["idfy-kyc", "cashfree-kyc"],
      ["cashfree-kyc", "idfy-kyc"],
    ])
      expect(await via(order).verifyPan(ask)).toMatchObject({
        adapter: order[0],
        status: "valid",
        nameMatch: "match",
      });
    idfy.failNext(5);
    expect(await via(["idfy-kyc", "cashfree-kyc"]).verifyPan(ask)).toMatchObject({
      adapter: "cashfree-kyc",
    });
  });
});
