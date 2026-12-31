// The clean-up of what a product no longer needs (Udofin PR-UDF-179; R1-D-806): sent envelopes here
// (`OutboxCleanup`), messages in `@infrabyx/notify` (`MessageCleanup`). A daily job of one worker.
//   Off by itself. The platform setting `trust.cleanup.decisions` and the product's code name the same
//   days and the same decision of the owner; the setting is changed by two people, and is read again
//   before every batch.
//   A tenant's first run only counts what is due. 72 hours later the clean-up begins there, and it takes
//   what is 30 days older than the days to keep. Other days or another decision begin with a new count.
//   PostgreSQL holds that rule (tenancy/0066): it refuses every earlier deletion.
//   The product says before every batch what has to stay. If it cannot say, nothing goes.
import type { SettingsService } from "@infrabyx/config/settings";
import { PROVISIONING_REQUESTED_TYPE } from "@infrabyx/contracts/events";
import { inClosedWorkspaces } from "@infrabyx/contracts/kernel";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  UnheldRecords,
  type LegalHoldCandidate,
  type LegalHoldCheck,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";
import { PLATFORM_TENANT_ID, serviceReaderContext } from "./context.js";
import { lockErasures } from "./erasure/service.js";
import { OUTBOX_RELAY_PRINCIPAL_ID } from "./outbox.js";
import { ServiceReader } from "./service-reader.js";

export const CLEANUP_SETTING = "trust.cleanup.decisions";
export const CLEANUP_PRINCIPAL_ID = "svc_cleanup";
/** Nothing is kept for a shorter time (tenancy/0066). */
export const CLEANUP_MIN_DAYS = 365;
/** How long after its days a record goes (IPB-02-24). */
export const CLEANUP_DELAY_DAYS = 30;
/** How long after the first count the clean-up of a tenant begins. */
export const CLEANUP_REPORT_HOURS = 72;

export type CleanupKind = "messages" | "outbox";

export interface CleanupOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  settings: Pick<SettingsService, "get">;
  /** As in the setting: `product:what:days:decision`. */
  product: string;
  /** For how many days a record is kept: 365 at least. */
  keepDays: number;
  /** The owner's recorded decision. */
  decision: string;
  /**
   * What has to stay: a legal hold, an open complaint. Asked in the transaction that deletes, in the
   * tenant's own context, so it can read more about a record by its id. Where your product places a
   * hold, take `lockErasures(tx)` first, or a batch can pass it.
   */
  legalHoldCheck: LegalHoldCheck;
  /** How many records go in one transaction (default 500, at most 1,000). */
  batch?: number;
  onRead?: ConstructorParameters<typeof ServiceReader>[0]["onRead"];
}

export interface CleanupResult {
  /** False: switched off, and nothing was looked at. */
  on: boolean;
  deleted: number;
  /** Records that were due and that the product keeps. */
  held: number;
  /** The tenants that were only counted, and how much is due there. */
  reported: Array<{ tenantId: string; due: number }>;
  /** The tenants whose 72 hours are not over. */
  waiting: string[];
}

/** One place that a clean-up empties. */
export interface CleanupPlace {
  /** The table, for the ledger. */
  table: string;
  resource: LegalHoldResource;
  /** The next `n` due records, oldest first, without `exclude`. `before`: older than this may go. */
  due(tx: Tx, before: string, exclude: readonly string[], n: number): Promise<LegalHoldCandidate[]>;
  count(tx: Tx, before: string): Promise<number>;
  /** Deletes them; answers how many went, and other counts for the ledger. */
  remove(
    tx: Tx,
    before: string,
    ids: readonly string[],
  ): Promise<{ deleted: number; [count: string]: number }>;
}

const WORD = /^[^\s:]{1,80}$/;
const REPORTED_MEANWHILE = Symbol("reported meanwhile");
const NOTHING_DUE = Symbol("nothing due");

/** Something failed, and the rest was done: `result` says what. It is tried again on the next run. */
export class CleanupFailed extends AggregateError {
  override readonly name = "CleanupFailed";
  constructor(
    errors: readonly unknown[],
    readonly result: CleanupResult,
  ) {
    super(errors, `the clean-up failed in ${errors.length} place(s)`, { cause: errors[0] });
  }
}

/** What the clean-ups share. `places` and `tenants` are the kind's own. */
export abstract class Cleanup {
  protected readonly kernel: MutationKernel;
  private readonly batch: number;
  private readonly entry: string;
  protected abstract places(): Promise<readonly CleanupPlace[]>;
  /** The tenants that may have something due. */
  protected abstract tenants(places: readonly CleanupPlace[]): Promise<string[]>;

  constructor(
    protected readonly o: CleanupOptions,
    private readonly what: CleanupKind,
    private readonly action: string,
  ) {
    if (!Number.isInteger(o.keepDays) || o.keepDays < CLEANUP_MIN_DAYS || o.keepDays > 36_500)
      throw new RangeError(`keepDays is a whole number from ${CLEANUP_MIN_DAYS} to 36500`);
    if (!WORD.test(o.product) || !WORD.test(o.decision))
      throw new TypeError("product and decision are words without a colon or a space");
    if (typeof o.legalHoldCheck !== "function")
      throw new TypeError("legalHoldCheck: the product says what has to stay");
    this.batch = o.batch ?? 500;
    if (!Number.isInteger(this.batch) || this.batch < 1 || this.batch > 1000)
      throw new RangeError("batch is a whole number from 1 to 1000");
    this.kernel = inClosedWorkspaces(o.kernel);
    this.entry = `${o.product}:${what}:${o.keepDays}:${o.decision}`;
  }

  private async on(): Promise<boolean> {
    const list: unknown = await this.o.settings.get(
      {
        tenantId: PLATFORM_TENANT_ID,
        scope: "platform",
        principal: { id: CLEANUP_PRINCIPAL_ID, type: "service", roles: ["PLT_SECURITY_OFFICER"] },
      },
      CLEANUP_SETTING,
    );
    return Array.isArray(list) && list.includes(this.entry);
  }

  /**
   * The daily run, from one worker. A tenant or a table that fails does not stop the others; at the end
   * `CleanupFailed` tells it.
   */
  async sweep(): Promise<CleanupResult> {
    const out: CleanupResult = { on: false, deleted: 0, held: 0, reported: [], waiting: [] };
    if (!(await this.on())) return out;
    out.on = true;
    const places = await this.places();
    const errors: unknown[] = [];
    for (const tenantId of await this.tenants(places))
      try {
        // Switched off in between: no count begins its 72 hours any more.
        if (!(await this.on())) break;
        await this.tenant(tenantId, places, out, errors);
      } catch (e) {
        errors.push(e);
      }
    if (errors.length) throw new CleanupFailed(errors, out);
    return out;
  }

  private async tenant(
    tenantId: string,
    places: readonly CleanupPlace[],
    out: CleanupResult,
    errors: unknown[],
  ) {
    const ctx: KernelContext = {
      tenantId,
      principal: { id: CLEANUP_PRINCIPAL_ID, type: "service", roles: ["SVC_CLEANUP"] },
    };
    const seen = await this.report(ctx, places);
    if (seen.due === 0) return;
    if (seen.due) return void out.reported.push({ tenantId, due: seen.due });
    if (!seen.before) return void out.waiting.push(tenantId);
    const before = seen.before;
    for (const p of places) {
      const unheld = new UnheldRecords(this.o.legalHoldCheck, {
        tenantId,
        resourceType: p.resource,
      });
      try {
        for (;;) {
          // Switched off in between: it stops here.
          if (!(await this.on())) return;
          const n = await this.remove(ctx, p, unheld, before);
          out.deleted += n;
          if (n < this.batch) break;
        }
      } catch (e) {
        errors.push(e);
      }
      out.held += unheld.held;
    }
  }

  private async remove(
    ctx: KernelContext,
    p: CleanupPlace,
    unheld: UnheldRecords,
    before: string,
  ): Promise<number> {
    return this.kernel
      .mutate(
        ctx,
        async (tx) => {
          await lockErasures(tx);
          const ids = await unheld.pick(tx, this.batch, (exclude, n) =>
            p.due(tx, before, exclude, n),
          );
          if (!ids.length) throw NOTHING_DUE;
          const { deleted, ...counts } = await p.remove(tx, before, ids);
          if (deleted !== ids.length)
            throw new Error(`clean-up of ${p.table}: ${deleted} of ${ids.length} records went`);
          await this.o.audit.record(tx, {
            action: this.action,
            resourceType: "table",
            resourceId: p.table,
            after: {
              deleted,
              ...counts,
              held: unheld.held,
              older_than: before,
              keep_days: this.o.keepDays,
              decision: this.o.decision,
            },
          });
          return deleted;
        },
        { action: this.action },
      )
      .catch((e: unknown) => {
        if (e === NOTHING_DUE) return 0;
        throw e;
      });
  }

  /** `before`: the clean-up goes on. `due`: this run only counted. Neither: the 72 hours are not over. */
  private async report(
    ctx: KernelContext,
    places: readonly CleanupPlace[],
  ): Promise<{ before?: string; due?: number }> {
    const { keepDays, decision } = this.o;
    const read = (tx: Tx) =>
      tx
        .query<{ before: string; settled: boolean }>(
          `select tenancy.cleanup_before($1)::text as before, tenancy.cleanup_before($1) > '-infinity' as settled
             from tenancy.cleanup_report where what = $1 and decision = $2 and keep_days = $3`,
          [this.what, decision, keepDays],
        )
        .then((r) => r.rows[0]);
    const old = await this.kernel.read(ctx, read);
    if (old) return old.settled ? { before: old.before } : {};
    const action = `${this.action}_report`;
    try {
      return await this.kernel.mutate(
        ctx,
        async (tx) => {
          const at = (
            await tx.query<{ at: string }>(
              "select (now() - make_interval(days => $1))::text as at",
              [keepDays + CLEANUP_DELAY_DAYS],
            )
          ).rows[0]!.at;
          let due = 0;
          for (const p of places) due += await p.count(tx, at);
          // Nothing to look at, so no 72 hours begin either.
          if (!due) throw NOTHING_DUE;
          const w = await tx.query(
            `insert into tenancy.cleanup_report as r (tenant_id, what, decision, keep_days, due)
             values ($1, $2, $3, $4, $5)
             on conflict (tenant_id, what) do update
               set decision = excluded.decision, keep_days = excluded.keep_days, due = excluded.due
             where (r.decision, r.keep_days) is distinct from (excluded.decision, excluded.keep_days)`,
            [ctx.tenantId, this.what, decision, keepDays, due],
          );
          if (!w.rowCount) throw REPORTED_MEANWHILE;
          await this.o.audit.record(tx, {
            action,
            resourceType: "table",
            resourceId: places.length === 1 ? places[0]!.table : this.what,
            after: { due, deleted: 0, keep_days: keepDays, decision },
          });
          return { due };
        },
        { action },
      );
    } catch (e) {
      if (e === NOTHING_DUE) return { due: 0 };
      if (e === REPORTED_MEANWHILE) return {};
      throw e;
    }
  }
}

const SCHEMA = /^[a-z][a-z0-9_]*$/;

/**
 * Requests to the Operations Hub: the envelope is the only record that a request id was used, so it
 * stays (`OperationsHubProvisioning`).
 */
const STAYS = [PROVISIONING_REQUESTED_TYPE];

/**
 * Deletes envelopes that were sent, in every `<schema>.outbox` that `tenancy.register_outbox` knows. An
 * envelope that was not sent never goes, a parked one included; nor does `ProvisioningRequested`. The
 * product is asked with the resource `outbox`, the id of the event and the envelope's `subject`.
 */
export class OutboxCleanup extends Cleanup {
  constructor(o: CleanupOptions) {
    super(o, "outbox", "tenancy.outbox.cleanup");
  }

  protected async places(): Promise<CleanupPlace[]> {
    const schemas = await this.o.kernel.read(
      serviceReaderContext("SVC_OUTBOX_RELAY", OUTBOX_RELAY_PRINCIPAL_ID),
      async (tx) =>
        (
          await tx.query<{ schema: string }>(
            `select n.nspname as schema from pg_policy p join pg_class c on c.oid = p.polrelid
               join pg_namespace n on n.oid = c.relnamespace
              where p.polname = 'outbox_cleanup' and c.relname = 'outbox' order by 1`,
          )
        ).rows.map((r) => r.schema),
    );
    return schemas.filter((s) => SCHEMA.test(s)).map((s) => outboxPlace(`${s}.outbox`));
  }

  protected async tenants(places: readonly CleanupPlace[]): Promise<string[]> {
    const all = new Set<string>();
    for (const { table } of places) {
      const reader = new ServiceReader({
        kernel: this.o.kernel,
        audit: this.o.audit,
        role: "SVC_OUTBOX_RELAY",
        principalId: CLEANUP_PRINCIPAL_ID,
        tables: [table],
        ...(this.o.onRead ? { onRead: this.o.onRead } : {}),
      });
      for (const r of await reader.read<{ tenant_id: string }>(
        table,
        `select tenant_id from ${table} where dispatched_at < now() - make_interval(days => $1) group by tenant_id`,
        [this.o.keepDays + CLEANUP_DELAY_DAYS],
      ))
        all.add(r.tenant_id);
    }
    return [...all].sort();
  }
}

const outboxPlace = (table: string): CleanupPlace => ({
  table,
  resource: "outbox",
  due: async (tx, before, exclude, n) =>
    (
      await tx.query<{ id: string; subject: string | null }>(
        `select id, envelope ->> 'subject' as subject from ${table}
          where tenant_id = $1 and dispatched_at < $2::timestamptz and id <> all($3::text[])
            and type <> all($5::text[])
          order by dispatched_at, id limit $4`,
        [tx.ctx.tenantId, before, exclude, n, STAYS],
      )
    ).rows.map((r) => ({ id: r.id, ...(r.subject ? { subjectRefs: [r.subject] } : {}) })),
  count: async (tx, before) =>
    (
      await tx.query<{ n: number }>(
        `select count(*)::int as n from ${table}
          where tenant_id = $1 and dispatched_at < $2::timestamptz and type <> all($3::text[])`,
        [tx.ctx.tenantId, before, STAYS],
      )
    ).rows[0]!.n,
  remove: async (tx, before, ids) => ({
    deleted:
      (
        await tx.query(
          `delete from ${table} where tenant_id = $1 and id = any($2::text[]) and dispatched_at < $3::timestamptz`,
          [tx.ctx.tenantId, ids, before],
        )
      ).rowCount ?? 0,
  }),
});
