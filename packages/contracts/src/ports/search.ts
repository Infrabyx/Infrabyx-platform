// SEARCH port (IPB-01 §01.4.4.2; LawDocs PR-LD-08; R1-D-604): full text over a product's own records,
// one tenant at a time. A search answers ids and never text: the product reads each record through its
// own permission check. A document may carry an access list; it is then found only by a caller who
// states a matching mark, and never by one who states none.
//
// `searchWords` is the one way to cut text into words, in the index and in the query, so that every
// Indian script works the same on every engine. PostgreSQL's own parser follows the server's locale and
// may cut a Hindi word at its vowel signs.
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const confidential = <T extends z.ZodType>(s: T): T => classed(s, "CONFIDENTIAL");

export const SEARCH_LIMITS = {
  /** Characters of a document's text; a longer one is refused, not cut in silence. */
  textChars: 5_000_000,
  bulk: 500,
  page: 100,
  queryWords: 20,
} as const;

export const SearchCollection = internal(z.string().regex(/^[a-z][a-z0-9_]{0,62}$/));
const Id = internal(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/));
const Mark = internal(z.string().min(1).max(200));
const Name = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
const When = internal(z.iso.datetime({ offset: true }));

export const SearchDoc = z
  .object({
    /** The record's id. No personal data: it stays in the ledger. */
    id: Id,
    /** Weighs more than the text. */
    title: confidential(z.string().max(1_000).optional()),
    text: confidential(z.string().max(SEARCH_LIMITS.textChars)),
    /** Values to filter by, such as `{ status: "signed" }`. */
    attributes: internal(
      z
        .record(Name, z.string().max(200))
        .refine((a) => Object.keys(a).length <= 20, "at most 20 attributes")
        .optional(),
    ),
    /** Who may find it, as marks of the product's choice; left out, everyone in the tenant. */
    access: internal(z.array(Mark).max(200).optional()),
    /** The date to sort and limit by; left out, the time of indexing. */
    at: When.optional(),
  })
  .strict();
export type SearchDoc = z.infer<typeof SearchDoc>;

export const SearchQuery = z
  .object({
    tenantId: internal(z.string().min(1).max(80)),
    /** Words that must all be there; `"in quotes"` in this order. Left out: every document. */
    q: confidential(z.string().max(500).optional()),
    /** Each named attribute must have the value, or one of the values. */
    filters: internal(
      z
        .record(Name, z.union([z.string().max(200), z.array(z.string().max(200)).max(50)]))
        .optional(),
    ),
    from: When.optional(),
    /** Before this moment. */
    to: When.optional(),
    sort: internal(z.enum(["relevance", "newest"]).optional()),
    /** The caller's marks. Without them only documents that have no access list are found. */
    access: internal(z.array(Mark).max(500).optional()),
    cursor: internal(z.string().max(500).optional()),
    limit: internal(z.number().int().min(1).max(SEARCH_LIMITS.page).optional()),
  })
  .strict();
export type SearchQuery = z.infer<typeof SearchQuery>;

export interface SearchHit {
  id: string;
  score: number;
}
export interface SearchPage {
  hits: SearchHit[];
  /** Pass it as `cursor` for the next page; absent on the last one. */
  next?: string;
  /** A standby engine answered, so the order may differ (IPB-01 failover). */
  degraded?: boolean;
}
export interface SearchIndexed {
  id: string;
  /** Part of a very long text is not findable: the engine's limit was reached. */
  truncated: boolean;
}
export interface SearchReindexed {
  indexed: number;
  /** Documents that the source no longer has. */
  removed: number;
}
/** Every call names its tenant; the adapter adds it to each query by itself. */
export type SearchCall = PortCall & { tenantId: string };

export interface SearchPort extends Port {
  /** Add a document, or put it in place of the one with this id. */
  index(collection: string, doc: SearchDoc, call: SearchCall): Promise<SearchIndexed>;
  bulkIndex(
    collection: string,
    docs: readonly SearchDoc[],
    call: SearchCall,
  ): Promise<SearchIndexed[]>;
  search(collection: string, query: SearchQuery): Promise<SearchPage>;
  /** Remove documents from the index; an id that is not there is no error. Returns how many were. */
  delete(collection: string, ids: string | readonly string[], call: SearchCall): Promise<number>;
  /**
   * Build the collection again from the product's records; what the source does not give is removed.
   * A document removed with `delete` while this runs stays removed.
   */
  reindex(
    collection: string,
    source: AsyncIterable<SearchDoc> | Iterable<SearchDoc>,
    call: SearchCall,
  ): Promise<SearchReindexed>;
  /** Documents whose title has words that begin like this, for a list under a search box. */
  suggest(
    collection: string,
    prefix: string,
    query: Pick<SearchQuery, "tenantId" | "access" | "limit">,
  ): Promise<SearchHit[]>;
}

/** The zero of each decimal digit block of an Indian script, and of Arabic for Urdu. */
const ZEROS = [
  0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0x1c50, 0xabf0,
];
const latinDigit = (c: string): string => {
  const p = c.codePointAt(0)!;
  const zero = ZEROS.find((z0) => p >= z0 && p < z0 + 10);
  return zero === undefined ? c : String(p - zero);
};
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * Text as words to compare: one Unicode form, small letters, Latin digits, no joiners, and one spelling
 * for Hindi and Marathi words that are written with a nasal letter or with its dot (`हिन्दी`, `हिंदी`).
 * It does not know word stems: "agreement" and "agreements" are two words.
 */
export function searchWords(text: string): string[] {
  const plain = text
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "")
    .toLowerCase()
    .replace(/\p{Nd}/gu, latinDigit)
    .replace(/\u0901/g, "\u0902")
    .replace(/[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0939])/g, "\u0902");
  return (plain.match(WORD) ?? []).map((w) => (w.length > 100 ? [...w].slice(0, 100).join("") : w));
}

/** A query as its parts: each a word, or the words of a phrase in quotes. */
export function searchTerms(q: string): string[][] {
  const out: string[][] = [];
  let words = 0;
  for (const m of q.matchAll(
    /["\u201c\u201d]([^"\u201c\u201d]*)["\u201c\u201d]|[^"\u201c\u201d]+/g,
  )) {
    const found = searchWords(m[1] ?? m[0]).slice(0, SEARCH_LIMITS.queryWords - words);
    words += found.length;
    if (m[1] !== undefined) {
      if (found.length) out.push(found);
    } else for (const w of found) out.push([w]);
  }
  return out;
}

/** A word this long also finds longer words that begin with it; a shorter one only itself. */
export const SEARCH_PREFIX_MIN = 3;
export const searchPrefix = (word: string): boolean => [...word].length >= SEARCH_PREFIX_MIN;
