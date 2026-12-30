// AA_FIU contract legs for Cashfree (R1-D-777), hermetic: the stub has the shapes of Cashfree's published
// pages. Then what only `cashfree-aa` promises: what it cannot do is refused and never passed over.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AA_APPROVAL_URL_REFUSED } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import {
  aaScannedWriteContractCases,
  accountAggregatorContractCases,
  defineContractSuite,
  FakeFileScan,
  MemoryStorage,
  startCashfreeAaStub,
  type CashfreeAaStub,
} from "@infrabyx/testing";
import {
  CASHFREE_AA_LAYOUT,
  CashfreeAccountAggregator,
  mobileOfHandle,
  type CashfreeAaConsentRecord,
} from "../cashfree.js";

let stub: CashfreeAaStub;
let enabled = true;
const storage = new MemoryStorage();
const scan = new FakeFileScan(storage);
const PREFIX = "tenant/tnt_aa/los/";
const DAY = 86_400_000;

beforeAll(async () => {
  stub = await startCashfreeAaStub();
});
afterAll(async () => stub?.close());
beforeEach(() => {
  enabled = true;
  stub.accounts(undefined);
  stub.dataStatus("SUCCESS");
  stub.pendingReads(0);
  stub.linkBase(undefined);
  stub.otherEnvironment(false);
  scan.mode = null;
});

const make = (
  over: Partial<ConstructorParameters<typeof CashfreeAccountAggregator>[0]> = {},
  consents = new Map<string, CashfreeAaConsentRecord>(),
) =>
  new CashfreeAccountAggregator({
    storage,
    scan,
    appEnv: "test",
    consents: {
      get: async (k) => consents.get(k),
      patch: async (k, v) => void consents.set(k, { ...consents.get(k), ...v }),
    },
    enabled: () => enabled,
    clientId: () => stub.clientId,
    clientSecret: () => stub.clientSecret,
    returnUrl: "https://app.example.test/consent",
    purposeCodes: ["101"],
    approvalHosts: [stub.approvalHost],
    pollAttempts: 3,
    pollDelayMs: 0,
    baseUrl: stub.url,
    allowLoopbackHttp: true,
    ...over,
  });

const ask = (over: Record<string, unknown> = {}) => {
  const now = Date.now();
  return {
    customerHandle: stub.customerHandle,
    subjectRef: "cus:asha-0001",
    consentRef: newId("cpr"),
    purposeCode: "101" as const,
    fiTypes: ["DEPOSIT" as const],
    fetchType: "ONETIME" as const,
    dataRange: {
      from: new Date(now - 180 * DAY).toISOString(),
      to: new Date(now).toISOString(),
    },
    dataLife: { unit: "MONTH" as const, value: 3 },
    consentStart: new Date(now).toISOString(),
    consentExpiry: new Date(now + 30 * DAY).toISOString(),
    ...over,
  };
};
const active = async (p: CashfreeAccountAggregator) => {
  const c = await p.requestConsent(ask());
  stub.approve(c.consentId);
  return { consentId: c.consentId, range: c.dataRange, dataPrefix: PREFIX };
};

describe("@IPB-01-15 AA_FIU hermetic leg (Cashfree stub)", () => {
  defineContractSuite(
    "AA_FIU",
    () => make(),
    accountAggregatorContractCases({
      get customerHandle() {
        return stub.customerHandle;
      },
      consentRef: () => newId("cpr"),
      dataPrefix: PREFIX,
      approve: async (_p, id) => stub.approve(id),
      storageOf: () => storage,
      fiTypes: ["DEPOSIT"],
      revokedHereOnly: true,
      layout: CASHFREE_AA_LAYOUT,
    }),
    { leg: "hermetic" },
  );
  defineContractSuite(
    "AA_FIU",
    () => make(),
    aaScannedWriteContractCases({
      storage,
      prefix: PREFIX,
      vendorRemarks: (t) => stub.payloadRemarks(t),
      scannerMode: (m) => (scan.mode = m),
      fetch: async (p) => p.fetch(await active(p as CashfreeAccountAggregator)),
    }),
    { leg: "hermetic" },
  );
});

describe("R1-D-777 cashfree-aa", () => {
  it("is off until its setting is on: nothing leaves", async () => {
    enabled = false;
    const before = stub.requests.length;
    await expect(make().requestConsent(ask())).rejects.toMatchObject({
      meta: { reason: "adapter_disabled" },
    });
    expect((await make().health()).status).toBe("down");
    expect(stub.requests.length).toBe(before);
    enabled = true;
    expect((await make().health()).status).toBe("up");
    expect((await make({ clientSecret: () => "wrong" }).health()).status).toBe("down");
  });

  it("refuses before a call what Cashfree's request cannot say", async () => {
    const before = stub.requests.length;
    for (const [over, reason] of [
      [{ fiTypes: ["DEPOSIT", "TERM_DEPOSIT"] }, "fi_type_unsupported"],
      [{ fetchType: "PERIODIC", frequency: { unit: "MONTH", value: 1 } }, "fetch_type_unsupported"],
      [{ dataLife: { unit: "INF", value: 0 } }, "data_life_unsupported"],
      [{ purposeCode: "102" }, "purpose_unsupported"],
      [{ fiuId: "our-fiu" }, "fiu_mismatch"],
      [{ customerHandle: "asha.rao@stub-aa" }, "handle"],
    ] as const)
      await expect(
        make().requestConsent(ask(over as never) as never),
        reason,
      ).rejects.toMatchObject({ meta: { reason, definite: true } });
    expect(stub.requests.length).toBe(before);
    expect(() => make({ returnUrl: "http://app.example.test" })).toThrow(RangeError);
    expect(mobileOfHandle("919999900001@aa")).toBe("9999900001");
    expect(mobileOfHandle("5999900001@aa")).toBeUndefined();
  });

  it("asks for one person's deposit account with the last day of keeping, and nothing about the case", async () => {
    const from = "2026-11-30T10:00:00.000Z";
    const r = ask({ consentStart: from, consentExpiry: "2027-01-31T10:00:00.000Z" });
    const c = await make({ now: () => new Date(from) }).requestConsent(r);
    const sent = stub.requests.at(-1)!.json<Record<string, unknown>>();
    expect(sent).toMatchObject({
      consent_verification_id: c.consentId,
      customer_identifiers: [{ type: "MOBILE", value: "9999900001" }],
      fi_types: ["DEPOSIT"],
      fetch_type: "ONETIME",
      // Three months from 30 November end on the last day of February.
      data_life_expiry: "2027-02-28",
    });
    expect(JSON.stringify(sent)).not.toMatch(/cus:asha|cpr_|stub-aa/);
    expect(c.aaId).toBeUndefined();
  });

  it("revoke ends every fetch here and says that the consent is still open at the aggregator", async () => {
    const records = new Map<string, CashfreeAaConsentRecord>();
    const p = make({}, records);
    const f = await active(p);
    expect(await p.revoke(f.consentId)).toMatchObject({
      state: "ACTIVE",
      revokedFiTypes: ["DEPOSIT"],
      stillOpenAtAa: true,
    });
    const before = stub.requests.filter((r) => r.path === "/aa/fi").length;
    // Another process reads the same record.
    await expect(make({}, records).fetch(f)).rejects.toMatchObject({
      meta: { reason: "consent_inactive" },
    });
    expect(stub.requests.filter((r) => r.path === "/aa/fi").length).toBe(before);
    stub.setStatus(f.consentId, "REVOKED");
    const over = await p.consentStatus(f.consentId);
    expect(over.state).toBe("REVOKED");
    expect(over.stillOpenAtAa).toBeUndefined();
    await expect(p.revoke(f.consentId)).rejects.toMatchObject({
      meta: { reason: "consent_closed" },
    });
  });

  const row = (status: string, d: unknown = { account: { type: "deposit" } }) => ({
    masked_acc_number: "123456784321",
    status,
    data: d,
  });
  const asked = () =>
    stub.requests.filter((r) => r.path === "/aa/fi" && r.method === "POST").length;

  it("asks once for a consent of one fetch: what is still open is read again, by any process", async () => {
    const records = new Map<string, CashfreeAaConsentRecord>();
    const f = await active(make({}, records));
    const before = asked();
    stub.accounts([row("DELIVERED"), row("PENDING", null)]);
    stub.dataStatus("ACTIVE");
    const first = await make({}, records).fetch(f);
    expect(first).toMatchObject({ state: "PENDING", payloads: [] });
    const other = { ...f, range: { ...f.range, from: new Date(Date.now() - DAY).toISOString() } };
    await expect(make({}, records).fetch(other)).rejects.toMatchObject({
      meta: { reason: "range" },
    });
    stub.accounts([row("DELIVERED"), row("DELIVERED")]);
    // The scanner is down: the data is not lost for the next time.
    scan.mode = "unavailable";
    await expect(make({}, records).fetch(f)).rejects.toThrow();
    scan.mode = null;
    const second = await make({}, records).fetch(f);
    expect(second).toMatchObject({ state: "COMPLETED", sessionId: first.sessionId });
    expect(second.payloads).toHaveLength(2);
    expect(asked()).toBe(before + 1);
    expect(records.get(f.consentId)).toEqual({ open: null });
  });

  it("asks anew when the request never arrived, and keeps an end that came in between", async () => {
    const records = new Map<string, CashfreeAaConsentRecord>();
    const f = await active(make({}, records));
    records.set(f.consentId, { open: { id: "aaf_never", from: "x", to: "y" } });
    expect((await make({}, records).fetch(f)).state).toBe("COMPLETED");
    const p = make({}, records);
    scan.mode = null;
    const slow = make(
      {
        clientId: async () => {
          if (stub.requests.at(-1)?.path === "/aa/fi" && !records.get(f.consentId)?.ended)
            await p.revoke(f.consentId);
          return stub.clientId;
        },
      },
      records,
    );
    await slow.fetch(f);
    expect(records.get(f.consentId)).toMatchObject({ ended: true, open: null });
  });

  it("never says COMPLETED while an account has no data or none is named", async () => {
    for (const status of ["ACTIVE", "SUCCESS"])
      for (const list of [[row("READY", null)], [row("DELIVERED", {})], []]) {
        const p = make();
        const f = await active(p);
        stub.dataStatus(status);
        stub.accounts(list);
        expect(await p.fetch(f)).toMatchObject({ state: "PENDING", payloads: [] });
      }
  });

  it("a wrong key is a wrong key: not an unknown consent, not a refused one, and not healthy", async () => {
    const p = make();
    const f = await active(p);
    stub.otherEnvironment(true);
    const wrong = { meta: { reason: "credentials" } };
    await expect(p.consentStatus(f.consentId)).rejects.toMatchObject(wrong);
    await expect(p.requestConsent(ask())).rejects.toMatchObject(wrong);
    await expect(p.fetch(f)).rejects.toMatchObject(wrong);
    expect((await p.health()).status).toBe("down");
  });

  it("waits while accounts are open, says PARTIAL when one did not come, and stores no other type", async () => {
    const p = make();
    const f = await active(p);
    stub.pendingReads(3);
    expect(await p.fetch(f)).toMatchObject({ state: "PENDING", payloads: [] });
    stub.pendingReads(1);
    stub.dataStatus("ACTIVE");
    stub.accounts([row("READY"), row("PENDING", null)]);
    expect((await p.fetch(f)).state).toBe("PENDING");
    stub.accounts([row("READY"), row("DENIED", null)]);
    const r = await p.fetch(f);
    expect(r).toMatchObject({
      state: "PARTIAL",
      payloads: [{ schemaVersion: CASHFREE_AA_LAYOUT }],
    });
    expect(r.payloads[0]!.maskedAccount).not.toContain("12345678");
    stub.accounts([row("READY", { account: { type: "term_deposit" } })]);
    expect((await p.fetch(f)).payloads).toEqual([]);
    stub.dataStatus("FAILED");
    await expect(p.fetch(f)).rejects.toMatchObject({ code: "IPB-PORT-002" });
  });

  it("gives out no page of another host, and no consent that Cashfree does not describe", async () => {
    stub.linkBase("https://elsewhere.example/aa/");
    await expect(make().requestConsent(ask())).rejects.toMatchObject({
      meta: { reason: AA_APPROVAL_URL_REFUSED },
    });
    stub.linkBase(undefined);
    const p = make();
    const c = await p.requestConsent(ask());
    stub.setStatus(c.consentId, "SOMETHING_NEW");
    await expect(p.consentStatus(c.consentId)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    await expect(p.consentStatus("aac_unknown")).rejects.toMatchObject({
      meta: { reason: "unknown_consent" },
    });
  });
});
