// The suites of customer sign-in run twice: with plain hashes, and (`keyed-hashes.test.ts`) with the
// hashes kept under the tenant's key (R1-D-656).
import { BlindIndexer, localBlindIndexRoot, valueHasher, type ValueHasher } from "@infrabyx/crypto";

export const hashMode: { hasher?: ValueHasher } = {};
export const testHasher = (version = "1", previous?: string): ValueHasher =>
  new BlindIndexer({
    product: "ipb",
    scope: "value-hash",
    current: localBlindIndexRoot(version),
    ...(previous ? { previous: localBlindIndexRoot(previous) } : {}),
  });

/** The first deployment with a key: it finds rows under the key and still writes plain ones. */
export const firstStep = (version = "1"): ValueHasher =>
  valueHasher(testHasher(version), { readOnly: true });
/** The first deployment of a new key: it writes under the old one and finds both. */
export const nextKeyKnown = (version: string, next: string): ValueHasher =>
  valueHasher(testHasher(version), { also: [testHasher(next)] });
