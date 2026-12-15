// AA_FIU contract legs for Setu (OWNER-QUESTIONS #97, R1-D-61). Hermetic: the Setu FIU stub, whose
// shapes are stub-shaped until the owner's sandbox exists; the adapter stays `unproven` and off.
// Then what only `setu-aa` promises: off until its flag, payloads in STORAGE by hash with only a
// masked account returned, a slow session answered PENDING, and an unknown consent refused; the
// AA's id and NOT_VERIFIED signature results on every consent and payload (PR-FBX-92).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, sha256Hex } from "@infrabyx/crypto";
import {
  aaScannedWriteContractCases,
  accountAggregatorContractCases,
  FakeFileScan,
  contractConsentArtefact,
  defineContractSuite,
  MemoryStorage,
  QUARANTINE_REMOVED_ACTION as TESTING_REMOVED_ACTION,
  quarantineRemovalHarness,
  startSetuAaStub,
  type AccountAggregatorFixtures,
  type SetuAaStub,
} from "@infrabyx/testing";
import { QUARANTINE_REMOVED_ACTION } from "../../core/scanned.js";
import { maskAccount, SetuAccountAggregator, setuFiType, type SetuConsentRecord } from "../setu.js";

let stub: SetuAaStub;
const storage = new MemoryStorage();
// PR-FBX-57: every FI payload is quarantined and scanned before it is returned.
const av = new FakeFileScan(storage);
let enabled = true;
const PREFIX = "tenant/tnt_aa/los/";

beforeAll(async () => {
  stub = await startSetuAaStub();
});
afterAll(async () => stub?.close());

const make = (consents = new Map<string, SetuConsentRecord>(), approvalHosts?: string[]) => {
  return new SetuAccountAggregator({
    storage,
    scan: av,
    appEnv: "test",
    consents: { get: async (k) => consents.get(k), set: async (k, v) => void consents.set(k, v) },
    ...(approvalHosts ? { approvalHosts } : {}),
    enabled: () => enabled,
    clientId: () => stub.clientId,
    clientSecret: () => stub.clientSecret,
    productInstanceId: () => stub.productInstanceId,
    pollAttempts: 3,
    pollDelayMs: 0,
    baseUrl: stub.url,
    allowLoopbackHttp: true,
  });
};

const ask = () => {
  const now = Date.now();
  return {
    customerHandle: stub.customerHandle,
    subjectRef: "cus:asha-0001",
    consentRef: newId("cpr"),
    purposeCode: "101" as const,
    fiTypes: ["DEPOSIT" as const],
    fetchType: "ONETIME" as const,
    dataRange: {
      from: new Date(now - 180 * 86_400_000).toISOString(),
      to: new Date(now).toISOString(),
    },
    dataLife: { unit: "MONTH" as const, value: 3 },
    consentStart: new Date(now).toISOString(),
    consentExpiry: new Date(now + 30 * 86_400_000).toISOString(),
  };
};

describe("@IPB-01-15 AA_FIU hermetic leg (Setu stub)", () => {
  const fixtures: AccountAggregatorFixtures = {
    get customerHandle() {
      return stub.customerHandle;
    },
    consentRef: () => newId("cpr"),
    dataPrefix: PREFIX,
    approve: async (_p, id) => stub.approve(id),
    get fiuId() {
      return stub.fiuId;
    },
    reportFiu: async (_p, id, fiu) => stub.reportFiu(id, fiu),
    // PR-UDF-065: the fetch case reads each FI payload back from the adapter's STORAGE.
    storageOf: () => storage,
  };
  defineContractSuite("AA_FIU", make, accountAggregatorContractCases(fixtures), {
    leg: "hermetic",
  });
});

/** One fetch under a new ACTIVE consent. */
const fetchOnce = async (p: ReturnType<typeof make>) => {
  const c = await p.requestConsent(ask());
  stub.approve(c.consentId);
  return p.fetch({ consentId: c.consentId, range: c.dataRange, dataPrefix: PREFIX });
};

describe("@IPB-02-AT-16 AA_FIU scanned writes (Setu stub; PR-FBX-57)", () => {
  defineContractSuite(
    "AA_FIU",
    make,
    aaScannedWriteContractCases({
      storage,
      prefix: PREFIX,
      vendorRemarks: (t) => stub.payloadRemarks(t),
      scannerMode: (m) => (av.mode = m),
      fetch: (p) => fetchOnce(p as ReturnType<typeof make>),
    }),
    { leg: "hermetic" },
  );

  it("without FILE_SCAN a fetch with payloads refuses scan_required and stores nothing", async () => {
    const warnings: string[] = [];
    const consents = new Map<string, SetuConsentRecord>();
    const p = new SetuAccountAggregator({
      storage,
      appEnv: "staging",
      warn: (m) => warnings.push(m),
      consents: { get: async (k) => consents.get(k), set: async (k, v) => void consents.set(k, v) },
      enabled: () => enabled,
      clientId: () => stub.clientId,
      clientSecret: () => stub.clientSecret,
      productInstanceId: () => stub.productInstanceId,
      pollAttempts: 3,
      pollDelayMs: 0,
      baseUrl: stub.url,
      allowLoopbackHttp: true,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("AA_FIU adapter setu-aa");
    const before = (await storage.list(PREFIX)).keys.length;
    await expect(fetchOnce(p as ReturnType<typeof make>)).rejects.toMatchObject({
      code: "IPB-SEC-015",
      meta: { reason: "scan_required" },
    });
    expect((await storage.list(PREFIX)).keys.length).toBe(before);
  });
});

describe("@IPB-02-AT-16 AA_FIU quarantine removal (Setu stub; #216, R1-D-309)", () => {
  // The same Setu adapter, built with `removal`: each promoted payload's quarantined copy is
  // deleted with its audit entry once the promoted copy reads back with the scanned hash.
  const h = quarantineRemovalHarness(new MemoryStorage());
  const scan = new FakeFileScan(h.storage);
  const withRemoval = () =>
    new SetuAccountAggregator({
      storage: h.storage,
      scan,
      removal: h.removal,
      appEnv: "test",
      consents: (() => {
        const m = new Map<string, SetuConsentRecord>();
        return {
          get: async (k: string) => m.get(k),
          set: async (k: string, v: SetuConsentRecord) => void m.set(k, v),
        };
      })(),
      enabled: () => enabled,
      clientId: () => stub.clientId,
      clientSecret: () => stub.clientSecret,
      productInstanceId: () => stub.productInstanceId,
      pollAttempts: 3,
      pollDelayMs: 0,
      baseUrl: stub.url,
      allowLoopbackHttp: true,
    });
  defineContractSuite(
    "AA_FIU",
    withRemoval,
    aaScannedWriteContractCases({
      storage: h.storage,
      prefix: PREFIX,
      removal: h,
      vendorRemarks: (t) => stub.payloadRemarks(t),
      scannerMode: (m) => (scan.mode = m),
      fetch: (p) => fetchOnce(p as ReturnType<typeof make>),
    }),
    { leg: "hermetic" },
  );

  it("records the action the testing package checks", () => {
    expect(QUARANTINE_REMOVED_ACTION).toBe(TESTING_REMOVED_ACTION);
  });

  it("warns at start-up outside local and test when built with a scanner but no removal", () => {
    const warnings: string[] = [];
    new SetuAccountAggregator({
      storage,
      scan: av,
      appEnv: "prod",
      warn: (m) => warnings.push(m),
      consents: { get: async () => undefined, set: async () => undefined },
      enabled: () => false,
      clientId: () => "c",
      clientSecret: () => "s",
      productInstanceId: () => "p",
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("AA_FIU adapter setu-aa");
    expect(warnings[0]).toContain("quarantine removal");
  });
});

describe("R1-D-61 the Setu AA adapter", () => {
  it("is off until int.aa_fiu.setu.enabled: nothing reaches Setu and health is down", async () => {
    enabled = false;
    try {
      const p = make();
      const before = stub.requests.length;
      await expect(p.requestConsent(ask())).rejects.toMatchObject({
        code: "IPB-PORT-001",
        meta: { reason: "adapter_disabled" },
      });
      expect((await p.health()).status).toBe("down");
      expect(stub.requests.length).toBe(before);
    } finally {
      enabled = true;
    }
  });

  it("stores each payload by its hash and returns only the masked account", async () => {
    const p = make();
    const a = ask();
    const c = await p.requestConsent(a);
    // The deprecated adapter method answers the link the consent now carries (PR-UDF-050).
    expect(c.approvalUrl).toContain(c.consentId);
    expect(await p.approvalUrl(c.consentId)).toBe(c.approvalUrl);
    // The product's references stay home.
    const sent = stub.requests.findLast((x) => x.path === "/v2/consents")!.body.toString("utf8");
    expect(sent).not.toContain(a.subjectRef);
    expect(sent).not.toContain(a.consentRef);
    stub.approve(c.consentId);
    const r = await p.fetch({ consentId: c.consentId, range: c.dataRange, dataPrefix: PREFIX });
    expect(r.state).toBe("COMPLETED");
    expect(r.payloads).toHaveLength(1);
    const x = r.payloads[0]!;
    const stored = await storage.get(x.storageKey);
    expect(sha256Hex(stored.body)).toBe(x.sha256);
    expect(stored.meta.bucketClass).toBe("REGULATED");
    expect(x.scan?.verdict).toBe("CLEAN");
    expect(x.maskedAccount).toMatch(/^X+[0-9]{4}$/);
  });

  it("answers PENDING when Setu has not finished the session within its polls", async () => {
    const p = make();
    const c = await p.requestConsent(ask());
    stub.approve(c.consentId);
    stub.pendingReads(5);
    try {
      const r = await p.fetch({ consentId: c.consentId, range: c.dataRange, dataPrefix: PREFIX });
      expect(r.state).toBe("PENDING");
      expect(r.payloads).toEqual([]);
    } finally {
      stub.pendingReads(0);
    }
  });

  it("refuses a notification for a consent it did not ask for", async () => {
    await expect(
      make().handleWebhook(
        new TextEncoder().encode(
          JSON.stringify({ type: "CONSENT_STATUS_UPDATE", consentId: "not-ours-0001" }),
        ),
        {},
      ),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unknown_consent" } });
  });

  it("refuses a consent for another FIU, or for none, and keeps nothing (PR-UDF-050)", async () => {
    const consents = new Map<string, SetuConsentRecord>();
    const p = make(consents);
    const before = stub.requests.length;
    await expect(p.requestConsent({ ...ask(), fiuId: "another-fiu" })).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "fiu_mismatch", definite: true },
    });
    expect(consents.size).toBe(0);
    // The FIU is not sent: Setu records the FIU behind the product instance.
    const created = stub.requests.slice(before).find((x) => x.path === "/v2/consents")!;
    expect(created.body.toString("utf8")).not.toContain("another-fiu");
    // A consent Setu reports with no FIU mismatches one asked for.
    const ours = await p.requestConsent({ ...ask(), fiuId: stub.fiuId });
    expect(ours.fiuId).toBe(stub.fiuId);
    expect(consents.get(ours.consentId)?.fiuId).toBe(stub.fiuId);
    stub.reportFiu(ours.consentId, undefined);
    await expect(p.consentStatus(ours.consentId)).rejects.toMatchObject({
      meta: { reason: "fiu_mismatch" },
    });
  });

  it("refuses an approval link off its hosts or not https, keeps nothing and never echoes it (PR-UDF-050)", async () => {
    for (const base of [
      "https://elsewhere.example/consents/webview/",
      "http://fiu-sandbox.setu.co/consents/webview/",
      "https://user:pw@fiu-sandbox.setu.co/consents/webview/",
    ]) {
      const consents = new Map<string, SetuConsentRecord>();
      stub.linkBase(base);
      try {
        const err = await make(consents)
          .requestConsent(ask())
          .then(
            () => undefined,
            (e: unknown) => e,
          );
        expect(err).toMatchObject({
          code: "IPB-PORT-001",
          meta: { reason: "approval_url_not_allowed", definite: true },
        });
        expect(`${(err as Error).message} ${JSON.stringify(err)}`).not.toContain("webview");
        expect(consents.size).toBe(0);
      } finally {
        stub.linkBase(undefined);
      }
    }
    // A host the product lists is accepted, exactly (no suffix match).
    stub.linkBase("https://consent.example.in/webview/");
    try {
      const ok = await make(undefined, ["consent.example.in"]).requestConsent(ask());
      expect(ok.approvalUrl?.startsWith("https://consent.example.in/webview/")).toBe(true);
      await expect(make(undefined, ["example.in"]).requestConsent(ask())).rejects.toMatchObject({
        meta: { reason: "approval_url_not_allowed" },
      });
    } finally {
      stub.linkBase(undefined);
    }
  });

  it("accepts an approval link whose consent UUID has an all-digit last group (owner answer #154)", async () => {
    const id = "3f2c9a1e-7b4d-4e8a-9c1f-123456789012";
    stub.nextConsentId(id);
    const consents = new Map<string, SetuConsentRecord>();
    const c = await make(consents).requestConsent(ask());
    expect(c.consentId).toBe(id);
    expect(c.approvalUrl).toBe(`https://fiu-sandbox.setu.co/consents/webview/${id}`);
    expect(consents.has(id)).toBe(true);
    // The same twelve digits standing alone in a link are still refused.
    stub.linkBase("https://fiu-sandbox.setu.co/consents/webview/123456789012/");
    try {
      await expect(make().requestConsent(ask())).rejects.toMatchObject({
        meta: { reason: "approval_url_not_allowed" },
      });
    } finally {
      stub.linkBase(undefined);
    }
  });

  it("never sends a product's own consent artefact to Setu (PR-UDF-050)", async () => {
    const ref = contractConsentArtefact();
    const before = stub.requests.length;
    const c = await make().requestConsent({ ...ask(), consentArtefact: ref });
    expect(c.state).toBe("PENDING");
    for (const x of stub.requests.slice(before)) {
      expect(x.body.toString("utf8")).not.toContain(ref.id);
      expect(x.body.toString("utf8")).not.toContain(ref.kind);
    }
  });

  it("carries the AA's id from the handle, no artefact, and never a verified signature (PR-FBX-92)", async () => {
    const consents = new Map<string, SetuConsentRecord>();
    const p = make(consents);
    const c = await p.requestConsent(ask());
    const notChecked = { status: "NOT_VERIFIED", by: "NONE", reason: "ALGORITHM_NOT_APPROVED" };
    expect(c.aaId).toBe(stub.customerHandle.split("@")[1]);
    expect(consents.get(c.consentId)?.aaId).toBe(c.aaId);
    // Setu's stub-shaped read-back carries no signed artefact ([VERIFY] against the sandbox).
    expect(c).not.toHaveProperty("artefactJws");
    expect(c.artefactSignature).toEqual(notChecked);
    stub.approve(c.consentId);
    const r = await p.fetch({ consentId: c.consentId, range: c.dataRange, dataPrefix: PREFIX });
    expect(r.payloads.length).toBeGreaterThan(0);
    for (const x of r.payloads) expect(x.fipSignature).toEqual(notChecked);
    // A record kept before PR-FBX-92 has no AA id: the consent then carries none.
    const { aaId: _a, ...older } = consents.get(c.consentId)!;
    consents.set(c.consentId, older);
    const again = await p.consentStatus(c.consentId);
    expect(again).not.toHaveProperty("aaId");
    expect(again.artefactSignature).toEqual(notChecked);
  });

  it("maps ReBIT account types and masks any full account number", () => {
    expect(["deposit", "term-deposit", "mutualfunds", "gstr1_3b", "loan"].map(setuFiType)).toEqual([
      "DEPOSIT",
      "TERM_DEPOSIT",
      "MUTUAL_FUNDS",
      "GST_GSTR1_3B",
      undefined,
    ]);
    expect(maskAccount("XXXXXXXX4321")).toBe("XXXXXXXX4321");
    expect(maskAccount("123456789012")).toBe("XXXXXXXX9012");
    expect(maskAccount("AC-0012345678")).toBe("XXXXXXXXX5678");
    expect(maskAccount(undefined)).toBe("XXXX");
  });
});
