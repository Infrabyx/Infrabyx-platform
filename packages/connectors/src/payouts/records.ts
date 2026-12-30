// The record of a payout, written before anything leaves (R1-D-782). It ties the vendor's transfer to
// what two people approved, so that every later answer of the vendor is compared with it, and one
// approval never pays twice. No account number is in it: the receiver is named by its id only.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import type { PayoutMode } from "@infrabyx/contracts/ports";
import { joinsAmbient } from "@infrabyx/tenancy";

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

export interface PayoutRecordStore {
  /**
   * Keep the record, or give the one that is there. Atomic. Refuses another request under the same
   * number (`IPB-PORT-004`) and an approval that already belongs to another payout (`IPB-SEC-006`).
   */
  keep(r: PayoutRecord): Promise<KeptPayoutRecord>;
  get(tenantId: string, payoutId: string): Promise<KeptPayoutRecord | undefined>;
  /**
   * Take the right to send it now: true for one caller only, and only when the vendor never knew it
   * and it was never sent or last sent at `lastSent`. Written before the request leaves.
   */
  claimSend(tenantId: string, payoutId: string, lastSent: Date | null, at: Date): Promise<boolean>;
  /** The vendor knows the number. The first time counts. */
  markKnown(tenantId: string, payoutId: string, at: Date): Promise<void>;
}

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
  ): Promise<boolean> {
    const r = this.rows.get(this.at(tenantId, payoutId));
    if (!r || r.knownAt || r.sentAt?.getTime() !== lastSent?.getTime()) return false;
    r.sentAt = at;
    return true;
  }

  async markKnown(tenantId: string, payoutId: string, at: Date): Promise<void> {
    const r = this.rows.get(this.at(tenantId, payoutId));
    if (r) r.knownAt ??= at;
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
  ): Promise<boolean> {
    try {
      await this.o.kernel.mutate(
        this.alone(this.ctx(tenantId)),
        async (tx) => {
          const up = await tx.query(
            `update ${TABLE} set sent_at = $3
              where tenant_id = $1 and payout_id = $2 and known_at is null
                and sent_at is not distinct from $4::timestamptz`,
            [tenantId, payoutId, at, lastSent],
          );
          if (!up.rowCount) throw new Taken();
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
}
