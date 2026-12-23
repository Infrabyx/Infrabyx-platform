// The soft-delete purge (OWNER-QUESTIONS #48, PL5-D-05: soft-deleted CMS content is deleted 90 days
// after its soft delete; the owner's approval of this deletion). Run `sweep()` daily from one worker.
// Each batch is one transaction: the item's preview tokens, approvals and revisions, then the item;
// redirects and media past the period; one ledger entry per sweep batch with the counts and the
// ids. PostgreSQL refuses any delete outside the 90-day rule (migration `cms/0001`), whatever the
// caller. A media file leaves storage only when no remaining media row uses its key; its
// renditions (#53) leave with it.
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { AuditSink, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { askLegalHolds, UnheldRecords, type LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { cmsServiceContext } from "./repo.js";

export const CMS_PURGE_DAYS = 90;
export const CMS_PURGE_PRINCIPAL_ID = "svc_cms_purge";

export interface PurgeResult {
  items: string[];
  revisions: number;
  redirects: string[];
  media: string[];
}

const NOTHING_DUE = Symbol("nothing due");

/**
 * A page whose child is held stays too, whether the child is due or not: deleting it would clear the
 * child's `parent_id` (on delete set null), which changes the held page.
 */
const withChildren =
  (check: LegalHoldCheck): LegalHoldCheck =>
  async (q, tx) => {
    const held = await askLegalHolds(check, q, tx);
    const children = (
      await tx.query<{ id: string; parent_id: string }>(
        "select id, parent_id from cms.content_item where parent_id = any($1::text[]) order by id",
        [q.records.map((r) => r.id)],
      )
    ).rows;
    const kept = await askLegalHolds(check, { ...q, records: children }, tx);
    for (const c of children) if (kept.has(c.id)) held.add(c.parent_id);
    return [...held];
  };

export class CmsPurge {
  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      storage?: StoragePort;
      /** Which due records the product holds; the purge leaves them (PR-OH-24 of 23 Dec, R1-D-547). */
      legalHoldCheck?: LegalHoldCheck;
    },
  ) {}

  async sweep(o: { batch?: number } = {}): Promise<PurgeResult> {
    const batch = Math.min(o.batch ?? 200, 1000);
    const ctx = cmsServiceContext(CMS_PURGE_PRINCIPAL_ID);
    const cutoff = `now() - interval '${CMS_PURGE_DAYS} days'`;
    const result: PurgeResult = { items: [], revisions: 0, redirects: [], media: [] };
    const storageKeys: string[] = [];
    // A sweep with nothing due writes nothing (the kernel refuses a mutation without a ledger entry).
    const due = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query(
            `select 1 from cms.content_item where deleted_at < ${cutoff}
           union all select 1 from cms.redirect where deleted_at < ${cutoff}
           union all select 1 from cms.media where deleted_at < ${cutoff} limit 1`,
          )
        ).rowCount,
    );
    if (!due) return result;
    const check = this.o.legalHoldCheck;
    let held = 0;
    /** The due rows of one table the product does not hold; null when it is not asked. */
    const unheld = async (tx: Tx, table: "content_item" | "redirect" | "media") => {
      if (!check) return null;
      const u = new UnheldRecords(table === "content_item" ? withChildren(check) : check, {
        tenantId: PLATFORM_TENANT_ID,
        resourceType: `cms.${table}`,
      });
      const ids = await u.pick(
        tx,
        batch,
        async (exclude, n) =>
          (
            await tx.query<{ id: string }>(
              `select id from cms.${table} where deleted_at < ${cutoff} and id <> all($2::text[])
                order by deleted_at, id limit $1`,
              [n, exclude],
            )
          ).rows,
      );
      held += u.held;
      return ids;
    };
    const purge = this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const items = (
          await tx.query<{ id: string }>(
            `select id from cms.content_item where deleted_at < ${cutoff}
                and ($2::text[] is null or id = any($2::text[]))
              order by deleted_at limit $1 for update`,
            [batch, await unheld(tx, "content_item")],
          )
        ).rows.map((r) => r.id);
        if (items.length) {
          await tx.query("delete from cms.preview_token where content_item_id = any($1)", [items]);
          await tx.query("delete from cms.approval where content_item_id = any($1)", [items]);
          await tx.query("delete from cms.resource_version where content_item_id = any($1)", [
            items,
          ]);
          const revs = await tx.query("delete from cms.revision where content_item_id = any($1)", [
            items,
          ]);
          result.revisions = revs.rowCount ?? 0;
          const del = await tx.query<{ id: string }>(
            "delete from cms.content_item where id = any($1) returning id",
            [items],
          );
          result.items = del.rows.map((r) => r.id);
        }
        result.redirects = (
          await tx.query<{ id: string }>(
            `delete from cms.redirect where id in (
               select id from cms.redirect where deleted_at < ${cutoff}
                  and ($2::text[] is null or id = any($2::text[])) limit $1) returning id`,
            [batch, await unheld(tx, "redirect")],
          )
        ).rows.map((r) => r.id);
        const media = await tx.query<{
          id: string;
          storage_key: string;
          renditions: { key: string }[];
        }>(
          `delete from cms.media where id in (
             select id from cms.media where deleted_at < ${cutoff}
                and ($2::text[] is null or id = any($2::text[])) limit $1)
           returning id, storage_key, renditions`,
          [batch, await unheld(tx, "media")],
        );
        result.media = media.rows.map((r) => r.id);
        for (const m of media.rows) {
          const still = await tx.query("select 1 from cms.media where storage_key = $1", [
            m.storage_key,
          ]);
          if (!still.rowCount) storageKeys.push(m.storage_key);
          // Renditions are written per upload, so no other row shares their keys (#53).
          for (const r of m.renditions) storageKeys.push(r.key);
        }
        if (!result.items.length && !result.redirects.length && !result.media.length)
          throw NOTHING_DUE;
        await this.o.audit.record(tx, {
          action: "cms.purge.sweep",
          resourceType: "cms",
          resourceId: "soft_deleted",
          after: {
            period_days: CMS_PURGE_DAYS,
            items: result.items,
            revisions: result.revisions,
            redirects: result.redirects,
            media: result.media,
            ...(check ? { held } : {}),
          },
        });
      },
      { action: "cms.purge.sweep" },
    );
    // Everything due is held (or another sweep took it): nothing was written, nothing to ledger.
    await purge.catch((e: unknown) => {
      if (e !== NOTHING_DUE) throw e;
    });
    // After commit: the files of purged media that no remaining row uses.
    for (const key of storageKeys) await this.o.storage?.delete(key);
    return result;
  }
}
