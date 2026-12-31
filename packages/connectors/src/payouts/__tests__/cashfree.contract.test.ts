// PAYOUTS contract legs for Cashfree (R1-D-782), hermetic: the stand-in has the shapes of the pages that
// Cashfree publishes. Then what the owner fixed: two people, one payment, and paid only with the
// bank's reference. Each request to the stand-in is counted, so a second send shows.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAYOUT_ACTION,
  type KycPort,
  payoutApprovalPayload,
  type MoneyAuthorisation,
  type PayoutAsked,
} from "@infrabyx/contracts/ports";
import { SETTING_DEFS } from "@infrabyx/config/settings";
import { canonicalDigest, ulid } from "@infrabyx/crypto";
import {
  defineContractSuite,
  FakeKyc,
  KYC_FAKE_FIXTURES,
  payoutsContractCases,
  startCashfreePayoutsStub,
  type CashfreePayoutsStub,
} from "@infrabyx/testing";
import { MemoryIdempotencyStore, runIdempotent } from "../../core/idempotency.js";
import type { RefundApprovals } from "../../payments/common.js";
import {
  CASHFREE_PAYOUT_SETTLE_MS,
  CashfreePayouts,
  cashfreeBeneficiaryName,
  mapCashfreePayoutState,
} from "../cashfree.js";
import { MemoryPayoutRecordStore } from "../records.js";
import {
  PAYOUT_CEILINGS,
  PAYOUT_RELEASE_ACTION,
  PayoutStop,
  payoutDayStart,
  payoutLimits,
  payoutReleasePayload,
  type PayoutLimits,
} from "../rules.js";

const TENANT = "tnt_payouts";
let stub: CashfreePayoutsStub;
let enabled: boolean;
let killed: boolean;
let now: number;
let tenant: string | undefined;
let records: MemoryPayoutRecordStore;
const kyc = new FakeKyc();
/** The bank knows every account of the tests, all in one name. */
const bank: Pick<KycPort, "bankAccountVerify"> = {
  bankAccountVerify: async (r) => ({
    status: "valid",
    nameAtBank: "ASHA RAO",
    vendorRef: "check_1",
    adapter: "bank",
    checkedAt: new Date(now).toISOString(),
    modelVersion: "1",
    ...(r.accountNumber === "999999999999" ? { status: "not_found" as const } : {}),
  }),
};
const ENOUGH = {
  perPayoutMinor: Number.MAX_SAFE_INTEGER,
  perDayMinor: Number.MAX_SAFE_INTEGER,
  perReceiverDayMinor: Number.MAX_SAFE_INTEGER,
};
let limits: PayoutLimits;
const BANK = {
  ifsc: KYC_FAKE_FIXTURES.bank.ifsc,
  account: KYC_FAKE_FIXTURES.bank.accountNumber,
};

type Approval = Awaited<ReturnType<RefundApprovals["get"]>>;
const requests = new Map<string, Approval>();
const approvals: RefundApprovals = {
  get: async (id) => {
    const a = requests.get(id);
    if (!a) throw new Error("not found");
    return a;
  },
};
/** What two people approved, for this payout and this key. */
const approve = (
  spec: PayoutAsked,
  key: string,
  over: Partial<Approval> & { accountRef?: string } = {},
): MoneyAuthorisation => {
  const { accountRef, ...rest } = over;
  const id = `apr_${ulid()}`;
  requests.set(id, {
    action: PAYOUT_ACTION,
    state: "approved",
    payloadDigest: canonicalDigest(
      payoutApprovalPayload(spec, key, {
        adapter: "cashfree-payouts",
        accountRef: accountRef ?? stub.fundSourceId,
      }),
    ),
    delayUntil: null,
    ...rest,
  });
  return { approvalRef: id, initiatedBy: { principalId: "usr_maker", principalType: "user" } };
};

beforeAll(async () => {
  stub = await startCashfreePayoutsStub();
});
afterAll(async () => stub?.close());
beforeEach(() => {
  enabled = true;
  killed = false;
  now = Date.now();
  tenant = TENANT;
  records = new MemoryPayoutRecordStore();
  limits = ENOUGH;
  stub.beneficiaryStatus("VERIFIED");
});

const make = (over: Partial<ConstructorParameters<typeof CashfreePayouts>[0]> = {}) =>
  new CashfreePayouts({
    env: "test",
    environment: "sandbox",
    enabled: () => enabled,
    killed: () => killed,
    clientId: () => stub.clientId,
    clientSecret: () => stub.clientSecret,
    account: { fundSourceId: stub.fundSourceId, tenantId: TENANT },
    currentTenant: () => tenant,
    approvals,
    records,
    accountCheck: bank,
    limits: () => limits,
    ceilings: ENOUGH,
    baseUrl: stub.url,
    allowLoopbackHttp: true,
    now: () => now,
    ...over,
  });

defineContractSuite(
  "PAYOUTS",
  () => make({ accountCheck: kyc }),
  payoutsContractCases(BANK, { authorise: approve }),
);

/** A receiver, and a payout to it that two people have approved. */
const ready = async (p = make(), over: Partial<PayoutAsked> = {}) => {
  const { beneficiaryId } = await p.createBeneficiary({
    beneficiaryRef: "cus_1",
    name: "Asha Rao",
    ...BANK,
  });
  const spec: PayoutAsked = {
    beneficiaryId,
    amountMinor: 1_234_50,
    mode: "NEFT",
    purposeRef: "loan_1",
    ...over,
  };
  const key = `pay-${ulid()}`;
  return { p, key, spec, full: { ...spec, authorisation: approve(spec, key) } };
};
const sent = () => stub.requests.filter((r) => r.method === "POST" && r.path === "/transfers");
const paidTo = (payoutId: string) =>
  stub.transfers().filter((t) => t["transfer_id"] === payoutId).length;

describe("two people for each payout", () => {
  it.each([
    ["another amount", { amountMinor: 1_234_51 }],
    ["another receiver", { beneficiaryId: "someoneelse" }],
    ["another purpose", { purposeRef: "loan_2" }],
    ["another way", { mode: "RTGS" as const }],
  ])("refuses %s than the approved one, before anything is sent", async (_what, change) => {
    const { p, key, full } = await ready();
    const before = stub.requests.length;
    await expect(p.payout({ ...full, ...change }, key)).rejects.toMatchObject({
      code: "IPB-SEC-006",
    });
    expect(stub.requests).toHaveLength(before);
  });

  it.each([
    ["waits for the second person", { state: "pending" }],
    ["was refused", { state: "rejected" }],
    ["is for a refund", { action: "payments.refund" }],
    ["is still in its delay", { delayUntil: new Date(Date.now() + 3_600_000) }],
    ["is for another account", { accountRef: "ANOTHER_ACCOUNT" }],
  ])("refuses an approval that %s", async (_what, over) => {
    const { p, key, spec } = await ready();
    const authorisation = approve(spec, key, over);
    await expect(p.payout({ ...spec, authorisation }, key)).rejects.toMatchObject({
      code: "IPB-SEC-006",
    });
  });

  it("takes an approval for one key only, and a key for one approval only", async () => {
    const { p, key, spec, full } = await ready();
    await p.payout(full, key);
    await expect(p.payout(full, `${key}-again`)).rejects.toMatchObject({ code: "IPB-SEC-006" });
    // Two people approve the same key once more: the payout is there already.
    await expect(
      p.payout({ ...spec, authorisation: approve(spec, key) }, key),
    ).rejects.toMatchObject({ code: "IPB-PORT-004" });
    // An engine that would let one approval cover two keys still pays once.
    const anything: RefundApprovals = {
      get: async () => ({
        action: PAYOUT_ACTION,
        state: "approved",
        payloadDigest: "",
        delayUntil: null,
        covers: async () => true,
      }),
    };
    await expect(make({ approvals: anything }).payout(full, `${key}-again`)).rejects.toMatchObject({
      code: "IPB-SEC-006",
      meta: { reason: "approval_spent" },
    });
  });
});

describe("one payment", () => {
  it("sends once, with the exact amount and our own number", async () => {
    const { p, key, full } = await ready(undefined, { amountMinor: 90_071_992_547_40 });
    const before = sent().length;
    const a = await p.payout(full, key);
    const b = await p.payout(full, key);
    expect(b).toEqual(a);
    expect(a).toMatchObject({ state: "accepted", mode: "NEFT", utr: null, valueDate: null });
    expect(sent()).toHaveLength(before + 1);
    const body = sent().at(-1)!.body.toString();
    expect(body).toContain('"transfer_amount":90071992547.40,');
    expect(sent().at(-1)!.json()).toMatchObject({
      transfer_id: a.payoutId,
      transfer_mode: "neft",
      fundsource_id: stub.fundSourceId,
    });
  });

  it("asks after a lost answer, and does not send again", async () => {
    const { p, key, full } = await ready();
    stub.answerNextTransfer({ status: 502 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    const n = sent().length;
    const again = await p.payout(full, key);
    expect(again.state).toBe("accepted");
    expect(sent()).toHaveLength(n);
    expect(paidTo(again.payoutId)).toBe(1);
  });

  it("does not believe 'not there' a moment after a lost request; later the same number goes once more", async () => {
    const { p, key, full } = await ready();
    stub.refuseNextTransfer({ status: 504 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    const n = sent().length;
    await expect(p.payout(full, key)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "pending_unresolved" },
    });
    expect(await p.lookup("payout", key)).toMatchObject({ status: "unknown" });
    expect(sent()).toHaveLength(n);
    now += CASHFREE_PAYOUT_SETTLE_MS;
    expect(await p.lookup("payout", key)).toEqual({ status: "absent" });
    const late = await p.payout(full, key);
    expect(paidTo(late.payoutId)).toBe(1);
  });

  it("two calls at the same moment send once", async () => {
    const { p, key, full } = await ready();
    const n = sent().length;
    const r = await Promise.allSettled([p.payout(full, key), p.payout(full, key)]);
    expect(r.some((x) => x.status === "fulfilled")).toBe(true);
    expect(sent()).toHaveLength(n + 1);
  });

  it("a call that is refused while another has just sent is 'open', never 'not paid'", async () => {
    const { key, full } = await ready();
    let slow: () => void = () => undefined;
    const waits = new Promise<void>((r) => (slow = r));
    let asked = 0;
    // The first call has read that nothing left, and hangs at the switch while the second one sends.
    const p = make({
      killed: async () => {
        if (asked++ > 0) return false;
        await waits;
        return true;
      },
    });
    const first = p.payout(full, key).catch((e: unknown) => e);
    await vi.waitFor(() => expect(asked).toBe(1));
    stub.answerNextTransfer({ status: 502 });
    const shown = stub.hideNext();
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    slow();
    const e = await first;
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "pending_unresolved" } });
    expect((e as { meta: object }).meta).not.toHaveProperty("definite");
    shown();
  });

  it.each([
    ["an unclear conflict", { status: 409, body: { code: "conflict" } }],
    ["a timeout at Cashfree", { status: 408, body: { code: "timeout" } }],
    ["a refusal without a code", { status: 400, body: {} }],
    ["an address to go to", { status: 302, headers: { location: "https://example.com/" } }],
    ["a body that nobody can read", { status: 200, body: "<html>" }],
    ["an answer about nothing", { status: 200, body: {} }],
  ])("%s, and the transfer is not shown yet: open, never 'not paid'", async (_what, reply) => {
    const { p, key, full } = await ready();
    const store = new MemoryIdempotencyStore();
    stub.answerNextTransfer(reply);
    const before = stub.transfers().length;
    const run = () =>
      runIdempotent({
        store,
        req: {
          port: "PAYOUTS",
          adapter: "cashfree-payouts",
          operation: "payout",
          key,
          request: full,
          dataClass: "REGULATED",
          money: true,
        },
        call: () => p.payout(full, key),
        lookup: () => p.lookup("payout", key),
      });
    // The transfer is made at once and shown only later.
    const shown = stub.hideNext();
    await expect(run()).rejects.toMatchObject({ code: "IPB-PORT-002" });
    expect(stub.transfers()).toHaveLength(before + 1);
    expect([...store.records.values()].map((r) => r.status)).toEqual(["pending"]);
    // A switch that is turned meanwhile does not make it "not paid".
    enabled = false;
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    enabled = true;
    const n = sent().length;
    shown();
    expect((await run()).state).toBe("accepted");
    expect(sent()).toHaveLength(n);
  });

  it("a repeated number is no failed payout, and is never sent a third time", async () => {
    const { p, key, full } = await ready();
    const shown = stub.hideNext();
    stub.answerNextTransfer({ status: 502 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    now += CASHFREE_PAYOUT_SETTLE_MS;
    await expect(p.payout(full, key)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "seen_before" },
    });
    now += 30 * 24 * 3_600_000;
    const n = sent().length;
    await expect(p.payout(full, key)).rejects.toMatchObject({
      meta: { reason: "pending_unresolved" },
    });
    expect(await p.lookup("payout", key)).toMatchObject({ status: "unknown" });
    expect(sent()).toHaveLength(n);
    shown();
    expect((await p.payout(full, key)).state).toBe("accepted");
  });

  it("what the bank takes for a repeated payment waits for a person", async () => {
    const { p, key, full } = await ready();
    const { payoutId } = await p.payout(full, key);
    stub.setTransfer(payoutId, { status: "FAILED", status_code: "DUPLICATE_FAILED" });
    await expect(p.getStatus(payoutId)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "seen_before" },
    });
  });

  it("a payout that Cashfree knew once is never sent again, also when it is forgotten", async () => {
    const { p, key, full } = await ready();
    const { payoutId } = await p.payout(full, key);
    stub.forget(payoutId);
    now += 365 * 24 * 3_600_000;
    const n = sent().length;
    await expect(p.payout(full, key)).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "pending_unresolved" },
    });
    await expect(p.getStatus(payoutId)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    expect(await p.lookup("payout", key)).toMatchObject({ status: "unknown" });
    expect(sent()).toHaveLength(n);
  });

  it("a second request that is refused does not make the lost first one 'not paid'", async () => {
    const notPaid = (e: unknown) =>
      expect((e as { meta: object }).meta).not.toHaveProperty("definite");
    const { p, key, full } = await ready();
    stub.refuseNextTransfer({ status: 504 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    now += CASHFREE_PAYOUT_SETTLE_MS;
    stub.refuseNextTransfer({ status: 422, body: { code: "not_enough_funds" } });
    const e = await p.payout(full, key).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "answer_unclear" } });
    notPaid(e);
    now += CASHFREE_PAYOUT_SETTLE_MS;
    const a = requests.get(full.authorisation.approvalRef)!;
    for (const turn of [
      () => void (enabled = false),
      () => void ((enabled = true), (killed = true)),
      () =>
        void ((killed = false),
        requests.set(full.authorisation.approvalRef, { ...a, state: "expired" })),
    ]) {
      turn();
      const x = await p.payout(full, key).catch((y: unknown) => y);
      expect(x).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "pending_unresolved" } });
      notPaid(x);
    }
  });

  it("a wrong secret after a payout was sent says nothing about the payout", async () => {
    const { p, key, full } = await ready();
    stub.answerNextTransfer({ status: 502 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    const wrong = make({ clientSecret: () => "wrong-secret" });
    const e = await wrong.payout(full, key).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "status_unknown" } });
    expect((e as { meta: object }).meta).not.toHaveProperty("definite");
  });

  it("a refusal counts only once Cashfree says that it does not know the number", async () => {
    const { p, key, full } = await ready();
    // It answers "conflict", and has paid all the same.
    stub.answerNextTransfer({ status: 409, body: { code: "conflict" } });
    const a = await p.payout(full, key);
    expect(a.state).toBe("accepted");
    const second = await ready();
    stub.refuseNextTransfer({ status: 422, body: { code: "not_enough_funds" } });
    await expect(p.payout(second.full, second.key)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { definite: true, vendorCode: "not_enough_funds" },
    });
  });

  it("stays with a person in the platform's own journal of keys", async () => {
    const { p, key, full } = await ready();
    const store = new MemoryIdempotencyStore();
    const told: string[] = [];
    const run = () =>
      runIdempotent({
        store,
        req: {
          port: "PAYOUTS",
          adapter: "cashfree-payouts",
          operation: "payout",
          key,
          request: full,
          dataClass: "REGULATED",
          money: true,
        },
        call: () => p.payout(full, key),
        lookup: () => p.lookup("payout", key),
        onUnresolved: (_r, why) => void told.push(why),
      });
    stub.refuseNextTransfer({ status: 503 });
    await expect(run()).rejects.toMatchObject({ code: "IPB-PORT-002" });
    await expect(run()).rejects.toMatchObject({ meta: { reason: "pending_unresolved" } });
    expect(told).toHaveLength(1);
  });

  it("stops when Cashfree's transfer is not the approved one", async () => {
    for (const other of [
      { transfer_amount: 1 },
      { beneficiary_details: { beneficiary_id: "someoneelse" } },
      { fundsource_id: "ANOTHER_ACCOUNT" },
    ]) {
      const { p, key, full } = await ready();
      const a = await p.payout(full, key);
      stub.setTransfer(a.payoutId, other);
      await expect(p.getStatus(a.payoutId)).rejects.toMatchObject({
        code: "IPB-PORT-002",
        meta: { reason: "payout_mismatch" },
      });
    }
  });
});

describe("paid only when the bank says so", () => {
  it.each([
    ["SUCCESS", "COMPLETED", "UTR1", "settled"],
    ["SUCCESS", "COMPLETED", null, "processing"],
    ["SUCCESS", "SENT_TO_BENEFICIARY", "UTR1", "processing"],
    ["SUCCESS", "A_NEW_CODE", "UTR1", "processing"],
    ["A_NEW_STATE", "COMPLETED", "UTR1", "processing"],
    ["PENDING", "PENDING", null, "processing"],
    ["APPROVAL_PENDING", "APPROVAL_PENDING", null, "processing"],
    ["RECEIVED", "RECEIVED", null, "accepted"],
    ["FAILED", "BENE", null, "failed"],
    ["REJECTED", "INVALID", null, "failed"],
    ["REVERSED", "RETURNED", "UTR1", "reversed"],
  ])("%s with %s and reference %s is %s", (status, code, utr, state) => {
    expect(mapCashfreePayoutState(status, code, utr)).toBe(state);
  });

  it("follows a payout to its end by signed notices, and a return after it", async () => {
    const { p, key, full } = await ready();
    const { payoutId } = await p.payout(full, key);
    // The notice lies about the state; the adapter asks.
    const n = stub.notice("TRANSFER_ACKNOWLEDGED", { transfer_id: payoutId, status: "SUCCESS" });
    expect((await p.handleWebhook(n.body, n.headers)).state).toBe("accepted");
    stub.setTransfer(payoutId, {
      status: "SUCCESS",
      status_code: "COMPLETED",
      transfer_utr: "STUBUTR0001",
    });
    expect(await p.handleWebhook(n.body, n.headers)).toMatchObject({
      state: "settled",
      utr: "STUBUTR0001",
      failureReason: null,
    });
    // Also after a stop: money that left is still followed.
    enabled = false;
    killed = true;
    stub.setTransfer(payoutId, { status: "REVERSED", status_code: "ACCOUNT_CLOSED" });
    expect(await p.getStatus(payoutId)).toMatchObject({
      state: "reversed",
      failureReason: "ACCOUNT_CLOSED",
    });
  });

  it("refuses a notice that is not signed, is old, or is about something else", async () => {
    const { p, key, full } = await ready();
    const { payoutId } = await p.payout(full, key);
    const n = stub.notice("TRANSFER_SUCCESS", { transfer_id: payoutId });
    const before = stub.requests.length;
    const forged = Buffer.from(Buffer.from(n.body).toString().replace("SUCCESS", "FAILURE"));
    await expect(p.handleWebhook(forged, n.headers)).rejects.toMatchObject({ code: "IPB-API-018" });
    await expect(p.handleWebhook(n.body, {})).rejects.toMatchObject({ code: "IPB-API-018" });
    now += 6 * 60_000;
    await expect(p.handleWebhook(n.body, n.headers)).rejects.toMatchObject({ code: "IPB-API-018" });
    now = Date.now();
    for (const x of [
      stub.notice("LOW_BALANCE_ALERT", { balance: 1 }),
      stub.notice("TRANSFER_SUCCESS", { transfer_id: "someone_elses" }),
      stub.notice("TRANSFER_SUCCESS", null),
    ])
      await expect(p.handleWebhook(x.body, x.headers)).rejects.toMatchObject({
        code: "IPB-PORT-001",
        meta: { definite: true, reason: expect.stringMatching(/^(ignored_event|not_found)$/) },
      });
    expect(stub.requests).toHaveLength(before);
  });
});

describe("whose account, and who is paid", () => {
  it("refuses another workspace, and a credential of the wrong kind", async () => {
    const { p, key, full } = await ready();
    tenant = "tnt_other";
    await expect(p.payout(full, key)).rejects.toMatchObject({ meta: { reason: "not_the_owner" } });
    await expect(p.getStatus(`ipbp_${"0".repeat(32)}`)).rejects.toMatchObject({
      meta: { reason: "not_the_owner" },
    });
    tenant = TENANT;
    await expect(p.payout(full, key, { tenantId: "tnt_other" })).rejects.toMatchObject({
      meta: { reason: "not_the_owner" },
    });
    expect(() => make({ environment: "production" })).toThrow(/refused outside prod/);
    expect(() => make({ env: "prod" })).toThrow(/refused in prod/);
    expect(() => make({ account: { fundSourceId: "", tenantId: TENANT } })).toThrow(/account/);
  });

  it("is off and stopped by its two switches, before any call", async () => {
    const { p, key, full } = await ready();
    const before = stub.requests.length;
    killed = true;
    await expect(p.payout(full, key)).rejects.toMatchObject({ meta: { reason: "kill_switch" } });
    enabled = false;
    await expect(p.payout(full, key)).rejects.toMatchObject({
      meta: { reason: "adapter_disabled" },
    });
    await expect(
      p.createBeneficiary({ beneficiaryRef: "cus_2", name: "Asha", ...BANK }),
    ).rejects.toMatchObject({ meta: { reason: "adapter_disabled" } });
    await expect(p.validateAccount(BANK, "check-0001")).rejects.toMatchObject({
      meta: { reason: "adapter_disabled" },
    });
    expect((await p.health()).status).toBe("down");
    expect(stub.requests).toHaveLength(before);
    enabled = true;
    expect((await p.health()).status).toBe("up");
  });

  it("one account is one receiver, a changed account another; only a verified one is given", async () => {
    const p = make();
    const who = { beneficiaryRef: "cus_3", name: "Asha Rao", ifsc: BANK.ifsc };
    const a = await p.createBeneficiary({ ...who, account: "111122223333" });
    expect(await p.createBeneficiary({ ...who, account: "111122223333" })).toEqual(a);
    const b = await p.createBeneficiary({ ...who, account: "111122223334" });
    expect(b.beneficiaryId).not.toBe(a.beneficiaryId);
    expect(a.beneficiaryId).toMatch(/^[A-Za-z0-9]{1,50}$/);
    stub.beneficiaryStatus("INITIATED");
    await expect(p.createBeneficiary({ ...who, account: "111122223335" })).rejects.toMatchObject({
      meta: { reason: "beneficiary_not_verified" },
    });
    stub.beneficiaryStatus("VERIFIED");
  });

  it("writes a name the way Cashfree takes it, or refuses it", () => {
    expect(cashfreeBeneficiaryName("M/s. José & Sons (2)")).toBe("M s Jose Sons");
    expect(() => cashfreeBeneficiaryName("आशा राव")).toThrow(/Latin/);
    expect(() => cashfreeBeneficiaryName("Asha राव")).toThrow(/Latin/);
    expect(() => cashfreeBeneficiaryName("123")).toThrow(/Latin/);
  });

  it("says what it cannot do", async () => {
    const p = make({ accountCheck: undefined });
    expect(p.descriptor.capabilities).toEqual({
      balance: "unsupported",
      validateAccount: "unsupported",
    });
    await expect(p.balance()).rejects.toMatchObject({ meta: { reason: "unsupported" } });
    await expect(p.validateAccount(BANK, "check-0002")).rejects.toMatchObject({
      meta: { reason: "unsupported" },
    });
    const { p: q, spec } = await ready(undefined, { amountMinor: 99 });
    await expect(
      q.payout({ ...spec, authorisation: approve(spec, "small-000001") }, "small-000001"),
    ).rejects.toMatchObject({ meta: { reason: "amount_too_small" } });
  });
});

describe("limits, the checked receiver and the stop (step 2, R1-D-783)", () => {
  const reason = (r: string) => ({ code: "IPB-PORT-001", meta: { reason: r, definite: true } });
  const again = async (p: CashfreePayouts, beneficiaryId: string, amountMinor: number) => {
    const spec: PayoutAsked = { beneficiaryId, amountMinor, mode: "NEFT", purposeRef: "loan_1" };
    const key = `pay-${ulid()}`;
    return { key, full: { ...spec, authorisation: approve(spec, key) } };
  };

  it("lets nothing through until the owner names the ceilings", async () => {
    expect(PAYOUT_CEILINGS).toEqual({ perPayoutMinor: 0, perDayMinor: 0, perReceiverDayMinor: 0 });
    // No setting passes them: the registry's own maximum is the same number.
    for (const [key, ceiling] of [
      ["int.payouts.max_per_payout_minor", PAYOUT_CEILINGS.perPayoutMinor],
      ["int.payouts.max_per_day_minor", PAYOUT_CEILINGS.perDayMinor],
      ["int.payouts.max_per_receiver_day_minor", PAYOUT_CEILINGS.perReceiverDayMinor],
    ] as const)
      expect(SETTING_DEFS.find((d) => d.key === key)).toMatchObject({
        default: 0,
        min: 0,
        max: ceiling,
      });
    const { p, key, full } = await ready(make({ ceilings: undefined }));
    await expect(p.payout(full, key)).rejects.toMatchObject(reason("over_payout_limit"));
    const none = await ready(make({ limits: undefined }));
    await expect(none.p.payout(none.full, none.key)).rejects.toMatchObject(
      reason("over_payout_limit"),
    );
    for (const env of ["staging", "pre-prod", "demo", "preview", "dr"] as const)
      expect(() => payoutLimits(env, ENOUGH, ENOUGH)).toThrow(/fixed/);
    expect(payoutLimits("prod", ENOUGH)).toEqual(PAYOUT_CEILINGS);
    const odd = { perPayoutMinor: NaN, perDayMinor: -1, perReceiverDayMinor: 1.5 };
    expect(payoutLimits("test", odd, ENOUGH)).toEqual(PAYOUT_CEILINGS);
    expect(sent().filter((r) => r.json<{ transfer_id: string }>().transfer_id === key)).toEqual([]);
  });

  it("counts one payout, the day in India, and the receiver; tomorrow the same request may go", async () => {
    limits = { perPayoutMinor: 500_00, perDayMinor: 1_000_00, perReceiverDayMinor: 700_00 };
    now = Date.parse("2026-12-30T18:00:00Z"); // 23:30 in India
    const { p, spec } = await ready(undefined, { amountMinor: 500_00 });
    const to = spec.beneficiaryId;
    const big = await again(p, to, 500_01);
    await expect(p.payout(big.full, big.key)).rejects.toMatchObject(reason("over_payout_limit"));
    const a = await again(p, to, 500_00);
    await p.payout(a.full, a.key);
    // The same one again is no second payment, and is not counted twice.
    await p.payout(a.full, a.key);
    const b = await again(p, to, 200_01);
    await expect(p.payout(b.full, b.key)).rejects.toMatchObject(reason("over_receiver_limit"));
    const other = await p.createBeneficiary({
      beneficiaryRef: "cus_2",
      name: "Asha Rao",
      ifsc: BANK.ifsc,
      account: "222233334444",
    });
    const c = await again(p, other.beneficiaryId, 500_00);
    await p.payout(c.full, c.key);
    const d = await again(p, other.beneficiaryId, 1_00);
    await expect(p.payout(d.full, d.key)).rejects.toMatchObject(reason("over_day_limit"));
    now += 31 * 60_000;
    await p.payout(b.full, b.key);
    await p.payout(d.full, d.key);
    expect(payoutDayStart(new Date("2026-12-30T18:29:59.999Z")).toISOString()).toBe(
      "2026-12-29T18:30:00.000Z",
    );
    expect(payoutDayStart(new Date("2026-12-30T18:30:00Z")).toISOString()).toBe(
      "2026-12-30T18:30:00.000Z",
    );
  });

  it("a changed account waits, the old one is over, and the receiver's day stays the same", async () => {
    limits = { ...ENOUGH, perReceiverDayMinor: 700_00 };
    let wait = 1;
    const p = make({ receiverWaitHours: () => wait });
    const who = { beneficiaryRef: "cus_1", name: "Asha Rao", ifsc: BANK.ifsc };
    const old = await p.createBeneficiary({ ...who, account: "111122223333" });
    const a = await again(p, old.beneficiaryId, 500_00);
    await p.payout(a.full, a.key);
    const next = await p.createBeneficiary({ ...who, account: "111122224444" });
    const b = await again(p, old.beneficiaryId, 1_00);
    await expect(p.payout(b.full, b.key)).rejects.toMatchObject(reason("receiver"));
    const c = await again(p, next.beneficiaryId, 200_01);
    await expect(p.payout(c.full, c.key)).rejects.toMatchObject(reason("receiver_waits"));
    now += 24 * 3_600_000 - 1;
    // The same account given once more does not start anew, and nobody shortens the wait.
    await p.createBeneficiary({ ...who, account: "111122224444" });
    await expect(p.payout(c.full, c.key)).rejects.toMatchObject(reason("receiver_waits"));
    now += 1;
    await p.payout(c.full, c.key);
    const e = await again(p, next.beneficiaryId, 500_00);
    await expect(p.payout(e.full, e.key)).rejects.toMatchObject(reason("over_receiver_limit"));
    // Back to the first account: also a change. A product may make the wait longer.
    wait = 48;
    await p.createBeneficiary({ ...who, account: "111122223333" });
    now += 47 * 3_600_000;
    await expect(p.payout(b.full, b.key)).rejects.toMatchObject(reason("receiver_waits"));
    now += 3_600_000;
    await p.payout(b.full, b.key);
  });

  it("an account under two references waits for both", async () => {
    const p = make();
    const who = { name: "Asha Rao", ifsc: BANK.ifsc };
    await p.createBeneficiary({ ...who, beneficiaryRef: "cus_1", account: "111122223333" });
    const mine = await p.createBeneficiary({
      ...who,
      beneficiaryRef: "cus_9",
      account: "111122225555",
    });
    await p.createBeneficiary({ ...who, beneficiaryRef: "cus_1", account: "111122225555" });
    const a = await again(p, mine.beneficiaryId, 1_00);
    await expect(p.payout(a.full, a.key)).rejects.toMatchObject(reason("receiver_waits"));
  });

  it("a changed account waits also when another of our accounts pays", async () => {
    const own = make();
    // The stand-in knows one account that pays; the store is asked for the other one.
    const who = { name: "Asha Rao", ifsc: BANK.ifsc };
    const a = await own.createBeneficiary({
      ...who,
      beneficiaryRef: "cus_1",
      account: "111122223333",
    });
    const at = new Date(now);
    const base = { tenantId: TENANT, adapter: "cashfree-payouts", beneficiaryRef: "cus_1" };
    const add = (accountRef: string, beneficiaryId: string, adapter = base.adapter, hours = 0) =>
      records.addReceiver(
        { ...base, adapter, accountRef, beneficiaryId, checkRef: "c" },
        hours,
        at,
      );
    const day = new Date(now + 24 * 3_600_000);
    // The same bank account may be paid from the second account too, at once.
    expect(await add("F2", a.beneficiaryId)).toEqual(at);
    // Another one waits there, 24 hours at least, and ends the old one everywhere at this vendor.
    expect(await add("F3", "bnf_other")).toEqual(day);
    const x = await again(own, a.beneficiaryId, 1_00);
    await expect(own.payout(x.full, x.key)).rejects.toMatchObject(reason("receiver"));
    // Asked for once more from a further account, it waits as long as it does already.
    now += 3_600_000;
    expect(await add("F4", "bnf_other")).toEqual(day);
    // A second vendor numbers differently: nobody can tell that it is the same account, so it waits.
    expect(await add("F1", "cont_1", "other-payouts")).toEqual(day);
  });

  it("a receiver's day counts an account that somebody else has too, in either order", async () => {
    limits = { ...ENOUGH, perReceiverDayMinor: 700_00 };
    const p = make();
    const who = { name: "Asha Rao", ifsc: BANK.ifsc };
    const a = await p.createBeneficiary({
      ...who,
      beneficiaryRef: "cus_1",
      account: "111122226666",
    });
    await p.createBeneficiary({ ...who, beneficiaryRef: "cus_9", account: "111122226666" });
    const b = await p.createBeneficiary({
      ...who,
      beneficiaryRef: "cus_1",
      account: "111122227777",
    });
    now += 24 * 3_600_000;
    const one = await again(p, b.beneficiaryId, 700_00);
    await p.payout(one.full, one.key);
    const two = await again(p, a.beneficiaryId, 1_00);
    await expect(p.payout(two.full, two.key)).rejects.toMatchObject(reason("over_receiver_limit"));
  });

  it("the store lets one caller through, and three payouts at one moment stay under the day", async () => {
    limits = { ...ENOUGH, perDayMinor: 700_00 };
    const { spec } = await ready(undefined, { amountMinor: 700_00 });
    const claims = async (ids: string[]) =>
      (
        await Promise.allSettled(
          ids.map((id) => records.claimSend(TENANT, id, null, new Date(now), limits)),
        )
      ).filter((r) => r.status === "fulfilled" && r.value).length;
    const keep = async (payoutId: string) => {
      const k = await records.keep({
        payoutId,
        tenantId: TENANT,
        adapter: "cashfree-payouts",
        accountRef: stub.fundSourceId,
        approvalRef: `apr_${payoutId}`,
        ...spec,
      });
      return k.payoutId;
    };
    const same = await keep("p1");
    expect(await claims([same, same, same])).toBe(1);
    now += 24 * 3_600_000;
    expect(await claims([await keep("p2"), await keep("p3"), await keep("p4")])).toBe(1);
  });

  it("nothing slow stands between the right to send and the sending", async () => {
    const { key, full } = await ready();
    const order: string[] = [];
    const claim = records.claimSend.bind(records);
    records.claimSend = async (...a) => {
      order.push("claim");
      return claim(...a);
    };
    const p = make({
      clientSecret: () => {
        order.push("secret");
        return stub.clientSecret;
      },
    });
    await p.payout(full, key);
    expect(order).toContain("secret");
    expect(order.at(-1)).toBe("claim");
  });

  it("own ceilings are for the stand-in on this machine", () => {
    for (const baseUrl of [undefined, "https://sandbox.cashfree.com/payout"])
      expect(() => make({ baseUrl })).toThrow(/this machine/);
    expect(() => make({ baseUrl: undefined, ceilings: undefined })).not.toThrow();
  });

  it("takes only an account whose name the bank confirmed", async () => {
    const p = make();
    const who = { beneficiaryRef: "cus_1", ifsc: BANK.ifsc };
    const before = stub.requests.length;
    for (const [spec, why] of [
      [{ ...who, name: "Asha Roy", account: "111122223333" }, "receiver_name_differs"],
      [{ ...who, name: "Asha Rao", account: "999999999999" }, "receiver_not_checked"],
      [{ beneficiaryRef: "cus_1", name: "Asha Rao", vpa: "asha@stub" }, "receiver_not_checked"],
    ] as const)
      await expect(p.createBeneficiary(spec)).rejects.toMatchObject(reason(why));
    await expect(
      make({ accountCheck: undefined }).createBeneficiary({
        ...who,
        name: "Asha Rao",
        account: "111122223333",
      }),
    ).rejects.toMatchObject(reason("receiver_not_checked"));
    expect(stub.requests).toHaveLength(before);
    // One that somebody added at Cashfree by hand is no checked receiver here.
    const x = await again(p, "addedbyhand", 1_00);
    await expect(p.payout(x.full, x.key)).rejects.toMatchObject(reason("receiver"));
  });

  it("one person stops, two release, and what was approved before waits too", async () => {
    const { p, key, full } = await ready();
    const account = {
      tenantId: TENANT,
      adapter: "cashfree-payouts",
      accountRef: stub.fundSourceId,
    };
    let person = { id: "usr_1", type: "user" };
    const button = new PayoutStop({ account, records, approvals, person: () => person });
    expect(await button.state()).toBeUndefined();
    const { stopId } = await button.press();
    person = { id: "usr_2", type: "user" };
    expect(await button.press()).toMatchObject({ stopId, by: "usr_1" });
    await expect(p.payout(full, key)).rejects.toMatchObject(reason("stopped"));

    const ask = (over: Partial<Approval> = {}, id = stopId) => {
      const ref = `apr_${ulid()}`;
      requests.set(ref, {
        action: PAYOUT_RELEASE_ACTION,
        state: "approved",
        payloadDigest: canonicalDigest(payoutReleasePayload(account, id)),
        delayUntil: null,
        ...over,
      });
      return ref;
    };
    for (const ref of [
      ask({ state: "pending" }),
      ask({ action: PAYOUT_ACTION }),
      ask({}, "pst_other"),
      "apr_none",
    ])
      await expect(button.release(stopId, ref)).rejects.toMatchObject({ code: "IPB-SEC-006" });
    person = { id: "agt_1", type: "agent" };
    await expect(button.release(stopId, ask())).rejects.toMatchObject({ code: "IPB-SEC-004" });
    expect(() => button.press()).toThrow(/person/);
    person = { id: "usr_2", type: "user" };
    expect(await button.state()).toMatchObject({ stopId });
    const yes = ask();
    await button.release(stopId, yes);
    expect((await p.payout(full, key)).state).toBe("accepted");
    // The next stop needs its own release.
    const second = await button.press();
    expect(second.stopId).not.toBe(stopId);
    await expect(button.release(second.stopId, yes)).rejects.toMatchObject({ code: "IPB-SEC-006" });
    await expect(button.release(stopId, yes)).rejects.toMatchObject(reason("no_such_stop"));
  });

  it("a stop or a limit does not make a payout that was lost on the way 'not paid'", async () => {
    const { p, key, full } = await ready();
    stub.refuseNextTransfer({ status: 504 });
    await expect(p.payout(full, key)).rejects.toMatchObject({ code: "IPB-PORT-002" });
    now += CASHFREE_PAYOUT_SETTLE_MS;
    limits = PAYOUT_CEILINGS;
    const e = await p.payout(full, key).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "pending_unresolved" } });
    expect((e as { meta: object }).meta).not.toHaveProperty("definite");
  });
});
