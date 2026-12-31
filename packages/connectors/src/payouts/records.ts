// The record of a payout, written before anything leaves (R1-D-782). It ties the vendor's transfer to
// what two people approved, so that every later answer of the vendor is compared with it, and one
// approval never pays twice. No account number is in it: the receiver is named by its id only.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { PayoutMode } from "@infrabyx/contracts/ports";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { joinsAmbient } from "@infrabyx/tenancy";
import {
  assertMaySend,
  PAYOUT_RECEIVER_WAIT_HOURS,
  payoutDayStart,
  type PayoutAccount,
  type PayoutLimits,
  type PayoutStopState,
} from "./rules.js";

export interface PayoutRecord {
  /** Our number of the transfer, derived from the idempotency key. */
  payoutId: string;
  tenantId: string;
  adapter: string;
  accountRef: string;
  approvalRef: string;
  beneficiaryId: string;
  amountMinor: number;
  mode: PayoutMode;
  purposeRef: string;
}

export interface KeptPayoutRecord extends PayoutRecord {
  /** When it was last sent to the vendor; null while it never was. */
  sentAt: Date | null;
  /**
   * When the vendor first showed that it knows this number. From then on "not known" is never believed
   * and nothing is sent again: a vendor may forget old transfers, or the wrong account may be asked.
   */
  knownAt: Date | null;
}

/** Somebody who may be paid from an account: the name at the bank was compared before. */
export interface PayoutReceiver extends PayoutAccount {
  /** The product's own reference; it is kept as a hash. */
  beneficiaryRef: string;
  beneficiaryId: string;
  checkRef: string;
}

export interface PayoutRecordStore {
  /**
   * Keep the record, or give the one that is there. Atomic. Refuses another request under the same
   * number (`IPB-PORT-004`) and an approval that already belongs to another payout (`IPB-SEC-006`).
   */
  keep(r: PayoutRecord): Promise<KeptPayoutRecord>;
  get(tenantId: string, payoutId: string): Promise<KeptPayoutRecord | undefined>;
  /**
   * Take the right to send it now: true for one caller only, and only when the vendor never knew it
   * and it was never sent or last sent at `lastSent`. Written before the request leaves. Throws when
   * the rules of `rules.ts` refuse it (`assertMaySend`), checked in the same transaction.
   */
  claimSend(
    tenantId: string,
    payoutId: string,
    lastSent: Date | null,
    at: Date,
    limits: PayoutLimits,
  ): Promise<boolean>;
  /** The vendor knows the number. The first time counts. */
  markKnown(tenantId: string, payoutId: string, at: Date): Promise<void>;
  /**
   * This account of a receiver was checked; only `createBeneficiary` calls it. The first one of a person
   * may be paid at once. Another one waits `waitHours`, whichever account pays, and ends the ones before
   * it at this vendor. The same one again changes nothing. Gives the time it may be paid.
   */
  addReceiver(r: PayoutReceiver, waitHours: number, at: Date): Promise<Date>;
  /** Stop the account; the stop that is there already stays. */
  stop(a: PayoutAccount, by: string, at: Date): Promise<PayoutStopState>;
  stopped(a: PayoutAccount): Promise<PayoutStopState | undefined>;
  /** Only `PayoutStop.release` calls it, after two people approved. */
  release(a: PayoutAccount, stopId: string, approvalRef: string, by: string): Promise<void>;
}

const receiverHash = (r: PayoutReceiver): string =>
  sha256Hex(`ipb/payout-receiver/${r.tenantId}\n${r.beneficiaryRef}`);
const noStop = (adapter: string): PortError =>
  new PortError("IPB-PORT-001", "PAYOUTS", {
    adapter,
    detail: "this stop is not there, or is released already",
    meta: { reason: "no_such_stop", definite: true },
  });
const sameAccount = (a: PayoutAccount, b: PayoutAccount): boolean =>
  a.tenantId === b.tenantId && a.adapter === b.adapter && a.accountRef === b.accountRef;

const FIELDS = [
  "adapter",
  "accountRef",
  "approvalRef",
  "beneficiaryId",
  "amountMinor",
  "mode",
  "purposeRef",
] as const;

/** The two refusals of `keep`, the same for every store. */
export function assertSamePayout(kept: PayoutRecord, asked: PayoutRecord): void {
  if (FIELDS.some((f) => kept[f] !== asked[f]))
    throw new PortError("IPB-PORT-004", "PAYOUTS", {
      adapter: asked.adapter,
      detail: "idempotency key reused with another payout",
      meta: { reason: "idempotency_conflict" },
    });
}
export const approvalSpent = (r: PayoutRecord): IpbError =>
  new IpbError("IPB-SEC-006", {
    detail: "this approval already belongs to another payout",
    meta: { action: "payments.payout", adapter: r.adapter, reason: "approval_spent" },
  });

/** For tests and a single process; production keeps them in the database. */
export class MemoryPayoutRecordStore implements PayoutRecordStore {
  private readonly rows = new Map<string, KeptPayoutRecord>();
  private readonly receivers: (PayoutReceiver & { payableFrom: Date; ended: boolean })[] = [];
  private readonly stops: (PayoutAccount & PayoutStopState & { released: boolean })[] = [];
  private readonly at = (tenantId: string, payoutId: string) => `${tenantId}\n${payoutId}`;

  async keep(r: PayoutRecord): Promise<KeptPayoutRecord> {
    const kept = this.rows.get(this.at(r.tenantId, r.payoutId));
    if (kept) {
      assertSamePayout(kept, r);
      return { ...kept };
    }
    for (const x of this.rows.values())
      if (x.tenantId === r.tenantId && x.approvalRef === r.approvalRef) throw approvalSpent(r);
    const row = { ...r, sentAt: null, knownAt: null };
    this.rows.set(this.at(r.tenantId, r.payoutId), row);
    return { ...row };
  }

  async get(tenantId: string, payoutId: string): Promise<KeptPayoutRecord | undefined> {
    const r = this.rows.get(this.at(tenantId, payoutId));
    return r && { ...r };
  }

  async claimSend(
    tenantId: string,
    payoutId: string,
    lastSent: Date | null,
    at: Date,
    limits: PayoutLimits,
  ): Promise<boolean> {
    const r = this.rows.get(this.at(tenantId, payoutId));
    if (!r || r.knownAt || r.sentAt?.getTime() !== lastSent?.getTime()) return false;
    // Nothing is awaited between the checks and the write, so that one caller only gets through.
    const vendor = this.receivers.filter(
      (x) => x.tenantId === r.tenantId && x.adapter === r.adapter,
    );
    const same = vendor.filter((x) => x.beneficiaryId === r.beneficiaryId);
    const active = same.filter((x) => !x.ended && sameAccount(x, r));
    const theirs = new Set(
      vendor
        .filter((x) => same.some((y) => y.beneficiaryRef === x.beneficiaryRef))
        .map((x) => x.beneficiaryId),
    );
    const today = [...this.rows.values()].filter(
      (x) => x !== r && sameAccount(x, r) && x.sentAt && x.sentAt >= payoutDayStart(at),
    );
    const sum = (l: KeptPayoutRecord[]) => l.reduce((n, x) => n + BigInt(x.amountMinor), 0n);
    assertMaySend(
      r,
      {
        stopped: this.openStop(r) !== undefined,
        receivers: active.map((x) => x.payableFrom),
        sentToday: sum(today),
        sentTodayToReceiver: sum(today.filter((x) => theirs.has(x.beneficiaryId))),
      },
      limits,
      at,
    );
    r.sentAt = at;
    return true;
  }

  async markKnown(tenantId: string, payoutId: string, at: Date): Promise<void> {
    const r = this.rows.get(this.at(tenantId, payoutId));
    if (r) r.knownAt ??= at;
  }

  async addReceiver(r: PayoutReceiver, waitHours: number, at: Date): Promise<Date> {
    const all = this.receivers.filter(
      (x) => x.tenantId === r.tenantId && x.beneficiaryRef === r.beneficiaryRef,
    );
    const active = all.filter((x) => !x.ended && x.adapter === r.adapter);
    const same = active.filter((x) => x.beneficiaryId === r.beneficiaryId);
    const here = same.find((x) => sameAccount(x, r));
    if (here) return here.payableFrom;
    if (!same.length) for (const x of active) x.ended = true;
    const wait = Math.max(waitHours, PAYOUT_RECEIVER_WAIT_HOURS) * 3_600_000;
    const from = same.length
      ? same[0]!.payableFrom.getTime()
      : all.length
        ? at.getTime() + wait
        : 0;
    const payableFrom = new Date(Math.max(at.getTime(), from));
    this.receivers.push({ ...r, payableFrom, ended: false });
    return payableFrom;
  }

  private openStop(a: PayoutAccount): PayoutStopState | undefined {
    const s = this.stops.find((x) => !x.released && sameAccount(x, a));
    return s && { stopId: s.stopId, by: s.by, at: s.at };
  }

  async stopped(a: PayoutAccount): Promise<PayoutStopState | undefined> {
    return this.openStop(a);
  }

  async stop(a: PayoutAccount, by: string, at: Date): Promise<PayoutStopState> {
    const there = this.openStop(a);
    if (there) return there;
    const s = { stopId: newId("pst"), by, at };
    this.stops.push({ ...a, ...s, released: false });
    return s;
  }

  async release(a: PayoutAccount, stopId: string): Promise<void> {
    const s = this.stops.find((x) => !x.released && x.stopId === stopId && sameAccount(x, a));
    if (!s) throw noStop(a.adapter);
    s.released = true;
  }
}

export interface PgPayoutRecordStoreOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The kernel context to write a tenant's records in: the one who asks for the payout. */
  context: (tenantId: string) => KernelContext;
}

interface Row {
  payout_id: string;
  tenant_id: string;
  adapter: string;
  account_ref: string;
  approval_ref: string;
  beneficiary_id: string;
  amount_minor: string;
  mode: PayoutMode;
  purpose_ref: string;
  sent_at: Date | null;
  known_at: Date | null;
}

const TABLE = "connectors.payout_record";
const RECEIVERS = "connectors.payout_receiver";
const STOPS = "connectors.payout_stop";
const ACCOUNT = "tenant_id = $1 and adapter = $2 and account_ref = $3";
const of = (a: PayoutAccount) => [a.tenantId, a.adapter, a.accountRef];
const lockOn = async (tx: Tx, what: string): Promise<void> => {
  const { rows } = await tx.query<{ level: string }>(
    "select pg_advisory_xact_lock(hashtextextended($1, 0)), current_setting('transaction_isolation') as level",
    [`connectors.${what}`],
  );
  // At a higher level the transaction would not see what the one before it wrote.
  if (rows[0]?.level !== "read committed")
    throw new PortError("IPB-PORT-005", "PAYOUTS", {
      detail: "the limits of payouts need transactions at read committed",
    });
};
/**
 * One at a time for each account that pays: two payouts at one moment cannot both fit under a limit,
 * and once a stop is written nobody gets the right to send.
 */
const lock = (tx: Tx, a: PayoutAccount) => lockOn(tx, `payout\n${of(a).join("\n")}`);
/** How far the machine's clock may be from the database's. */
const CLOCK_MS = 120_000;
/** Somebody else was first: the transaction is undone, so it leaves no ledger entry. */
class Taken extends Error {}

/** On `connectors.payout_record` (migration 0032), each write with its ledger entry. */
export class PgPayoutRecordStore implements PayoutRecordStore {
  constructor(private readonly o: PgPayoutRecordStoreOptions) {}

  private ctx(tenantId: string): KernelContext {
    const ctx = this.o.context(tenantId);
    if (ctx.tenantId !== tenantId)
      throw new PortError("IPB-PORT-001", "PAYOUTS", {
        detail: "the payout store's context names another tenant",
        meta: { reason: "tenant_mismatch" },
      });
    return ctx;
  }

  /**
   * What is noted must stay when the request fails after it: a transaction around it would take the
   * record back while the money is on its way.
   */
  private alone(ctx: KernelContext): KernelContext {
    if (joinsAmbient(this.o.kernel, ctx))
      throw new PortError("IPB-PORT-001", "PAYOUTS", {
        detail: "a payout runs outside of any other mutation (`kernel.ambient`)",
        meta: { reason: "inside_a_mutation", definite: true },
      });
    return ctx;
  }

  async keep(r: PayoutRecord): Promise<KeptPayoutRecord> {
    const ctx = this.alone(this.ctx(r.tenantId));
    const same = async (): Promise<KeptPayoutRecord | undefined> => {
      const kept = await this.get(r.tenantId, r.payoutId);
      if (kept) assertSamePayout(kept, r);
      return kept;
    };
    const before = await same();
    if (before) return before;
    try {
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const ins = await tx.query(
            `insert into ${TABLE} (tenant_id, payout_id, adapter, account_ref, approval_ref,
                                   beneficiary_id, amount_minor, mode, purpose_ref)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict do nothing`,
            [
              r.tenantId,
              r.payoutId,
              r.adapter,
              r.accountRef,
              r.approvalRef,
              r.beneficiaryId,
              r.amountMinor,
              r.mode,
              r.purposeRef,
            ],
          );
          if (!ins.rowCount) throw new Taken();
          await this.o.audit.record(tx, {
            action: "connectors.payout.keep",
            resourceType: TABLE,
            resourceId: r.payoutId,
            after: {
              adapter: r.adapter,
              approval_ref: r.approvalRef,
              beneficiary_id: r.beneficiaryId,
              amount_minor: r.amountMinor,
              mode: r.mode,
              purpose_ref: r.purposeRef,
            },
          });
        },
        { action: "connectors.payout.keep" },
      );
    } catch (e) {
      if (!(e instanceof Taken)) throw e;
      const kept = await same();
      if (!kept) throw approvalSpent(r);
      return kept;
    }
    return { ...r, sentAt: null, knownAt: null };
  }

  async get(tenantId: string, payoutId: string): Promise<KeptPayoutRecord | undefined> {
    const { rows } = await this.o.kernel.read(this.ctx(tenantId), (tx) =>
      tx.query<Row>(
        `select payout_id, tenant_id, adapter, account_ref, approval_ref, beneficiary_id,
                amount_minor::text, mode, purpose_ref, sent_at, known_at
           from ${TABLE} where tenant_id = $1 and payout_id = $2`,
        [tenantId, payoutId],
      ),
    );
    const x = rows[0];
    return (
      x && {
        payoutId: x.payout_id,
        tenantId: x.tenant_id,
        adapter: x.adapter,
        accountRef: x.account_ref,
        approvalRef: x.approval_ref,
        beneficiaryId: x.beneficiary_id,
        amountMinor: Number(x.amount_minor),
        mode: x.mode,
        purposeRef: x.purpose_ref,
        sentAt: x.sent_at,
        knownAt: x.known_at,
      }
    );
  }

  async claimSend(
    tenantId: string,
    payoutId: string,
    lastSent: Date | null,
    at: Date,
    limits: PayoutLimits,
  ): Promise<boolean> {
    try {
      const ctx = this.alone(this.ctx(tenantId));
      const r = await this.get(tenantId, payoutId);
      if (!r) return false;
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await lock(tx, r);
          const up = await tx.query(
            `update ${TABLE} set sent_at = $3
              where tenant_id = $1 and payout_id = $2 and known_at is null
                and sent_at is not distinct from $4::timestamptz`,
            [tenantId, payoutId, at, lastSent],
          );
          if (!up.rowCount) throw new Taken();
          await this.assertRules(tx, r, limits, await this.clock(tx, r, at));
          await this.o.audit.record(tx, {
            action: "connectors.payout.send",
            resourceType: TABLE,
            resourceId: payoutId,
            before: { sent_at: lastSent?.toISOString() ?? null },
            after: { sent_at: at.toISOString() },
          });
        },
        { action: "connectors.payout.send" },
      );
      return true;
    } catch (e) {
      if (e instanceof Taken) return false;
      throw e;
    }
  }

  /** The database's time counts: a machine with a wrong clock ends no wait and starts no new day. */
  private async clock(tx: Tx, r: PayoutRecord, at: Date): Promise<Date> {
    const now = (await tx.query<{ now: Date }>("select clock_timestamp() as now")).rows[0]!.now;
    if (Math.abs(now.getTime() - at.getTime()) > CLOCK_MS)
      throw new PortError("IPB-PORT-001", "PAYOUTS", {
        adapter: r.adapter,
        detail: "the clock of this machine is wrong",
        meta: { reason: "clock", definite: true },
      });
    return now;
  }

  private async assertRules(
    tx: Tx,
    r: PayoutRecord,
    limits: PayoutLimits,
    at: Date,
  ): Promise<void> {
    const { rows } = await tx.query<{
      stopped: boolean;
      receivers: Date[];
      today: string;
      theirs: string;
    }>(
      `with same as (
         select account_ref, receiver_hash, payable_from, ended_at from ${RECEIVERS}
          where tenant_id = $1 and adapter = $2 and beneficiary_id = $4),
       theirs as (
         select beneficiary_id from ${RECEIVERS}
          where tenant_id = $1 and adapter = $2
            and receiver_hash in (select receiver_hash from same)),
       today as (
         select amount_minor, beneficiary_id in (select beneficiary_id from theirs) as theirs
           from ${TABLE} where ${ACCOUNT} and payout_id <> $5 and sent_at >= $6)
       select exists (select 1 from ${STOPS} where ${ACCOUNT} and released_at is null) as stopped,
              array(select payable_from from same
                     where account_ref = $3 and ended_at is null) as receivers,
              (select coalesce(sum(amount_minor), 0)::text from today) as today,
              (select coalesce(sum(amount_minor) filter (where theirs), 0)::text from today) as theirs`,
      [...of(r), r.beneficiaryId, r.payoutId, payoutDayStart(at)],
    );
    const s = rows[0]!;
    assertMaySend(
      r,
      {
        stopped: s.stopped,
        receivers: s.receivers,
        sentToday: BigInt(s.today),
        sentTodayToReceiver: BigInt(s.theirs),
      },
      limits,
      at,
    );
  }

  async markKnown(tenantId: string, payoutId: string, at: Date): Promise<void> {
    try {
      await this.o.kernel.mutate(
        this.ctx(tenantId),
        async (tx) => {
          const up = await tx.query(
            `update ${TABLE} set known_at = $3
              where tenant_id = $1 and payout_id = $2 and known_at is null`,
            [tenantId, payoutId, at],
          );
          if (!up.rowCount) throw new Taken();
          await this.o.audit.record(tx, {
            action: "connectors.payout.known",
            resourceType: TABLE,
            resourceId: payoutId,
            after: { known_at: at.toISOString() },
          });
        },
        { action: "connectors.payout.known" },
      );
    } catch (e) {
      if (!(e instanceof Taken)) throw e;
    }
  }

  async addReceiver(r: PayoutReceiver, waitHours: number): Promise<Date> {
    const hash = receiverHash(r);
    return this.o.kernel.mutate(
      this.alone(this.ctx(r.tenantId)),
      async (tx) => {
        await lockOn(tx, `payout_receiver\n${r.tenantId}\n${hash}`);
        await lock(tx, r);
        const all = (
          await tx.query<{
            id: string;
            adapter: string;
            account_ref: string;
            beneficiary_id: string;
            payable_from: Date;
            active: boolean;
          }>(
            `select id, adapter, account_ref, beneficiary_id, payable_from, ended_at is null as active
               from ${RECEIVERS} where tenant_id = $1 and receiver_hash = $2 order by added_at, id`,
            [r.tenantId, hash],
          )
        ).rows;
        const active = all.filter((x) => x.active && x.adapter === r.adapter);
        const same = active.filter((x) => x.beneficiary_id === r.beneficiaryId);
        const before = same.find((x) => x.account_ref === r.accountRef);
        if (before) {
          await this.o.audit.record(tx, {
            action: "connectors.payout_receiver.checked",
            resourceType: RECEIVERS,
            resourceId: before.id,
            after: { check_ref: r.checkRef },
          });
          return before.payable_from;
        }
        const over = same.length ? [] : active;
        if (over.length)
          await tx.query(
            `update ${RECEIVERS} set ended_at = clock_timestamp()
              where tenant_id = $1 and id = any($2::text[])`,
            [r.tenantId, over.map((x) => x.id)],
          );
        const waits = all.length > 0 && !same.length;
        const id = newId("prc");
        const { rows } = await tx.query<{ payable_from: Date }>(
          `insert into ${RECEIVERS} (tenant_id, adapter, account_ref, receiver_hash, id,
                                     beneficiary_id, check_ref, payable_from)
           values ($1, $2, $3, $4, $5, $6, $7,
                   greatest(clock_timestamp() + make_interval(hours => $8::int, secs => $9::int),
                            $10::timestamptz))
           returning payable_from`,
          // The trigger reads the clock a moment later than this line: hence the second more.
          [
            ...of(r),
            hash,
            id,
            r.beneficiaryId,
            r.checkRef,
            waits ? waitHours : 0,
            waits ? 1 : 0,
            same[0]?.payable_from ?? null,
          ],
        );
        await this.o.audit.record(tx, {
          action: "connectors.payout_receiver.add",
          resourceType: RECEIVERS,
          resourceId: id,
          before: over.length ? { ended: over.map((x) => x.beneficiary_id) } : null,
          after: {
            beneficiary_id: r.beneficiaryId,
            check_ref: r.checkRef,
            payable_from: rows[0]!.payable_from.toISOString(),
          },
        });
        return rows[0]!.payable_from;
      },
      { action: "connectors.payout_receiver.add" },
    );
  }

  private async openStop(tx: Tx, a: PayoutAccount): Promise<PayoutStopState | undefined> {
    const { rows } = await tx.query<{ id: string; stopped_by: string; stopped_at: Date }>(
      `select id, stopped_by, stopped_at from ${STOPS} where ${ACCOUNT} and released_at is null`,
      of(a),
    );
    const s = rows[0];
    return s && { stopId: s.id, by: s.stopped_by, at: s.stopped_at };
  }

  stopped(a: PayoutAccount): Promise<PayoutStopState | undefined> {
    return this.o.kernel.read(this.ctx(a.tenantId), (tx) => this.openStop(tx, a));
  }

  async stop(a: PayoutAccount, by: string): Promise<PayoutStopState> {
    try {
      return await this.o.kernel.mutate(
        this.alone(this.ctx(a.tenantId)),
        async (tx) => {
          await lock(tx, a);
          if (await this.openStop(tx, a)) throw new Taken();
          const id = newId("pst");
          await tx.query(
            `insert into ${STOPS} (tenant_id, adapter, account_ref, id, stopped_by)
             values ($1, $2, $3, $4, $5)`,
            [...of(a), id, by],
          );
          await this.o.audit.record(tx, {
            action: "connectors.payout_stop.press",
            resourceType: STOPS,
            resourceId: id,
            after: { stopped_by: by, adapter: a.adapter },
          });
          return (await this.openStop(tx, a))!;
        },
        { action: "connectors.payout_stop.press" },
      );
    } catch (e) {
      const there = e instanceof Taken ? await this.stopped(a) : undefined;
      if (!there) throw e;
      return there;
    }
  }

  async release(a: PayoutAccount, stopId: string, approvalRef: string, by: string): Promise<void> {
    await this.o.kernel.mutate(
      this.alone(this.ctx(a.tenantId)),
      async (tx) => {
        await lock(tx, a);
        const up = await tx.query(
          `update ${STOPS} set released_by = $5, release_ref = $6, released_at = clock_timestamp()
            where ${ACCOUNT} and id = $4 and released_at is null`,
          [...of(a), stopId, by, approvalRef],
        );
        if (!up.rowCount) throw noStop(a.adapter);
        await this.o.audit.record(tx, {
          action: "connectors.payout_stop.release",
          resourceType: STOPS,
          resourceId: stopId,
          after: { released_by: by, release_ref: approvalRef },
        });
      },
      { action: "connectors.payout_stop.release" },
    );
  }
}
