// The SEARCH and VECTOR fakes (LawDocs PR-LD-08; R1-D-604), in memory, with the port's own rules on
// words, access lists and tenants. `FakeVector` compares every vector: for tests, not for size.
import { PortError } from "@infrabyx/contracts/errors";
import {
  SearchDoc,
  SearchQuery,
  VectorCollection,
  VectorItem,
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
  type VectorCall,
  type VectorMatch,
  type VectorPort,
} from "@infrabyx/contracts/ports";

const up = async (): Promise<PortHealth> => ({
  status: "up",
  latency_ms: 0,
  checked_at: new Date().toISOString(),
});

interface Held {
  doc: SearchDoc;
  at: string;
  title: string[];
  text: string[];
}
const count = (words: readonly string[], term: readonly string[]): number =>
  words.filter((_, i) =>
    term.every((t, j) => {
      const w = words[i + j];
      return w === t || (term.length === 1 && searchPrefix(t) && w!.startsWith(t));
    }),
  ).length;

export class FakeSearch implements SearchPort {
  readonly descriptor: AdapterDescriptor = {
    port: "SEARCH",
    adapter: "fake-search",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private readonly held = new Map<string, Map<string, Held>>();
  private readonly rebuilding = new Map<string, Set<string>>();
  readonly health = up;

  private of(tenantId: string, collection: string): Map<string, Held> {
    const k = `${tenantId}/${collection}`;
    let m = this.held.get(k);
    if (!m) this.held.set(k, (m = new Map()));
    return m;
  }
  private refuse(call: SearchCall): void {
    if (call.dataClass === "REGULATED" || call.dataClass === "SECRET")
      throw new PortError("IPB-PORT-003", "SEARCH", {
        detail: `${call.dataClass} text is not indexed`,
      });
  }

  async index(collection: string, raw: SearchDoc, call: SearchCall): Promise<SearchIndexed> {
    this.refuse(call);
    const doc = SearchDoc.parse(raw);
    this.of(call.tenantId, collection).set(doc.id, {
      doc,
      at: new Date(doc.at ?? Date.now()).toISOString(),
      title: searchWords(doc.title ?? ""),
      text: searchWords(doc.text),
    });
    return { id: doc.id, truncated: false };
  }
  async bulkIndex(
    collection: string,
    docs: readonly SearchDoc[],
    call: SearchCall,
  ): Promise<SearchIndexed[]> {
    return Promise.all(docs.map((d) => this.index(collection, d, call)));
  }
  async delete(
    collection: string,
    ids: string | readonly string[],
    call: SearchCall,
  ): Promise<number> {
    const list = typeof ids === "string" ? [ids] : ids;
    const removed = this.rebuilding.get(`${call.tenantId}/${collection}`);
    list.forEach((id) => removed?.add(id));
    return list.filter((id) => this.of(call.tenantId, collection).delete(id)).length;
  }
  async reindex(
    collection: string,
    source: AsyncIterable<SearchDoc> | Iterable<SearchDoc>,
    call: SearchCall,
  ): Promise<SearchReindexed> {
    const key = `${call.tenantId}/${collection}`;
    const old = new Map(this.of(call.tenantId, collection));
    const gone = new Set<string>();
    this.rebuilding.set(key, gone);
    const seen = new Set<string>();
    try {
      for await (const d of source) {
        const now = this.of(call.tenantId, collection).get(d.id);
        if (gone.has(d.id) || now !== old.get(d.id)) continue;
        await this.index(collection, d, call);
        seen.add(d.id);
      }
    } finally {
      this.rebuilding.delete(key);
    }
    let removed = 0;
    for (const [id, h] of old)
      if (!seen.has(id) && this.of(call.tenantId, collection).get(id) === h) {
        this.of(call.tenantId, collection).delete(id);
        removed += 1;
      }
    return { indexed: seen.size, removed };
  }

  private visible(collection: string, q: Pick<SearchQuery, "tenantId" | "access">): Held[] {
    const mine = new Set(q.access ?? []);
    return [...this.of(q.tenantId, collection).values()].filter(
      (h) => !h.doc.access || h.doc.access.some((a) => mine.has(a)),
    );
  }

  async search(collection: string, raw: SearchQuery): Promise<SearchPage> {
    const q = SearchQuery.parse(raw);
    const terms = q.q === undefined ? undefined : searchTerms(q.q);
    if (terms && !terms.length) return { hits: [] };
    const found = this.visible(collection, q)
      .filter((h) =>
        Object.entries(q.filters ?? {}).every(([k, v]) =>
          [v].flat().includes(h.doc.attributes?.[k] ?? "\0"),
        ),
      )
      .filter((h) => !q.from || Date.parse(h.at) >= Date.parse(q.from))
      .filter((h) => !q.to || Date.parse(h.at) < Date.parse(q.to))
      .map((h) => {
        const each = (terms ?? []).map((t) => count(h.title, t) * 10 + count(h.text, t));
        return { h, ok: each.every((n) => n > 0), score: each.reduce((a, b) => a + b, 0) };
      })
      .filter((x) => x.ok)
      .sort(
        (a, b) =>
          (terms && q.sort !== "newest" ? b.score - a.score : 0) ||
          Date.parse(b.h.at) - Date.parse(a.h.at) ||
          (a.h.doc.id < b.h.doc.id ? -1 : 1),
      );
    const start = q.cursor ? Number(q.cursor) : 0;
    if (!Number.isSafeInteger(start) || start < 0)
      throw new PortError("IPB-PORT-001", "SEARCH", {
        detail: "the cursor is not from this search",
        meta: { reason: "invalid_cursor" },
      });
    const end = start + (q.limit ?? 20);
    return {
      hits: found.slice(start, end).map((x) => ({ id: x.h.doc.id, score: x.score })),
      ...(found.length > end ? { next: String(end) } : {}),
    };
  }

  async suggest(
    collection: string,
    prefix: string,
    q: Pick<SearchQuery, "tenantId" | "access" | "limit">,
  ): Promise<SearchHit[]> {
    const words = searchWords(prefix);
    if (!words.length) return [];
    return this.visible(collection, q)
      .filter((h) =>
        words.every((w, i) =>
          h.title.some((t) => (i === words.length - 1 ? t.startsWith(w) : t === w)),
        ),
      )
      .slice(0, q.limit ?? 10)
      .map((h) => ({ id: h.doc.id, score: 1 }));
  }
}

export class FakeVector implements VectorPort {
  readonly descriptor: AdapterDescriptor = {
    port: "VECTOR",
    adapter: "fake-vector",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  private readonly held = new Map<
    string,
    { c: VectorCollection; items: Map<string, VectorItem> }
  >();
  readonly health = up;

  private of(collection: string, call: VectorCall) {
    const h = this.held.get(`${call.tenantId}/${collection}`);
    if (!h) throw new PortError("IPB-PORT-001", "VECTOR", { detail: "no such collection" });
    return h;
  }
  private sized(c: VectorCollection, values: readonly number[]): void {
    if (values.length !== c.dims)
      throw new PortError("IPB-PORT-001", "VECTOR", {
        detail: `the collection holds vectors of ${String(c.dims)}`,
        meta: { reason: "dims" },
      });
  }
  async createCollection(raw: VectorCollection, call: VectorCall): Promise<void> {
    const c = VectorCollection.parse(raw);
    const key = `${call.tenantId}/${c.name}`;
    const have = this.held.get(key);
    if (have && (have.c.dims !== c.dims || have.c.metric !== c.metric))
      throw new PortError("IPB-PORT-004", "VECTOR", { detail: "the collection is another one" });
    if (!have) this.held.set(key, { c, items: new Map() });
  }
  async upsert(collection: string, items: readonly VectorItem[], call: VectorCall): Promise<void> {
    const h = this.of(collection, call);
    const parsed = items.map((i) => VectorItem.parse(i));
    parsed.forEach((i) => this.sized(h.c, i.values));
    parsed.forEach((i) => h.items.set(i.id, i));
  }
  async query(
    collection: string,
    values: readonly number[],
    k: number,
    call: VectorCall & { filters?: Readonly<Record<string, string>> },
  ): Promise<VectorMatch[]> {
    const { c, items } = this.of(collection, call);
    this.sized(c, values);
    const dot = (a: readonly number[], b: readonly number[]) =>
      a.reduce((s, x, i) => s + x * b[i]!, 0);
    const score = (v: readonly number[]) =>
      c.metric === "l2"
        ? -Math.hypot(...v.map((x, i) => x - values[i]!))
        : dot(v, values) /
          (c.metric === "cosine" ? Math.sqrt(dot(v, v) * dot(values, values)) || 1 : 1);
    return [...items.values()]
      .filter((i) => Object.entries(call.filters ?? {}).every(([n, x]) => i.attributes?.[n] === x))
      .map((i) => ({ id: i.id, score: score(i.values) }))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
      .slice(0, k);
  }
  async delete(collection: string, ids: readonly string[], call: VectorCall): Promise<number> {
    const { items } = this.of(collection, call);
    return ids.filter((id) => items.delete(id)).length;
  }
}
