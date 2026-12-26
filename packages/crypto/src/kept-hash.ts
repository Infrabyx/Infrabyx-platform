// A stored hash of something that can be guessed (EquatorCl PR-EQ-064, Operations Hub PR-OH-44;
// R1-D-656). There are few enough mobile numbers, PANs and birth dates to hash them all, so a plain
// SHA-256 of one gives it away to whoever reads the row. The stored form is therefore an HMAC under
// the tenant's own key: a blind index (PL1-C-05) of the plain hash.
import type { BlindIndexer } from "./blind-index-keys.js";

type Indexer = Pick<BlindIndexer, "index" | "candidates">;

/** What makes the stored form: `valueHasher(…)`, or a `BlindIndexer` with a scope of its own. */
export interface ValueHasher extends Indexer {
  /** Rows under the key are found, and new ones are still written as the plain hash. */
  readonly readOnly?: boolean;
}

export interface ValueHasherOptions {
  /**
   * The first of two deployments: every replica finds rows under the key before any writes one.
   * Without it, a replica that is not replaced yet misses what a new one wrote.
   */
  readOnly?: boolean;
  /**
   * More keys to find rows under: the next one, before any replica writes with it, and those older
   * than the indexer's `previous`, as long as a row under one may be left.
   */
  also?: readonly Indexer[];
}

/** A `ValueHasher` for the stages of a deployment, and for more than two keys (R1-D-656). */
export function valueHasher(indexer: Indexer, o: ValueHasherOptions = {}): ValueHasher {
  return {
    index: (t, v) => indexer.index(t, v),
    candidates: (t, v) => [indexer, ...(o.also ?? [])].flatMap((x) => x.candidates(t, v)),
    readOnly: o.readOnly === true,
  };
}

/** The form to store. Without a key to write under it is the plain hash, as before. */
export function keptHash(
  hasher: ValueHasher | undefined,
  tenantId: string,
  plainHash: string,
): string {
  return hasher && !hasher.readOnly ? hasher.index(tenantId, plainHash).value : plainHash;
}

/**
 * Every form a row may hold, the one written now first: under the current and every other key,
 * and the plain hash of rows from before the key.
 */
export function keptHashes(
  hasher: ValueHasher | undefined,
  tenantId: string,
  plainHash: string,
): string[] {
  const keyed = hasher ? hasher.candidates(tenantId, plainHash).map((c) => c.value) : [];
  return [...new Set(hasher?.readOnly ? [plainHash, ...keyed] : [...keyed, plainHash])];
}
