// KMS port (IPB-01 §01.4.4.2). Signatures record alg, key_id and cert_chain_ref (crypto-agility).
import type { Port } from "./common.js";

/** Algorithm identifiers from the @infrabyx/crypto registry (PL1-C-01). */
export type KmsSignAlgorithm = "ecdsa-p256-sha256" | (string & {});
/**
 * Ed25519 for one use: the RFC 9421 signature of a request between Infrabyx products (Ecosystem
 * Spec §3.6; PR-OH-50, R1-D-744). `KmsPort.sign` answers the 64 raw bytes of RFC 8032, not DER.
 */
export const KMS_HTTP_SIGNATURE_ALG = "http-signature-ed25519";
/** The longest message `sign` takes under it: AWS KMS signs Ed25519 over the raw message only. */
export const KMS_HTTP_SIGNATURE_MAX_BYTES = 4096;
export type KmsWrapAlgorithm = "aes-256-gcm" | (string & {});

/**
 * Purposes a KMS encryption context may name (C-14, PL2-D-50). A fixed registry: values are
 * identifiers of a use, never data, so no personal data can enter a context. Extend only here.
 * `export` wraps the data key of a restricted export folder (PR-FBX-903, owner #257 and #269).
 */
export const KMS_PURPOSES = ["field", "health", "workflow", "export"] as const;
export type KmsPurpose = (typeof KMS_PURPOSES)[number];

/** Tenant id used in the context of platform-scoped operations (health canaries). */
export const PLATFORM_KMS_TENANT = "platform";

/** The C-14 encryption context bound to every data-key wrap and unwrap. */
export interface KmsEncryptionContext {
  tenant_id: string;
  purpose: KmsPurpose;
}

const CONTEXT_TENANT = /^[A-Za-z0-9_]{1,64}$/;

/** True for exactly `{ tenant_id, purpose }` with a valid tenant id and a registered purpose. */
export function isKmsEncryptionContext(v: unknown): v is KmsEncryptionContext {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.length !== 2 || keys[0] !== "purpose" || keys[1] !== "tenant_id") return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.tenant_id === "string" &&
    CONTEXT_TENANT.test(c.tenant_id) &&
    (KMS_PURPOSES as readonly unknown[]).includes(c.purpose)
  );
}

export interface DataKey {
  /** Plaintext data key; keep in memory only, never persist (IPB-02 §02.4.3.2). */
  plaintext: Uint8Array;
  /** Data key encrypted under `keyId`; stored with the row. */
  ciphertext: Uint8Array;
  keyId: string;
}

/**
 * The longest message `KmsPort.sign` accepts: 1 MiB (OWNER-KMS-SIGN-01, R1-D-426 (a)). A longer one
 * is refused with IPB-PORT-003 `message_too_large`, never truncated. The signing input of a
 * regulated JWS (C-22) is the whole event in JCS form, so the bound is set well above any event.
 */
export const KMS_SIGN_MAX_BYTES = 1_048_576;

/**
 * The longest message `KmsPort.mac` accepts: 4 KiB, AWS KMS `GenerateMac`'s own limit (PR-FBX-90,
 * R1-D-436). A longer or an empty one is refused with IPB-PORT-003 `message_too_large` or
 * `message_empty`, never truncated. A feed pseudonym's input is an internal id, far below it.
 */
export const KMS_MAC_MAX_BYTES = 4096;

/** Why a MAC key cannot MAC: every adapter fails closed with IPB-PORT-001 and one of these. */
export type KmsMacRefusal = "key_unknown" | "not_a_mac_key" | "key_version_unknown";

/** A sealed store's name (PR-EQ-027): a lower-case letter, then 1 to 30 of a-z 0-9 _. */
export const SEALED_STORE_NAME = /^[a-z][a-z0-9_]{1,30}$/;

/** An AWS KMS key in the tenant's own account, in an India region: a reference, never key material. */
export const TENANT_OWNED_KEY =
  /^arn:aws:kms:ap-south-[12]:[0-9]{12}:key\/(mrk-[0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** What the KMS says about a key that is a tenant's own (PR-FBX-917). */
export interface TenantKeyStatus {
  /**
   * `usable`: a data key was made under it and opened again. `refused`: the tenant's grant is missing
   * or was taken back. `disabled`: switched off or about to be deleted. `unknown`: no such key.
   * `away`: no answer, so nothing is known.
   */
  status: "usable" | "refused" | "disabled" | "unknown" | "away";
  /**
   * Whether the same call for another tenant was refused, so that the grant is for this tenant alone.
   * `null` when that could not be seen.
   */
  boundToTenant: boolean | null;
}

/** How a tenant wraps its own key material: RSA OAEP with SHA-256, as AWS KMS documents it. */
export const KEY_IMPORT_ALG = "RSAES_OAEP_SHA_256";
/** What the tenant needs to wrap its own 32 bytes. Nothing in it is secret; it holds until `until`. */
export interface TenantKeyImport {
  keyId: string;
  /** SPKI DER of the key under which the tenant wraps its material. */
  publicKey: Uint8Array;
  importToken: Uint8Array;
  algorithm: typeof KEY_IMPORT_ALG;
  until: string;
}

export interface KmsPort extends Port {
  encrypt(keyId: string, plaintext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array>;
  decrypt(keyId: string, ciphertext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array>;
  /**
   * `aad` is the encoded C-14 encryption context `{ tenant_id, purpose }` (`encodeKmsContext` in
   * @infrabyx/crypto). Adapters refuse a data key without a valid context (IPB-PORT-003, PL2-D-50);
   * unwrapping it later needs the same context.
   */
  generateDataKey(keyId: string, aad?: Uint8Array): Promise<DataKey>;
  /**
   * Sign a message of any length up to `KMS_SIGN_MAX_BYTES` (the adapter or the KMS hashes it;
   * PL1-D-09); returns a DER-encoded signature (`KMS_HTTP_SIGNATURE_ALG`: 64 raw bytes, and at most
   * `KMS_HTTP_SIGNATURE_MAX_BYTES`). A longer message is refused with IPB-PORT-003
   * (`meta.reason` `message_too_large`). Fails closed: a key that is unknown, symmetric, disabled
   * or not there in the pinned version throws a `PortError`, never an empty result.
   */
  sign(keyId: string, message: Uint8Array, alg: KmsSignAlgorithm): Promise<Uint8Array>;
  /**
   * A version-pinned key id for a signing key: an id that always names one public key, accepted by
   * `sign`, `verify` and `getPublicKey`. Use it as the JWS `kid` so a verifier resolves the exact
   * key after a rotation (OWNER-KMS-SIGN-01, R1-D-426 (b)): AWS KMS answers the key ARN, Vault
   * Transit `<name>:v<n>` for the newest version. Refuses a key that is not an ECDSA P-256 signing
   * key (IPB-PORT-001, `not_a_signing_key`), or, with `alg` `KMS_HTTP_SIGNATURE_ALG`, not an
   * Ed25519 one. Optional: without it, the key id is the pinned id.
   */
  pinSigningKey?(keyId: string, alg?: KmsSignAlgorithm): Promise<string>;
  verify(
    keyId: string,
    message: Uint8Array,
    signature: Uint8Array,
    alg: KmsSignAlgorithm,
  ): Promise<boolean>;
  /** SPKI DER public key of an asymmetric key, so third parties can verify (anchors, IPB-02 §02.4.7.1). */
  getPublicKey(keyId: string): Promise<Uint8Array>;
  /**
   * HMAC-SHA256 of `message` under a MAC key that never leaves the KMS (PR-FBX-90, owner decision 4
   * of batch 63, R1-D-436): AWS KMS `GenerateMac` with an `HMAC_256` key, Vault Transit `hmac` with
   * an `hmac` key. Returns the 32-byte MAC. Fails closed: an unknown key, a key that is not a MAC
   * key (IPB-PORT-001 with its reason), a disabled one or an outage (IPB-KMS-001); a message longer
   * than `KMS_MAC_MAX_BYTES` or empty is refused (IPB-PORT-003). Optional: an adapter without it
   * cannot hold a tenant feed key.
   */
  mac?(keyId: string, message: Uint8Array): Promise<Uint8Array>;
  /**
   * A new HMAC-SHA256 key for one tenant, made in the KMS and never exported; each call makes
   * another key (a new feed-key epoch), so the returned id names exactly one key. Optional, with
   * `mac`.
   */
  createTenantMacKey?(tenantId: string): Promise<{ keyId: string }>;
  /** One customer-managed key per tenant for REGULATED fields (IPB-01 KMS reference). */
  createTenantKey(tenantId: string): Promise<{ keyId: string }>;
  /**
   * The tenant's key for one sealed store (Equator PR-EQ-027; R1-D-559): apart from its field key,
   * with its own id (`sealedStoreKeyId` in `@infrabyx/tenancy`) and its own rotation. Idempotent.
   * `store` matches `SEALED_STORE_NAME`. Make it when the tenant is set up. Optional: an adapter
   * without it holds no sealed store.
   */
  createSealedStoreKey?(tenantId: string, store: string): Promise<{ keyId: string }>;
  /**
   * Whether a tenant's own key can be used now, for this tenant and for it alone (PR-FBX-917). It never
   * throws for a key that cannot be used. Optional: an adapter without it holds no such key.
   */
  tenantKeyStatus?(keyId: string, tenantId: string): Promise<TenantKeyStatus>;
  /**
   * A new key of the platform's account without material, for the material that the tenant brings. The
   * tenant wraps its 32 bytes itself; the platform only ever holds the wrapped form. Each call makes a
   * key. Optional, with `finishKeyImport`.
   */
  startKeyImport?(tenantId: string): Promise<TenantKeyImport>;
  /** Hands the wrapped material on. Refused (IPB-PORT-003) when the KMS does not take it. */
  finishKeyImport?(
    keyId: string,
    d: { wrapped: Uint8Array; importToken: Uint8Array },
  ): Promise<void>;
  /** Scheduled, never immediate; ≥ 30 days and maker-checker approved upstream (IPB-02-20). */
  scheduleKeyDeletion(keyId: string, days: number): Promise<{ deletionDate: string }>;
  listAlgorithms(): Promise<string[]>;
}
