// Erasing stored files for good (PR-LD-24; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-673): the handler `objects` for `Erasures` of @infrabyx/tenancy, which asks, approves, waits
// and keeps the order. Off until the owner's yes for a product: nothing here runs by itself.
//   request  every file is looked at in every region. One that is missing, locked or on hold refuses.
//   close    the product stops showing them (`own`). The files stay, and the versions that the store
//            has now are noted: no other version is ever removed.
//   purge    those versions of each file, in both regions, and a look that none is left. A file that is
//            locked in the meantime does not stop the others; the erasure then stands still.
import type { ErasureHandler, ErasurePlace, ErasureWork } from "@infrabyx/contracts";
import {
  isValidStorageKey,
  type ObjectErasure,
  type ObjectErasureOptions,
  type StoragePort,
} from "@infrabyx/contracts/ports";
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
export const AGAIN_MINUTES = 60;

interface Note {
  file_hash: string;
  held: string[] | null;
  reason: string | null;
  erased: boolean;
  /** It was erased before and counted. */
  counted: boolean;
  later: boolean | null;
}
export const isThere = (f: ObjectErasure) =>
  f.versions + f.markers + f.uploads + (f.replica ? f.replica.versions + f.replica.markers : 0) > 0;

type Erasing = Required<Pick<StoragePort, "eraseObject" | "previewErasure">>;

/** The store said no for this file, or not yet. Any other failure stops the batch. */
export const refusal = (e: unknown): string | undefined => {
  const { code, meta } = e as { code?: unknown; meta?: { reason?: unknown } };
  const reason = typeof meta?.reason === "string" ? meta.reason : undefined;
  if (code === "IPB-STOR-003") return reason ?? "refused";
  if (code === "IPB-PORT-002" && (reason === "copy_pending" || reason === "not_erased"))
    return reason;
  return undefined;
};
export const inTens = async <T>(
  keys: readonly T[],
  f: (key: T) => Promise<unknown>,
): Promise<void> => {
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
          `select file_hash, held, reason, erased_at is not null as counted,
                  erased_at is not null and coalesce(back_at < erased_at, true) as erased,
                  tried_at > clock_timestamp() - make_interval(mins => ${AGAIN_MINUTES}) as later
             from connectors.object_erasure where tenant_id = $1 and erasure_id = $2`,
          [w.tenantId, w.id],
        )
      ).rows.map((r) => [r.file_hash, r]),
    );
  /** What may go: the versions that were noted. A repetition without a note goes by the first start. */
  const limits = (w: ErasureWork, only?: readonly string[] | null): ObjectErasureOptions =>
    only ? { only } : w.cutoff ? { notAfter: w.cutoff } : {};
  /** Looks at each file; the ones that cannot go, with the store's reason. */
  const look = async (
    keys: readonly string[],
    limitsOf: (key: string) => ObjectErasureOptions = () => ({}),
  ) => {
    const why = new Map<string, string>();
    const found = new Map<string, ObjectErasure>();
    await inTens(keys, async (key) => {
      try {
        found.set(key, await store.previewErasure(key, limitsOf(key)));
      } catch (e) {
        const reason = refusal(e);
        if (!reason) throw e;
        why.set(key, reason);
      }
    });
    return { why, found };
  };
  /** Throws when there is a reason, with how many files each is true for. */
  const none = (why: Iterable<string>, what: string) => {
    const n = new Map<string, number>();
    for (const r of why) n.set(r, (n.get(r) ?? 0) + 1);
    if (n.size)
      throw new ConflictError(`${what}: ${[...n].map(([r, c]) => `${c} ${r}`).join(", ")}`);
  };
  /** A file nobody finds is no erased file: the store may be asked in the wrong place. */
  const lookForAll = async (keys: readonly string[]) => {
    const { why, found } = await look(keys);
    for (const [key, f] of found) if (!f.found.length) why.set(key, "missing");
    none(why.values(), "not every file can be erased");
    return found;
  };
  const files = (count: number): ErasurePlace => ({ place: FILES_PLACE, does: "erase", count });

  return {
    async plan(tx, w) {
      const keys = keysOf(w);
      await lookForAll(keys);
      return [files(keys.length), ...ownPlaces(await own.plan(tx, w)), ...ERASURE_RECORDS];
    },
    async close(tx, w) {
      const keys = keysOf(w);
      // After a restore the data is closed all the same, and the purge looks again. The files may be gone
      // already, and what the first closing noted stays noted.
      const found = w.cutoff ? (await look(keys, () => limits(w))).found : await lookForAll(keys);
      for (const key of keys)
        await tx.query(
          `insert into connectors.object_erasure (tenant_id, erasure_id, file_hash, held)
           values ($1, $2, $3, $4::text[])
           on conflict (tenant_id, erasure_id, file_hash)
           do update set held = coalesce(object_erasure.held, excluded.held),
             tried_at = null, reason = null, erased_at = null, back_at = null`,
          [w.tenantId, w.id, sha256Hex(key), found.get(key)?.found ?? null],
        );
      await own.close(tx, w);
    },
    async ready(tx, w) {
      const notes = await notesOf(tx, w);
      const { why } = await look(keysOf(w), (k) => limits(w, notes.get(sha256Hex(k))?.held));
      none(why.values(), "not every file can be erased now");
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
        const { why, found } = await look(keys, (k) => limits(w, noteOf(k).held));
        for (const [key, f] of found) if (isThere(f)) why.set(key, "there_again");
        for (const [key, reason] of why)
          await tx.query(
            `update connectors.object_erasure set reason = $4, back_at = clock_timestamp()
              where tenant_id = $1 and erasure_id = $2 and file_hash = $3`,
            [w.tenantId, w.id, sha256Hex(key), reason],
          );
        return { erased: 0, passed: why.size, finished: why.size === 0 };
      }
      if (!now.length)
        none(
          open.map((k) => noteOf(k).reason ?? "unknown"),
          "files that cannot be erased yet",
        );
      let erased = 0;
      let passed = 0;
      for (const key of now.slice(0, Math.min(w.size, PER_BATCH))) {
        const note = noteOf(key);
        let held = note.held;
        let reason: string | undefined;
        try {
          held ??= (await store.previewErasure(key, limits(w))).found;
          await store.eraseObject(key, limits(w, held));
        } catch (e) {
          reason = refusal(e);
          if (!reason) throw e;
        }
        await tx.query(
          `update connectors.object_erasure
              set held = coalesce(held, $4::text[]), reason = $5,
                  erased_at = case when $5::text is null then clock_timestamp() else erased_at end
            where tenant_id = $1 and erasure_id = $2 and file_hash = $3`,
          [w.tenantId, w.id, sha256Hex(key), held, reason ?? null],
        );
        if (reason) passed++;
        else if (!note.counted) erased++;
      }
      // The next batch looks at all of them again.
      return { erased, passed, finished: false };
    },
    async remaining(tx, w) {
      const { why, found } = await look(keysOf(w));
      const reasons = [...why.values()];
      // No clear answer is no count: the end is tried again in the next round.
      for (const r of reasons)
        if (!["retention", "legal_hold", "audit"].includes(r))
          throw new ConflictError(`the store gives no clear answer: ${r}`);
      return [
        files(reasons.length + [...found.values()].filter(isThere).length),
        ...ownPlaces(await own.remaining(tx, w)),
        ...ERASURE_RECORDS,
      ];
    },
  };
}
