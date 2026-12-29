// KMS alternative `vault-transit` (PL2 plan §6.2, C-14): the Vault or OpenBao Transit engine over
// HTTPS through the egress client. `aes256-gcm96` keys with the port's AAD as `associated_data`;
// `ecdsa-p256` keys for signing (ASN.1 DER, verified against every key version's public key).
// Transit can only delete a key at once, never on a schedule, so `scheduleKeyDeletion` is
// unsupported here (C-15: deletion is scheduled, never immediate). `hmac` keys MAC through
// `/hmac/<name>/sha2-256` for tenant feed pseudonyms (PR-FBX-90).
import { PortError } from "@infrabyx/contracts/errors";
import {
  KMS_HTTP_SIGNATURE_ALG,
  SEALED_STORE_NAME,
  type AdapterDescriptor,
  type DataKey,
  type KmsPort,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import {
  derToJose,
  ed25519Spki,
  randomBytes,
  toBase64Url,
  toHex,
  verifyHttpSignatureBytes,
  verifyRecord,
} from "@infrabyx/crypto";
import { createEgress, type EgressResponse } from "../core/http.js";
import { vaultKubernetesLogin, type VaultAuth } from "../secrets/vault-login.js";
import {
  HEALTH_CONTEXT,
  KMS_ALGORITHMS,
  SIGN_ALG,
  checkMacLength,
  checkSignAlg,
  checkSignLength,
  decryptRefused,
  macKeyRefused,
  pemToDer,
  requireDataKeyContext,
  signingKeyRefused,
} from "./common.js";

export interface VaultTransitOptions {
  address: string;
  /**
   * `kubernetes` in clusters: the service-account login the SECRETS adapter `vault` uses
   * (PR-FBX-110). `token` only in dev and CI. `token-provider` is asked for the token at each call.
   */
  auth: VaultAuth | { kind: "token-provider"; token: () => Promise<string> };
  mount?: string;
  namespace?: string;
  platformKeyId?: string;
  allowLoopbackHttp?: boolean;
}

const TENANT = /^[A-Za-z0-9_]{1,64}$/;
/** A key name, or a version-pinned signing key id `<name>:v<n>` (R1-D-426 (b)). */
const KEY_REF = /^([A-Za-z0-9_-]{1,128})(?::v([1-9][0-9]{0,8}))?$/;
/** The Transit key type of each algorithm the platform signs with. */
const KEY_TYPE: Readonly<Record<string, string>> = {
  [SIGN_ALG]: "ecdsa-p256",
  [KMS_HTTP_SIGNATURE_ALG]: "ed25519",
};
/** Transit gives a P-256 public key in PEM and an Ed25519 one as the base64 of its 32 bytes. */
const spkiOf = (publicKey: string): Uint8Array =>
  publicKey.startsWith("-----BEGIN") ? pemToDer(publicKey) : ed25519Spki(unb64(publicKey));
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

export class VaultTransit implements KmsPort {
  readonly descriptor: AdapterDescriptor = {
    port: "KMS",
    adapter: "vault-transit",
    residency: "IN",
    maxDataClass: "SECRET",
    capabilities: { scheduleKeyDeletion: "unsupported" },
  };
  private readonly egress: ReturnType<typeof createEgress>;
  private readonly authed: ReturnType<typeof vaultKubernetesLogin>;
  /** Key names already read as `hmac` keys, so a MAC is one call (a key's type never changes). */
  private readonly macKeys = new Set<string>();

  constructor(private readonly o: VaultTransitOptions) {
    this.egress = createEgress({
      port: "KMS",
      adapter: "vault-transit",
      allow: [new URL(o.address).hostname],
      ...(o.allowLoopbackHttp ? { allowLoopbackHttp: true } : {}),
    });
    const auth = o.auth;
    this.authed =
      auth.kind === "kubernetes"
        ? vaultKubernetesLogin({
            port: "KMS",
            adapter: "vault-transit",
            address: o.address,
            ...(o.namespace ? { namespace: o.namespace } : {}),
            auth,
            egress: this.egress,
          })
        : async (send) => send(auth.kind === "token" ? auth.token : await auth.token());
  }

  private get mount(): string {
    return this.o.mount ?? "transit";
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: T; raw: EgressResponse }> {
    const raw = await this.authed((token) =>
      this.egress(`${this.o.address.replace(/\/$/, "")}/v1/${this.mount}/${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "X-Vault-Token": token,
          ...(this.o.namespace ? { "X-Vault-Namespace": this.o.namespace } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    const parsed = raw.body.byteLength ? raw.json<{ data: T }>() : ({ data: null } as { data: T });
    return { status: raw.status, data: parsed.data, raw };
  }

  private fail(status: number, what: string): never {
    throw new PortError(status === 403 ? "IPB-PORT-001" : "IPB-PORT-002", "KMS", {
      adapter: "vault-transit",
      detail: `${what} answered ${status}`,
    });
  }

  private key(keyId: string): string {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(keyId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "vault-transit",
        detail: "invalid key id",
      });
    return encodeURIComponent(keyId);
  }

  /** A signing key reference: the key name, and the pinned version when the id has one. */
  private signingRef(keyId: string): { name: string; version?: number } {
    const m = KEY_REF.exec(keyId);
    if (!m)
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "vault-transit",
        detail: "invalid key id",
      });
    return { name: m[1] as string, ...(m[2] ? { version: Number(m[2]) } : {}) };
  }

  async encrypt(keyId: string, plaintext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array> {
    const r = await this.call<{ ciphertext: string }>("POST", `encrypt/${this.key(keyId)}`, {
      plaintext: b64(plaintext),
      ...(aad?.byteLength ? { associated_data: b64(aad) } : {}),
    });
    if (r.status !== 200) this.fail(r.status, "encrypt");
    return new TextEncoder().encode(r.data.ciphertext);
  }

  async decrypt(keyId: string, ciphertext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array> {
    let r: { status: number; data: { plaintext: string } };
    try {
      r = await this.call<{ plaintext: string }>("POST", `decrypt/${this.key(keyId)}`, {
        ciphertext: new TextDecoder().decode(ciphertext),
        ...(aad?.byteLength ? { associated_data: b64(aad) } : {}),
      });
    } catch {
      throw decryptRefused("vault-transit", "unavailable");
    }
    if (r.status === 400) throw decryptRefused("vault-transit", "integrity");
    if (r.status !== 200) throw decryptRefused("vault-transit", "unavailable");
    return unb64(r.data.plaintext);
  }

  async generateDataKey(keyId: string, aad?: Uint8Array): Promise<DataKey> {
    requireDataKeyContext("vault-transit", aad);
    const r = await this.call<{ plaintext: string; ciphertext: string }>(
      "POST",
      `datakey/plaintext/${this.key(keyId)}`,
      {
        bits: 256,
        ...(aad?.byteLength ? { associated_data: b64(aad) } : {}),
      },
    );
    if (r.status !== 200) this.fail(r.status, "datakey");
    return {
      plaintext: unb64(r.data.plaintext),
      ciphertext: new TextEncoder().encode(r.data.ciphertext),
      keyId,
    };
  }

  /**
   * Signs with the key's newest version, or with the pinned version of a `<name>:v<n>` id
   * (`key_version`). Fails closed: an unknown key, a key that is not `ecdsa-p256` or a pinned
   * version that is not there is refused with IPB-PORT-001 and its reason.
   */
  async sign(keyId: string, message: Uint8Array, alg: string): Promise<Uint8Array> {
    checkSignAlg("vault-transit", alg);
    checkSignLength("vault-transit", message, alg);
    const http = alg === KMS_HTTP_SIGNATURE_ALG;
    const ref = this.signingRef(keyId);
    // Diagnose only on the error path, so the refusal says which key problem it is. Transit answers
    // 400 for an unknown or symmetric key and 500 for a version above the newest (the egress client
    // throws on a 5xx), so both paths ask the key itself.
    const diagnose = async (): Promise<void> => {
      const key = await this.readKey(ref.name);
      if (!key) throw signingKeyRefused("vault-transit", "key_unknown");
      if (key.type !== KEY_TYPE[alg]) throw signingKeyRefused("vault-transit", "not_a_signing_key");
      if (ref.version !== undefined && !key.versions.some((v) => v.version === ref.version))
        throw signingKeyRefused("vault-transit", "key_version_unknown");
    };
    let r: { status: number; data: { signature: string } };
    try {
      // Transit signs with whatever type the key has, so an Ed25519 answer needs an Ed25519 key.
      if (http) await diagnose();
      const path = `sign/${this.key(ref.name)}${http ? "" : "/sha2-256"}`;
      r = await this.call<{ signature: string }>("POST", path, {
        input: b64(message),
        ...(http ? {} : { marshaling_algorithm: "asn1" }),
        ...(ref.version === undefined ? {} : { key_version: ref.version }),
      });
    } catch (e) {
      await diagnose();
      throw e;
    }
    if (r.status !== 200) {
      await diagnose();
      this.fail(r.status, "sign");
    }
    const sig = /^vault:v\d+:(.+)$/.exec(r.data?.signature ?? "");
    if (!sig?.[1])
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "vault-transit",
        meta: { reason: "unavailable" },
      });
    const bytes = unb64(sig[1]);
    if (!http) {
      try {
        derToJose(bytes);
      } catch {
        // Transit signs with whatever type the key has: this one is not a P-256 key.
        throw signingKeyRefused("vault-transit", "not_a_signing_key");
      }
    }
    return bytes;
  }

  /**
   * `<name>:v<n>` for the newest version of a signing key of `alg` (R1-D-426 (b)); an id already
   * pinned is answered unchanged once its version is found.
   */
  async pinSigningKey(keyId: string, alg: string = SIGN_ALG): Promise<string> {
    const { name, version } = this.signingRef(keyId);
    const key = await this.readKey(name);
    if (!key) throw signingKeyRefused("vault-transit", "key_unknown");
    if (key.type !== KEY_TYPE[alg] || key.versions.length === 0)
      throw signingKeyRefused("vault-transit", "not_a_signing_key");
    if (version === undefined) return `${name}:v${key.latest}`;
    if (!key.versions.some((v) => v.version === version))
      throw signingKeyRefused("vault-transit", "key_version_unknown");
    return keyId;
  }

  /** The key's type, newest version and public keys (newest first); undefined when not found. */
  private async readKey(name: string): Promise<
    | {
        type: string;
        latest: number;
        versions: Array<{ version: number; spki: Uint8Array }>;
      }
    | undefined
  > {
    const r = await this.call<{
      type?: string;
      latest_version: number;
      keys: Record<string, { public_key?: string } | number>;
    }>("GET", `keys/${this.key(name)}`);
    if (r.status === 404) return undefined;
    if (r.status !== 200) this.fail(r.status, "read key");
    const versions = Object.entries(r.data.keys)
      .filter(
        (e): e is [string, { public_key: string }] =>
          typeof e[1] === "object" &&
          typeof e[1].public_key === "string" &&
          e[1].public_key.length > 0,
      )
      .map(([v, k]) => ({ version: Number(v), spki: spkiOf(k.public_key) }))
      .sort((a, b) => b.version - a.version);
    return { type: r.data.type ?? "", latest: r.data.latest_version, versions };
  }

  /** The public keys a key id may verify with: the pinned version only, or every version. */
  private async publicKeys(keyId: string): Promise<Array<{ version: number; spki: Uint8Array }>> {
    const ref = this.signingRef(keyId);
    const key = await this.readKey(ref.name);
    if (!key) throw signingKeyRefused("vault-transit", "key_unknown");
    if (ref.version === undefined) return key.versions;
    const pinned = key.versions.filter((v) => v.version === ref.version);
    if (pinned.length === 0) throw signingKeyRefused("vault-transit", "key_version_unknown");
    return pinned;
  }

  /**
   * Verified locally against each key version's public key, so rotated versions still verify; a
   * pinned id verifies against its own version only.
   */
  async verify(
    keyId: string,
    message: Uint8Array,
    signature: Uint8Array,
    alg: string,
  ): Promise<boolean> {
    if (alg === KMS_HTTP_SIGNATURE_ALG) {
      for (const k of await this.publicKeys(keyId))
        if (verifyHttpSignatureBytes(message, signature, k.spki)) return true;
      return false;
    }
    if (alg !== SIGN_ALG) return false;
    const record = {
      alg,
      digest_alg: "sha-256" as const,
      key_id: keyId,
      created_at: new Date(0).toISOString(),
      cert_chain_ref: null,
      value: toBase64Url(signature),
    };
    for (const k of await this.publicKeys(keyId)) {
      try {
        if (verifyRecord(record, message, k.spki)) return true;
      } catch {
        // malformed signature for this key version
      }
    }
    return false;
  }

  /** The newest version's key, or the pinned version's for a `<name>:v<n>` id. */
  async getPublicKey(keyId: string): Promise<Uint8Array> {
    const [latest] = await this.publicKeys(keyId);
    if (!latest)
      throw new PortError("IPB-PORT-001", "KMS", {
        adapter: "vault-transit",
        detail: "not an asymmetric key",
        meta: { reason: "unsupported" },
      });
    return latest.spki;
  }

  /**
   * HMAC-SHA256 under an `hmac` key, at its pinned version for a `<name>:v<n>` id (PR-FBX-90,
   * R1-D-436). The key's type is read once per name, so a key of another type is refused
   * (`not_a_mac_key`) rather than MACing with an encryption key's version.
   */
  async mac(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    checkMacLength("vault-transit", message);
    const ref = this.signingRef(keyId);
    if (!this.macKeys.has(ref.name)) {
      const key = await this.readKeyType(ref.name);
      if (!key) throw macKeyRefused("vault-transit", "key_unknown");
      if (key.type !== "hmac") throw macKeyRefused("vault-transit", "not_a_mac_key");
      this.macKeys.add(ref.name);
    }
    let r: { status: number; data: { hmac?: string } };
    try {
      r = await this.call<{ hmac?: string }>("POST", `hmac/${this.key(ref.name)}/sha2-256`, {
        input: b64(message),
        ...(ref.version === undefined ? {} : { key_version: ref.version }),
      });
    } catch {
      // Transit answers 500 for a version above the newest, which the egress client throws on.
      if (ref.version !== undefined) {
        const key = await this.readKeyType(ref.name).catch(() => undefined);
        if (key && ref.version > key.latest)
          throw macKeyRefused("vault-transit", "key_version_unknown");
      }
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "vault-transit",
        meta: { reason: "unavailable" },
      });
    }
    if (r.status === 400 && ref.version !== undefined) {
      const key = await this.readKeyType(ref.name);
      if (!key) throw macKeyRefused("vault-transit", "key_unknown");
      if (ref.version > key.latest) throw macKeyRefused("vault-transit", "key_version_unknown");
    }
    if (r.status !== 200) this.fail(r.status, "hmac");
    const mac = /^vault:v\d+:(.+)$/.exec(r.data?.hmac ?? "");
    const out = mac?.[1] ? unb64(mac[1]) : undefined;
    if (!out || out.byteLength !== 32)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "vault-transit",
        meta: { reason: "unavailable" },
      });
    return out;
  }

  /**
   * A new 32-byte `hmac` key for the tenant, named `mac-<tenant>-<random>` and answered pinned at
   * version 1, so the id names one key version for ever. Never auto-rotated: a rotation is a new
   * key and a new epoch (PR-FBX-90, batch 63 decision 5).
   */
  async createTenantMacKey(tenantId: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "vault-transit",
        detail: "invalid tenant id",
      });
    const name = `mac-${tenantId}-${toHex(randomBytes(8))}`;
    const c = await this.call("POST", `keys/${this.key(name)}`, { type: "hmac", key_size: 32 });
    if (c.status !== 200 && c.status !== 204) this.fail(c.status, "create key");
    this.macKeys.add(name);
    return { keyId: `${name}:v1` };
  }

  /** A key's type and newest version; undefined when there is no such key. */
  private async readKeyType(name: string): Promise<{ type: string; latest: number } | undefined> {
    const r = await this.call<{ type?: string; latest_version: number }>(
      "GET",
      `keys/${this.key(name)}`,
    );
    if (r.status === 404) return undefined;
    if (r.status !== 200) this.fail(r.status, "read key");
    return { type: r.data.type ?? "", latest: r.data.latest_version };
  }

  /** One aes256-gcm96 key per tenant, rotated yearly (C-15); creating an existing key is a no-op. */
  async createTenantKey(tenantId: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "vault-transit",
        detail: "invalid tenant id",
      });
    return this.rotatingKey(`tenant-${tenantId}`);
  }

  /** The tenant's own key for one sealed store (PR-EQ-027), rotated yearly on its own. */
  async createSealedStoreKey(tenantId: string, store: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId) || !SEALED_STORE_NAME.test(store))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "vault-transit",
        detail: "invalid tenant id or sealed store name",
      });
    return this.rotatingKey(`sealed-${store}-${tenantId}`);
  }

  private async rotatingKey(keyId: string): Promise<{ keyId: string }> {
    const c = await this.call("POST", `keys/${this.key(keyId)}`, { type: "aes256-gcm96" });
    if (c.status !== 200 && c.status !== 204) this.fail(c.status, "create key");
    const r = await this.call("POST", `keys/${this.key(keyId)}/config`, {
      auto_rotate_period: "8760h",
    });
    if (r.status !== 200 && r.status !== 204) this.fail(r.status, "configure key");
    return { keyId };
  }

  async scheduleKeyDeletion(): Promise<{ deletionDate: string }> {
    throw new PortError("IPB-PORT-001", "KMS", {
      adapter: "vault-transit",
      detail: "Transit cannot schedule a deletion; keys are never deleted immediately (C-15)",
      meta: { reason: "unsupported" },
    });
  }

  async listAlgorithms(): Promise<string[]> {
    return [...KMS_ALGORITHMS];
  }

  async health(): Promise<PortHealth> {
    const t = Date.now();
    try {
      if (this.o.platformKeyId) {
        const aad = HEALTH_CONTEXT();
        const ct = await this.encrypt(
          this.o.platformKeyId,
          new TextEncoder().encode("ipb-kms-canary"),
          aad,
        );
        await this.decrypt(this.o.platformKeyId, ct, aad);
      } else {
        const r = await this.egress(`${this.o.address.replace(/\/$/, "")}/v1/sys/health`);
        if (r.status !== 200 && r.status !== 429) throw new Error(String(r.status));
      }
      return { status: "up", latency_ms: Date.now() - t, checked_at: new Date().toISOString() };
    } catch {
      return { status: "down", latency_ms: Date.now() - t, checked_at: new Date().toISOString() };
    }
  }
}
