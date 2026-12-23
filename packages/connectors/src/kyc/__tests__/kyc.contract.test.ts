// KYC contract legs (R1-plan M16, R1-D-24). Hermetic: the Digio KYC stub. The sandbox leg waits
// for the owner's Digio account (OWNER-QUESTIONS #87) and the adapter stays `unproven` and off.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryReplayStore, sha256Hex } from "@infrabyx/crypto";
import {
  defineContractSuite,
  DIGILOCKER_CONTRACT_RETURN_URL,
  kycContractCases,
  KYC_FAKE_FIXTURES,
  MemoryStorage,
  startDigioKycStub,
  type DigioKycStub,
  type KycFixtures,
} from "@infrabyx/testing";
import {
  KYC_ADAPTER_FUNDING,
  KYC_ADAPTER_RETENTION,
  type KycPort,
} from "@infrabyx/contracts/ports";
import {
  DigioKyc,
  digioAadhaarOtpRequestBody,
  digioBankAccountBody,
  mapDigioBankAccount,
  mapDigioAadhaarOtpRefusal,
  mapDigioAadhaarOtpVerify,
  mapDigioDigilockerStart,
  mapDigioDigilockerAttributes,
} from "../digio.js";
import { MemoryDigilockerPullStore } from "../digilocker-pulls.js";
import { holdsAadhaarNumber, MemoryAadhaarOtpVerifyStore } from "../aadhaar-otp.js";
import {
  bankAccountRequestHash,
  keyedBankAccountVerify,
  MemoryBankAccountVerifyStore,
} from "../bank-account.js";

let dg: DigioKycStub;
const storage = new MemoryStorage();
let fixtures: KycFixtures;
beforeAll(async () => {
  dg = await startDigioKycStub();
  const key = "tenant/tnt_kyc/kyc/01JA0000000000000000000001.zip";
  await storage.put(key, dg.offlineZip, {
    bucketClass: "REGULATED",
    contentType: "application/zip",
  });
  fixtures = {
    ...KYC_FAKE_FIXTURES,
    aadhaar: {
      file: { storageKey: key, sha256: sha256Hex(dg.offlineZip) },
      shareCode: dg.shareCode,
      wrongShareCode: "0000",
    },
    digilockerConsent: () => dg.completedDigilocker(["PANCR", "ADHAR"]),
    aadhaarOtp: {
      ...dg.aadhaarOtp,
      notNotified: () => ({ port: digio(), vendorCalls: () => dg.requests.length }),
      vendorCalls: () => dg.requests.length,
      expire: (_p, txn) => dg.expireAadhaarOtp(txn),
    },
    bank: {
      ifsc: dg.bankAccount.ifsc,
      accountNumber: dg.bankAccount.accountNumber,
      name: dg.bankAccount.name,
    },
    bankAccount: {
      configuredMode: "pennyless",
      modes: ["pennyless"],
      unknownAccountNumber: dg.bankAccount.unknownAccountNumber,
      // The platform's adapter makes no penny drop (R1-D-196).
      refusing: () => ({ port: digio(), mode: "penny_drop", vendorCalls: dg.bankAccountChecks }),
      vendorCalls: () => dg.bankAccountChecks(),
    },
  };
});
afterAll(async () => {
  await dg?.close();
});

let enabled = true;
const returnHost = new URL(DIGILOCKER_CONTRACT_RETURN_URL).hostname;
const digio = (over: Partial<ConstructorParameters<typeof DigioKyc>[0]> = {}) =>
  new DigioKyc({
    storage,
    consents: new MemoryReplayStore(),
    enabled: () => enabled,
    clientId: () => dg.clientId,
    clientSecret: () => dg.clientSecret,
    currentTenant: () => "tnt_kyc",
    digilockerReturnHosts: [returnHost],
    digilockerTemplate: () => dg.digilockerTemplate,
    baseUrl: dg.url,
    allowLoopbackHttp: true,
    ...over,
  });

describe("@IPB-01-15 KYC hermetic leg (Digio KYC stub)", () => {
  // The fixtures are built once the stub is up, so the cases are read lazily.
  const cases = kycContractCases(
    new Proxy({} as KycFixtures, { get: (_t, k) => fixtures[k as keyof KycFixtures] }),
  );
  // Built for a notified entity, so the Aadhaar OTP cases run (PR-UDF-041); they build their own
  // adapter without it.
  defineContractSuite("KYC", () => digio({ notifiedEntity: true }), cases, { leg: "hermetic" });
});

describe("R1-D-24 Digio KYC behind its flag, by reference, without the Aadhaar number", () => {
  it("is off until int.kyc.digio.enabled: no request reaches Digio and health is down", async () => {
    enabled = false;
    try {
      const p = digio();
      const before = dg.requests.length;
      await expect(
        p.digilockerPull({
          consentSession: dg.completedDigilocker(["PANCR"]),
          docTypes: ["PANCR"],
        }),
      ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "adapter_disabled" } });
      expect((await p.health()).status).toBe("down");
      expect(dg.requests.length).toBe(before);
    } finally {
      enabled = true;
    }
  });

  it("stores DigiLocker files under the tenant, REGULATED, and refuses an unfinished session without burning it", async () => {
    const p = digio();
    const pending = dg.pendingDigilocker();
    await expect(
      p.digilockerPull({ consentSession: pending, docTypes: ["PANCR"] }),
    ).rejects.toMatchObject({ meta: { reason: "consent_incomplete" } });
    const docs = await p.digilockerPull(
      { consentSession: dg.completedDigilocker(["PANCR", "DRVLC"]), docTypes: ["PANCR"] },
      { tenantId: "tnt_other" },
    );
    expect(docs.map((d) => d.docType)).toEqual(["PANCR"]);
    const o = await storage.get(docs[0]!.file.storageKey);
    expect(docs[0]!.file.storageKey).toMatch(/^tenant\/tnt_other\/kyc\//);
    expect(o.meta.bucketClass).toBe("REGULATED");
    expect(sha256Hex(o.body)).toBe(docs[0]!.file.sha256);
  });

  it("checks the file against its SHA-256 before sending it, and keeps only the last four digits", async () => {
    const p = digio();
    const before = dg.requests.length;
    await expect(
      p.verifyAadhaarOffline({
        file: { ...fixtures.aadhaar.file, sha256: "0".repeat(64) },
        shareCode: dg.shareCode,
      }),
    ).rejects.toMatchObject({ meta: { reason: "hash_mismatch" } });
    expect(dg.requests.length).toBe(before);
    const r = await p.verifyAadhaarOffline({
      file: fixtures.aadhaar.file,
      shareCode: dg.shareCode,
    });
    expect(r).toMatchObject({ aadhaarLast4: "0420", signatureValid: true, gender: "F" });
    expect(r.photo?.storageKey).toMatch(/^tenant\/tnt_kyc\/kyc\/.+\.jpg$/);
    await expect(
      p.verifyAadhaarOffline({ file: fixtures.aadhaar.file, shareCode: "0000" }),
    ).rejects.toMatchObject({ meta: { reason: "share_code" } });
  });

  it("names no tenant, no call: a pull without a tenant is refused", async () => {
    const p = new DigioKyc({
      storage,
      consents: new MemoryReplayStore(),
      enabled: () => true,
      clientId: () => dg.clientId,
      clientSecret: () => dg.clientSecret,
      baseUrl: dg.url,
      allowLoopbackHttp: true,
    });
    await expect(
      p.digilockerPull({ consentSession: dg.completedDigilocker(["PANCR"]), docTypes: ["PANCR"] }),
    ).rejects.toMatchObject({ meta: { reason: "no_tenant" } });
  });
});

describe("PR-UDF-040 Digio DigiLocker start, evidence and keyed pulls", () => {
  it("builds the template request and the gateway address; refuses without hosts or a template", async () => {
    const before = dg.requests.length;
    await expect(
      digio({ digilockerReturnHosts: [] }).startDigilocker({
        docTypes: ["PANCR"],
        returnUrl: DIGILOCKER_CONTRACT_RETURN_URL,
      }),
    ).rejects.toMatchObject({ meta: { reason: "return_url_not_allowed" } });
    await expect(
      digio({ digilockerTemplate: () => undefined }).startDigilocker({
        docTypes: ["PANCR"],
        returnUrl: DIGILOCKER_CONTRACT_RETURN_URL,
      }),
    ).rejects.toMatchObject({ meta: { reason: "not_configured" } });
    expect(dg.requests.length).toBe(before);
    const p = digio({ digilockerReturnHosts: (t) => (t === "tnt_kyc" ? [returnHost] : []) });
    const s = await p.startDigilocker({
      docTypes: ["PANCR"],
      returnUrl: `${DIGILOCKER_CONTRACT_RETURN_URL}?j=abc`,
    });
    const sent = dg.requests.at(-1)!;
    expect(sent.path).toBe("/client/kyc/v2/request/with_template");
    expect(sent.json()).toEqual({
      template_name: dg.digilockerTemplate,
      notify_customer: false,
      generate_access_token: true,
    });
    const u = new URL(s.signInUrl);
    expect(u.host).toBe("ext.digio.in");
    expect(u.hash).toContain(`/gateway/login/${s.consentSession}/`);
    expect(decodeURIComponent(u.hash.split("redirect_url=")[1]!)).toBe(
      `${DIGILOCKER_CONTRACT_RETURN_URL}?j=abc`,
    );
    expect(s).toMatchObject({ adapter: "digio-kyc", vendorRef: s.consentSession });
    await expect(
      p.startDigilocker(
        { docTypes: ["PANCR"], returnUrl: DIGILOCKER_CONTRACT_RETURN_URL },
        { tenantId: "tnt_other" },
      ),
    ).rejects.toMatchObject({ meta: { reason: "return_url_not_allowed" } });
    expect(() =>
      mapDigioDigilockerStart(
        { id: "KID0000000001", access_token: { id: "GWT0000000002", valid_till: "2000-01-01" } },
        { gatewayHost: "ext.digio.in", returnUrl: "https://x.example", now: new Date() },
      ),
    ).toThrow();
  });

  it("the session started is pulled once the customer completes it, with evidence and the signature result", async () => {
    const p = digio();
    const s = await p.startDigilocker({
      docTypes: ["PANCR", "DRVLC"],
      returnUrl: DIGILOCKER_CONTRACT_RETURN_URL,
    });
    await expect(
      p.digilockerPull({ consentSession: s.consentSession, docTypes: ["PANCR", "DRVLC"] }),
    ).rejects.toMatchObject({ meta: { reason: "consent_incomplete" } });
    dg.completeDigilocker(s.consentSession, ["PANCR", "DRVLC"]);
    const docs = await p.digilockerPull({
      consentSession: s.consentSession,
      docTypes: ["PANCR", "DRVLC"],
    });
    expect(docs.map((d) => [d.docType, d.signatureValid])).toEqual([
      ["PANCR", true],
      ["DRVLC", null],
    ]);
    for (const d of docs)
      expect(d.evidence).toMatchObject({
        vendorRef: s.consentSession,
        adapter: "digio-kyc",
        modelVersion: "kyc-v2",
      });
  });

  it("a keyed retry is served from the store with no vendor call; a crashed pull is finished by its retry", async () => {
    const pulls = new MemoryDigilockerPullStore();
    const p = digio({ pulls });
    const consentSession = dg.completedDigilocker(["PANCR"]);
    const first = await p.digilockerPull(
      { consentSession, docTypes: ["PANCR"] },
      { idempotencyKey: "k-retry-1" },
    );
    const before = dg.requests.length;
    expect(
      await p.digilockerPull(
        { consentSession, docTypes: ["PANCR"] },
        { idempotencyKey: "k-retry-1" },
      ),
    ).toEqual(first);
    expect(dg.requests.length).toBe(before);
    // A pull that reserved its key and claimed the session, then died before it finished.
    const crashed = dg.completedDigilocker(["PANCR"]);
    const consents = new MemoryReplayStore();
    const q = digio({ pulls, consents });
    const req = {
      tenantId: "tnt_kyc",
      adapter: "digio-kyc",
      idempotencyKey: "k-crash-1",
      consentSession: crashed,
      docTypes: ["PANCR"] as const,
    };
    expect((await pulls.reserve(req)).kind).toBe("new");
    await consents.claim(`kyc:digio:digilocker:${crashed}`, new Date(Date.now() + 3600_000));
    const docs = await q.digilockerPull(
      { consentSession: crashed, docTypes: ["PANCR"] },
      { idempotencyKey: "k-crash-1" },
    );
    expect(docs).toHaveLength(1);
    expect(await pulls.find(req)).toEqual({ kind: "done", documents: docs });
    // Another key on the same session is refused.
    await expect(
      q.digilockerPull(
        { consentSession: crashed, docTypes: ["PANCR"] },
        { idempotencyKey: "k-crash-2" },
      ),
    ).rejects.toMatchObject({ meta: { reason: "consent_used" } });
  });

  it("PR-EQ-021: attributes come from the vendor's answer, with no file fetched or stored; what Digio leaves out is named", async () => {
    const consentSession = dg.completedDigilocker(["PANCR", "ADHAR", "DRVLC"]);
    const before = dg.requests.length;
    const sets = await digio().digilockerAttributes({
      consentSession,
      docTypes: ["PANCR", "ADHAR", "DRVLC", "PSPRT"],
      attributes: ["name", "dob", "idLast4", "issuer"],
    });
    expect(dg.requests.slice(before).filter((r) => r.path.includes("/media/"))).toEqual([]);
    expect(sets.map(({ evidence, ...d }) => ({ ...d, ref: evidence.vendorRef }))).toEqual([
      {
        docType: "PANCR",
        signatureValid: true,
        name: "ASHA VERMA",
        issuer: "digilocker-stub",
        idLast4: "234F",
        missing: ["dob"],
        ref: consentSession,
      },
      {
        docType: "ADHAR",
        signatureValid: true,
        name: "Asha Verma",
        dob: "1990-01-31",
        issuer: "digilocker-stub",
        idLast4: "0124",
        missing: [],
        ref: consentSession,
      },
      // Shared, but Digio reports no details of it; the passport was not shared at all.
      {
        docType: "DRVLC",
        signatureValid: null,
        issuer: "digilocker-stub",
        missing: ["name", "dob", "idLast4"],
        ref: consentSession,
      },
    ]);
  });

  it("PR-EQ-021: a date that is not one is missing, and only four characters of a number leave the mapper", () => {
    const map = (pan: Record<string, unknown>) =>
      mapDigioDigilockerAttributes({ details: { pan } }, ["PANCR"], ["dob", "idLast4"])[0];
    expect(map({ dob: "31/02/1990", id_number: "x" })).toEqual({
      docType: "PANCR",
      signatureValid: null,
      missing: ["dob", "idLast4"],
    });
    expect(map({ dob: "1990-01-31", id_number: "234567890124" })).toMatchObject({
      dob: "1990-01-31",
      idLast4: "0124",
    });
  });
});

describe("PR-UDF-041 Digio Aadhaar OTP e-KYC for a notified RE", () => {
  const consent = { version: "1.0", textHash: "cd".repeat(32), at: "2026-11-19T05:00:00Z" };

  it("is off by default: not_configured before the flag, the parse or any request", async () => {
    enabled = false;
    try {
      const before = dg.requests.length;
      const p = digio();
      await expect(
        p.aadhaarOtpRequest({ uid: dg.aadhaarOtp.uid, uidKind: "AADHAAR", consent }),
      ).rejects.toMatchObject({ meta: { reason: "not_configured", definite: true } });
      await expect(
        p.aadhaarOtpVerify({ txn: "AOT0000000001", otp: "123456" }),
      ).rejects.toMatchObject({ meta: { reason: "not_configured" } });
      // Notified but switched off: the flag still holds.
      await expect(
        digio({ notifiedEntity: true }).aadhaarOtpRequest({
          uid: dg.aadhaarOtp.uid,
          uidKind: "AADHAAR",
          consent,
        }),
      ).rejects.toMatchObject({ meta: { reason: "adapter_disabled" } });
      expect(dg.requests.length).toBe(before);
    } finally {
      enabled = true;
    }
  });

  it("sends the number once, in the request body only, and stores the e-KYC under the tenant", async () => {
    const p = digio({ notifiedEntity: true });
    const s = await p.aadhaarOtpRequest(
      { uid: dg.aadhaarOtp.uid, uidKind: "AADHAAR", consent },
      { tenantId: "tnt_other" },
    );
    const sent = dg.requests.at(-1)!;
    expect(sent.path).toBe("/client/kyc/v2/aadhaar_otp/request");
    expect(sent.json()).toEqual({
      id_type: "aadhaar",
      id_number: dg.aadhaarOtp.uid,
      consent: "Y",
      consent_text_version: "1.0",
      consent_text_hash: "cd".repeat(32),
      consent_at: "2026-11-19T05:00:00Z",
    });
    expect(sent.path + sent.query.toString()).not.toContain(dg.aadhaarOtp.uid);
    const r = await p.aadhaarOtpVerify(
      { txn: s.txn, otp: dg.aadhaarOtp.otp },
      { tenantId: "tnt_other" },
    );
    expect(dg.requests.at(-1)!.json()).toEqual({ id: s.txn, otp: dg.aadhaarOtp.otp });
    expect(r).toMatchObject({
      adapter: "digio-kyc",
      signatureValid: true,
      uidLast4: dg.aadhaarOtp.uid.slice(-4),
    });
    expect(r.ekyc.storageKey).toMatch(/^tenant\/tnt_other\/kyc\/.+\.xml$/);
    const o = await storage.get(r.ekyc.storageKey);
    expect(o.meta.bucketClass).toBe("REGULATED");
    expect(sha256Hex(o.body)).toBe(r.ekyc.sha256);
    expect(Buffer.from(o.body).toString("utf8")).toContain("<KycRes");
    expect(digioAadhaarOtpRequestBody({ uid: "x", uidKind: "VID", consent }).id_type).toBe("vid");
  });

  it("refuses to store an e-KYC response that carries the full number, and keeps no copy", async () => {
    const p = digio({ notifiedEntity: true });
    const s = await p.aadhaarOtpRequest({ uid: dg.aadhaarOtp.uid, uidKind: "AADHAAR", consent });
    dg.ekycWithNumberOnce(dg.aadhaarOtp.uid);
    const keys = (await storage.list("tenant/")).keys.length;
    const e = await p.aadhaarOtpVerify({ txn: s.txn, otp: dg.aadhaarOtp.otp }).then(
      () => undefined,
      (x: unknown) => x,
    );
    expect(e).toMatchObject({ code: "IPB-PORT-001", meta: { reason: "ekyc_holds_number" } });
    expect(JSON.stringify(e)).not.toContain(dg.aadhaarOtp.uid);
    expect((await storage.list("tenant/")).keys.length).toBe(keys);
    expect(holdsAadhaarNumber(`uid="${dg.aadhaarOtp.uid}"`)).toBe(true);
    expect(holdsAadhaarNumber(`uid="xxxxxxxx${dg.aadhaarOtp.uid.slice(-4)}"`)).toBe(false);
    expect(holdsAadhaarNumber(`h=ab${dg.aadhaarOtp.uid}cd`)).toBe(false);
    expect(holdsAadhaarNumber(` ${dg.aadhaarOtp.vid} `)).toBe(true);
    // The shared rule (PR-UDF-042, R1-D-195): a grouped number is refused too.
    expect(
      holdsAadhaarNumber(`<uid>${dg.aadhaarOtp.uid.replace(/(\d{4})(?=\d)/g, "$1 ")}</uid>`),
    ).toBe(true);
  });

  it("a keyed retry on another instance with a shared store makes no vendor call", async () => {
    const verifies = new MemoryAadhaarOtpVerifyStore();
    const s = await digio({ notifiedEntity: true }).aadhaarOtpRequest({
      uid: dg.aadhaarOtp.uid,
      uidKind: "AADHAAR",
      consent,
    });
    const first = await digio({
      notifiedEntity: true,
      aadhaarOtpVerifies: verifies,
    }).aadhaarOtpVerify({ txn: s.txn, otp: dg.aadhaarOtp.otp }, { idempotencyKey: "otp-k-1" });
    const before = dg.requests.length;
    expect(
      await digio({ notifiedEntity: true, aadhaarOtpVerifies: verifies }).aadhaarOtpVerify(
        { txn: s.txn, otp: dg.aadhaarOtp.otp },
        { idempotencyKey: "otp-k-1" },
      ),
    ).toEqual(first);
    expect(dg.requests.length).toBe(before);
    // A vendor failure leaves the key pending: the retry goes to the vendor again.
    const t = await digio({ notifiedEntity: true }).aadhaarOtpRequest({
      uid: dg.aadhaarOtp.uid,
      uidKind: "AADHAAR",
      consent,
    });
    const q = digio({ notifiedEntity: true, aadhaarOtpVerifies: verifies });
    dg.failNext(1, 503);
    await expect(
      q.aadhaarOtpVerify({ txn: t.txn, otp: dg.aadhaarOtp.otp }, { idempotencyKey: "otp-k-2" }),
    ).rejects.toMatchObject({ code: "IPB-PORT-002" });
    expect(
      (
        await q.aadhaarOtpVerify(
          { txn: t.txn, otp: dg.aadhaarOtp.otp },
          { idempotencyKey: "otp-k-2" },
        )
      ).uidLast4,
    ).toBe(dg.aadhaarOtp.uid.slice(-4));
  });

  it("maps the stub-shaped answers conservatively", () => {
    expect(mapDigioAadhaarOtpRefusal(400, { code: "INVALID_AADHAAR" })).toBe("uid_invalid");
    expect(mapDigioAadhaarOtpRefusal(400, { code: "MOBILE_NOT_LINKED" })).toBe("mobile_not_linked");
    expect(mapDigioAadhaarOtpRefusal(400, { code: "INVALID_OTP" })).toBe("otp_invalid");
    expect(mapDigioAadhaarOtpRefusal(400, { code: "OTP_EXPIRED" })).toBe("otp_expired");
    expect(mapDigioAadhaarOtpRefusal(404, undefined)).toBe("otp_expired");
    expect(mapDigioAadhaarOtpRefusal(400, { code: "SOMETHING" })).toBeUndefined();
    expect(mapDigioAadhaarOtpRefusal(500, { code: "INVALID_OTP" })).toBeUndefined();
    expect(() => mapDigioAadhaarOtpVerify({ id: "AOT0000000001", details: {} })).toThrow();
    expect(() =>
      mapDigioAadhaarOtpVerify({
        id: "AOT0000000001",
        details: { aadhaar_last_digits: dg.aadhaarOtp.uid, ekyc_xml: "PEt5Yz4=" },
      }),
    ).toThrow();
    expect(
      mapDigioAadhaarOtpVerify({
        id: "AOT0000000001",
        details: { aadhaar_last_digits: "xxxx-xxxx-1234", ekyc_xml: "PEt5Yz4=" },
      }),
    ).toMatchObject({ uidLast4: "1234", signatureValid: null });
  });
});

describe("PR-UDF-043 Digio pennyless bank account checks, keyed retries and the funding statement", () => {
  const acct = () => ({
    ifsc: dg.bankAccount.ifsc,
    accountNumber: dg.bankAccount.accountNumber,
    name: "asha  rao",
  });

  it("sends a pennyless check only, with the account in the body; maps valid, closed and not found", async () => {
    const p = digio();
    const r = await p.bankAccountVerify(acct(), { tenantId: "tnt_other" });
    const sent = dg.requests.at(-1)!;
    expect(sent.path).toBe("/client/verify/bank_account");
    expect(sent.json()).toEqual({
      beneficiary_account_no: dg.bankAccount.accountNumber,
      beneficiary_ifsc: dg.bankAccount.ifsc,
      beneficiary_name: "asha  rao",
      validation_mode: "PENNY_LESS",
    });
    expect(sent.path + sent.query.toString()).not.toContain(dg.bankAccount.accountNumber);
    expect(r).toMatchObject({
      adapter: "digio-kyc",
      status: "valid",
      mode: "pennyless",
      nameAtBank: "ASHA RAO",
      nameMatch: "match",
    });
    expect(
      (
        await p.bankAccountVerify({
          ifsc: dg.bankAccount.ifsc,
          accountNumber: dg.bankAccount.closedAccountNumber,
          name: "Asha Kumari",
        })
      ).nameMatch,
    ).toBe("partial");
    expect(
      (
        await p.bankAccountVerify({
          ifsc: dg.bankAccount.ifsc,
          accountNumber: dg.bankAccount.closedAccountNumber,
        })
      ).status,
    ).toBe("closed");
    expect(
      digioBankAccountBody({ ifsc: "SBIN0000691", accountNumber: "001" + "1".repeat(5) }),
    ).not.toHaveProperty("beneficiary_name");
  });

  it("refuses a penny drop mode_unsupported before the flag, the store or any request", async () => {
    enabled = false;
    try {
      const before = dg.requests.length;
      const store = new MemoryBankAccountVerifyStore();
      const p = digio({ bankAccountVerifies: store });
      await expect(
        p.bankAccountVerify({ ...acct(), mode: "penny_drop" }, { idempotencyKey: "bank-pd-1" }),
      ).rejects.toMatchObject({ code: "IPB-PORT-002", meta: { reason: "mode_unsupported" } });
      // The key was not reserved: it is free for a pennyless check.
      expect(
        (
          await store.reserve({
            tenantId: "tnt_kyc",
            adapter: "digio-kyc",
            idempotencyKey: "bank-pd-1",
            ...acct(),
            mode: "pennyless",
          })
        ).kind,
      ).toBe("new");
      // A pennyless check with the adapter off is refused by the flag.
      await expect(p.bankAccountVerify(acct())).rejects.toMatchObject({
        meta: { reason: "adapter_disabled" },
      });
      expect(dg.requests.length).toBe(before);
    } finally {
      enabled = true;
    }
  });

  it("a keyed retry on another instance with a shared store makes no request; a vendor failure is asked again", async () => {
    const store = new MemoryBankAccountVerifyStore();
    const first = await digio({ bankAccountVerifies: store }).bankAccountVerify(acct(), {
      idempotencyKey: "bank-k-1",
    });
    const before = dg.requests.length;
    expect(
      await digio({ bankAccountVerifies: store }).bankAccountVerify(acct(), {
        idempotencyKey: "bank-k-1",
      }),
    ).toEqual(first);
    expect(dg.requests.length).toBe(before);
    const q = digio({ bankAccountVerifies: store });
    dg.failNext(1, 503);
    await expect(q.bankAccountVerify(acct(), { idempotencyKey: "bank-k-2" })).rejects.toMatchObject(
      { code: "IPB-PORT-002" },
    );
    const checks = dg.bankAccountChecks();
    expect((await q.bankAccountVerify(acct(), { idempotencyKey: "bank-k-2" })).status).toBe(
      "valid",
    );
    expect(dg.bankAccountChecks()).toBe(checks + 1);
  });

  it("a keyed penny drop left pending is never sent again; the binding is keyed by the idempotency key", async () => {
    const store = new MemoryBankAccountVerifyStore();
    const request = {
      tenantId: "tnt_kyc",
      adapter: "fake-penny",
      idempotencyKey: "bank-pd-pending",
      ...acct(),
      mode: "penny_drop" as const,
    };
    expect((await store.reserve(request)).kind).toBe("new");
    let sent = 0;
    await expect(
      keyedBankAccountVerify({
        store,
        request,
        verify: async () => {
          sent++;
          throw new Error("never");
        },
      }),
    ).rejects.toMatchObject({ code: "IPB-PORT-002", meta: { reason: "pending_unresolved" } });
    expect(sent).toBe(0);
    // The same account under another key binds differently: no unkeyed hash of the account.
    const a = bankAccountRequestHash({ ...request, mode: "pennyless" });
    const b = bankAccountRequestHash({ ...request, mode: "pennyless", idempotencyKey: "other" });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("maps the stub-shaped answers conservatively, and states its funding as unknown until verified", () => {
    expect(mapDigioBankAccount({ id: "BAV0000000001", verified: true })).toEqual({
      vendorRef: "BAV0000000001",
      status: "valid",
    });
    expect(
      mapDigioBankAccount({ id: "BAV0000000001", verified: false, account_status: "CLOSED" })
        .status,
    ).toBe("closed");
    expect(
      mapDigioBankAccount({ id: "BAV0000000001", verified: false, account_status: "NOT_FOUND" })
        .status,
    ).toBe("not_found");
    expect(
      mapDigioBankAccount({ id: "BAV0000000001", verified: false, account_status: "FROZEN" })
        .status,
    ).toBe("invalid");
    expect(() => mapDigioBankAccount({ verified: true })).toThrow();
    expect(() =>
      mapDigioBankAccount({
        id: "BAV0000000001",
        verified: true,
        beneficiary_name_with_bank: `ASHA ${dg.bankAccount.accountNumber}`,
      }),
    ).toThrow();
    expect(KYC_ADAPTER_FUNDING["digio-kyc"]).toMatchObject({ pennyDrop: "unknown" });
    expect(KYC_ADAPTER_FUNDING["digio-kyc"]!.source).toContain("[VERIFY]");
  });
});

describe("PR-UDF-044 Digio has no liveness or face-match path", () => {
  it("refuses both unsupported with no request, takes no mode or threshold, and states its retention as unknown", async () => {
    const p: KycPort = digio();
    const before = dg.requests.length;
    expect(p.descriptor.capabilities).toMatchObject({
      livenessCheck: "unsupported",
      faceMatch: "unsupported",
    });
    await expect(
      p.livenessCheck({ frames: KYC_FAKE_FIXTURES.frames, mode: "active_gesture" }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unsupported" } });
    await expect(
      p.faceMatch({ a: KYC_FAKE_FIXTURES.faces.a, b: KYC_FAKE_FIXTURES.faces.same }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unsupported" } });
    expect(dg.requests.length).toBe(before);
    expect(KYC_ADAPTER_RETENTION["digio-kyc"]).toMatchObject({ template: "unknown" });
    expect(KYC_ADAPTER_RETENTION["digio-kyc"]!.source).toContain("[VERIFY]");
  });
});
