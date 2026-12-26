// Erasing stored files for good (PR-LD-24; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-673): the handler `objects` for `Erasures` of @infrabyx/tenancy, which asks, approves, waits
// and keeps the order. Off until the owner's yes for a product: nothing here runs by itself.
//   request  every file is looked at in every region. One that is missing, locked or on hold refuses.
//   close    the product stops showing them (`own`). The files stay, and the versions that the store
//            has now are noted: no other content is ever removed.
//   purge    those versions of each file, in both regions, and a look that none is left. A file that is
//            locked in the meantime does not stop the others; the erasure then stands still.
import type { ErasureHandler, ErasurePlace, ErasureWork } from "@infrabyx/contracts";
import { isValidStorageKey, type ObjectErasure, type StoragePort } from "@infrabyx/contracts/ports";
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

interface Note {
  file_hash: string;
  held: string[] | null;
  reason: string | null;
  erased: boolean;
  later: boolean | null;
}
const isThere = (f: ObjectErasure) =>
  f.versions + f.markers + f.uploads + (f.replica ? f.replica.versions + f.replica.markers : 0) > 0;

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
  /** What the closing and the batches have noted, by the hash of the key. */
  const notesOf = async (tx: Tx, w: ErasureWork): Promise<Map<string, Note>> =>
    new Map(
      (
        await tx.query<Note>(
          `select file_hash, held, reason, erased_at is not null as erased,
                  tried_at > clock_timestamp() - make_interval(mins => ${AGAIN_MINUTES}) as later
             from connectors.object_erasure where tenant_id = $1 and erasure_id = $2`,
          [w.tenantId, w.id],
        )
      ).rows.map((r) => [r.file_hash, r]),
    );
  /** Looks at each file; the ones that cannot go, by reason. */
  const look = async (
    keys: readonly string[],
    heldOf: (key: string) => readonly string[] | null | undefined = () => undefined,
  ) => {
    const why = new Map<string, number>();
    const found = new Map<string, ObjectErasure>();
    await inTens(keys, async (key) => {
      const only = heldOf(key);
      try {
        found.set(key, await store.previewErasure(key, only ? { only } : {}));
      } catch (e) {
        const reason = refusal(e);
        if (!reason) throw e;
        why.set(reason, (why.get(reason) ?? 0) + 1);
      }
    });
    return { why, found };
  };
  const none = (why: ReadonlyMap<string, number>, what: string) => {
    if (why.size)
      throw new ConflictError(`${what}: ${[...why].map(([r, n]) => `${n} ${r}`).join(", ")}`);
  };
  const files = (count: number): ErasurePlace => ({ place: FILES_PLACE, does: "erase", count });

  return {
    async plan(tx, w) {
      const keys = keysOf(w);
      const { why, found } = await look(keys);
      for (const f of found.values())
        if (!f.found.length) why.set("missing", (why.get("missing") ?? 0) + 1);
      none(why, "not every file can be erased");
      return [files(keys.length), ...ownPlaces(await own.plan(tx, w)), ...ERASURE_RECORDS];
    },
    async close(tx, w) {
      const keys = keysOf(w);
      const { why, found } = await look(keys);
      // After a restore the workspace is closed all the same, and the purge looks again.
      if (!w.cutoff) none(why, "not every file can be erased");
      for (const key of keys)
        await tx.query(
          `insert into connectors.object_erasure (tenant_id, erasure_id, file_hash, held)
           values ($1, $2, $3, $4::text[])
           on conflict (tenant_id, erasure_id, file_hash)
           do update set held = excluded.held, tried_at = null, reason = null, erased_at = null`,
          [w.tenantId, w.id, sha256Hex(key), found.get(key)?.found ?? null],
        );
      await own.close(tx, w);
    },
    async ready(tx, w) {
      const notes = await notesOf(tx, w);
      const { why } = await look(keysOf(w), (k) => notes.get(sha256Hex(k))?.held);
      none(why, "not every file can be erased now");
      await own.ready?.(tx, w);
    },
    reopen: (tx, w) => own.reopen(tx, w),
    ...(own.registerExtra ? { registerExtra: own.registerExtra.bind(own) } : {}),
    async eraseBatch(tx, w) {
      if (w.place !== FILES_PLACE) return own.eraseBatch(tx, w);
      const notes = await notesOf(tx, w);
      const noteOf = (key: string): Note => {
        const n = notes.get(sha256Hex(key));
        if (!n) throw new ConflictError("the files were never closed");
        return n;
      };
      const keys = keysOf(w);
      const open = keys.filter((k) => !noteOf(k).erased);
      const now = open.filter((k) => !noteOf(k).later);
      if (!open.length) {
        // The product's rows go next: every file is looked at once more before that.
        const { why, found } = await look(keys, (k) => noteOf(k).held);
        for (const f of found.values())
          if (isThere(f)) why.set("there_again", (why.get("there_again") ?? 0) + 1);
        none(why, "a file that was erased is there again");
        return { erased: 0, finished: true };
      }
      if (!now.length) {
        const why = new Map<string, number>();
        for (const { reason } of open.map(noteOf))
          why.set(reason ?? "unknown", (why.get(reason ?? "unknown") ?? 0) + 1);
        none(why, "files that cannot be erased yet");
      }
      let erased = 0;
      let passed = 0;
      for (const key of now.slice(0, Math.min(w.size, PER_BATCH))) {
        let held = noteOf(key).held;
        let reason: string | undefined;
        try {
          held ??= (await store.previewErasure(key)).found;
          await store.eraseObject(key, { only: held });
        } catch (e) {
          reason = refusal(e);
          if (!reason) throw e;
        }
        await tx.query(
          `update connectors.object_erasure
              set held = coalesce(held, $4::text[], '{}'), tried_at = clock_timestamp(), reason = $5,
                  erased_at = case when $5::text is null then clock_timestamp() end
            where tenant_id = $1 and erasure_id = $2 and file_hash = $3`,
          [w.tenantId, w.id, sha256Hex(key), held, reason ?? null],
        );
        if (reason) passed++;
        else erased++;
      }
      // The next batch looks at all of them again.
      return { erased, passed, finished: false };
    },
    async remaining(tx, w) {
      const { why, found } = await look(keysOf(w));
      // No clear answer is no count: the end is tried again in the next round.
      for (const r of why.keys())
        if (!["retention", "legal_hold", "audit"].includes(r))
          throw new ConflictError(`the store gives no clear answer: ${r}`);
      const locked = [...why.values()].reduce((a, n) => a + n, 0);
      return [
        files(locked + [...found.values()].filter(isThere).length),
        ...ownPlaces(await own.remaining(tx, w)),
        ...ERASURE_RECORDS,
      ];
    },
  };
}
