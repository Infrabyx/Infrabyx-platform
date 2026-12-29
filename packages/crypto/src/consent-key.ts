// The group's consent key (C-23; Operations Hub PR-OH-49; R1-D-725): one place in SECRETS, one loader and
// one key below staging. Every product of one environment uses the same key, so that a refusal that one
// product heard is found by the others. No new primitive: `addressHash` is the HMAC-SHA-256 of C-23.
import type { SecretsPort } from "@infrabyx/contracts/ports";
import { addressHash, type AddressKind } from "./address-hash.js";
import {
  blindIndexSecretPath,
  loadBlindIndexRoot,
  localBlindIndexRoot,
} from "./blind-index-keys.js";
import type { SecretKey } from "./keys.js";

/** What `NotifyService` takes; spread it into its options. */
export interface ConsentKeys {
  /** The key that new hashes are made with. */
  consentKey: SecretKey;
  /** Keys that are read as well, while the key is changed: the next one first, then the old one. */
  otherConsentKeys: readonly SecretKey[];
}

/** `secrets/<env>/kms/blind-index/consent`, in the store of every product. */
export const consentKeySecretPath = (appEnv: string): string =>
  blindIndexSecretPath(appEnv, "consent");

/**
 * Read the consent key from SECRETS: at least 32 random bytes, hex or base64url, and never the public
 * key of the local start. `write` is the version that makes new hashes (default the store's current
 * one), `read` the versions that are looked for as well. While a key is changed always name `write`,
 * or the new version in the store changes the writer of the product that starts first (guide §7ol).
 */
export async function loadConsentKeys(
  secrets: SecretsPort,
  o: { appEnv: string; write?: string; read?: readonly string[] },
): Promise<ConsentKeys> {
  const load = (version?: string) =>
    loadBlindIndexRoot(secrets, {
      appEnv: o.appEnv,
      product: "consent",
      ...(version === undefined ? {} : { version }),
    });
  const write = await load(o.write);
  const read = await Promise.all((o.read ?? []).filter((v) => v !== write.version).map(load));
  return { consentKey: write.key, otherConsentKeys: read.map((r) => r.key) };
}

/** The same public key at every start, for local, dev and test only. */
export const localConsentKeys = (): ConsentKeys => ({
  consentKey: localBlindIndexRoot().key,
  otherConsentKeys: [],
});

/**
 * Every hash that an address may have been stored under, the writing key's first. A product that
 * hears of a refusal compares `principal_hash` with all of them.
 */
export const consentHashes = (keys: ConsentKeys, kind: AddressKind, address: string): string[] =>
  [keys.consentKey, ...keys.otherConsentKeys].map((k) => addressHash(k, kind, address));
