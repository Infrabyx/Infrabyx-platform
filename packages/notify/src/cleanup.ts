// The clean-up of old messages (Udofin PR-UDF-179; R1-D-806). What it shares with every clean-up, and
// that it is off, is in `@infrabyx/tenancy` (`cleanup.ts`).
//   One message goes as a whole: the notification, its deliveries, its in-app message, the reply token
//   and the replies to it. It goes when all of it is old enough. One that waits to be sent or for a
//   person, or that can still be answered, stays.
//   What a person refused stays: suppressions, unsubscribe links and marketing consent are not touched.
//   A file that the product attached is its own, and so is its period. A file that a person sent with a
//   reply is known only here: the product deletes it through `removeFiles`, or the message stays.
import type { Tx } from "@infrabyx/contracts/kernel";
import {
  CLEANUP_DELAY_DAYS,
  CLEANUP_PRINCIPAL_ID,
  Cleanup,
  ServiceReader,
  TenantSweep,
  type CleanupOptions,
  type CleanupPlace,
} from "@infrabyx/tenancy";

const TABLE = "notify.notification";

export interface MessageCleanupOptions extends CleanupOptions {
  /**
   * Deletes the files that came with replies, by their keys in STORAGE; each batch, before the messages
   * go. If it throws, the messages stay and it is asked again, so a key that is gone already is no error.
   * Without it, a message with such a file stays.
   */
  removeFiles?: (storageKeys: readonly string[], tx: Tx) => Promise<void>;
}

/** The messages `n` that may go; `$2` is the moment before which everything of them has to be. */
const OVER = `n.tenant_id = $1 and n.created_at < $2::timestamptz
  and not exists (select 1 from notify.delivery d where d.notification_id = n.id
                   and (d.state in ('queued', 'digested', 'held') or d.updated_at >= $2::timestamptz))
  and not exists (select 1 from notify.inapp_message m
                   where m.notification_id = n.id and m.created_at >= $2::timestamptz)
  and not exists (select 1 from notify.delivery d join notify.reply_token t on t.delivery_id = d.id
                   where d.notification_id = n.id
                     and (t.expires_at >= now() or t.created_at >= $2::timestamptz
                          or exists (select 1 from notify.reply r where r.token_hash = t.token_hash
                                      and r.received_at >= $2::timestamptz)))`;
const NO_FILES = `${OVER}
  and not exists (select 1 from notify.delivery d join notify.reply_token t on t.delivery_id = d.id
                    join notify.reply r on r.token_hash = t.token_hash
                   where d.notification_id = n.id and r.attachments <> '[]'::jsonb)`;

const messages = (
  DUE: string,
  removeFiles: MessageCleanupOptions["removeFiles"],
): CleanupPlace => ({
  table: TABLE,
  resource: "notify.notification",
  due: async (tx, before, exclude, n) =>
    (
      await tx.query<{ id: string; thread: string | null; refs: string[] }>(
        `select n.id, n.reply_thread_ref as thread,
                array(select d.recipient_ref from notify.delivery d where d.notification_id = n.id
                      union select m.user_ref from notify.inapp_message m where m.notification_id = n.id) as refs
           from ${TABLE} n where ${DUE} and n.id <> all($3::text[])
          order by n.created_at, n.id limit $4`,
        [tx.ctx.tenantId, before, exclude, n],
      )
    ).rows.map((r) => ({
      id: r.id,
      // A hold names a person by the id alone, a recipient may carry a prefix (`user:usr_…`).
      subjectRefs: [
        ...new Set([
          ...r.refs.flatMap((x) => [x, x.slice(x.indexOf(":") + 1)]),
          ...(r.thread ? [r.thread] : []),
        ]),
      ],
    })),
  count: async (tx, before) =>
    (
      await tx.query<{ n: number }>(`select count(*)::int as n from ${TABLE} n where ${DUE}`, [
        tx.ctx.tenantId,
        before,
      ])
    ).rows[0]!.n,
  async remove(tx, before, ids) {
    const mine = "tenant_id = $1 and notification_id = any($2::text[])";
    const deliveries = `(select id from notify.delivery where ${mine})`;
    const p = [tx.ctx.tenantId, ids];
    const replies = `tenant_id = $1 and token_hash in
         (select token_hash from notify.reply_token where tenant_id = $1 and delivery_id in ${deliveries})`;
    const files = (
      await tx.query<{ key: string }>(
        `select a->>'storageKey' as key from notify.reply, jsonb_array_elements(attachments) a where ${replies}`,
        p,
      )
    ).rows.map((r) => r.key);
    if (files.length) {
      if (!removeFiles)
        throw new Error("clean-up: a reply has files, and removeFiles is not given");
      await removeFiles(files, tx);
    }
    await tx.query(`delete from notify.reply where ${replies}`, p);
    await tx.query(
      `delete from notify.reply_token where tenant_id = $1 and delivery_id in ${deliveries}`,
      p,
    );
    await tx.query(
      `delete from notify.waiting_secret where tenant_id = $1 and delivery_id in ${deliveries}`,
      p,
    );
    await tx.query(`delete from notify.inapp_message where ${mine}`, p);
    await tx.query(`delete from notify.delivery where ${mine}`, p);
    const gone = await tx.query(`delete from ${TABLE} n where n.id = any($3::text[]) and ${OVER}`, [
      tx.ctx.tenantId,
      before,
      ids,
    ]);
    return { deleted: gone.rowCount ?? 0, files: files.length };
  },
});

/**
 * Deletes messages older than the product's days. The product is asked with the resource
 * `notify.notification`, the id of the message, its recipients and the thread of its replies.
 */
export class MessageCleanup extends Cleanup {
  constructor(private readonly own: MessageCleanupOptions) {
    super(own, "messages", "notify.message.cleanup");
  }

  protected async places(): Promise<CleanupPlace[]> {
    return [messages(this.own.removeFiles ? OVER : NO_FILES, this.own.removeFiles)];
  }

  /** Every workspace: a message without a delivery is seen only in its own. */
  protected async tenants(): Promise<string[]> {
    const all = await new TenantSweep({ kernel: this.o.kernel, audit: this.o.audit })
      .withClosed()
      .tenants();
    const reader = new ServiceReader({
      kernel: this.o.kernel,
      audit: this.o.audit,
      role: "SVC_NOTIFY_DISPATCH",
      principalId: CLEANUP_PRINCIPAL_ID,
      ...(this.o.onRead ? { onRead: this.o.onRead } : {}),
    });
    const rows = await reader.read<{ tenant_id: string }>(
      "notify.delivery",
      `select tenant_id from notify.delivery where created_at < now() - make_interval(days => $1)
        group by tenant_id order by tenant_id`,
      [this.o.keepDays + CLEANUP_DELAY_DAYS],
    );
    return [...new Set([...all, ...rows.map((r) => r.tenant_id)])].sort();
  }
}
