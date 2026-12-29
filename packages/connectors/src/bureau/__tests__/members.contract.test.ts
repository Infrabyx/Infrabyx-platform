// The contract cases of BUREAU for `experian`, `equifax` and `crif` (R1-D-759), hermetic, with a CIC
// and an interface that are invented (testing's member-bureau stub): it shows that the frame needs
// nothing but a dialect. Then the swap: the same question to two CICs, the same answer to the product.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CreditBureau } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import {
  bureauScannedWriteContractCases,
  CREDIT_BUREAU_FAKE_FIXTURES,
  creditBureauContractCases,
  defineContractSuite,
  FakeFileScan,
  MemoryStorage,
  startCibilStub,
  startMemberBureauStub,
  type CibilStub,
  type CreditBureauFixtures,
  type MemberBureauStub,
} from "@infrabyx/testing";
import { CibilBureau } from "../cibil.js";
import type { BureauDialect, BureauFrameOptions, BureauPullRecord } from "../frame.js";
import { creditBureaus, CrifBureau, EquifaxBureau, ExperianBureau } from "../members.js";
import { inventedDialect } from "./invented-dialect.js";

let stub: MemberBureauStub;
let cibil: CibilStub;
const storage = new MemoryStorage();
const av = new FakeFileScan(storage);
const PREFIX = "tenant/tnt_bureau/los/";
const dialect = (bureau: CreditBureau): BureauDialect => inventedDialect(bureau, () => stub.key);
beforeAll(async () => {
  stub = await startMemberBureauStub();
  cibil = await startCibilStub();
});
afterAll(async () => {
  await stub?.close();
  await cibil?.close();
});

const KINDS = { experian: ExperianBureau, equifax: EquifaxBureau, crif: CrifBureau } as const;
type Member = keyof typeof KINDS;
let enabled = true;
const options = (): BureauFrameOptions & { records: Map<string, BureauPullRecord> } => {
  const records = new Map<string, BureauPullRecord>();
  return {
    records,
    storage,
    scan: av,
    appEnv: "test",
    pulls: { get: async (k) => records.get(k), set: async (k, v) => void records.set(k, v) },
    enabled: () => enabled,
    baseUrl: stub.url,
    allowLoopbackHttp: true,
  };
};
const make = (b: Member, o = options()) => new KINDS[b]({ ...o, dialect: dialect(b) });
const req = (bureau: CreditBureau, s: { pan: string; name: string }) => ({
  bureau,
  enquiry: "soft" as const,
  purpose: "new_credit" as const,
  consentRef: newId("cpr"),
  subject: { subjectRef: "cus:asha-0001", kind: "individual" as const, ...s },
  reportPrefix: PREFIX,
});

describe.each(Object.keys(KINDS) as Member[])("@IPB-01-15 BUREAU %s (invented CIC)", (bureau) => {
  const fixtures: CreditBureauFixtures = {
    ...CREDIT_BUREAU_FAKE_FIXTURES,
    bureau,
    event: (id) => new TextEncoder().encode(`mine=${id}\nstate=nobody`),
    reportPrefix: PREFIX,
    get known() {
      return stub.subjects.known;
    },
    get noHit() {
      return stub.subjects.noHit;
    },
  };
  defineContractSuite("BUREAU", () => make(bureau), creditBureauContractCases(fixtures), {
    leg: "hermetic",
  });
  defineContractSuite(
    "BUREAU",
    () => make(bureau),
    bureauScannedWriteContractCases({
      storage,
      prefix: PREFIX,
      vendorRemarks: (t) => stub.reportRemarks(t),
      scannerMode: (m) => (av.mode = m),
      pull: (p) => p.pull(req(bureau, stub.subjects.known)),
    }),
    { leg: "hermetic" },
  );

  it("without the member's dialect nothing is guessed: not_configured, and nothing leaves", async () => {
    const before = stub.requests.length;
    const p = new KINDS[bureau](options());
    const reason = { code: "IPB-PORT-001", meta: { reason: "not_configured" } };
    await expect(p.pull(req(bureau, stub.subjects.known))).rejects.toMatchObject(reason);
    await expect(p.handleWebhook(new Uint8Array())).rejects.toMatchObject(reason);
    expect((await p.health()).status).toBe("down");
    expect(stub.requests.length).toBe(before);
  });

  it("is off until its setting is on, and says up only when the sign-in works", async () => {
    enabled = false;
    try {
      await expect(make(bureau).pull(req(bureau, stub.subjects.known))).rejects.toMatchObject({
        meta: { reason: "adapter_disabled" },
      });
    } finally {
      enabled = true;
    }
    expect((await make(bureau).health()).status).toBe("up");
    const wrong = { ...dialect(bureau), headers: () => ({ "x-key": "wrong" }) };
    expect((await new KINDS[bureau]({ ...options(), dialect: wrong }).health()).status).toBe(
      "down",
    );
  });
});

describe("R1-D-759 the frame", () => {
  it("refuses a dialect of another CIC, a host that is not one name, and a path to elsewhere", async () => {
    const o = options();
    expect(() => new ExperianBureau({ ...o, dialect: dialect("crif") })).toThrow(RangeError);
    for (const host of ["https://x.test", "*.x.test", "x.test:8443", "localhost"])
      expect(() => new CrifBureau({ ...o, dialect: { ...dialect("crif"), host } }), host).toThrow(
        RangeError,
      );
    const away = {
      ...dialect("crif"),
      pull: () => ({ method: "POST" as const, path: "//elsewhere.test/ask" }),
    };
    const before = stub.requests.length;
    await expect(
      new CrifBureau({ ...o, dialect: away }).pull(req("crif", stub.subjects.known)),
    ).rejects.toMatchObject({ meta: { reason: "invalid_request" } });
    expect(stub.requests.length).toBe(before);
  });

  it("refuses an answer for another pull and an event that names none", async () => {
    const other = {
      ...dialect("crif"),
      answer: (b: Uint8Array) => ({ ...dialect("crif").answer(b), pullId: newId("bpl") }),
    };
    const o = options();
    await expect(
      new CrifBureau({ ...o, dialect: other }).pull(req("crif", stub.subjects.known)),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-PORT-/) as string });
    expect(o.records.size).toBe(0);
    await expect(
      make("crif").handleWebhook(new TextEncoder().encode("mine=../../x")),
    ).rejects.toMatchObject({ meta: { reason: "malformed" } });
  });

  it("completes a pending report from an event, by reading it back", async () => {
    const o = options();
    const p = make("equifax", o);
    const r = await p.pull(req("equifax", stub.subjects.pending));
    const event = new TextEncoder().encode(`mine=${r.pullId}`);
    expect([r.state, (await p.handleWebhook(event)).state]).toEqual(["pending", "pending"]);
    stub.complete(r.vendorRef);
    const done = await p.handleWebhook(event);
    expect(done).toMatchObject({ state: "ready", formatVersion: "equifax-invented-1" });
    expect(done.report!.storageKey).toMatch(/\.txt$/);
  });
});

describe("the swap of one CIC for another (group C)", () => {
  it("asks the CIC that the request names, reads back from the one asked, and never moves on", async () => {
    const o = options();
    const c = new CibilBureau({
      ...o,
      baseUrl: cibil.url,
      memberId: () => cibil.memberId,
      apiKey: () => cibil.apiKey,
    });
    const all = creditBureaus({
      adapters: { cibil: c, experian: make("experian", o) },
      pulls: o.pulls,
    });
    const a = await all.pull(req("cibil", cibil.subjects.known));
    const b = await all.pull(req("experian", stub.subjects.known));
    // The product reads one shape, whichever CIC answered.
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect(a.summary!.tradelines.map((t) => [t.accountType, t.emiPaise])).toEqual(
      b.summary!.tradelines.map((t) => [t.accountType, t.emiPaise]),
    );
    expect((await all.status(b.pullId)).adapter).toBe("experian");
    expect((await all.status(a.pullId)).adapter).toBe("cibil");
    // One table, two CICs: neither is asked for the other's request.
    await expect(c.status(b.pullId)).rejects.toMatchObject({ meta: { reason: "unknown_pull" } });
    await expect(all.pull(req("crif", stub.subjects.known))).rejects.toMatchObject({
      meta: { reason: "unsupported_bureau" },
    });
    const before = stub.requests.length;
    cibil.failNext(1);
    await expect(all.pull(req("cibil", cibil.subjects.known))).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
    expect(stub.requests.length).toBe(before);
    expect((await all.health()).status).toBe("up");
    // The settings decide who may be asked; a pull that was made already is still read back.
    const some = creditBureaus({
      adapters: { cibil: c, experian: make("experian", o) },
      pulls: o.pulls,
      allowed: async () => ["cibil"],
    });
    const now = stub.requests.length;
    await expect(some.pull(req("experian", stub.subjects.known))).rejects.toMatchObject({
      meta: { reason: "no_connection" },
    });
    expect(stub.requests.length).toBe(now);
    expect((await some.status(b.pullId)).adapter).toBe("experian");
  });
});
