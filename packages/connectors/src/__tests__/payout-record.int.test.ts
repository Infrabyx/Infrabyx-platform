// The record of what two people approved for a payout, on PostgreSQL with every migration (R1-D-782;
// connectors/0032): one approval pays once, also after a restart and with two calls at one moment.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAYOUT_ACTION } from "@infrabyx/contracts/ports";
import {
  startCashfreePayoutsStub,
  startPostgres,
  withTenant,
  type CashfreePayoutsStub,
  type TestDatabase,
} from "@infrabyx/testing";
import { CashfreePayouts } from "../payouts/cashfree.js";
import { PgPayoutRecordStore, type PayoutRecord } from "../payouts/records.js";

let db: TestDatabase;
let stub: CashfreePayoutsStub;
beforeAll(async () => {
  db = await startPostgres();
  stub = await startCashfreePayoutsStub();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
});
afterAll(async () => {
  await stub?.close();
  await db?.end();
});

/** A new one each time, as after a restart. */
const store = () =>
  new PgPayoutRecordStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t, ["ORG_ADMIN"], { principal: { id: "usr_maker", type: "user" } }),
  });
let n = 0;
const record = (over: Partial<PayoutRecord> = {}): PayoutRecord => ({
  payoutId: `ipbp_${String(++n).padStart(32, "0")}`,
  tenantId: "tnt_a",
  adapter: "cashfree-payouts",
  accountRef: "FUNDS_1",
  approvalRef: `apr_${n}`,
  beneficiaryId: "bnf1",
  amountMinor: 9_007_199_254_740_991,
  mode: "NEFT",
  purposeRef: "loan_1",
  ...over,
});
const ledger = async (id: string) =>
  (
    await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [id],
    )
  ).rows.map((r) => r.action);

describe("connectors.payout_record", () => {
  it("keeps what was approved, once, and tells it back exactly", async () => {
    const r = record();
    const kept = { ...r, sentAt: null, knownAt: null };
    expect(await store().keep(r)).toEqual(kept);
    expect(await store().keep(r)).toEqual(kept);
    expect(await store().get("tnt_a", r.payoutId)).toEqual(kept);
    expect(await ledger(r.payoutId)).toEqual(["connectors.payout.keep"]);
    for (const other of [
      { amountMinor: 1 },
      { beneficiaryId: "bnf2" },
      { accountRef: "FUNDS_2" },
      { approvalRef: "apr_other" },
      { purposeRef: "loan_2" },
      { mode: "IMPS" as const },
    ])
      await expect(store().keep({ ...r, ...other })).rejects.toMatchObject({
        code: "IPB-PORT-004",
      });
    await expect(store().keep(record({ approvalRef: r.approvalRef }))).rejects.toMatchObject({
      code: "IPB-SEC-006",
      meta: { reason: "approval_spent" },
    });
  });

  it("two at one moment: one record for one approval, and one right to send", async () => {
    const a = record();
    const kept = await Promise.all([store().keep(a), store().keep(a), store().keep(a)]);
    expect(kept.every((k) => k.payoutId === a.payoutId)).toBe(true);
    const b = record({ approvalRef: "apr_shared" });
    const c = record({ approvalRef: "apr_shared" });
    const both = await Promise.allSettled([store().keep(b), store().keep(c)]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const at = new Date();
    const sends = await Promise.all(
      [1, 2, 3].map(() => store().claimSend("tnt_a", a.payoutId, null, at)),
    );
    expect(sends.filter(Boolean)).toHaveLength(1);
    expect((await store().get("tnt_a", a.payoutId))?.sentAt).toEqual(at);
    const later = new Date(at.getTime() + 1);
    expect(await store().claimSend("tnt_a", a.payoutId, null, later)).toBe(false);
    expect(await store().claimSend("tnt_a", a.payoutId, at, later)).toBe(true);
    expect(await ledger(a.payoutId)).toEqual([
      "connectors.payout.keep",
      "connectors.payout.send",
      "connectors.payout.send",
    ]);
  });

  it("once the vendor knew it, nobody sends it again", async () => {
    const r = record();
    await store().keep(r);
    const at = new Date();
    await store().claimSend("tnt_a", r.payoutId, null, at);
    await store().markKnown("tnt_a", r.payoutId, at);
    await store().markKnown("tnt_a", r.payoutId, new Date(at.getTime() + 5));
    expect(await store().get("tnt_a", r.payoutId)).toMatchObject({ sentAt: at, knownAt: at });
    expect(await store().claimSend("tnt_a", r.payoutId, at, new Date(at.getTime() + 9))).toBe(
      false,
    );
    await expect(
      db.admin.query("update connectors.payout_record set sent_at = now() where payout_id = $1", [
        r.payoutId,
      ]),
    ).rejects.toThrow(/not sent again/);
    expect(await ledger(r.payoutId)).toEqual([
      "connectors.payout.keep",
      "connectors.payout.send",
      "connectors.payout.known",
    ]);
  });

  it("is refused inside another mutation, whose end could take the record back", async () => {
    const r = record();
    await expect(
      db.kernel.ambient(
        withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_maker", type: "user" } }),
        () => store().keep(r),
      ),
    ).rejects.toMatchObject({ meta: { reason: "inside_a_mutation" } });
    expect(await store().get("tnt_a", r.payoutId)).toBeUndefined();
  });

  it("belongs to its workspace, and nobody changes or deletes it", async () => {
    const r = record();
    await store().keep(r);
    expect(await store().get("tnt_b", r.payoutId)).toBeUndefined();
    const flags = await db.admin.query(
      "select relrowsecurity, relforcerowsecurity from pg_class where oid = 'connectors.payout_record'::regclass",
    );
    expect(flags.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    const does = await db.admin.query(
      "select does from tenancy.erasure_table where name = 'connectors.payout_record'",
    );
    expect(does.rows).toEqual([{ does: "stay" }]);
    const ctx = withTenant("tnt_a", ["ORG_ADMIN"]);
    const as = (sql: string) =>
      db.kernel.mutate(ctx, (tx) => tx.query(sql, [r.payoutId]), { action: "connectors.payout.x" });
    for (const sql of [
      "update connectors.payout_record set amount_minor = 1 where payout_id = $1",
      "delete from connectors.payout_record where payout_id = $1",
    ])
      await expect(as(sql)).rejects.toThrow(/permission denied/);
    // The owner of the table is held by the same rules.
    await store().claimSend("tnt_a", r.payoutId, null, new Date());
    for (const [sql, why] of [
      ["update connectors.payout_record set amount_minor = 1 where payout_id = $1", /stays/],
      ["update connectors.payout_record set sent_at = null where payout_id = $1", /sent later/],
    ] as const)
      await expect(db.admin.query(sql, [r.payoutId])).rejects.toThrow(why);
  });

  it("the adapter pays once after a restart", async () => {
    const make = () =>
      new CashfreePayouts({
        env: "test",
        environment: "sandbox",
        enabled: () => true,
        killed: () => false,
        clientId: () => stub.clientId,
        clientSecret: () => stub.clientSecret,
        account: { fundSourceId: stub.fundSourceId, tenantId: "tnt_a" },
        currentTenant: () => "tnt_a",
        // The engine has its own tests; here every request is an approved one.
        approvals: {
          get: async () => ({
            action: PAYOUT_ACTION,
            state: "approved",
            payloadDigest: "",
            delayUntil: null,
            covers: async () => true,
          }),
        },
        records: store(),
        baseUrl: stub.url,
        allowLoopbackHttp: true,
      });
    const { beneficiaryId } = await make().createBeneficiary({
      beneficiaryRef: "cus_1",
      name: "Asha Rao",
      ifsc: "HDFC0000001",
      account: "000123456789",
    });
    const spec = {
      beneficiaryId,
      amountMinor: 500_00,
      mode: "IMPS" as const,
      purposeRef: "loan_9",
      authorisation: {
        approvalRef: "apr_restart",
        initiatedBy: { principalId: "usr_maker", principalType: "user" as const },
      },
    };
    stub.answerNextTransfer({ status: 502 });
    await expect(make().payout(spec, "restart-0001")).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
    const p = await make().payout(spec, "restart-0001");
    expect(p.amountMinor).toBe(500_00);
    await expect(make().payout(spec, "restart-0002")).rejects.toMatchObject({
      code: "IPB-SEC-006",
    });
    expect(stub.transfers()).toHaveLength(1);
  });
});
