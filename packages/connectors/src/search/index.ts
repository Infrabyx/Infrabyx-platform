// SEARCH on PostgreSQL (IPB-01 reference adapter; LawDocs PR-LD-08; R1-D-604; `connectors.search_document`,
// migration 0021). The words of a document are kept, not its text; RLS keeps every query in its tenant.
// Words are cut by `searchWords`, so the server's locale changes nothing.
//
// `indexIn` and `deleteIn` run in the caller's transaction: a record and its place in the index change
// together, and a record that is erased cannot be found from the same moment. Writes hold a shared lock on
// the collection and each step of `reindex` an exclusive one, so that a rebuild brings nothing back that
// was removed and puts nothing old over something new.
import { PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  SEARCH_LIMITS,
  SearchCollection,
  SearchDoc,
  SearchQuery,
  searchPrefix,
  searchTerms,
  searchWords,
  type AdapterDescriptor,
  type PortHealth,
  type SearchCall,
  type SearchHit,
  type SearchIndexed,
  type SearchPage,
  type SearchPort,
  type SearchReindexed,
} from "@infrabyx/contracts/ports";
import { DATA_CLASSES } from "@infrabyx/contracts/data-class";

/** PostgreSQL keeps at most 1 MiB in one tsvector; past this the words that follow are left out. */
const MAX_VECTOR_BYTES = 900_000;
/** Places kept for each word: enough to rank and for phrases, without letting one word fill the row. */
const MAX_PLACES = 64;
const LAST_PLACE = 16_000;
const REINDEX_BATCH = 100;
/** A removal is remembered this long; a rebuild takes far less. */
const REMOVAL_DAYS = 7;

/** The words with their places, the title's marked `A`, as PostgreSQL reads a tsvector. */
export function searchVector(d: Pick<SearchDoc, "title" | "text">): {
  vector: string;
  truncated: boolean;
} {
  const places = new Map<string, string[]>();
  let bytes = 0;
  let truncated = false;
  let at = 0;
  const add = (words: readonly string[], mark: string) => {
    for (const w of words) {
      at += 1;
      let p = places.get(w);
      if (!p) {
        const cost = Buffer.byteLength(w) + 8;
        if (bytes + cost > MAX_VECTOR_BYTES) {
          truncated = true;
          continue;
        }
        bytes += cost;
        places.set(w, (p = []));
      }
      if (at <= LAST_PLACE && p.length < MAX_PLACES && bytes + 2 <= MAX_VECTOR_BYTES) {
        p.push(`${String(at)}${mark}`);
        bytes += 2;
      }
    }
  };
  add(searchWords(d.title ?? ""), "A");
  // A phrase never runs from the title into the text.
  at += 1;
  add(searchWords(d.text), "");
  // A word holds only letters, marks and digits, so it needs no escaping inside the quotes.
  const vector = [...places]
    .map(([w, p]) => (p.length ? `'${w}':${p.join(",")}` : `'${w}'`))
    .join(" ");
  return { vector, truncated };
}

/** The query as PostgreSQL reads a tsquery, or null when it holds no word. */
export function searchTsQuery(q: string): string | null {
  const parts = searchTerms(q).map((t) =>
    t.length > 1
      ? `(${t.map((w) => `'${w}'`).join(" <-> ")})`
      : `'${t[0]!}'${searchPrefix(t[0]!) ? ":*" : ""}`,
  );
  return parts.length ? parts.join(" & ") : null;
}

interface Cursor {
  /** The last score, or the last date. */
  v: string;
  id: string;
  by: "relevance" | "newest";
}
const writeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");
function readCursor(raw: string, by: Cursor["by"]): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<Cursor>;
    const good =
      c.by === "relevance"
        ? typeof c.v === "string" && /^[0-9.e+-]{1,32}$/.test(c.v) && Number.isFinite(Number(c.v))
        : typeof c.v === "string" && !Number.isNaN(Date.parse(c.v));
    if (good && c.by === by && typeof c.id === "string") return c as Cursor;
  } catch {
    // Not one of ours: refused below.
  }
  throw new PortError("IPB-PORT-001", "SEARCH", {
    detail: "the cursor is not from this search",
    meta: { reason: "invalid_cursor" },
  });
}

export interface PgSearchOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The context of the job or service that writes and reads the index in a tenant. */
  context: (tenantId: string) => KernelContext;
  /** The product's pool, for `health` only. */
  db: { query(text: string): Promise<unknown> };
}

export class PgSearch implements SearchPort {
  readonly descriptor: AdapterDescriptor = {
    port: "SEARCH",
    adapter: "postgres-fts",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  constructor(private readonly o: PgSearchOptions) {}

  /** Asks the table itself, for no row. */
  async health(): Promise<PortHealth> {
    const began = Date.now();
    const status = await this.o.db
      .query("select 1 from connectors.search_document where false")
      .then(
        () => "up" as const,
        () => "down" as const,
      );
    return { status, latency_ms: Date.now() - began, checked_at: new Date().toISOString() };
  }

  private ctx(tenantId: string): KernelContext {
    const ctx = this.o.context(tenantId);
    if (ctx.tenantId !== tenantId)
      throw new PortError("IPB-PORT-001", "SEARCH", {
        detail: "the context names another tenant",
        meta: { reason: "tenant_mismatch" },
      });
    return ctx;
  }

  private writer(call: SearchCall): KernelContext {
    const cls = call.dataClass;
    if (cls && DATA_CLASSES.indexOf(cls) > DATA_CLASSES.indexOf(this.descriptor.maxDataClass))
      throw new PortError("IPB-PORT-003", "SEARCH", { detail: `${cls} text is not indexed` });
    return this.ctx(call.tenantId);
  }

  private async lock(tx: Tx, collection: string, how: "shared" | "alone"): Promise<void> {
    await tx.query(
      `select pg_advisory_xact_lock${how === "shared" ? "_shared" : ""}(hashtextextended($1, 0))`,
      [`connectors.search:${tx.ctx.tenantId}:${collection}`],
    );
  }

  private ledger(tx: Tx, what: string, collection: string, after: Record<string, unknown>) {
    return this.o.audit.record(tx, {
      action: `connectors.search.${what}`,
      resourceType: "search_collection",
      resourceId: collection,
      after,
    });
  }

  /** `since`: a rebuild that began then; it leaves alone what was written or removed after it. */
  private async put(tx: Tx, collection: string, docs: readonly SearchDoc[], since?: string) {
    const rows = docs.map((d) => ({ d, ...searchVector(d) }));
    const r = await tx.query(
      `insert into connectors.search_document
         (tenant_id, collection, doc_id, attributes, access, words, sort_at, indexed_at)
       select $1, $2, d.id, d.attributes, d.access, d.words::tsvector,
              coalesce(d.at, now()), clock_timestamp()
         from jsonb_to_recordset($3::jsonb)
              as d(id text, attributes jsonb, access text[], words text, at timestamptz)
        where $4::timestamptz is null or not exists (
          select 1 from connectors.search_removal x
           where x.tenant_id = $1 and x.collection = $2 and x.doc_id = d.id and x.removed_at >= $4)
       on conflict (tenant_id, collection, doc_id) do update
         set attributes = excluded.attributes, access = excluded.access, words = excluded.words,
             sort_at = excluded.sort_at, indexed_at = excluded.indexed_at
       where $4::timestamptz is null or search_document.indexed_at < $4`,
      [
        tx.ctx.tenantId,
        collection,
        JSON.stringify(
          rows.map(({ d, vector }) => ({
            id: d.id,
            attributes: d.attributes ?? {},
            access: d.access ?? null,
            words: vector,
            at: d.at ?? null,
          })),
        ),
        since ?? null,
      ],
    );
    return {
      written: r.rowCount ?? 0,
      results: rows.map(({ d, truncated }): SearchIndexed => ({ id: d.id, truncated })),
    };
  }

  /** `bulkIndex` in the caller's transaction, with the change of the records themselves. */
  async indexIn(tx: Tx, collection: string, raw: readonly SearchDoc[]): Promise<SearchIndexed[]> {
    const name = SearchCollection.parse(collection);
    if (raw.length > SEARCH_LIMITS.bulk)
      throw new RangeError(`at most ${String(SEARCH_LIMITS.bulk)} documents at once`);
    const docs = raw.map((d) => SearchDoc.parse(d));
    if (new Set(docs.map((d) => d.id)).size !== docs.length)
      throw new RangeError("a document is given twice");
    if (!docs.length) return [];
    await this.lock(tx, name, "shared");
    const { results } = await this.put(tx, name, docs);
    await this.ledger(tx, "index", name, { documents: docs.map((d) => d.id) });
    return results;
  }

  /** `delete` in the caller's transaction: erase the record and its place in the index together. */
  async deleteIn(tx: Tx, collection: string, ids: string | readonly string[]): Promise<number> {
    const name = SearchCollection.parse(collection);
    const list = [...new Set(typeof ids === "string" ? [ids] : ids)].map((id) =>
      SearchDoc.shape.id.parse(id),
    );
    if (!list.length) return 0;
    await this.lock(tx, name, "shared");
    const args = [tx.ctx.tenantId, name, list];
    const r = await tx.query(
      `delete from connectors.search_document
        where tenant_id = $1 and collection = $2 and doc_id = any($3::text[])`,
      args,
    );
    await tx.query(
      `insert into connectors.search_removal (tenant_id, collection, doc_id, removed_at)
       select $1, $2, id, clock_timestamp() from unnest($3::text[]) as id order by id
       on conflict (tenant_id, collection, doc_id) do update set removed_at = excluded.removed_at`,
      args,
    );
    await tx.query(
      `delete from connectors.search_removal where tenant_id = $1 and collection = $2
          and removed_at < now() - make_interval(days => $3)`,
      [tx.ctx.tenantId, name, REMOVAL_DAYS],
    );
    await this.ledger(tx, "delete", name, { documents: list, found: r.rowCount ?? 0 });
    return r.rowCount ?? 0;
  }

  async index(collection: string, doc: SearchDoc, call: SearchCall): Promise<SearchIndexed> {
    return (await this.bulkIndex(collection, [doc], call))[0]!;
  }

  async bulkIndex(
    collection: string,
    docs: readonly SearchDoc[],
    call: SearchCall,
  ): Promise<SearchIndexed[]> {
    const ctx = this.writer(call);
    if (!docs.length) return [];
    return this.o.kernel.mutate(ctx, (tx) => this.indexIn(tx, collection, docs), {
      action: "connectors.search.index",
    });
  }

  async delete(
    collection: string,
    ids: string | readonly string[],
    call: SearchCall,
  ): Promise<number> {
    const ctx = this.ctx(call.tenantId);
    if (typeof ids !== "string" && !ids.length) return 0;
    return this.o.kernel.mutate(ctx, (tx) => this.deleteIn(tx, collection, ids), {
      action: "connectors.search.delete",
    });
  }

  async reindex(
    collection: string,
    source: AsyncIterable<SearchDoc> | Iterable<SearchDoc>,
    call: SearchCall,
  ): Promise<SearchReindexed> {
    const name = SearchCollection.parse(collection);
    const ctx = this.writer(call);
    const step = <T>(what: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
      this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await this.lock(tx, name, "alone");
          return fn(tx);
        },
        { action: `connectors.search.${what}` },
      );
    // Taken while nobody writes: what is written later has a later time, and only that.
    const since = await step("reindex", async (tx) => {
      const r = await tx.query<{ t: string }>("select clock_timestamp()::text as t");
      await this.ledger(tx, "reindex", name, { began: r.rows[0]!.t });
      return r.rows[0]!.t;
    });
    let indexed = 0;
    let batch = new Map<string, SearchDoc>();
    const flush = async () => {
      const docs = [...batch.values()];
      batch = new Map();
      if (!docs.length) return;
      indexed += await step("reindex", async (tx) => {
        const { written } = await this.put(tx, name, docs, since);
        await this.ledger(tx, "reindex", name, { began: since, documents: written });
        return written;
      });
    };
    for await (const raw of source) {
      const d = SearchDoc.parse(raw);
      batch.set(d.id, d);
      if (batch.size >= REINDEX_BATCH) await flush();
    }
    await flush();
    // Only after the whole source was read: a source that fails leaves the old documents findable.
    const removed = await step("reindex", async (tx) => {
      const r = await tx.query(
        `delete from connectors.search_document
          where tenant_id = $1 and collection = $2 and indexed_at < $3`,
        [ctx.tenantId, name, since],
      );
      await this.ledger(tx, "reindex", name, { began: since, removed: r.rowCount ?? 0 });
      return r.rowCount ?? 0;
    });
    return { indexed, removed };
  }

  async search(collection: string, raw: SearchQuery): Promise<SearchPage> {
    const q = SearchQuery.parse(raw);
    const words = q.q === undefined ? undefined : searchTsQuery(q.q);
    // Something was typed and no word was in it: nothing is found, and not everything.
    if (words === null) return { hits: [] };
    const limit = q.limit ?? 20;
    const by = words && q.sort !== "newest" ? "relevance" : "newest";
    const args: unknown[] = [q.tenantId, SearchCollection.parse(collection)];
    const arg = (v: unknown) => `$${String(args.push(v))}`;
    const where = ["tenant_id = $1", "collection = $2"];
    const query = words ? `${arg(words)}::tsquery` : null;
    if (query) where.push(`words @@ ${query}`);
    where.push(
      q.access ? `(access is null or access && ${arg(q.access)}::text[])` : "access is null",
    );
    for (const [name, value] of Object.entries(q.filters ?? {}))
      where.push(
        `attributes ->> ${arg(name)} = any(${arg(Array.isArray(value) ? value : [value])}::text[])`,
      );
    if (q.from) where.push(`sort_at >= ${arg(q.from)}::timestamptz`);
    if (q.to) where.push(`sort_at < ${arg(q.to)}::timestamptz`);
    const key = by === "relevance" ? `ts_rank(words, ${query!})` : "sort_at";
    const type = by === "relevance" ? "real" : "timestamptz";
    let after = "";
    if (q.cursor) {
      const c = readCursor(q.cursor, by);
      const v = `${arg(c.v)}::${type}`;
      after = `where (key < ${v} or (key = ${v} and doc_id > ${arg(c.id)}))`;
    }
    const rows = await this.read(q.tenantId, async (tx) => {
      const r = await tx.query<{ doc_id: string; key: string; score: number }>(
        `select doc_id, key::text as key, ${by === "relevance" ? "key" : "0::real"} as score
           from (select doc_id, ${key} as key from connectors.search_document
                  where ${where.join(" and ")}) d
          ${after} order by d.key desc, doc_id limit ${arg(limit + 1)}`,
        args,
      );
      return r.rows;
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      hits: page.map((r) => ({ id: r.doc_id, score: Number(r.score) })),
      ...(rows.length > limit && last
        ? { next: writeCursor({ v: last.key, id: last.doc_id, by }) }
        : {}),
    };
  }

  async suggest(
    collection: string,
    prefix: string,
    query: Pick<SearchQuery, "tenantId" | "access" | "limit">,
  ): Promise<SearchHit[]> {
    const q = SearchQuery.parse({ ...query, q: prefix });
    const words = searchWords(prefix).slice(0, SEARCH_LIMITS.queryWords);
    if (!words.length) return [];
    const text = words.map((w, i) => `'${w}':${i === words.length - 1 ? "*A" : "A"}`).join(" & ");
    return this.read(q.tenantId, async (tx) => {
      const r = await tx.query<{ doc_id: string; score: number }>(
        `select doc_id, ts_rank(words, $3::tsquery) as score from connectors.search_document
          where tenant_id = $1 and collection = $2 and words @@ $3::tsquery
            and (access is null or access && $4::text[])
          order by score desc, sort_at desc, doc_id limit $5`,
        [q.tenantId, SearchCollection.parse(collection), text, q.access ?? [], q.limit ?? 10],
      );
      return r.rows.map((x) => ({ id: x.doc_id, score: Number(x.score) }));
    });
  }

  private read<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.o.kernel.read(this.ctx(tenantId), fn);
  }
}
