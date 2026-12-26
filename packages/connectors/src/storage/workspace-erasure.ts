// Erasing a whole workspace (PR-LD-20; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-674): the handler `workspace` for `Erasures` of @infrabyx/tenancy, which asks, approves, waits
// and keeps the order. Off until the owner's yes for a product: nothing here runs by itself.
//   close   nobody works in the workspace from now on: the kernel refuses it.
//   purge   the files in both regions, the search entries, the customers' accounts, what your product
//           keeps outside its database, and last the rows of every table.
// A closed workspace never opens again once the purge has begun, so everything in it goes, whenever it
// was made. Every key of the options is needed: a product says "none" with the reason, not by silence.
import type { ErasureHandler, ErasurePlace, ErasureWork } from "@infrabyx/contracts";
import { isValidStorageKey, type SearchPort, type StoragePort } from "@infrabyx/contracts/ports";
import type { Tx } from "@infrabyx/contracts/kernel";
import { sha256Hex } from "@infrabyx/crypto";
import { ConflictError, workspaceTables } from "@infrabyx/tenancy";
import {
  ACCOUNT_PLACE,
  accountHashOf,
  HISTORY_PLACE,
  lockAccount,
  markAccount,
  removeAccount,
  type WorkspaceAccounts,
} from "../identity/account-erasure.js";
import { AGAIN_MINUTES, FILES_PLACE, inTens, isThere, refusal } from "./object-erasure.js";

/** There is nothing of the kind, and why. It stands in the report. */
export interface NothingThere {
  none: string;
}
export interface WorkspaceErasureOptions {
  /** Every file under `tenant/<id>/` goes, but those that stay. */
  storage:
    | {
        /** With its option `erasure`. */
        port: StoragePort;
        /**
         * Which of these files must stay, because a row that stays points to them, or a law says so. A
         * file under a lock with a date stays by itself, and so does one of `connectors.web_snapshot`
         * that must be kept. Asked before every removal.
         */
        keeps(tx: Tx, keys: readonly string[]): Promise<readonly string[]>;
      }
    | NothingThere;
  /**
   * An engine outside the database. The entries of the `pg` adapter are rows of a table: say
   * `{ none: "the entries are rows of connectors.search_document" }`.
   */
  search:
    | {
        port: Pick<SearchPort, "reindex">;
        collections: readonly string[];
        /** How many entries of the workspace the engine has; the port cannot count. */
        count(tenantId: string, collection: string): Promise<number>;
      }
    | NothingThere;
  /** The customers' accounts at the identity provider: `identity.workspaceAccounts(next)`. */
  accounts: WorkspaceAccounts | NothingThere;
  /**
   * What your product keeps outside its database and these ports: caches, providers, exports that lie
   * elsewhere. Its tables are named with `tenancy.erasure_covers` in a migration, not here. A place that
   * nobody can erase from here is `elsewhere`, with who must do it.
   */
  own: ErasureHandler | NothingThere;
}

const KEPT_PLACE = "storage:kept";
const FILES_PER_BATCH = 20;
const ACCOUNTS_PER_BATCH = 20;
const PAGE = 1000;
/** In a workspace that is erased, no account is too new. */
const ANY_TIME = new Date(8.64e15);

const isNone = (x: object): x is NothingThere => "none" in x;
const says = (x: unknown, key: string, ok: (y: never) => boolean): void => {
  const none = (x as Partial<NothingThere> | null | undefined)?.none;
  const fine =
    typeof none === "string"
      ? none.trim().length >= 10
      : !!x && typeof x === "object" && ok(x as never);
  if (!fine)
    throw new TypeError(`\`${key}\` is what it erases, or { none: "why there is nothing" }`);
};

interface Part {
  position: string | null;
  gone: number;
  /** Counts the passes, so that what the last one met can be told from what an earlier one did. */
  pass: number;
  waits: Record<string, number>;
  later: boolean;
}
type Outcome = "erased" | "absent" | "kept" | { waits: string };
type Batch = { erased: number; passed: number; finished: boolean };

const partOf = async (tx: Tx, w: ErasureWork, place: string): Promise<Part> => {
  const r = (
    await tx.query<{
      position: string | null;
      gone: string;
      pass: string;
      waits: Part["waits"];
      later: boolean;
    }>(
      `select position, gone, pass, waits,
              coalesce(paused_at > clock_timestamp() - make_interval(mins => ${AGAIN_MINUTES}), false) as later
         from connectors.workspace_erasure_part where tenant_id = $1 and erasure_id = $2 and place = $3`,
      [w.tenantId, w.id, place],
    )
  ).rows[0];
  return r
    ? { ...r, gone: Number(r.gone), pass: Number(r.pass) }
    : { position: null, gone: 0, pass: 0, waits: {}, later: false };
};
const listed = (waits: Part["waits"]) =>
  Object.entries(waits)
    .map(([why, n]) => `${n} ${why}`)
    .join(", ");

/**
 * One batch of a long listing that nobody can hold in one transaction. What cannot go now is passed by,
 * and tried again after an hour. A pass that erased anything is followed by another one from the
 * start: only one that finds nothing more ends the place.
 */
async function batchOf(
  tx: Tx,
  w: ErasureWork,
  place: string,
  page: (position: string | null) => Promise<{ ids: readonly string[]; position: string | null }>,
  one: (ids: readonly string[], pass: number) => Promise<Outcome[]>,
): Promise<Batch> {
  const part = await partOf(tx, w, place);
  if (part.later) throw new ConflictError(`${place} cannot be erased yet: ${listed(part.waits)}`);
  let { position, gone, pass, waits } = part;
  let erased = 0;
  let passed = 0;
  let waiting = 0;
  let ended = false;
  // A page where nothing is left any more is no batch: the next one follows.
  while (!erased && !passed && !ended) {
    if (position === null) [gone, pass, waits] = [0, pass + 1, {}];
    const p = await page(position);
    for (const o of await one(p.ids, pass)) {
      if (o === "erased") erased++;
      else if (o !== "absent") {
        passed++;
        if (o !== "kept") waits = { ...waits, [o.waits]: (waits[o.waits] ?? 0) + 1 };
      }
    }
    gone += erased;
    position = p.position;
    waiting = Object.values(waits).reduce((a, n) => a + n, 0);
    ended = position === null && (gone === 0 || waiting > 0);
  }
  await tx.query(
    `insert into connectors.workspace_erasure_part as x
       (tenant_id, erasure_id, place, position, gone, pass, waits, paused_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, case when $8 then clock_timestamp() end)
     on conflict (tenant_id, erasure_id, place) do update set position = excluded.position,
       gone = excluded.gone, pass = excluded.pass, waits = excluded.waits,
       paused_at = excluded.paused_at`,
    [w.tenantId, w.id, place, position, gone, pass, JSON.stringify(waits), ended && waiting > 0],
  );
  // What waits is said even by a batch that met none of it: the place has not ended.
  return {
    erased,
    passed: ended ? Math.max(passed, waiting) : passed,
    finished: ended && !waiting,
  };
}

/** The handler for `workspace`. */
export function workspaceErasure(o: WorkspaceErasureOptions): ErasureHandler {
  says(o.storage, "storage", (x: { port?: Partial<StoragePort>; keeps?: unknown }) => {
    if (x.port && !(x.port.eraseObject && x.port.erasableKeys))
      throw new TypeError("this storage adapter cannot erase the files of a workspace");
    return !!x.port && typeof x.keeps === "function";
  });
  says(
    o.search,
    "search",
    (s: { collections?: unknown[]; count?: unknown; port?: unknown }) =>
      !!s.collections?.length && typeof s.count === "function" && !!s.port,
  );
  says(
    o.accounts,
    "accounts",
    (a: { idp?: unknown; next?: unknown }) => !!a.idp && typeof a.next === "function",
  );
  says(o.own, "own", (h: ErasureHandler) => typeof h.plan === "function");
  const files = isNone(o.storage) ? null : o.storage;
  const storage = files?.port;
  const search = isNone(o.search) ? null : o.search;
  const accounts = isNone(o.accounts) ? null : o.accounts;
  const own = isNone(o.own) ? null : o.own;
  const searchPlace = (collection: string) => `search:${collection}`;

  /** Every file once, also one in both regions. `kept` are those that the last pass had to leave. */
  const countFiles = async (tx: Tx, w: ErasureWork): Promise<{ left: number; kept: number }> => {
    const keys = new Set<string>();
    for (let cursor: string | undefined, more = true; more; more = cursor !== undefined) {
      const p = await storage!.erasableKeys!(w.tenantId, {
        limit: PAGE,
        ...(cursor ? { cursor } : {}),
      });
      p.keys.forEach((k) => keys.add(k));
      cursor = p.cursor;
    }
    const stay = new Set(
      (
        await tx.query<{ file_hash: string }>(
          `select k.file_hash from connectors.workspace_erasure_kept k
             join connectors.workspace_erasure_part p using (tenant_id, erasure_id, pass)
            where k.tenant_id = $1 and k.erasure_id = $2 and p.place = $3`,
          [w.tenantId, w.id, FILES_PLACE],
        )
      ).rows.map((r) => r.file_hash),
    );
    let kept = 0;
    if (stay.size) for (const k of keys) if (stay.has(sha256Hex(k))) kept++;
    return { left: keys.size - kept, kept };
  };
  const snapshots = async (tx: Tx, w: ErasureWork, keys: readonly string[]) =>
    (
      await tx.query<{ storage_key: string }>(
        `select storage_key from connectors.web_snapshot
          where tenant_id = $1 and storage_key = any($2::text[]) and retain_until > now()`,
        [w.tenantId, keys],
      )
    ).rows.map((r) => r.storage_key);
  const erasedOf = async (tx: Tx, w: ErasureWork, ids: readonly string[]) =>
    new Set(
      (
        await tx.query<{ account_hash: string }>(
          `select account_hash from connectors.customer_account_erasure
            where tenant_id = $1 and account_hash = any($2::text[]) and erased_at is not null`,
          [w.tenantId, ids.map(accountHashOf)],
        )
      ).rows.map((r) => r.account_hash),
    );
  const nextAccounts = async (tx: Tx, w: ErasureWork, after: string | null, limit: number) => {
    const ids = await accounts!.next(tx, after, limit);
    let last = after;
    for (const id of ids) {
      if (last !== null && !(id > last)) throw new TypeError("`next` gives ids in ascending order");
      last = id;
    }
    if (ids.length > limit) throw new TypeError("`next` gives at most `limit` ids");
    // Accounts that nobody ever signed in to: your table may not know them, the provider does.
    const unused = await tx.query<{ user_id: string }>(
      `select user_id from connectors.customer_unused_account
        where tenant_id = $1 and ($2::text is null or user_id collate "C" > $2)
        order by user_id collate "C" limit $3`,
      [w.tenantId, after, limit],
    );
    return [...new Set([...ids, ...unused.rows.map((r) => r.user_id)])].sort().slice(0, limit);
  };
  const countAccounts = async (tx: Tx, w: ErasureWork): Promise<number> => {
    let n = 0;
    for (let after: string | null = null; ;) {
      const ids = await nextAccounts(tx, w, after, PAGE);
      n += ids.length - (await erasedOf(tx, w, ids)).size;
      if (ids.length < PAGE) return n;
      after = ids.at(-1)!;
    }
  };

  const places = async (tx: Tx, w: ErasureWork, tables: ErasurePlace[], mine: ErasurePlace[]) => {
    const out: ErasurePlace[] = [];
    const none = (place: string, x: object) =>
      out.push({ place, does: "stay", count: 0, why: (x as NothingThere).none });
    if (storage) {
      const { left, kept } = await countFiles(tx, w);
      out.push(
        { place: FILES_PLACE, does: "erase", count: left },
        {
          place: KEPT_PLACE,
          does: "stay",
          count: w.cutoff ? kept : null,
          why: "under a lock with a date, or needed by a row that stays: whoever runs the store removes them after it",
        },
        {
          place: "storage:audit",
          does: "stay",
          count: null,
          why: "the archive of the audit ledger is never changed",
        },
      );
    } else none(FILES_PLACE, o.storage);
    if (search)
      for (const c of search.collections)
        out.push({
          place: searchPlace(c),
          does: "erase",
          count: await search.count(w.tenantId, c),
        });
    else none("search:entries", o.search);
    if (accounts) {
      out.push({ place: ACCOUNT_PLACE, does: "erase", count: await countAccounts(tx, w) });
      if (accounts.idp.keeps)
        out.push({ place: HISTORY_PLACE, does: "elsewhere", count: null, why: accounts.idp.keeps });
    } else none(ACCOUNT_PLACE, o.accounts);
    out.push(
      {
        place: "identity:staff",
        does: "stay",
        count: null,
        why: "a person at work may have another workspace or use another product: whoever runs the identity provider removes an account that nobody needs",
      },
      {
        place: "kms:workspace-key",
        does: "stay",
        count: null,
        why: "a key of the workspace, where it has one, still protects what stays",
      },
    );
    if (!own) none("product:outside", o.own);
    const taken = mine.find((p) => [...out, ...tables].some((x) => x.place === p.place));
    if (taken) throw new TypeError(`${taken.place} is a place of the platform`);
    return [...out, ...mine, ...tables];
  };

  return {
    async plan(tx, w) {
      return places(tx, w, await workspaceTables.plan(tx, w), (await own?.plan(tx, w)) ?? []);
    },
    async close(tx, w) {
      if (w.cutoff)
        await tx.query(
          `update connectors.workspace_erasure_part
              set position = null, gone = 0, waits = '{}', paused_at = null
            where tenant_id = $1 and erasure_id = $2`,
          [w.tenantId, w.id],
        );
      await own?.close(tx, w);
      await workspaceTables.close(tx, w);
    },
    async ready(tx, w) {
      // The same questions as at the request: a table that nobody names, a bucket that cannot erase.
      await workspaceTables.plan(tx, w);
      await storage?.erasableKeys!(w.tenantId, { limit: 1 });
      await own?.ready?.(tx, w);
    },
    async reopen(tx, w) {
      await workspaceTables.reopen(tx, w);
      await own?.reopen(tx, w);
    },
    ...(own?.registerExtra ? { registerExtra: own.registerExtra.bind(own) } : {}),
    async eraseBatch(tx, w) {
      if (storage && w.place === FILES_PLACE)
        return batchOf(
          tx,
          w,
          FILES_PLACE,
          async (cursor) => {
            const limit = Math.min(w.size, FILES_PER_BATCH);
            const p = await storage.erasableKeys!(w.tenantId, {
              limit,
              ...(cursor ? { cursor } : {}),
            });
            return { ids: p.keys, position: p.cursor ?? null };
          },
          async (keys, pass) => {
            const stay = new Set([
              ...(await files!.keeps(tx, keys)),
              ...(await snapshots(tx, w, keys)),
            ]);
            const out: Outcome[] = [];
            const go = keys.filter((k) => !stay.has(k));
            await inTens(go, async (key) => {
              // Something else put it there, and the port refuses to touch it.
              if (!isValidStorageKey(key)) return void out.push({ waits: "not_a_storage_key" });
              try {
                out.push(isThere(await storage.eraseObject!(key)) ? "erased" : "absent");
              } catch (e) {
                const why = refusal(e);
                if (!why) throw e;
                if (why === "retention" || why === "audit") stay.add(key);
                else out.push({ waits: why });
              }
            });
            const kept = keys.filter((k) => stay.has(k));
            if (kept.length)
              await tx.query(
                `insert into connectors.workspace_erasure_kept as x (tenant_id, erasure_id, file_hash, pass)
                 select $1, $2, h, $4 from unnest($3::text[]) h
                 on conflict (tenant_id, erasure_id, file_hash) do update set pass = excluded.pass`,
                [w.tenantId, w.id, [...new Set(kept.map((k) => sha256Hex(k)))], pass],
              );
            out.push(...kept.map(() => "kept" as const));
            return out;
          },
        );
      if (accounts && w.place === ACCOUNT_PLACE)
        return batchOf(
          tx,
          w,
          ACCOUNT_PLACE,
          async (after) => {
            const limit = Math.min(w.size, ACCOUNTS_PER_BATCH);
            const ids = await nextAccounts(tx, w, after, limit);
            return { ids, position: ids.length === limit ? ids.at(-1)! : null };
          },
          async (ids) => {
            const out: Outcome[] = [];
            const gone = await erasedOf(tx, w, ids);
            for (const id of ids) {
              const hash = accountHashOf(id);
              // Asked again: a provider that was restored has the account once more.
              if (gone.has(hash) && !(await accounts.idp.account(w.tenantId, id))) {
                out.push("absent");
                continue;
              }
              await lockAccount(tx, hash);
              await markAccount(tx, w, hash);
              await removeAccount(
                tx,
                accounts.idp,
                { ...w, cutoff: ANY_TIME },
                id,
                hash,
                "disable",
              );
              out.push("erased");
            }
            return out;
          },
        );
      const collection = search?.collections.find((c) => searchPlace(c) === w.place);
      if (search && collection) {
        const r = await search.port.reindex(collection, [], { tenantId: w.tenantId } as never);
        return { erased: r.removed, finished: true };
      }
      const table = !/^(storage|search|identity|kms|product):/.test(w.place);
      if (table && (await isTable(tx, w.place))) return workspaceTables.eraseBatch(tx, w);
      if (!own) throw new TypeError(`nobody erases ${w.place}`);
      return own.eraseBatch(tx, w);
    },
    async remaining(tx, w) {
      return places(
        tx,
        w,
        await workspaceTables.remaining(tx, w),
        (await own?.remaining(tx, w)) ?? [],
      );
    },
  };
}

const isTable = async (tx: Tx, place: string) =>
  (await tx.query("select 1 from tenancy.erasure_table where name = $1", [place])).rows.length > 0;
