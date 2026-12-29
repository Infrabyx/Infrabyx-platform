// The stand-in for keys that a tenant brings itself (PR-FBX-917; R1-D-754), for tests and local work
// only: `LocalKms` with a grant for each key of a tenant's own account, which the test takes back and
// gives again, and with the import of wrapped key material as AWS KMS does it.
import {
  constants,
  createPublicKey,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
  type KeyObject,
} from "node:crypto";
import { PortError } from "@infrabyx/contracts/errors";
import {
  KEY_IMPORT_ALG,
  PLATFORM_KMS_TENANT,
  TENANT_OWNED_KEY,
  type DataKey,
  type TenantKeyImport,
  type TenantKeyStatus,
} from "@infrabyx/contracts/ports";
import { aesGcmDecrypt, aesGcmEncrypt } from "./aead.js";
import { encodeKmsContext } from "./kms-context.js";
import { LocalKms } from "./local-kms.js";
import { randomBytes } from "./random.js";

const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" } as const;

/** What a tenant does with its 32 bytes and the public key of `startKeyImport`. For tests. */
export function wrapKeyMaterialForTest(material: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const key = createPublicKey({ key: Buffer.from(publicKey), format: "der", type: "spki" });
  return new Uint8Array(publicEncrypt({ key, ...OAEP }, material));
}

export class LocalOwnedKms extends LocalKms {
  /** The key and the tenant that its grant names; `*` for a grant without the tenant's context. */
  private readonly grants = new Map<string, string>();
  private readonly imports = new Map<
    string,
    { privateKey: KeyObject; token: string; material?: Uint8Array }
  >();
  /** Set it to play an outage of the KMS. */
  away = false;

  /** The tenant grants its key to the platform, for itself. */
  grant(keyRef: string, tenantId: string): void {
    this.grants.set(keyRef, tenantId);
  }
  /** The tenant takes the grant back; `grant` gives it again and every value opens again. */
  revoke(keyRef: string): void {
    this.grants.delete(keyRef);
  }

  private allow(keyId: string, aad?: Uint8Array): void {
    const refuse = (reason: string) =>
      new PortError("IPB-KMS-001", "KMS", { adapter: "local", meta: { reason } });
    if (this.away) throw refuse("unavailable");
    if (!TENANT_OWNED_KEY.test(keyId)) return;
    const to = this.grants.get(keyId);
    const tenant = aad?.byteLength
      ? (JSON.parse(new TextDecoder().decode(aad)) as { tenant_id?: string }).tenant_id
      : undefined;
    if (to === undefined || (to !== "*" && to !== tenant)) throw refuse("refused");
  }

  override async encrypt(keyId: string, plaintext: Uint8Array, aad?: Uint8Array) {
    this.allow(keyId, aad);
    const i = this.imports.get(keyId);
    if (i) return aesGcmEncrypt(this.materialOf(i), plaintext, aad);
    return super.encrypt(keyId, plaintext, aad);
  }
  override async decrypt(keyId: string, ciphertext: Uint8Array, aad?: Uint8Array) {
    this.allow(keyId, aad);
    const i = this.imports.get(keyId);
    if (i) return aesGcmDecrypt(this.materialOf(i), ciphertext, aad);
    return super.decrypt(keyId, ciphertext, aad);
  }
  override async generateDataKey(keyId: string, aad?: Uint8Array): Promise<DataKey> {
    this.allow(keyId, aad);
    return super.generateDataKey(keyId, aad);
  }

  private materialOf(i: { material?: Uint8Array }): Uint8Array {
    if (i.material) return i.material;
    throw new PortError("IPB-KMS-001", "KMS", { adapter: "local", meta: { reason: "disabled" } });
  }

  async tenantKeyStatus(keyId: string, tenantId: string): Promise<TenantKeyStatus> {
    const own = await this.tryFor(keyId, tenantId);
    if (own !== "usable") return { status: own, boundToTenant: null };
    const other = await this.tryFor(keyId, PLATFORM_KMS_TENANT);
    return { status: "usable", boundToTenant: other !== "usable" };
  }

  private async tryFor(keyId: string, tenantId: string): Promise<TenantKeyStatus["status"]> {
    const aad = encodeKmsContext({ tenant_id: tenantId, purpose: "health" });
    try {
      const k = await this.generateDataKey(keyId, aad);
      await this.decrypt(keyId, k.ciphertext, aad);
      return "usable";
    } catch (e) {
      const reason = (e as PortError).meta?.["reason"];
      return reason === "refused" ? "refused" : reason === "disabled" ? "disabled" : "away";
    }
  }

  async startKeyImport(tenantId: string): Promise<TenantKeyImport> {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
    const keyId = `local:imported:${tenantId}:${Buffer.from(randomBytes(8)).toString("hex")}`;
    const importToken = randomBytes(32);
    this.imports.set(keyId, { privateKey, token: Buffer.from(importToken).toString("hex") });
    return {
      keyId,
      publicKey: new Uint8Array(publicKey.export({ format: "der", type: "spki" })),
      importToken,
      algorithm: KEY_IMPORT_ALG,
      until: new Date(Date.now() + 86_400_000).toISOString(),
    };
  }

  async finishKeyImport(
    keyId: string,
    d: { wrapped: Uint8Array; importToken: Uint8Array },
  ): Promise<void> {
    const i = this.imports.get(keyId);
    try {
      if (!i || i.token !== Buffer.from(d.importToken).toString("hex")) throw new Error("token");
      const m = new Uint8Array(privateDecrypt({ key: i.privateKey, ...OAEP }, d.wrapped));
      if (m.byteLength !== 32) throw new Error("length");
      i.material = m;
    } catch {
      throw new PortError("IPB-PORT-003", "KMS", {
        adapter: "local",
        detail: "the KMS did not take this key material",
        meta: { reason: "material_refused" },
      });
    }
  }
}
