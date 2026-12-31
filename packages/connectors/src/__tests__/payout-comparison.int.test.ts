// The daily comparison on PostgreSQL with every migration (R1-D-784; connectors/0034): each difference
// is kept once, told, and waits for a person, and no day is left out. Invented data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { Payout, PayoutState } from "@infrabyx/contracts/ports";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import {
  PayoutComparison,
  type OpenPayoutDifference,
  type PayoutStatementLine,
} from "../payouts/comparison.js";

const DAY = 86_400_000;
const day = (ago: number): string =>
  new Date(Date.now() + 330 * 60_000 - ago * DAY).toISOString().slice(0, 10);
const DAYS = { from: day(10), to: day(1) };

let db: TestDatabase;
let account = "FUNDS_0";
let told: OpenPayoutDifference[];
let says: (id: string) => PayoutState | Error;
let reference: (id: string) => string | null;
let asked: string[];
/** So many days ago is "today" for the comparison. */
let back: number;
let person: { id: string; type: "user" | "service" };
let tellFails: boolean;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
});
afterAll(async () => db?.end());
let n = 0;
beforeEach(() => {
  account = `FUNDS_${++n}`;
  told = [];
  says = () => "settled";
  person = { id: "svc_daily", type: "service" };
  tellFails = false;
  asked = [];
  reference = (id) => (says(id) === "settled" ? `UTR0000${id}` : null);
  back = 0;
});

const make = (tenant = "tnt_a") =>
  new PayoutComparison({
    kernel: db.kernel,
    audit: db.audit,
    account: { tenantId: tenant, adapter: "cashfree-payouts", accountRef: account },
    payouts: {
      getStatus: async (payoutId) => {
        asked.push(payoutId);
        const s = says(payoutId);
        if (s instanceof Error) throw s;
        return { payoutId, state: s, utr: reference(payoutId) } as Payout;
      },
    },
    context: () => withTenant(tenant, ["ORG_ADMIN"], { principal: person }),
    now: () => Date.now() - back * DAY,
    tell: (d) => {
      told.push(d);
      if (tellFails) throw new Error("the mail did not go");
    },
  });
/** A payout that was noted and sent so many days ago. The rules of its table take the time of now. */
const sent = async (id: string, ago: number, minor = 500_00) => {
  await db.admin.query(`begin;
    alter table connectors.payout_record disable trigger payout_record_rules;
    insert into connectors.payout_record (tenant_id, payout_id, adapter, account_ref, approval_ref,
       beneficiary_id, amount_minor, mode, purpose_ref, created_at, sent_at)
     values ('tnt_a', '${id}', 'cashfree-payouts', '${account}', 'apr_${id}', 'bnf', ${minor}, 'NEFT', 'loan',
       now() - make_interval(days => ${ago}), now() - make_interval(days => ${ago}));
    alter table connectors.payout_record enable trigger payout_record_rules;
    commit;`);
};
/** The ten days before "today", so many days ago. */
const daily = (ago: number) => ({ from: day(ago + 10), to: day(ago + 1) });
let l = 0;
const debit = (id: string, ago: number, minor = 500_00) => ({
  lineRef: `l${++l}`,
  bookedOn: day(ago),
  direction: "debit" as const,
  amountMinor: minor,
  utr: `UTR0000${id}`,
  text: "NEFT TO ASHA RAO",
});
const lost = new PortError("IPB-PORT-002", "PAYOUTS", {
  detail: "x",
  meta: { reason: "status_unknown" },
});

describe("connectors.payout_comparison and payout_difference", () => {
  it("tells each difference once, and keeps it until a person closes it", async () => {
    await sent("ok1", 8);
    await sent("gone", 8, 700_00);
    const stray = debit("nobody", 4, 9_00);
    const lines = [debit("ok1", 8), stray];
    const r = await make().run({ ...DAYS, lines });
    expect(r).toMatchObject({ ...DAYS, lines: 2, payouts: 2, unanswered: 0 });
    expect(r.found.map((d) => [d.kind, d.payoutId, d.lineRef]).sort()).toEqual([
      ["paid_but_missing", "gone", null],
      ["unknown_debit", null, stray.lineRef],
    ]);
    expect(told).toEqual(r.found);
    expect((await make().run({ ...DAYS, lines })).found).toEqual([]);
    expect(told).toHaveLength(2);
    expect(await make().open()).toEqual(expect.arrayContaining(r.found));
    expect(await make().lastDay()).toBe(DAYS.to);

    const { id } = r.found.find((d) => d.kind === "unknown_debit")!;
    await expect(make().close(id, "explained")).rejects.toMatchObject({ code: "IPB-SEC-004" });
    person = { id: "usr_1", type: "user" };
    await expect(make().close(id, "because" as "explained")).rejects.toMatchObject({
      meta: { reason: "closing" },
    });
    await make().close(id, "explained");
    await expect(make().close(id, "explained")).rejects.toMatchObject({
      meta: { reason: "no_such_difference" },
    });
    expect((await make().open()).map((d) => d.kind)).toEqual(["paid_but_missing"]);
    // Closed is closed: the next day does not find it again.
    expect((await make().run({ ...DAYS, lines })).found).toEqual([]);
    const ledger = await db.admin.query<{ action: string; actor: string }>(
      "select action from audit.ledger where resource_id = $1",
      [id],
    );
    expect(ledger.rows).toContainEqual({ action: "connectors.payout_difference.close" });
    // Nothing of the statement's text is kept anywhere.
    const all = await db.admin.query(
      "select (select json_agg(d) from connectors.payout_difference d)::text || (select json_agg(c) from connectors.payout_comparison c)::text || (select json_agg(a) from audit.ledger a where action like 'connectors.payout_%')::text as t",
    );
    expect(JSON.stringify(all.rows)).not.toContain("ASHA");
  });

  it("a silent vendor hides nothing, and its last answer counts", async () => {
    await sent("quiet", 8);
    await sent("known", 8);
    const lines = [debit("quiet", 8), debit("known", 8)];
    says = (id) => (id === "known" ? "settled" : lost);
    // The bank's reference is not known: after five days nothing is held back.
    const r = await make().run({ ...DAYS, lines });
    expect(r).toMatchObject({ unanswered: 1, held: 0 });
    expect(r.found.map((d) => d.kind).sort()).toEqual(["no_answer", "unknown_debit"]);
    expect(await make().lastDay()).toBe(DAYS.to);
    says = () => lost;
    expect(await make().run({ ...DAYS, lines })).toMatchObject({ unanswered: 2, found: [] });
    // What is no answer of a port is an error of ours, and so is a refusal of our own.
    says = () => new TypeError("ours");
    await expect(make().run({ ...DAYS, lines })).rejects.toThrow(TypeError);
    says = () => new IpbError("IPB-SEC-006", { detail: "another workspace" });
    await expect(make().run({ ...DAYS, lines })).rejects.toMatchObject({ code: "IPB-SEC-006" });
  });

  it("holds a debit until the reference is known, and tells it when it never is", async () => {
    await sent("h1", 8);
    await sent("h2", 8, 300_00);
    says = () => "processing";
    const lines = [debit("h1", 7), debit("h2", 7, 300_00)];
    const run = (ago: number) => {
      back = ago;
      return make().run({ from: day(ago + 14), to: day(ago + 1), lines });
    };
    expect(await run(5)).toMatchObject({ held: 2, found: [] });
    says = (id) => (id === "h1" ? "settled" : "processing");
    expect(await run(4)).toMatchObject({ held: 1, found: [] });
    expect((await run(0)).found.map((d) => [d.kind, d.payoutId]).sort()).toEqual([
      ["open_too_long", "h2"],
      ["unknown_debit", null],
    ]);
  });

  it("day by day: what happens long after the payment is still told", async () => {
    await sent("twice", 70);
    await sent("comes_back", 70);
    await sent("fine", 70);
    const late = debit("twice", 5);
    const lines = [
      debit("twice", 69),
      debit("comes_back", 69),
      debit("fine", 69),
      late,
      // The bank began its numbers again.
      { ...debit("nobody", 60, 1_00), lineRef: "17" },
      { ...debit("nobody", 20, 2_00), lineRef: "17" },
    ];
    const all: string[] = [];
    for (let ago = 68; ago >= 0; ago--) {
      back = ago;
      says = (id) => (id === "comes_back" && ago < 45 ? "reversed" : "settled");
      const d = daily(ago);
      const of = lines.filter((x) => x.bookedOn >= d.from && x.bookedOn <= d.to);
      // The first statement begins with the first payout.
      const from = ago === 68 ? day(80) : d.from;
      for (const f of (await make().run({ ...d, from, lines: of })).found)
        all.push(`${ago} ${f.kind} ${f.payoutId ?? f.lineRef}`);
    }
    // Nobody asks for a payment for ever.
    expect(asked.filter((id) => id === "fine").length).toBeLessThan(45);
    expect(all).toEqual([
      "59 unknown_debit 17",
      "38 return_missing comes_back",
      "19 unknown_debit 17",
      "4 paid_twice twice",
    ]);
  });

  it("knows only its own account", async () => {
    await sent("mine", 8);
    account = `FUNDS_${++n}`;
    await sent("theirs", 8);
    const r = await make().run({ ...DAYS, lines: [] });
    expect(r).toMatchObject({ payouts: 1 });
    expect(r.found.map((d) => d.payoutId)).toEqual(["theirs"]);
    expect(await make("tnt_b").open()).toEqual([]);
    expect((await make("tnt_b").run({ ...DAYS, lines: [] })).payouts).toBe(0);
  });

  it("the first statement begins with the first payout", async () => {
    await sent("early", 15);
    await expect(make().run({ ...DAYS, lines: [] })).rejects.toMatchObject({
      message: expect.stringContaining(day(15)),
      meta: { reason: "statement_gap" },
    });
    const r = await make().run({ ...DAYS, from: day(15), lines: [] });
    expect(r.found.map((d) => d.kind)).toEqual(["paid_but_missing"]);
  });

  /** Every day from the first to today, with a person who closes each difference at once. */
  const everyDay = async (first: number, lines: readonly PayoutStatementLine[]) => {
    const all: string[] = [];
    for (let ago = first; ago >= 0; ago--) {
      back = ago;
      const d = { ...daily(ago), ...(ago === first ? { from: day(first + 30) } : {}) };
      const of = lines.filter((x) => x.bookedOn >= d.from && x.bookedOn <= d.to);
      const { found } = await make().run({ ...d, lines: of });
      person = { id: "usr_1", type: "user" };
      for (const f of found) {
        all.push(`${ago} ${f.kind}`);
        await make().close(f.id, "explained");
      }
      person = { id: "svc_daily", type: "service" };
    }
    return all;
  };

  it("a second debit is told although the first one named nothing", async () => {
    await sent("s1", 50);
    const first = { ...debit("nobody", 49, 500_00), utr: null };
    expect(await everyDay(48, [first, debit("s1", 10)])).toEqual([
      "48 unknown_debit",
      "44 paid_but_missing",
      "9 late_debit",
    ]);
  });

  it("a payout that is on its way is asked for until it is over, whatever a person closed", async () => {
    await sent("p1", 60);
    reference = (id) => `UTR0000${id}`;
    says = () => (back < 20 ? "failed" : "processing");
    expect(await everyDay(58, [debit("p1", 59)])).toEqual([
      "54 open_too_long",
      "19 failed_but_paid",
    ]);
  });

  it("stops asking for one that the vendor does not show when a person has closed it", async () => {
    await sent("hidden", 60);
    says = () =>
      new PortError("IPB-PORT-002", "PAYOUTS", { meta: { reason: "pending_unresolved" } });
    expect(await everyDay(58, [])).toEqual(["54 never_left"]);
    // Thirty days after it was sent, and ten after the state was new.
    expect(asked.length).toBeLessThan(35);
  });

  it("a reference that is none does not stop the comparison", async () => {
    await sent("odd", 8);
    await sent("long", 8);
    says = () => "processing";
    reference = (id) => (id === "odd" ? "-" : "9".repeat(101));
    const r = await make().run({ ...DAYS, lines: [] });
    expect(r.found.map((d) => d.kind)).toEqual(["open_too_long", "open_too_long"]);
  });

  it("refuses a statement with a hole, or one that is not whole", async () => {
    const no = (over: object, reason: string) =>
      expect(make().run({ ...DAYS, lines: [], ...over })).rejects.toMatchObject({
        meta: { reason, definite: true },
      });
    const one = debit("x", 3);
    await no({ from: day(9) }, "statement");
    await no({ from: day(100) }, "statement");
    await no({ to: day(0) }, "statement");
    await no({ from: "2026-1-1" }, "statement");
    await no({ from: "2026-02-30" }, "statement");
    await no({ lines: [one, one] }, "statement");
    await no({ lines: [{ ...one, bookedOn: day(11) }] }, "statement");
    await no({ lines: [{ ...one, amountMinor: 0 }] }, "statement");
    await no({ lines: [{ ...one, amountMinor: 1.5 }] }, "statement");
    await no({ lines: [{ ...one, direction: "in" }] }, "statement");
    await make().run({ from: day(29), to: day(20), lines: [] });
    await no({ from: day(24) }, "statement_gap");
    await make().run({ ...DAYS, from: day(25), lines: [] });
    expect(await make().lastDay()).toBe(DAYS.to);
  });

  it("a message that does not go is sent by the next run", async () => {
    await sent("m1", 8);
    await sent("m2", 8);
    tellFails = true;
    await expect(make().run({ ...DAYS, lines: [] })).rejects.toThrow(/mail/);
    expect(told).toHaveLength(2);
    expect(await make().open()).toHaveLength(2);
    tellFails = false;
    expect((await make().run({ ...DAYS, lines: [] })).found).toEqual([]);
    expect(told).toHaveLength(4);
    await make().run({ ...DAYS, lines: [] });
    expect(told).toHaveLength(4);
  });

  it("three runs at one moment keep each difference once", async () => {
    await sent("t1", 8);
    const lines = [debit("t1", 7), debit("t1", 7)];
    const r = await Promise.all([1, 2, 3].map(() => make().run({ ...DAYS, lines })));
    expect(r.flatMap((x) => x.found)).toHaveLength(1);
    expect(await make().open()).toHaveLength(1);
  });

  it("the four tables belong to their workspace, and nobody changes or empties them", async () => {
    await sent("z1", 8);
    const { found } = await make().run({ ...DAYS, lines: [debit("z1", 7), debit("z1", 7)] });
    const id = found[0]!.id;
    for (const t of ["payout_comparison", "payout_standing", "payout_line", "payout_difference"]) {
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
    for (const sql of [
      "update connectors.payout_difference set kind = 'seen_before' where id = $1",
      "update connectors.payout_difference set closed_at = null, closed_by = null, closed_as = null where id = $1",
      "update connectors.payout_difference set told_at = null where id = $1",
      "update connectors.payout_difference set told_at = now(), kind = 'seen_before' where id = $1",
    ])
      await expect(db.admin.query(sql, [id])).rejects.toThrow(/closed once/);
    // Nobody writes a day of the future to make a hole.
    await expect(
      db.admin.query(
        `insert into connectors.payout_comparison (tenant_id, id, adapter, account_ref, from_day, to_day,
           lines, payouts, unanswered, held, differences)
         values ('tnt_a', 'x', 'cashfree-payouts', $1, '2026-01-01', '2099-01-01', 0, 0, 0, 0, 0)`,
        [account],
      ),
    ).rejects.toThrow(/over/);
  });
});
