// The KYC contract cases against `digio-ckyc` (R1-D-776), hermetic: the stub has the shapes of Digio's
// published CKYC 2.0 document. Then what only this adapter promises.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { verhoeffValid } from "@infrabyx/contracts";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import {
  defineContractSuite,
  FakeFileScan,
  kycContractCases,
  KYC_FAKE_FIXTURES,
  MemoryStorage,
  startDigioCkycStub,
  type DigioCkycStub,
  type KycFixtures,
} from "@infrabyx/testing";
import { DigioCkyc, maskAadhaarDeep } from "../digio-ckyc.js";
import { kycMethodRouter } from "../routing.js";
import { IdfyKyc } from "../idfy.js";

let stub: DigioCkycStub;
let enabled = true;
const storage = new MemoryStorage();
const scan = new FakeFileScan(storage);
const make = (over: Partial<ConstructorParameters<typeof DigioCkyc>[0]> = {}) =>
  new DigioCkyc({
    storage,
    scan,
    appEnv: "test",
    enabled: () => enabled,
    hosts: ["ckyc.lender.example"],
    connection: () => ({
      baseUrl: stub.url,
      clientId: stub.clientId,
      clientSecret: stub.clientSecret,
    }),
    currentTenant: () => "tnt_kyc",
    allowLoopbackHttp: true,
    ...over,
  });
/** A number that reads as an Aadhaar number, made here so that none stands in the repository. */
const uid = () => {
  for (let i = 0; i < 10; i++) if (verhoeffValid(`23412341234${i}`)) return `23412341234${i}`;
  throw new Error("no check digit");
};
const begin = (p = make()) =>
  p.ckycDownloadStart({ ckycRef: stub.ckycNumber, consentRef: "consent-1" });
const put = async (body: string) => {
  const storageKey = `tenant/tnt_kyc/kyc/${ulid()}.pdf`;
  await storage.put(storageKey, Buffer.from(body), {
    bucketClass: "REGULATED",
    contentType: "application/pdf",
  });
  return { storageKey, sha256: sha256Hex(body) };
};

beforeAll(async () => {
  stub = await startDigioCkycStub();
});
afterAll(async () => stub?.close());
beforeEach(() => {
  enabled = true;
  scan.mode = null;
});

describe("@IPB-01-15 KYC hermetic leg (Digio CKYC stub)", () => {
  const fixtures = {
    ...KYC_FAKE_FIXTURES,
    get ckyc() {
      return { idNumber: stub.pan, ckycNumber: stub.ckycNumber, authFactor: stub.dob };
    },
    get ckycConsent() {
      return { otp: stub.otp, wrongOtp: "000000" };
    },
  } as KycFixtures;
  defineContractSuite("KYC", () => make(), kycContractCases(fixtures), { leg: "hermetic" });
});

describe("R1-D-776 digio-ckyc", () => {
  it("is off until its setting is on, and needs a tenant with a connection: nothing leaves", async () => {
    const before = stub.requests.length;
    const search = (p: DigioCkyc) => p.ckycSearch({ idType: "PAN", idNumber: stub.pan });
    enabled = false;
    await expect(search(make())).rejects.toMatchObject({ meta: { reason: "adapter_disabled" } });
    expect((await make().health()).status).toBe("down");
    enabled = true;
    await expect(search(make({ currentTenant: () => undefined }))).rejects.toMatchObject({
      meta: { reason: "no_tenant" },
    });
    await expect(search(make({ connection: () => undefined }))).rejects.toMatchObject({
      meta: { reason: "not_configured" },
    });
    expect(stub.requests.length).toBe(before);
    expect(await make().health()).toMatchObject({ status: "up", detail: { probed: false } });
  });

  it("sends a tenant's secret to a host of the product's list only, over HTTPS", async () => {
    for (const baseUrl of [
      "https://elsewhere.example",
      "https://ckyc.lender.example.elsewhere.example",
      "https://ckyc.lender.example@elsewhere.example",
      "https://ckyc.lender.example/?to=1",
      "http://ckyc.lender.example",
      "not an address",
    ]) {
      const p = make({
        allowLoopbackHttp: false,
        connection: () => ({ baseUrl, clientId: "a", clientSecret: "b" }),
      });
      await expect(p.ckycSearch({ idType: "PAN", idNumber: stub.pan }), baseUrl).rejects.toThrow();
      expect((await p.health()).status, baseUrl).toBe("down");
    }
  });

  it("gives the reference, the name and the day; several records are listed and none is chosen", async () => {
    const p = make();
    const one = await p.ckycSearch({ idType: "PAN", idNumber: stub.pan });
    expect(one).toMatchObject({
      found: true,
      ckycNumber: stub.ckycNumber,
      referenceId: stub.ckycNumber,
      name: "ASHA RAO",
      updatedAt: "2025-03-05",
    });
    expect(stub.requests.at(-1)!.json()).toMatchObject({
      customer_type: "INDIVIDUAL",
      id_values: [{ id_no: stub.pan, id_type: "PAN" }],
    });
    stub.searchOnce([
      { ckyc_reference_id: "INREF000000001", name: "ASHA RAO", updated_date: "31-02-2025" },
      { ckyc_reference_id: "INREF000000002", name: "ASHA R" },
    ]);
    const two = await p.ckycSearch({ idType: "DRIVING_LICENCE", idNumber: "XX0120200000001" });
    expect(two.matches).toEqual([
      { referenceId: "INREF000000001", name: "ASHA RAO" },
      { referenceId: "INREF000000002", name: "ASHA R" },
    ]);
    expect(two.referenceId ?? two.ckycNumber ?? two.name).toBeUndefined();
    stub.searchOnce([]);
    expect((await p.ckycSearch({ idType: "PAN", idNumber: stub.pan })).found).toBe(false);
    stub.searchOnce([{ name: "ASHA RAO" }]);
    await expect(p.ckycSearch({ idType: "PAN", idNumber: stub.pan })).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
  });

  it("a refused search is an error and never 'not found', without the vendor's text or the number", async () => {
    const e = await make()
      .ckycSearch({ idType: "PAN", idNumber: "ZZZPZ9999Z" })
      .then(
        () => undefined,
        (x: Error & { meta?: unknown }) => x,
      );
    expect(e).toMatchObject({ code: "IPB-PORT-001", meta: { reason: "invalid_request" } });
    expect(`${e!.message} ${JSON.stringify(e)}`).not.toMatch(/ZZZPZ9999Z|No record/);
  });

  it("stores the record without the images' bytes, every image by its own type, all REGULATED", async () => {
    const p = make();
    const rec = await p.ckycDownloadFinish({
      downloadRef: (await begin(p)).downloadRef,
      otp: stub.otp,
      otpChannel: "mobile",
    });
    expect(stub.requests.at(-1)!.json()).toMatchObject({
      otp: stub.otp,
      otp_channel: "MOBILE",
      validate: "Y",
    });
    expect(stub.requests.at(-1)!.body.toString()).not.toContain("include_ocr");
    const json = await storage.get(rec.record.storageKey);
    expect(json.meta.bucketClass).toBe("REGULATED");
    expect(json.body.toString()).not.toContain("base64");
    expect(JSON.parse(json.body.toString())).toMatchObject({
      personal_details: { full_name: "ASHA RAO" },
      image_details: [{ type: "PHOTO", ...rec.images[0] }],
    });
    const image = await storage.get(rec.images[0]!.storageKey);
    expect(image.meta).toMatchObject({ bucketClass: "REGULATED", contentType: "image/jpeg" });
    expect(sha256Hex(image.body)).toBe(sha256Hex(stub.photo));
  });

  it("masks an Aadhaar number that comes back in any field, and drops the reading of the images", async () => {
    const full = uid();
    stub.recordOnce({
      personal_details: { full_name: "ASHA RAO", note: `no. ${full}` },
      id_details: [{ type: "AADHAAR", id_no: Number(full) }],
      ocr_result: { aadhaar: full },
    });
    const p = make();
    const rec = await p.ckycDownloadFinish({
      downloadRef: (await begin(p)).downloadRef,
      otp: stub.otp,
    });
    const text = (await storage.get(rec.record.storageKey)).body.toString();
    expect(text).not.toContain(full);
    expect(text).not.toContain("ocr_result");
    expect(text).toContain(full.slice(-4));
    expect(maskAadhaarDeep({ a: [1, null, "x"] })).toEqual({ a: [1, null, "x"] });
  });

  it("stores nothing from the registry without a clean scan", async () => {
    const p = make();
    const { downloadRef } = await begin(p);
    scan.mode = "unavailable";
    const clean = async () => {
      let n = 0;
      for (const k of (await storage.list("tenant/tnt_kyc/")).keys)
        if ((await storage.get(k)).meta.bucketClass === "REGULATED") n++;
      return n;
    };
    const before = await clean();
    await expect(p.ckycDownloadFinish({ downloadRef, otp: stub.otp })).rejects.toThrow();
    expect(await clean()).toBe(before);
  });

  it("takes a signed form or a photo with the customer's own facts, and sends the file as it was hashed", async () => {
    const p = make();
    const form = await put("%PDF-1.7 signed form");
    const start = await p.ckycDownloadStart({
      ckycRef: stub.ckycNumber,
      consentRef: "consent-2",
      mode: "physical",
      factors: [{ dob: stub.dob }, { birthYear: "1990", pincode: "560001" }],
    });
    expect(start).toMatchObject({ mode: "physical", consentHeld: false });
    expect(start.sentTo).toBeUndefined();
    expect(stub.requests.at(-1)!.json()).toMatchObject({
      consent_type: "PHYSICAL",
      auth_values: [
        { auth_factor_type: "DOB", auth_factor_value: "01-01-1990" },
        { auth_factor_type: "BIRTHYEARPINCODE", year: "1990", pincode: "560001" },
      ],
    });
    const finish = (sha256: string) =>
      p.ckycDownloadFinish({
        downloadRef: start.downloadRef,
        signedForm: { storageKey: form.storageKey, sha256 },
      });
    await expect(finish("0".repeat(64))).rejects.toMatchObject({
      meta: { reason: "hash_mismatch" },
    });
    expect((await finish(form.sha256)).ckycNumber).toBe(stub.ckycNumber);
    expect(stub.requests.at(-1)!.json()).toMatchObject({
      base64_file: Buffer.from("%PDF-1.7 signed form").toString("base64"),
    });
  });

  it("needs no proof where the consent is held; without one a code is only sent again", async () => {
    const p = make();
    const { downloadRef } = await begin(p);
    await expect(p.ckycDownloadFinish({ downloadRef })).rejects.toMatchObject({
      meta: { reason: "consent_refused" },
    });
    stub.startOnce({ mode: "", consent_check: true, mobile: null, email: null });
    const held = await begin(p);
    expect(held).toMatchObject({ consentHeld: true });
    expect(held.sentTo).toBeUndefined();
    stub.recordOnce({ held: true });
    expect((await p.ckycDownloadFinish({ downloadRef: held.downloadRef })).images).toHaveLength(1);
  });

  it("refuses another way than the one asked, and never gives out an unmasked address", async () => {
    const p = make();
    stub.startOnce({ mode: "PHYSICAL" });
    await expect(
      p.ckycDownloadStart({ ckycRef: stub.ckycNumber, consentRef: "consent-3", mode: "otp" }),
    ).rejects.toMatchObject({ meta: { reason: "consent_mode_refused" } });
    stub.startOnce({ mobile: "9999900001", email: "asha@example.test" });
    expect((await begin(p)).sentTo).toEqual({});
    stub.startOnce({ request_id: undefined });
    await expect(begin(p)).rejects.toMatchObject({ code: "IPB-PORT-002" });
  });

  it("names only a way that was begun: no code was sent, or the factors were not asked for yet", async () => {
    const p = make();
    const none = { consent_check: false, has_mobile_number: false, has_email_address: false };
    const start = (mode?: "otp") =>
      p.ckycDownloadStart({
        ckycRef: stub.ckycNumber,
        consentRef: "consent-5",
        ...(mode ? { mode } : {}),
      });
    stub.startOnce({ ...none, mode: "", mobile: null, email: null });
    const r = await start("otp");
    expect(r.consentHeld).toBe(false);
    expect(r).not.toHaveProperty("mode");
    expect(r).not.toHaveProperty("sentTo");
    stub.startOnce({ ...none, mode: "PHYSICAL", mobile: null, email: null });
    expect(await start()).not.toHaveProperty("mode");
  });

  it("keeps the files' own hashes, and a picture without content stays in the record", async () => {
    const full = uid();
    // A picture whose hash holds twelve digits that would pass for an Aadhaar number.
    const picture = (i: number) =>
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(`img${i}`)]);
    let i = 0;
    while (maskAadhaarDeep(sha256Hex(picture(i))) === sha256Hex(picture(i))) i++;
    const photo = picture(i);
    stub.recordOnce({
      image_details: [
        { reference_id: "1", type: "PHOTO", data: photo.toString("base64") },
        { reference_id: "2", type: "AADHAAR", image_file_name: `${full}.jpg`, data: null },
      ],
    });
    const p = make();
    const rec = await p.ckycDownloadFinish({
      downloadRef: (await begin(p)).downloadRef,
      otp: stub.otp,
    });
    expect(rec.images).toHaveLength(1);
    const text = (await storage.get(rec.record.storageKey)).body.toString();
    expect(text).not.toContain(full);
    const { image_details } = JSON.parse(text) as { image_details: Record<string, unknown>[] };
    expect(image_details[0]).toMatchObject({ type: "PHOTO", ...rec.images[0] });
    expect(image_details[1]).toMatchObject({ reference_id: "2", type: "AADHAAR" });
    expect(image_details[1]).not.toHaveProperty("storageKey");
  });

  it("the router passes over an adapter without CKYC, for the start and for the end", async () => {
    const other = new IdfyKyc({
      storage,
      enabled: () => true,
      accountId: () => "a",
      apiKey: () => "b",
    });
    const router = kycMethodRouter({ adapters: [other, make()] });
    const s = await router.ckycDownloadStart!({
      ckycRef: stub.ckycNumber,
      consentRef: "consent-4",
    });
    const rec = await router.ckycDownloadFinish!({ downloadRef: s.downloadRef, otp: stub.otp });
    expect(rec.adapter).toBe("digio-ckyc");
  });
});
