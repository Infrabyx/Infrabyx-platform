// The product's own staff hear of it when the Operations Hub does not answer for some days (PR-124;
// R1-D-836; Ecosystem Spec §6.27). It changes no licence: one without an end counts until a newer
// signed one arrives, however long the Hub is silent. Nothing is told to a client.
//   Off until a product runs it: `answered` after each answer of the Hub, `tell` once a day.
import type { SettingsService } from "@infrabyx/config/settings";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { PLATFORM_TENANT_ID } from "./context.js";
import { IpbError } from "@infrabyx/contracts/errors";

/** After how many days the staff are told: 1 to 30, 7 at first. */
export const HUB_SILENCE_SETTING = "int.hub.silence_days";
export const HUB_ANSWERED_ACTION = "tenancy.hub.answered";
export const HUB_SILENT_ACTION = "tenancy.hub.silent";

export interface HubSilent {
  /** The last answer; `null`: it has not answered since the product began to watch. */
  answeredAt: string | null;
  watchedSince: string;
  /** The setting, as it was. */
  days: number;
}

export interface HubSilenceOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  settings: Pick<SettingsService, "get">;
  /**
   * Tells the product's own staff, never a client (NOTIFY, an outbox event), in the transaction that
   * records it. If it fails, nothing is recorded and the next run tells them.
   */
  onSilent: (tx: Tx, silent: HubSilent) => Promise<void>;
}

interface Row {
  answered_at: string | null;
  watched_since: string;
}

export class HubSilence {
  constructor(private readonly o: HubSilenceOptions) {
    if (typeof o.onSilent !== "function") throw new TypeError("onSilent: somebody has to be told");
  }

  private check(ctx: KernelContext): void {
    if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID || ctx.act)
      throw new IpbError("IPB-SEC-005", {
        detail: "the Hub's silence is watched for the platform",
      });
  }

  /**
   * The Hub answered: a call to it came back as it should, its own call came in, or a message of it was
   * taken. Written at most once an hour, so it can be called after every answer. False: written before.
   */
  async answered(ctx: KernelContext): Promise<boolean> {
    this.check(ctx);
    const lately = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query(
            "select 1 from tenancy.hub_contact where answered_at > now() - interval '1 hour'",
          )
        ).rows.length > 0,
    );
    if (lately) return false;
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `insert into tenancy.hub_contact (tenant_id, answered_at) values ($1, now())
           on conflict (tenant_id) do update set answered_at = excluded.answered_at, told_at = null`,
          [ctx.tenantId],
        );
        await this.o.audit.record(tx, {
          action: HUB_ANSWERED_ACTION,
          resourceType: "hub_contact",
          resourceId: ctx.tenantId,
        });
      },
      { action: HUB_ANSWERED_ACTION },
    );
    return true;
  }

  /**
   * The daily run: tells the staff when the Hub has not answered for the days of the setting, and again
   * after as many days more. The first run only begins to watch. True: they were told now.
   */
  async tell(ctx: KernelContext): Promise<boolean> {
    this.check(ctx);
    const days: unknown = await this.o.settings.get(ctx, HUB_SILENCE_SETTING);
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30)
      throw new RangeError(`${HUB_SILENCE_SETTING} is a whole number from 1 to 30`);
    const due = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ due: boolean }>(`select ${DUE} as due from tenancy.hub_contact`, [
        days,
      ]);
      return r.rows[0]?.due ?? null;
    });
    if (due === false) return false;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // Two workers at the same time: the second waits here and finds nothing due.
        const r =
          due === null
            ? { rows: [] }
            : await tx.query<Row>(
                `update tenancy.hub_contact set told_at = now() where ${DUE}
                 returning to_json(answered_at)#>>'{}' as answered_at,
                           to_json(watched_since)#>>'{}' as watched_since`,
                [days],
              );
        const row = r.rows[0];
        if (!row) {
          await tx.query(
            "insert into tenancy.hub_contact (tenant_id) values ($1) on conflict do nothing",
            [ctx.tenantId],
          );
          await this.o.audit.record(tx, {
            action: HUB_SILENT_ACTION,
            resourceType: "hub_contact",
            resourceId: ctx.tenantId,
            after: { told: false, days },
          });
          return false;
        }
        const silent = { answeredAt: row.answered_at, watchedSince: row.watched_since, days };
        await this.o.audit.record(tx, {
          action: HUB_SILENT_ACTION,
          resourceType: "hub_contact",
          resourceId: ctx.tenantId,
          after: { told: true, days, answered_at: silent.answeredAt },
        });
        await this.o.onSilent(tx, silent);
        return true;
      },
      { action: HUB_SILENT_ACTION },
    );
  }
}

const DUE = `(greatest(coalesce(answered_at, watched_since), told_at) <= now() - make_interval(days => $1))`;
