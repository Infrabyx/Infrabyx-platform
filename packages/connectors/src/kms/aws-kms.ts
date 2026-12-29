// KMS reference adapter `aws-kms` (PL2 plan §6.2, C-14, C-15): AWS KMS in ap-south-1 (or the
// ap-south-2 DR region). SYMMETRIC_DEFAULT for encrypt/decrypt/generateDataKey with the C-14
// encryption context; ECC_NIST_P256 with ECDSA_SHA_256 and MessageType DIGEST for signing; one
// customer-managed key per tenant (alias `alias/ipb/tenant/<id>`, annual rotation); HMAC_256 keys
// with GenerateMac for tenant feed pseudonyms (PR-FBX-90); deletion only with 30 days. Decrypt fails closed with IPB-KMS-001; there is no plaintext fallback.
// With `replicaRegion`, tenant keys are multi-Region keys with a copy there (PR-FBX-110).
import { PortError } from "@infrabyx/contracts/errors";
import {
  KEY_IMPORT_ALG,
  KMS_HTTP_SIGNATURE_ALG,
  PLATFORM_KMS_TENANT,
  SEALED_STORE_NAME,
  type AdapterDescriptor,
  type DataKey,
  type KmsPort,
  type PortHealth,
  type TenantKeyImport,
  type TenantKeyStatus,
} from "@infrabyx/contracts/ports";
import { sha256 } from "@infrabyx/crypto";
import { AwsMultiRegionKeys, isMultiRegionKeyId } from "./aws-multi-region.js";
import {
  HEALTH_CONTEXT,
  KMS_ALGORITHMS,
  SIGN_ALG,
  requireDataKeyContext,
  checkDeletionDays,
  checkMacLength,
  checkSignAlg,
  checkSignLength,
  decryptRefused,
  macKeyRefused,
  signingKeyRefused,
  toEncryptionContext,
} from "./common.js";

type K = typeof import("@aws-sdk/client-kms");

export interface AwsKmsOptions {
  region: string;
  /** Platform key, used by health() for the encrypt/decrypt canary. */
  platformKeyId?: string;
  /**
   * The recovery region: `createTenantKey` and `createSealedStoreKey` then make a multi-Region key
   * with a replica and the same alias there, so what it sealed opens in both regions
   * (PR-FBX-110). A single-Region key already behind the alias is refused, not replaced: AWS cannot
   * convert it. Not for `createTenantMacKey`, whose id is the ARN of one region's key.
   */
  replicaRegion?: string;
  /** Tests only: how long to wait for a new replica (default 20 s). */
  replicaWaitMs?: number;
  /** Tests only: LocalStack endpoint and static credentials. */
  endpoint?: string;
  credentials?: { accessKeyId: string; secretAccessKey: string };
}

const REGIONS = new Set(["ap-south-1", "ap-south-2"]);
const TENANT = /^[A-Za-z0-9_]{1,64}$/;

/** The KMS key spec of each algorithm the platform signs with. */
const KEY_SPEC: Readonly<Record<string, string>> = {
  [SIGN_ALG]: "ECC_NIST_P256",
  [KMS_HTTP_SIGNATURE_ALG]: "ECC_NIST_EDWARDS25519",
};

export class AwsKms implements KmsPort {
  readonly descriptor: AdapterDescriptor = {
    port: "KMS",
    adapter: "aws-kms",
    residency: "IN",
    maxDataClass: "SECRET",
  };

  private constructor(
    private readonly o: AwsKmsOptions,
    private readonly k: K,
    private readonly client: InstanceType<K["KMSClient"]>,
    private readonly multiRegion: AwsMultiRegionKeys,
  ) {}

  static async create(o: AwsKmsOptions): Promise<AwsKms> {
    if (!REGIONS.has(o.region))
      throw new PortError("IPB-PORT-005", "KMS", {
        adapter: "aws-kms",
        detail: `region ${o.region} is not an India region (residency IN)`,
      });
    if (
      o.replicaRegion !== undefined &&
      (!REGIONS.has(o.replicaRegion) || o.replicaRegion === o.region)
    )
      throw new PortError("IPB-PORT-005", "KMS", {
        adapter: "aws-kms",
        detail: `replica region ${o.replicaRegion} is not the other India region (residency IN)`,
      });
    const k = await import("@aws-sdk/client-kms");
    const clientFor = (region: string) =>
      new k.KMSClient({
        region,
        maxAttempts: 3,
        ...(o.endpoint ? { endpoint: o.endpoint } : {}),
        ...(o.credentials ? { credentials: o.credentials } : {}),
      });
    const client = clientFor(o.region);
    return new AwsKms(
      o,
      k,
      client,
      new AwsMultiRegionKeys(k, o.region, client, clientFor, o.replicaWaitMs),
    );
  }

  private name(e: unknown): string {
    return (e as { name?: string })?.name ?? "";
  }

  async encrypt(keyId: string, plaintext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array> {
    const ctx = toEncryptionContext(aad);
    const r = await this.client.send(
      new this.k.EncryptCommand({
        KeyId: keyId,
        Plaintext: plaintext,
        ...(ctx ? { EncryptionContext: ctx } : {}),
      }),
    );
    return r.CiphertextBlob as Uint8Array;
  }

  async decrypt(keyId: string, ciphertext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array> {
    const ctx = toEncryptionContext(aad);
    try {
      const r = await this.client.send(
        new this.k.DecryptCommand({
          KeyId: keyId,
          CiphertextBlob: ciphertext,
          ...(ctx ? { EncryptionContext: ctx } : {}),
        }),
      );
      return r.Plaintext as Uint8Array;
    } catch (e) {
      const n = this.name(e);
      if (n === "KMSInvalidStateException") throw decryptRefused("aws-kms", "pending_deletion");
      if (n === "InvalidCiphertextException" || n === "IncorrectKeyException")
        throw decryptRefused("aws-kms", "integrity");
      // Everything else (outage, throttling, access) fails closed too: no plaintext fallback.
      throw decryptRefused("aws-kms", "unavailable");
    }
  }

  async generateDataKey(keyId: string, aad?: Uint8Array): Promise<DataKey> {
    requireDataKeyContext("aws-kms", aad);
    const ctx = toEncryptionContext(aad);
    const r = await this.client.send(
      new this.k.GenerateDataKeyCommand({
        KeyId: keyId,
        KeySpec: "AES_256",
        ...(ctx ? { EncryptionContext: ctx } : {}),
      }),
    );
    return {
      plaintext: r.Plaintext as Uint8Array,
      ciphertext: r.CiphertextBlob as Uint8Array,
      keyId,
    };
  }

  /**
   * A signing call refused by AWS, mapped so that it fails closed with a reason: an unknown key, a
   * key that is not an ECDSA P-256 signing key, or (IPB-KMS-001) a key AWS will not use now.
   */
  private signingRefused(e: unknown): PortError {
    if (e instanceof PortError) return e;
    const n = this.name(e);
    if (n === "NotFoundException") return signingKeyRefused("aws-kms", "key_unknown");
    if (n === "InvalidKeyUsageException" || n === "UnsupportedOperationException")
      return signingKeyRefused("aws-kms", "not_a_signing_key");
    return new PortError("IPB-KMS-001", "KMS", {
      adapter: "aws-kms",
      meta: {
        reason:
          n === "KMSInvalidStateException" || n === "DisabledException"
            ? "disabled"
            : "unavailable",
      },
    });
  }

  /**
   * ES256: the digest is computed here and signed with MessageType DIGEST (C-14, PL1-D-09). Ed25519
   * for RFC 9421 (C-40) signs the raw message, as RFC 8032 has no digest form.
   */
  private signInput(message: Uint8Array, alg: string) {
    return alg === KMS_HTTP_SIGNATURE_ALG
      ? ({ Message: message, MessageType: "RAW", SigningAlgorithm: "ED25519_SHA_512" } as const)
      : ({
          Message: sha256(message),
          MessageType: "DIGEST",
          SigningAlgorithm: "ECDSA_SHA_256",
        } as const);
  }

  async sign(keyId: string, message: Uint8Array, alg: string): Promise<Uint8Array> {
    checkSignAlg("aws-kms", alg);
    checkSignLength("aws-kms", message, alg);
    let r: { Signature?: Uint8Array | undefined };
    try {
      r = await this.client.send(
        new this.k.SignCommand({ KeyId: keyId, ...this.signInput(message, alg) }),
      );
    } catch (e) {
      throw this.signingRefused(e);
    }
    if (!(r.Signature instanceof Uint8Array) || r.Signature.byteLength === 0)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: { reason: "unavailable" },
      });
    return r.Signature;
  }

  /**
   * The key ARN: AWS KMS asymmetric keys never rotate in place, so the ARN always names one public
   * key (R1-D-426 (b)). Refuses a key that is not an enabled SIGN_VERIFY key of the algorithm.
   */
  async pinSigningKey(keyId: string, alg: string = SIGN_ALG): Promise<string> {
    let m: {
      Arn?: string | undefined;
      KeyUsage?: string | undefined;
      KeySpec?: string | undefined;
      KeyState?: string | undefined;
    };
    try {
      m =
        (await this.client.send(new this.k.DescribeKeyCommand({ KeyId: keyId }))).KeyMetadata ?? {};
    } catch (e) {
      throw this.signingRefused(e);
    }
    if (m.KeyUsage !== "SIGN_VERIFY" || m.KeySpec !== KEY_SPEC[alg])
      throw signingKeyRefused("aws-kms", "not_a_signing_key");
    if (m.KeyState !== "Enabled")
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: { reason: "disabled" },
      });
    if (!m.Arn) throw signingKeyRefused("aws-kms", "key_unknown");
    return m.Arn;
  }

  async verify(
    keyId: string,
    message: Uint8Array,
    signature: Uint8Array,
    alg: string,
  ): Promise<boolean> {
    if (!(alg in KEY_SPEC)) return false;
    try {
      const r = await this.client.send(
        new this.k.VerifyCommand({
          KeyId: keyId,
          Signature: signature,
          ...this.signInput(message, alg),
        }),
      );
      return r.SignatureValid === true;
    } catch (e) {
      if (this.name(e) === "KMSInvalidSignatureException") return false;
      throw e;
    }
  }

  async getPublicKey(keyId: string): Promise<Uint8Array> {
    let r: { PublicKey?: Uint8Array | undefined };
    try {
      r = await this.client.send(new this.k.GetPublicKeyCommand({ KeyId: keyId }));
    } catch (e) {
      throw this.signingRefused(e);
    }
    if (!(r.PublicKey instanceof Uint8Array))
      throw signingKeyRefused("aws-kms", "not_a_signing_key");
    return r.PublicKey;
  }

  /** One CMK per tenant holding REGULATED fields (C-15); idempotent through its alias. */
  async createTenantKey(tenantId: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "aws-kms",
        detail: "invalid tenant id",
      });
    return this.aliasedKey(
      `alias/ipb/tenant/${tenantId}`,
      `Tenant key for REGULATED fields (C-15)`,
      [
        { TagKey: "ipb:tenant_id", TagValue: tenantId },
        { TagKey: "ipb:purpose", TagValue: "tenant-regulated" },
      ],
    );
  }

  /**
   * A data key made and opened under the key for this tenant, by the two calls that sealing and
   * opening use, then asked for another tenant, which a grant with the tenant's encryption context
   * refuses (PR-FBX-917). The key may be in the tenant's own account.
   */
  async tenantKeyStatus(keyId: string, tenantId: string): Promise<TenantKeyStatus> {
    const own = await this.tryDataKey(keyId, tenantId);
    if (own !== "usable") return { status: own, boundToTenant: null };
    const other = await this.tryDataKey(keyId, PLATFORM_KMS_TENANT);
    return {
      status: "usable",
      boundToTenant: other === "refused" ? true : other === "usable" ? false : null,
    };
  }

  private async tryDataKey(keyId: string, tenantId: string): Promise<TenantKeyStatus["status"]> {
    const EncryptionContext = { tenant_id: tenantId, purpose: "health" };
    try {
      const k = await this.client.send(
        new this.k.GenerateDataKeyCommand({
          KeyId: keyId,
          KeySpec: "AES_256",
          EncryptionContext,
        }),
      );
      const { Plaintext } = await this.client.send(
        new this.k.DecryptCommand({
          KeyId: keyId,
          CiphertextBlob: k.CiphertextBlob,
          EncryptionContext,
        }),
      );
      k.Plaintext?.fill(0);
      Plaintext?.fill(0);
      return "usable";
    } catch (e) {
      const n = this.name(e);
      if (n === "AccessDeniedException") return "refused";
      if (n === "NotFoundException" || n === "InvalidArnException") return "unknown";
      if (n === "DisabledException" || n === "KMSInvalidStateException") return "disabled";
      return "away";
    }
  }

  /** `CreateKey` with `Origin: EXTERNAL` and the parameters for the tenant's material. */
  async startKeyImport(tenantId: string): Promise<TenantKeyImport> {
    if (!TENANT.test(tenantId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "aws-kms",
        detail: "invalid tenant id",
      });
    const c = await this.client.send(
      new this.k.CreateKeyCommand({
        KeySpec: "SYMMETRIC_DEFAULT",
        KeyUsage: "ENCRYPT_DECRYPT",
        Origin: "EXTERNAL",
        Description: "Tenant key with the tenant's own material (PR-FBX-917)",
        Tags: [
          { TagKey: "ipb:tenant_id", TagValue: tenantId },
          { TagKey: "ipb:purpose", TagValue: "tenant-imported" },
        ],
      }),
    );
    const keyId = c.KeyMetadata?.Arn as string;
    const g = await this.client.send(
      new this.k.GetParametersForImportCommand({
        KeyId: keyId,
        WrappingAlgorithm: KEY_IMPORT_ALG,
        WrappingKeySpec: "RSA_4096",
      }),
    );
    if (!g.PublicKey || !g.ImportToken || !g.ParametersValidTo)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: { reason: "unavailable" },
      });
    return {
      keyId,
      publicKey: g.PublicKey,
      importToken: g.ImportToken,
      algorithm: KEY_IMPORT_ALG,
      until: g.ParametersValidTo.toISOString(),
    };
  }

  async finishKeyImport(
    keyId: string,
    d: { wrapped: Uint8Array; importToken: Uint8Array },
  ): Promise<void> {
    try {
      await this.client.send(
        new this.k.ImportKeyMaterialCommand({
          KeyId: keyId,
          EncryptedKeyMaterial: d.wrapped,
          ImportToken: d.importToken,
          ExpirationModel: "KEY_MATERIAL_DOES_NOT_EXPIRE",
        }),
      );
    } catch (e) {
      const n = this.name(e);
      const theirs =
        /^(InvalidCiphertext|IncorrectKeyMaterial|InvalidImportToken|ExpiredImportToken|KMSInvalidState|Validation)Exception$/;
      throw theirs.test(n)
        ? new PortError("IPB-PORT-003", "KMS", {
            adapter: "aws-kms",
            detail: "the KMS did not take this key material",
            meta: { reason: "material_refused" },
          })
        : new PortError("IPB-KMS-001", "KMS", {
            adapter: "aws-kms",
            meta: { reason: "unavailable" },
          });
    }
  }

  /** The tenant's own CMK for one sealed store (PR-EQ-027); idempotent through its alias. */
  async createSealedStoreKey(tenantId: string, store: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId) || !SEALED_STORE_NAME.test(store))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "aws-kms",
        detail: "invalid tenant id or sealed store name",
      });
    return this.aliasedKey(
      `alias/ipb/sealed/${store}/${tenantId}`,
      `Tenant key for one sealed store (PR-EQ-027)`,
      [
        { TagKey: "ipb:tenant_id", TagValue: tenantId },
        { TagKey: "ipb:purpose", TagValue: "tenant-sealed" },
        { TagKey: "ipb:sealed_store", TagValue: store },
      ],
    );
  }

  /** A symmetric CMK with yearly rotation behind `alias`; the one there already, if any. */
  private async aliasedKey(
    alias: string,
    description: string,
    tags: { TagKey: string; TagValue: string }[],
  ): Promise<{ keyId: string }> {
    if (this.o.replicaRegion)
      return this.multiRegion.ensure(alias, this.o.replicaRegion, description, tags);
    try {
      const d = await this.client.send(new this.k.DescribeKeyCommand({ KeyId: alias }));
      return { keyId: d.KeyMetadata?.KeyId as string };
    } catch (e) {
      if (this.name(e) !== "NotFoundException") throw e;
    }
    const c = await this.client.send(
      new this.k.CreateKeyCommand({
        KeySpec: "SYMMETRIC_DEFAULT",
        KeyUsage: "ENCRYPT_DECRYPT",
        Description: description,
        Tags: tags,
      }),
    );
    const keyId = c.KeyMetadata?.KeyId as string;
    await this.client.send(new this.k.EnableKeyRotationCommand({ KeyId: keyId }));
    await this.client.send(new this.k.CreateAliasCommand({ AliasName: alias, TargetKeyId: keyId }));
    return { keyId };
  }

  /**
   * HMAC-SHA256 with `GenerateMac` (`HMAC_SHA_256`) under an `HMAC_256` key that never leaves AWS
   * KMS (PR-FBX-90, R1-D-436). Fails closed like `sign`: an unknown key or a key of another usage
   * is refused with IPB-PORT-001 and its reason; anything else with IPB-KMS-001.
   */
  async mac(keyId: string, message: Uint8Array): Promise<Uint8Array> {
    checkMacLength("aws-kms", message);
    let r: { Mac?: Uint8Array | undefined };
    try {
      r = await this.client.send(
        new this.k.GenerateMacCommand({
          KeyId: keyId,
          Message: message,
          MacAlgorithm: "HMAC_SHA_256",
        }),
      );
    } catch (e) {
      const n = this.name(e);
      if (n === "NotFoundException") throw macKeyRefused("aws-kms", "key_unknown");
      if (
        n === "InvalidKeyUsageException" ||
        n === "UnsupportedOperationException" ||
        n === "ValidationException"
      )
        throw macKeyRefused("aws-kms", "not_a_mac_key");
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: {
          reason:
            n === "KMSInvalidStateException" || n === "DisabledException"
              ? "disabled"
              : "unavailable",
        },
      });
    }
    if (!(r.Mac instanceof Uint8Array) || r.Mac.byteLength !== 32)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: { reason: "unavailable" },
      });
    return r.Mac;
  }

  /**
   * A new `HMAC_256` key (`GENERATE_VERIFY_MAC`) for the tenant's feed pseudonyms, tagged with the
   * tenant; its ARN names exactly this key. No alias and no automatic rotation: a rotation is a
   * new key and a new epoch (PR-FBX-90, batch 63 decision 5).
   */
  async createTenantMacKey(tenantId: string): Promise<{ keyId: string }> {
    if (!TENANT.test(tenantId))
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "aws-kms",
        detail: "invalid tenant id",
      });
    const c = await this.client.send(
      new this.k.CreateKeyCommand({
        KeySpec: "HMAC_256",
        KeyUsage: "GENERATE_VERIFY_MAC",
        Description: "Tenant feed key for pseudonyms (PR-FBX-90)",
        Tags: [
          { TagKey: "ipb:tenant_id", TagValue: tenantId },
          { TagKey: "ipb:purpose", TagValue: "tenant-feed-mac" },
        ],
      }),
    );
    const keyId = c.KeyMetadata?.Arn ?? c.KeyMetadata?.KeyId;
    if (!keyId)
      throw new PortError("IPB-KMS-001", "KMS", {
        adapter: "aws-kms",
        meta: { reason: "unavailable" },
      });
    return { keyId };
  }

  /**
   * Schedule deletion exactly 30 days ahead. The R5 maker-checker approval with its 72 h delay, the
   * tenant's purge instruction and the legal-hold check happen before this call (C-15). For a
   * multi-Region key every copy is scheduled, and the date is the day the last one is gone.
   */
  async scheduleKeyDeletion(keyId: string, days: number): Promise<{ deletionDate: string }> {
    checkDeletionDays("aws-kms", days);
    if (isMultiRegionKeyId(keyId))
      return {
        deletionDate: (await this.multiRegion.scheduleDeletion(keyId, REGIONS)).toISOString(),
      };
    const r = await this.client.send(
      new this.k.ScheduleKeyDeletionCommand({ KeyId: keyId, PendingWindowInDays: 30 }),
    );
    return {
      deletionDate: (r.DeletionDate ?? new Date(Date.now() + 30 * 86_400_000)).toISOString(),
    };
  }

  async listAlgorithms(): Promise<string[]> {
    return [...KMS_ALGORITHMS];
  }

  async health(): Promise<PortHealth> {
    const t = Date.now();
    try {
      if (this.o.platformKeyId) {
        const probe = new TextEncoder().encode("ipb-kms-canary");
        const aad = HEALTH_CONTEXT();
        const ct = await this.encrypt(this.o.platformKeyId, probe, aad);
        await this.decrypt(this.o.platformKeyId, ct, aad);
      } else await this.client.send(new this.k.ListKeysCommand({ Limit: 1 }));
      return { status: "up", latency_ms: Date.now() - t, checked_at: new Date().toISOString() };
    } catch {
      return { status: "down", latency_ms: Date.now() - t, checked_at: new Date().toISOString() };
    }
  }
}
