// PAYOUTS contract legs for Cashfree (R1-D-782), hermetic: the stand-in has the shapes of the pages that
// Cashfree publishes. Then what the owner fixed: two people, one payment, and paid only with the
// bank's reference. Each request to the stand-in is counted, so a second send shows.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAYOUT_ACTION,
  payoutApprovalPayload,
  type MoneyAuthorisation,
  type PayoutAsked,
} from "@infrabyx/contracts/ports";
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

const TENANT = "tnt_payouts";
let stub: CashfreePayoutsStub;
let enabled: boolean;
let killed: boolean;
let now: number;
let tenant: string | undefined;
let records: MemoryPayoutRecordStore;
const kyc = new FakeKyc();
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
    accountCheck: kyc,
    baseUrl: stub.url,
    allowLoopbackHttp: true,
    now: () => now,
    ...over,
  });

defineContractSuite("PAYOUTS", () => make(), payoutsContractCases(BANK, { authorise: approve }));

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
    await p.createBeneficiary({ beneficiaryRef: "cus_4", name: "Asha", vpa: "asha@stub" });
    expect(stub.requests.at(-1)!.json()).toMatchObject({
      beneficiary_instrument_details: { vpa: "asha@stub" },
    });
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
