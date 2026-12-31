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
import {
  PgPayoutRecordStore,
  type PayoutRecord,
  type PayoutRecordStore,
} from "../payouts/records.js";
import type { PayoutLimits } from "../payouts/rules.js";

const MAX = Number.MAX_SAFE_INTEGER;
const ENOUGH: PayoutLimits = { perPayoutMinor: MAX, perDayMinor: MAX, perReceiverDayMinor: MAX };

let db: TestDatabase;
let stub: CashfreePayoutsStub;
beforeAll(async () => {
  db = await startPostgres();
  stub = await startCashfreePayoutsStub();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
  await store().addReceiver(receiver("cus_first", "bnf1"), 24, new Date());
});
afterAll(async () => {
  await stub?.close();
  await db?.end();
});

/** A new one each time, as after a restart. */
const store = (): PayoutRecordStore =>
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
  amountMinor: 1_00,
  mode: "NEFT",
  purposeRef: "loan_1",
  ...over,
});
const account = { tenantId: "tnt_a", adapter: "cashfree-payouts", accountRef: "FUNDS_1" };
const receiver = (beneficiaryRef: string, beneficiaryId: string, over = {}) => ({
  ...account,
  beneficiaryRef,
  beneficiaryId,
  checkRef: "check_1",
  ...over,
});
const ledger = async (id: string) =>
  (
    await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [id],
    )
  ).rows.map((r) => r.action);

/** As if so many hours had gone by: only the owner of the table can do this, past its rules. */
const past = async (table: string, column: string, where: string, is: string, hours: number) => {
  const t = `connectors.${table}`;
  await db.admin.query(`alter table ${t} disable trigger user`);
  try {
    await db.admin.query(
      `update ${t} set ${column} = ${column} - make_interval(hours => $2) where ${where} = $1`,
      [is, hours],
    );
  } finally {
    await db.admin.query(`alter table ${t} enable trigger user`);
  }
};

describe("connectors.payout_record", () => {
  it("keeps what was approved, once, and tells it back exactly", async () => {
    const r = record({ amountMinor: MAX });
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
      [1, 2, 3].map(() => store().claimSend("tnt_a", a.payoutId, null, at, ENOUGH)),
    );
    expect(sends.filter(Boolean)).toHaveLength(1);
    expect((await store().get("tnt_a", a.payoutId))?.sentAt).toEqual(at);
    const later = new Date(at.getTime() + 1);
    expect(await store().claimSend("tnt_a", a.payoutId, null, later, ENOUGH)).toBe(false);
    expect(await store().claimSend("tnt_a", a.payoutId, at, later, ENOUGH)).toBe(true);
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
    await store().claimSend("tnt_a", r.payoutId, null, at, ENOUGH);
    await store().markKnown("tnt_a", r.payoutId, at);
    await store().markKnown("tnt_a", r.payoutId, new Date(at.getTime() + 5));
    expect(await store().get("tnt_a", r.payoutId)).toMatchObject({ sentAt: at, knownAt: at });
    expect(
      await store().claimSend("tnt_a", r.payoutId, at, new Date(at.getTime() + 9), ENOUGH),
    ).toBe(false);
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
    await store().claimSend("tnt_a", r.payoutId, null, new Date(), ENOUGH);
    for (const [sql, why] of [
      ["update connectors.payout_record set amount_minor = 1 where payout_id = $1", /stays/],
      ["update connectors.payout_record set sent_at = null where payout_id = $1", /sent later/],
    ] as const)
      await expect(db.admin.query(sql, [r.payoutId])).rejects.toThrow(why);
  });

  it("two payouts at one moment never pass the day's limit together", async () => {
    await store().addReceiver(
      receiver("cus_day", "bnf_day", { accountRef: "FUNDS_DAY" }),
      24,
      new Date(),
    );
    const over = { accountRef: "FUNDS_DAY", beneficiaryId: "bnf_day", amountMinor: 60_00 };
    const all = [1, 2, 3, 4].map(() => record(over));
    for (const r of all) await store().keep(r);
    const limits = { perPayoutMinor: 60_00, perDayMinor: 130_00, perReceiverDayMinor: MAX };
    const at = new Date();
    const went = await Promise.allSettled(
      all.map((r) => store().claimSend("tnt_a", r.payoutId, null, at, limits)),
    );
    expect(went.filter((x) => x.status === "fulfilled" && x.value)).toHaveLength(2);
    for (const x of went)
      if (x.status === "rejected")
        expect(x.reason).toMatchObject({ meta: { reason: "over_day_limit", definite: true } });
    // The refused ones left no trace of a sending, and no ledger entry of one.
    const left = await Promise.all(all.map((r) => store().get("tnt_a", r.payoutId)));
    expect(left.filter((r) => r?.sentAt)).toHaveLength(2);
    const no = left.find((r) => !r?.sentAt)!;
    expect(await ledger(no.payoutId)).toEqual(["connectors.payout.keep"]);
    // No machine with another clock starts a new day.
    for (const far of [-3_600_000, 86_400_000])
      await expect(
        store().claimSend("tnt_a", no.payoutId, null, new Date(at.getTime() + far), limits),
      ).rejects.toMatchObject({ meta: { reason: "clock", definite: true } });
    // The next day in India has its own sum; the receiver has a limit of its own.
    await past("payout_record", "sent_at", "account_ref", "FUNDS_DAY", 24);
    const next = new Date();
    const small = { ...limits, perReceiverDayMinor: 59_99 };
    await expect(store().claimSend("tnt_a", no.payoutId, null, next, small)).rejects.toMatchObject({
      meta: { reason: "over_receiver_limit" },
    });
    expect(await store().claimSend("tnt_a", no.payoutId, null, next, limits)).toBe(true);
  });

  it("a changed account waits a day by the database's own clock, whoever writes it", async () => {
    const t0 = Date.now();
    const first = await store().addReceiver(receiver("cus_2", "bnf_a"), 24, new Date());
    expect(first.getTime()).toBeLessThan(t0 + 60_000);
    expect(await store().addReceiver(receiver("cus_2", "bnf_a"), 24, new Date())).toEqual(first);
    const second = await store().addReceiver(receiver("cus_2", "bnf_b"), 48, new Date());
    expect(second.getTime()).toBeGreaterThanOrEqual(t0 + 48 * 3_600_000);
    const r = record({ beneficiaryId: "bnf_b" });
    const old = record({ beneficiaryId: "bnf_a" });
    for (const x of [r, old]) await store().keep(x);
    const go = (x: PayoutRecord, at: Date) =>
      store().claimSend("tnt_a", x.payoutId, null, at, ENOUGH);
    await expect(go(r, new Date())).rejects.toMatchObject({ meta: { reason: "receiver_waits" } });
    await expect(go(old, new Date())).rejects.toMatchObject({ meta: { reason: "receiver" } });
    await expect(go(r, second)).rejects.toMatchObject({ meta: { reason: "clock" } });
    await past("payout_receiver", "payable_from", "beneficiary_id", "bnf_b", 49);
    expect(await go(r, new Date())).toBe(true);
    await expect(store().addReceiver(receiver("cus_2", "bnf_c"), 1, new Date())).rejects.toThrow(
      /waits 24 hours/,
    );
    const { rows } = await db.admin.query<{ id: string; ended: boolean }>(
      "select id, ended_at is not null as ended from connectors.payout_receiver where beneficiary_id in ('bnf_a', 'bnf_b') order by added_at",
    );
    expect(rows.map((x) => x.ended)).toEqual([true, false]);
    expect(await ledger(rows[1]!.id)).toEqual(["connectors.payout_receiver.add"]);
    for (const sql of [
      "update connectors.payout_receiver set payable_from = now() where id = $1",
      "update connectors.payout_receiver set ended_at = null where id = $1",
    ])
      await expect(db.admin.query(sql, [rows[0]!.id])).rejects.toThrow(/stays as it was/);
    // No reference, name or account number of the receiver is in the table.
    const all = await db.admin.query("select * from connectors.payout_receiver");
    expect(JSON.stringify(all.rows)).not.toContain("cus_2");
  });

  it("a changed account waits also when another of our accounts pays", async () => {
    const add = (accountRef: string, id: string, over: object = {}) =>
      store().addReceiver(receiver("cus_7", id, { accountRef, ...over }), 24, new Date());
    const day = Date.now() + 24 * 3_600_000;
    const first = await add("FUNDS_X", "bnf_x1");
    // The same one from a second account: no wait. Another one: a wait, and the first is over at both.
    expect((await add("FUNDS_Y", "bnf_x1")).getTime()).toBeLessThan(first.getTime() + 60_000);
    const c = await add("FUNDS_Z", "bnf_x2");
    expect(c.getTime()).toBeGreaterThanOrEqual(day);
    // The transaction's own clock is a moment later than the time the first one got.
    expect(await add("FUNDS_X", "bnf_x2")).toEqual(c);
    expect(
      (await add("FUNDS_X", "cont_1", { adapter: "other-payouts" })).getTime(),
    ).toBeGreaterThan(day - 1);
    const { rows } = await db.admin.query<{ active: boolean; id: string }>(
      `select beneficiary_id as id, bool_or(ended_at is null) as active from connectors.payout_receiver
        where beneficiary_id in ('bnf_x1', 'bnf_x2', 'cont_1') group by 1 order by 1`,
    );
    expect(rows).toEqual([
      { id: "bnf_x1", active: false },
      { id: "bnf_x2", active: true },
      { id: "cont_1", active: true },
    ]);
    // The database refuses it by itself, whichever account pays.
    await expect(
      db.admin.query(
        `insert into connectors.payout_receiver (tenant_id, id, adapter, account_ref, receiver_hash,
                                                 beneficiary_id, check_ref, payable_from)
         select tenant_id, 'prc_forged', adapter, 'FUNDS_W', receiver_hash, 'bnf_x3', 'c', now()
           from connectors.payout_receiver where beneficiary_id = 'bnf_x1' limit 1`,
      ),
    ).rejects.toThrow(/waits 24 hours/);
  });

  it("a stop holds from the moment it is written, and is released once", async () => {
    const mine = { ...account, accountRef: "FUNDS_STOP" };
    await store().addReceiver(
      receiver("cus_3", "bnf_s", { accountRef: "FUNDS_STOP" }),
      24,
      new Date(),
    );
    const r = record({ accountRef: "FUNDS_STOP", beneficiaryId: "bnf_s" });
    await store().keep(r);
    const both = await Promise.all([
      store().stop(mine, "usr_1", new Date()),
      store().stop(mine, "usr_2", new Date()),
    ]);
    expect(both[0]).toEqual(both[1]);
    const { stopId, by } = both[0];
    expect(await store().stopped(mine)).toEqual(both[0]);
    // Only this account, and only this workspace.
    expect(await store().stopped(account)).toBeUndefined();
    expect(await store().stopped({ ...mine, tenantId: "tnt_b" })).toBeUndefined();
    const go = () => store().claimSend("tnt_a", r.payoutId, null, new Date(), ENOUGH);
    await expect(go()).rejects.toMatchObject({ meta: { reason: "stopped" } });
    await expect(
      store().release({ ...mine, tenantId: "tnt_b" }, stopId, "apr_1", "usr_3"),
    ).rejects.toMatchObject({ meta: { reason: "no_such_stop" } });
    await store().release(mine, stopId, "apr_1", "usr_3");
    await expect(store().release(mine, stopId, "apr_1", "usr_3")).rejects.toMatchObject({
      meta: { reason: "no_such_stop" },
    });
    expect(await go()).toBe(true);
    expect(await ledger(stopId)).toEqual([
      "connectors.payout_stop.press",
      "connectors.payout_stop.release",
    ]);
    expect(["usr_1", "usr_2"]).toContain(by);
    await expect(
      db.admin.query(
        "update connectors.payout_stop set released_by = null, release_ref = null, released_at = null where id = $1",
        [stopId],
      ),
    ).rejects.toThrow(/released once/);
  });

  it("the two tables belong to their workspace and are never emptied", async () => {
    for (const t of ["payout_receiver", "payout_stop"]) {
      const { rows } = await db.admin.query(
        "select relrowsecurity and relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [`connectors.${t}`],
      );
      expect(rows).toEqual([{ forced: true }]);
      await expect(
        db.kernel.mutate(
          withTenant("tnt_a", ["ORG_ADMIN"]),
          (tx) => tx.query(`delete from connectors.${t}`),
          { action: "connectors.payout.x" },
        ),
      ).rejects.toThrow(/permission denied/);
      const does = await db.admin.query("select does from tenancy.erasure_table where name = $1", [
        `connectors.${t}`,
      ]);
      expect(does.rows).toEqual([{ does: "stay" }]);
    }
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
        accountCheck: {
          bankAccountVerify: async () => ({
            status: "valid",
            nameAtBank: "ASHA RAO",
            vendorRef: "check_2",
            adapter: "bank",
            checkedAt: new Date().toISOString(),
            modelVersion: "1",
          }),
        },
        limits: () => ENOUGH,
        ceilings: ENOUGH,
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
