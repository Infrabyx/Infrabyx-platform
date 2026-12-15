// PR-FBX-28 (R1-D-43): the BUREAU and AA_FIU contracts run against the fakes,
// as every adapter will. PR-FBX-92 (R1-D-462): the AA fake's evidence and its test options.
import { describe, expect, it } from "vitest";
import { newId } from "@infrabyx/crypto";
import { defineContractSuite } from "../contract.js";
import {
  ACCOUNT_AGGREGATOR_FAKE_FIXTURES,
  CREDIT_BUREAU_FAKE_FIXTURES,
  FakeAccountAggregator,
  FakeCreditBureau,
  accountAggregatorContractCases,
  fakeConsentArtefactJws,
  creditBureauContractCases,
} from "./bureau-aa.js";

defineContractSuite(
  "BUREAU",
  () => new FakeCreditBureau(),
  creditBureauContractCases(CREDIT_BUREAU_FAKE_FIXTURES),
);
defineContractSuite(
  "AA_FIU",
  () => new FakeAccountAggregator(),
  accountAggregatorContractCases(ACCOUNT_AGGREGATOR_FAKE_FIXTURES),
);

describe("the bureau fake's async report", () => {
  it("answers pending until the CIC completes, then the webhook reads the report back", async () => {
    const b = new FakeCreditBureau({ pendingPans: ["BBBPZ1234D"] });
    const r = await b.pull({
      bureau: "experian",
      enquiry: "hard",
      purpose: "new_credit",
      consentRef: newId("cpr"),
      amountPaise: 50_000_000,
      subject: { subjectRef: "cus:2", kind: "individual", name: "Ravi Iyer", pan: "BBBPZ1234D" },
      reportPrefix: "tenant/tnt_bureau/los/",
    });
    expect(r.state).toBe("pending");
    expect(r.report).toBeUndefined();
    b.completePending(r.pullId);
    const back = await b.handleWebhook(
      new TextEncoder().encode(JSON.stringify({ pullId: r.pullId })),
      {},
    );
    expect(back).toMatchObject({ state: "ready", bureau: "experian", enquiry: "hard" });
    expect(back.summary?.enquiries.last30d).toBe(1);
    expect(JSON.stringify(back)).not.toContain("reportPrefix");
  });
});

describe("the AA fake's expiry", () => {
  it("an expired consent fetches nothing and reads as EXPIRED", async () => {
    let now = Date.now();
    const aa = new FakeAccountAggregator({ now: () => new Date(now) });
    const c = await aa.requestConsent({
      customerHandle: "asha.rao@fake-aa",
      subjectRef: "cus:1",
      consentRef: newId("cpr"),
      purposeCode: "101",
      fiTypes: ["DEPOSIT"],
      fetchType: "PERIODIC",
      frequency: { unit: "MONTH", value: 1 },
      dataRange: {
        from: new Date(now - 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      },
      dataLife: { unit: "MONTH", value: 1 },
      consentStart: new Date(now).toISOString(),
      consentExpiry: new Date(now + 3_600_000).toISOString(),
    });
    aa.approve(c.consentId);
    now += 2 * 3_600_000;
    expect((await aa.consentStatus(c.consentId)).state).toBe("EXPIRED");
    await expect(
      aa.fetch({
        consentId: c.consentId,
        range: c.dataRange,
        dataPrefix: "tenant/tnt_aa/los/",
      }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "consent_inactive" } });
    await expect(aa.revoke(c.consentId)).rejects.toMatchObject({ code: "IPB-PORT-001" });
  });
});

describe("the AA fake's FIU and approval link (PR-UDF-050)", () => {
  const ask = (over: Record<string, unknown> = {}) => {
    const now = Date.now();
    return {
      customerHandle: "asha.rao@fake-aa",
      subjectRef: "cus:1",
      consentRef: newId("cpr"),
      purposeCode: "101" as const,
      fiTypes: ["DEPOSIT" as const],
      fetchType: "ONETIME" as const,
      dataRange: {
        from: new Date(now - 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      },
      dataLife: { unit: "MONTH" as const, value: 1 },
      consentStart: new Date(now).toISOString(),
      consentExpiry: new Date(now + 3_600_000).toISOString(),
      ...over,
    };
  };

  it("keeps nothing when the request names another FIU, and reports its own otherwise", async () => {
    const aa = new FakeAccountAggregator({ fiuId: "re-fiu-1" });
    await expect(aa.requestConsent(ask({ fiuId: "re-fiu-2" }))).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "fiu_mismatch", definite: true },
    });
    expect(aa.consentsKept).toBe(0);
    const c = await aa.requestConsent(ask({ fiuId: "re-fiu-1" }));
    expect(c).toMatchObject({ fiuId: "re-fiu-1", state: "PENDING" });
    expect(aa.consentsKept).toBe(1);
  });

  it("answers its link on its host while PENDING, with no digit in it", async () => {
    const aa = new FakeAccountAggregator({ approvalHost: "aa.example.in" });
    const c = await aa.requestConsent(ask());
    expect(c.approvalUrl).toMatch(/^https:\/\/aa\.example\.in\/consents\/[a-p]{32}$/);
    aa.approve(c.consentId);
    expect(await aa.consentStatus(c.consentId)).not.toHaveProperty("approvalUrl");
  });
});

describe("the AA fake's evidence (PR-FBX-92)", () => {
  const ask = () => {
    const now = Date.now();
    return {
      customerHandle: "asha.rao@fake-aa",
      subjectRef: "cus:1",
      consentRef: newId("cpr"),
      purposeCode: "101" as const,
      fiTypes: ["DEPOSIT" as const],
      fetchType: "ONETIME" as const,
      dataRange: {
        from: new Date(now - 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      },
      dataLife: { unit: "MONTH" as const, value: 1 },
      consentStart: new Date(now).toISOString(),
      consentExpiry: new Date(now + 3_600_000).toISOString(),
    };
  };
  const notVerified = {
    status: "NOT_VERIFIED",
    by: "NONE",
    reason: "ALGORITHM_NOT_APPROVED",
    alg: "RS256",
  };

  it("carries its AA id, a synthetic artefact and NOT_VERIFIED results by default", async () => {
    const aa = new FakeAccountAggregator();
    const c = await aa.requestConsent(ask());
    expect(c.aaId).toBe("fake-aa");
    expect(c.artefactSignature).toEqual(notVerified);
    expect(c.artefactJws).toBe(
      fakeConsentArtefactJws({ consentId: c.consentId, aaId: "fake-aa", fiTypes: ["DEPOSIT"] }),
    );
    const [header, body] = c.artefactJws!.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString("utf8"))).toEqual({
      alg: "RS256",
      kid: "fake",
    });
    expect(JSON.parse(Buffer.from(body!, "base64url").toString("utf8"))).toMatchObject({
      synthetic: true,
      consentId: c.consentId,
    });
    aa.approve(c.consentId);
    const r = await aa.fetch({
      consentId: c.consentId,
      range: c.dataRange,
      dataPrefix: "tenant/tnt_aa/los/",
    });
    for (const x of r.payloads) expect(x.fipSignature).toEqual(notVerified);
  });

  it("returns the results a test sets, and refuses a malformed one at construction", async () => {
    const at = new Date().toISOString();
    const aa = new FakeAccountAggregator({
      aaId: "onemoney-test",
      artefactSignature: { status: "VERIFIED", by: "PROVIDER", checkedAt: at, keyId: "k1" },
      fipSignature: { status: "FAILED", by: "PROVIDER", checkedAt: at },
    });
    const c = await aa.requestConsent(ask());
    expect(c.aaId).toBe("onemoney-test");
    expect(c.artefactSignature).toMatchObject({ status: "VERIFIED", by: "PROVIDER" });
    aa.approve(c.consentId);
    const r = await aa.fetch({
      consentId: c.consentId,
      range: c.dataRange,
      dataPrefix: "tenant/tnt_aa/los/",
    });
    expect(r.payloads[0]?.fipSignature).toMatchObject({ status: "FAILED", by: "PROVIDER" });
    expect(
      () =>
        new FakeAccountAggregator({
          artefactSignature: { status: "VERIFIED", by: "NONE" } as never,
        }),
    ).toThrow();
    expect(() => new FakeAccountAggregator({ aaId: "x" })).toThrow();
  });

  it("sends no artefact when told, and never returns a malformed one", async () => {
    const none = new FakeAccountAggregator({ artefactJws: null });
    const c = await none.requestConsent(ask());
    expect(c).not.toHaveProperty("artefactJws");
    expect(c.artefactSignature).toEqual({
      status: "NOT_VERIFIED",
      by: "NONE",
      reason: "NO_SIGNATURE",
    });
    const bad = new FakeAccountAggregator({ artefactJws: () => "not.a jws.here" });
    expect(await bad.requestConsent(ask())).not.toHaveProperty("artefactJws");
  });
});
