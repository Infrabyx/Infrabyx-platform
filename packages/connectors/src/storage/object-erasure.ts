// Erasing stored files for good (PR-LD-24; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-673): the handler `objects` for `Erasures` of @infrabyx/tenancy, which asks, approves, waits
// and keeps the order. Off until the owner's yes for a product: nothing here runs by itself.
//   request  every file is looked at in every region. One that is missing, locked or on hold refuses.
//   close    the product stops showing them (`own`). The files stay.
//   purge    every version of each file, in both regions, and a look that none is left. A file that is
//            locked in the meantime does not stop the others; the erasure then stands still.
import type { ErasureHandler, ErasurePlace, ErasureWork } from "@infrabyx/contracts";
import { isValidStorageKey, type StoragePort } from "@infrabyx/contracts/ports";
import type { Tx } from "@infrabyx/contracts/kernel";
import { sha256Hex } from "@infrabyx/crypto";
import { ConflictError, ERASURE_RECORDS } from "@infrabyx/tenancy";

export interface ObjectErasureHandlerOptions {
  /**
   * What your product keeps about the files, as a handler of your own: its rows, texts taken from
   * them, search entries, previews. Its `close` stops every way to show or send a file. `targets` are
   * the storage keys. Your places come after the files, so your rows go last.
   */
  own: ErasureHandler;
}

export const FILES_PLACE = "storage:files";
/** Files that one batch tries: each is several calls to the store, in every region. */
const PER_BATCH = 20;
/** A file that could not go is tried again only after this. */
const AGAIN_MINUTES = 60;

type Erasing = Required<Pick<StoragePort, "eraseObject" | "previewErasure">>;

/** The store said no for this file, or not yet. Any other failure stops the batch. */
const refusal = (e: unknown): string | undefined => {
  const { code, meta } = e as { code?: unknown; meta?: { reason?: unknown } };
  const reason = typeof meta?.reason === "string" ? meta.reason : undefined;
  if (code === "IPB-STOR-003") return reason ?? "refused";
  if (code === "IPB-PORT-002" && (reason === "copy_pending" || reason === "not_erased"))
    return reason;
  return undefined;
};
const inTens = async <T>(keys: readonly T[], f: (key: T) => Promise<unknown>): Promise<void> => {
  for (let i = 0; i < keys.length; i += 10) await Promise.all(keys.slice(i, i + 10).map(f));
};

/** The handler for `objects`: stored files of one tenant, by their storage keys. */
export function objectErasure(
  storage: StoragePort,
  o: ObjectErasureHandlerOptions,
): ErasureHandler {
  if (!storage.eraseObject || !storage.previewErasure)
    throw new TypeError("this storage adapter cannot erase a file for good");
  if (typeof o.own?.plan !== "function")
    throw new TypeError("`own` names what your product keeps about the files");
  const store: Erasing = {
    eraseObject: storage.eraseObject.bind(storage),
    previewErasure: storage.previewErasure.bind(storage),
  };
  const { own } = o;
  const ownPlaces = (places: ErasurePlace[]) => {
    if (places.some((p) => p.place === FILES_PLACE))
      throw new TypeError(`${FILES_PLACE} is a place of the platform`);
    return places;
  };
  /** Never a file of another tenant, whatever the request says. */
  const keysOf = (w: ErasureWork): readonly string[] => {
    if (w.targets.some((k) => !isValidStorageKey(k) || !k.startsWith(`tenant/${w.tenantId}/`)))
      throw new ConflictError("a file of this list is not one of this tenant");
    return w.targets;
  };
  const erasedOf = async (tx: Tx, w: ErasureWork): Promise<Map<string, Date | null>> =>
    new Map(
      (
        await tx.query<{ file_hash: string; tried_at: Date; erased_at: Date | null }>(
          `select file_hash, tried_at, erased_at from connectors.object_erasure
            where tenant_id = $1 and erasure_id = $2 and
                  (erased_at is not null or tried_at > clock_timestamp() - make_interval(mins => ${AGAIN_MINUTES}))`,
          [w.tenantId, w.id],
        )
      ).rows.map((r) => [r.file_hash, r.erased_at]),
    );
  const files = (count: number): ErasurePlace => ({ place: FILES_PLACE, does: "erase", count });

  return {
    async plan(tx, w) {
      const keys = keysOf(w);
      const why = new Map<string, number>();
      await inTens(keys, async (key) => {
        const no = await store.previewErasure(key).then(
          (r) => (r.versions || r.replica?.versions ? undefined : "missing"),
          (e: unknown) => {
            const reason = refusal(e);
            if (!reason) throw e;
            return reason;
          },
        );
        if (no) why.set(no, (why.get(no) ?? 0) + 1);
      });
      if (why.size)
        throw new ConflictError(
          `not every file can be erased: ${[...why].map(([r, n]) => `${n} ${r}`).join(", ")}`,
        );
      return [files(keys.length), ...ownPlaces(await own.plan(tx, w)), ...ERASURE_RECORDS];
    },
    close: async (tx, w) => void (keysOf(w), await own.close(tx, w)),
    reopen: (tx, w) => own.reopen(tx, w),
    ...(own.registerExtra ? { registerExtra: own.registerExtra.bind(own) } : {}),
    async eraseBatch(tx, w) {
      if (w.place !== FILES_PLACE) return own.eraseBatch(tx, w);
      const known = await erasedOf(tx, w);
      const open = keysOf(w).filter((k) => !known.get(sha256Hex(k)));
      const now = open.filter((k) => !known.has(sha256Hex(k)));
      if (!now.length) {
        if (!open.length) return { erased: 0, finished: true };
        throw new ConflictError(`${open.length} files cannot be erased yet`);
      }
      let erased = 0;
      let passed = 0;
      for (const key of now.slice(0, Math.min(w.size, PER_BATCH))) {
        const gone = await store.eraseObject(key, { notAfter: w.cutoff }).then(
          () => true,
          (e: unknown) => {
            if (!refusal(e)) throw e;
            return false;
          },
        );
        await tx.query(
          `insert into connectors.object_erasure as f (tenant_id, erasure_id, file_hash, erased_at)
           values ($1, $2, $3, case when $4::boolean then clock_timestamp() end)
           on conflict (tenant_id, erasure_id, file_hash)
           do update set tried_at = clock_timestamp(), erased_at = excluded.erased_at`,
          [w.tenantId, w.id, sha256Hex(key), gone],
        );
        if (gone) erased++;
        else passed++;
      }
      return { erased, passed, finished: erased === open.length };
    },
    async remaining(tx, w) {
      let left = 0;
      await inTens(keysOf(w), async (key) => {
        const there = await store.previewErasure(key).then(
          (r) => r.versions + r.markers + (r.replica ? r.replica.versions + r.replica.markers : 0),
          (e: unknown) => {
            if (!refusal(e)) throw e;
            return 1;
          },
        );
        if (there) left++;
      });
      return [files(left), ...ownPlaces(await own.remaining(tx, w)), ...ERASURE_RECORDS];
    },
  };
}
