// KMS contract legs (PL2 plan §6.2). Hermetic: LocalStack 4.12.0 for AWS KMS (it signs
// MessageType DIGEST correctly, PL2-D-29) and OpenBao 2.7.1 Transit. Re-runs the PL1 field
// envelope and the @IPB-02-AT-15 anchor signature path against both adapters, and the C-22 signing
// cases for regulated events and approvals (OWNER-KMS-SIGN-01, R1-D-426; `kmsSigningContractCases`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditService, verifyAnchorFile, type AnchorFile } from "@infrabyx/audit";
import type { KmsPort, StoragePort } from "@infrabyx/contracts/ports";
import { newId, randomBytes, sha256, toHex, wrapKeyMaterialForTest } from "@infrabyx/crypto";
import { FieldCrypto, SealedFieldCrypto, fieldCryptoForTenant } from "@infrabyx/tenancy";
import {
  MemoryStorage,
  defineContractSuite,
  kmsMacContractCases,
  kmsSigningContractCases,
  startPostgres,
  startService,
  withTenant,
  type StartedService,
  type TestDatabase,
} from "@infrabyx/testing";
import { AwsKms } from "../aws-kms.js";
import { kmsContext } from "../common.js";
import { VaultTransit } from "../vault-transit.js";

const ROOT = toHex(randomBytes(16));
const creds = { accessKeyId: "test", secretAccessKey: "test" };
let ls: StartedService;
let bao: StartedService;
let db: TestDatabase;
// LocalStack 4.12.0 makes no Ed25519 key, so `aws-kms` runs that case in `aws-http-signing.test.ts`.
const keys: Record<"aws" | "vault", { symmetric: string; signing: string; http?: string }> = {
  aws: { symmetric: "", signing: "" },
  vault: { symmetric: "platform", signing: "anchor-signing", http: "product-requests" },
};

/** LocalStack's account; a key id in it that does not exist. */
const NO_AWS_KEY = "arn:aws:kms:ap-south-1:000000000000:key/00000000-0000-4000-8000-000000000000";

async function awsSigningKey(): Promise<string> {
  const { KMSClient, CreateKeyCommand } = await import("@aws-sdk/client-kms");
  const kms = new KMSClient({ region: "ap-south-1", endpoint: lsUrl(), credentials: creds });
  return (
    await kms.send(new CreateKeyCommand({ KeySpec: "ECC_NIST_P256", KeyUsage: "SIGN_VERIFY" }))
  ).KeyMetadata!.KeyId!;
}

async function vaultSigningKey(): Promise<string> {
  const name = `sign-rot-${toHex(randomBytes(4))}`;
  await vaultApi("POST", `/v1/transit/keys/${name}`, { type: "ecdsa-p256" });
  return name;
}

const lsUrl = () => `http://${ls.host}:${ls.ports[4566]}`;
const baoUrl = () => `http://${bao.host}:${bao.ports[8200]}`;
async function vaultApi(method: string, path: string, body?: unknown) {
  const r = await fetch(`${baoUrl()}${path}`, {
    method,
    headers: { "X-Vault-Token": ROOT, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`);
}

beforeAll(async () => {
  [ls, bao, db] = await Promise.all([
    startService("localstack", { ports: [4566], env: { SERVICES: "kms" }, readyLog: /Ready\./ }),
    startService("openbao", {
      ports: [8200],
      command: ["server", "-dev", `-dev-root-token-id=${ROOT}`, "-dev-listen-address=0.0.0.0:8200"],
      readyLog: /post-unseal setup complete/,
      configure: (c) => c.withAddedCapabilities("IPC_LOCK"),
    }),
    startPostgres(),
  ]);
  const { KMSClient, CreateKeyCommand } = await import("@aws-sdk/client-kms");
  const kms = new KMSClient({ region: "ap-south-1", endpoint: lsUrl(), credentials: creds });
  keys.aws.symmetric = (await kms.send(new CreateKeyCommand({}))).KeyMetadata!.KeyId!;
  keys.aws.signing = (
    await kms.send(new CreateKeyCommand({ KeySpec: "ECC_NIST_P256", KeyUsage: "SIGN_VERIFY" }))
  ).KeyMetadata!.KeyId!;
  await vaultApi("POST", "/v1/sys/mounts/transit", { type: "transit" });
  await vaultApi("POST", "/v1/transit/keys/platform", { type: "aes256-gcm96" });
  await vaultApi("POST", "/v1/transit/keys/anchor-signing", { type: "ecdsa-p256" });
  await vaultApi("POST", "/v1/transit/keys/product-requests", { type: "ed25519" });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_k', 'LD', 'K'), ('tnt_ka', 'LD', 'KA'), ('tnt_kv', 'LD', 'KV')",
  );
});
afterAll(async () => {
  await Promise.all([ls?.stop(), bao?.stop(), db?.end()]);
});

const withKeys = <P extends KmsPort>(p: P, k: { symmetric: string; signing: string }) =>
  Object.assign(p, { contractKeys: k });
const aws = async () =>
  withKeys(
    await AwsKms.create({ region: "ap-south-1", endpoint: lsUrl(), credentials: creds }),
    keys.aws,
  );
const vault = async () =>
  withKeys(
    new VaultTransit({
      address: baoUrl(),
      auth: { kind: "token", token: ROOT },
      allowLoopbackHttp: true,
    }),
    keys.vault,
  );

const cases = (k: () => { symmetric: string; signing: string }, anchorTenant: string) => [
  {
    name: "a wrong AAD, or a missing one, is refused with IPB-KMS-001 (integrity)",
    async run(p: KmsPort) {
      const aad = kmsContext({ tenant_id: "tnt_k", purpose: "field" });
      const ct = await p.encrypt(k().symmetric, new TextEncoder().encode("x"), aad);
      for (const bad of [kmsContext({ tenant_id: "tnt_other", purpose: "field" }), undefined])
        await expect(p.decrypt(k().symmetric, ct, bad)).rejects.toMatchObject({
          code: "IPB-KMS-001",
          meta: { reason: "integrity" },
        });
    },
  },
  {
    name: "a data key bound to its AAD round-trips; the plaintext key is 32 bytes",
    async run(p: KmsPort) {
      const aad = kmsContext({ tenant_id: "tnt_k", purpose: "field" });
      const dk = await p.generateDataKey(k().symmetric, aad);
      expect(dk.plaintext.byteLength).toBe(32);
      expect(toHex(await p.decrypt(k().symmetric, dk.ciphertext, aad))).toBe(toHex(dk.plaintext));
    },
  },
  {
    name: "data keys need the C-14 context; a wrong tenant or purpose fails closed (PL2-D-50)",
    async run(p: KmsPort) {
      await expect(p.generateDataKey(k().symmetric)).rejects.toMatchObject({
        code: "IPB-PORT-003",
      });
      await expect(
        p.generateDataKey(k().symmetric, new TextEncoder().encode('{"tenant_id":"tnt_k"}')),
      ).rejects.toMatchObject({ code: "IPB-PORT-003" });
      const dk = await p.generateDataKey(
        k().symmetric,
        kmsContext({ tenant_id: "tnt_k", purpose: "field" }),
      );
      for (const bad of [
        { tenant_id: "tnt_x", purpose: "field" },
        { tenant_id: "tnt_k", purpose: "health" },
      ] as const)
        await expect(
          p.decrypt(k().symmetric, dk.ciphertext, kmsContext(bad)),
        ).rejects.toMatchObject({
          code: "IPB-KMS-001",
          meta: { reason: "integrity" },
        });
    },
  },
  {
    name: "PL1 field encryption round-trips through the adapter and binds the field location",
    async run(p: KmsPort) {
      const fc = new FieldCrypto({ kms: p, keyIdFor: () => k().symmetric });
      const at = { table: "cases.party", column: "pan", rowId: "pty_1" };
      const sealed = await fc.encryptField("tnt_k", "REGULATED", "ABCDE1234F", at);
      expect(fc.formatVersion(sealed)).toBe(2);
      expect(await fc.decryptFieldText("tnt_k", sealed, at)).toBe("ABCDE1234F");
      await expect(
        fc.decryptFieldText("tnt_k", sealed, { ...at, rowId: "pty_2" }),
      ).rejects.toThrow();
    },
  },
  {
    name: "an unapproved algorithm never signs; listAlgorithms names the approved set",
    async run(p: KmsPort) {
      await expect(
        p.sign(k().signing, new Uint8Array([1]), "rsa-pss-sha256"),
      ).rejects.toMatchObject({
        code: "IPB-PORT-001",
      });
      expect(await p.listAlgorithms()).toEqual([
        "aes-256-gcm",
        "ecdsa-p256-sha256",
        "hmac-sha-256",
        "http-signature-ed25519",
      ]);
      expect(
        await p.verify(
          k().signing,
          new Uint8Array([1]),
          new Uint8Array([0x30, 0]),
          "ecdsa-p256-sha256",
        ),
      ).toBe(false);
    },
  },
  {
    name: "tenant keys are created once per tenant (C-15)",
    async run(p: KmsPort) {
      const a = await p.createTenantKey("tnt_k");
      expect((await p.createTenantKey("tnt_k")).keyId).toBe(a.keyId);
      const ct = await p.encrypt(
        a.keyId,
        new TextEncoder().encode("r"),
        kmsContext({ tenant_id: "tnt_k", purpose: "field" }),
      );
      expect(ct.byteLength).toBeGreaterThan(0);
      await expect(p.createTenantKey("bad tenant")).rejects.toMatchObject({ code: "IPB-PORT-003" });
    },
  },
  {
    name: "PR-EQ-027 a sealed store has its own key; a missing one is refused and never made",
    async run(p: KmsPort) {
      const [t, u] = [newId("tnt"), newId("tnt")];
      const at = { table: "posh.complaint", column: "body", rowId: "cmp_1" };
      const sealed = new SealedFieldCrypto(p, t, "posh");
      const refused = { code: "IPB-KMS-001" };
      // Twice: the first refusal must not have made the key.
      for (let i = 0; i < 2; i++)
        await expect(sealed.encryptField(t, "REGULATED", "x", at)).rejects.toMatchObject(refused);
      const a = await p.createSealedStoreKey!(t, "posh");
      expect((await p.createSealedStoreKey!(t, "posh")).keyId).toBe(a.keyId);
      const ids = [
        a.keyId,
        (await p.createSealedStoreKey!(t, "legal")).keyId,
        (await p.createSealedStoreKey!(u, "posh")).keyId,
        (await p.createTenantKey(t)).keyId,
      ];
      expect(new Set(ids).size).toBe(4);
      const s = await sealed.encryptField(t, "REGULATED", "statement", at);
      expect(await sealed.decryptFieldText(t, s, at)).toBe("statement");
      // Its ciphertext under any of the tenant's other key ids is refused by the KMS itself.
      const first = fieldCryptoForTenant(p, t);
      await expect(first.decryptField(t, { ...s, keyId: first.keyId }, at)).rejects.toThrow();
      const legal = new SealedFieldCrypto(p, t, "legal");
      await expect(legal.decryptField(t, { ...s, keyId: legal.keyId }, at)).rejects.toMatchObject(
        refused,
      );
      for (const bad of ["Posh", "p", "a-b"])
        await expect(p.createSealedStoreKey!(t, bad)).rejects.toMatchObject({
          code: "IPB-PORT-003",
        });
    },
  },
  {
    name: "key deletion is scheduled exactly 30 days ahead, never sooner (C-15)",
    method: "scheduleKeyDeletion",
    invoke: (p: KmsPort) => p.scheduleKeyDeletion("x", 30),
    async run(p: KmsPort) {
      await expect(p.scheduleKeyDeletion(k().symmetric, 7)).rejects.toMatchObject({
        code: "IPB-PORT-003",
      });
      const { keyId } = await p.createTenantKey(`tnt_del_${toHex(randomBytes(3))}`);
      const { deletionDate } = await p.scheduleKeyDeletion(keyId, 30);
      expect(Date.parse(deletionDate) - Date.now()).toBeGreaterThan(29 * 86_400_000);
      await expect(p.encrypt(keyId, new Uint8Array([1]))).rejects.toThrow();
    },
  },
  {
    name: "@IPB-02-AT-15 anchors signed through the adapter verify with the public key alone",
    async run(p: KmsPort) {
      const storage = new MemoryStorage();
      const svc = new AuditService({
        kernel: db.kernel,
        sink: db.audit,
        product: "LD",
        storage: storage as unknown as StoragePort,
        kms: p,
        anchorKeyId: k().signing,
      });
      const c = withTenant(anchorTenant);
      await db.kernel.mutate(c, (tx) =>
        db.audit.record(tx, {
          action: "cases.case.update",
          resourceType: "case",
          resourceId: `r_${toHex(randomBytes(3))}`,
          after: { v: 1 },
        }),
      );
      const today = new Date().toISOString().slice(0, 10);
      const file = await svc.writeAnchor(
        withTenant(anchorTenant, ["SVC_AUDIT"], {
          principal: { id: "svc_audit", type: "service" },
        }),
        today,
      );
      const pub = await p.getPublicKey(k().signing);
      expect(verifyAnchorFile(file, pub)).toBe(true);
      expect(verifyAnchorFile({ ...file, head_hash: "0".repeat(64) } as AnchorFile, pub)).toBe(
        false,
      );
      // The adapter's own verify agrees with the public-key check.
      const msg = new TextEncoder().encode("anchor");
      const sig = await p.sign(k().signing, msg, "ecdsa-p256-sha256");
      expect(await p.verify(k().signing, msg, sig, "ecdsa-p256-sha256")).toBe(true);
      expect(await p.verify(k().signing, sha256(msg), sig, "ecdsa-p256-sha256")).toBe(false);
    },
  },
];

describe("@IPB-01-15 KMS hermetic leg: aws-kms on LocalStack 4.12.0", () => {
  defineContractSuite(
    "KMS",
    aws,
    [
      ...cases(() => keys.aws, "tnt_ka"),
      ...kmsSigningContractCases(() => ({
        ...keys.aws,
        unknown: [NO_AWS_KEY, "alias/ipb-no-such-signing-key"],
        // AWS asymmetric keys never rotate in place: a rotation is a new key and a new kid.
        rotation: { key: awsSigningKey, rotate: () => awsSigningKey() },
      })),
      ...kmsMacContractCases(() => ({
        tenant: "tnt_ka",
        symmetric: keys.aws.symmetric,
        signing: keys.aws.signing,
        unknown: [NO_AWS_KEY],
      })),
    ],
    { leg: "hermetic" },
  );

  it("pins a signing key to its ARN and refuses a symmetric key (not_a_signing_key)", async () => {
    const p = await aws();
    expect(await p.pinSigningKey(keys.aws.signing)).toMatch(
      new RegExp(`^arn:aws:kms:ap-south-1:\\d{12}:key/${keys.aws.signing}$`),
    );
    await expect(p.pinSigningKey(keys.aws.symmetric)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "not_a_signing_key" },
    });
    await expect(p.pinSigningKey(NO_AWS_KEY)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "key_unknown" },
    });
  });

  it("takes a tenant's own wrapped material, and no other (PR-FBX-917)", async () => {
    const p = await aws();
    const t = `tnt_im_${toHex(randomBytes(3))}`;
    const g = await p.startKeyImport(t);
    expect(g).toMatchObject({ algorithm: "RSAES_OAEP_SHA_256" });
    expect(Date.parse(g.until)).toBeGreaterThan(Date.now());
    // Without its material the key opens nothing.
    expect((await p.tenantKeyStatus(g.keyId, t)).status).not.toBe("usable");
    await expect(
      p.finishKeyImport(g.keyId, { wrapped: randomBytes(512), importToken: g.importToken }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^IPB-/) });
    const wrapped = wrapKeyMaterialForTest(randomBytes(32), g.publicKey);
    await p.finishKeyImport(g.keyId, { wrapped, importToken: g.importToken });
    expect((await p.tenantKeyStatus(g.keyId, t)).status).toBe("usable");
    expect((await p.tenantKeyStatus(NO_AWS_KEY, t)).status).toBe("unknown");
  });

  it("a tenant key's replica opens the ciphertext in the recovery region, until it is deleted (PR-FBX-110)", async () => {
    const o = { endpoint: lsUrl(), credentials: creds };
    const home = await AwsKms.create({ ...o, region: "ap-south-1", replicaRegion: "ap-south-2" });
    const dr = await AwsKms.create({ ...o, region: "ap-south-2" });
    const t = `tnt_dr_${toHex(randomBytes(3))}`;
    const { keyId } = await home.createTenantKey(t);
    expect(await home.createTenantKey(t)).toEqual({ keyId });
    const aad = kmsContext({ tenant_id: t, purpose: "field" });
    const dk = await home.generateDataKey(`alias/ipb/tenant/${t}`, aad);
    const open = () => dr.decrypt(`alias/ipb/tenant/${t}`, dk.ciphertext, aad);
    expect(toHex(await open())).toBe(toHex(dk.plaintext));
    await home.scheduleKeyDeletion(keyId, 30);
    await expect(open()).rejects.toMatchObject({ code: "IPB-KMS-001" });
  });

  it("refuses a region outside India at creation", async () => {
    await expect(AwsKms.create({ region: "eu-west-1" })).rejects.toMatchObject({
      code: "IPB-PORT-005",
    });
  });

  it("an unreachable KMS fails closed with IPB-KMS-001 (no plaintext fallback)", async () => {
    const down = await AwsKms.create({
      region: "ap-south-1",
      endpoint: "http://127.0.0.1:9",
      credentials: creds,
    });
    await expect(down.decrypt(keys.aws.symmetric, new Uint8Array(64))).rejects.toMatchObject({
      code: "IPB-KMS-001",
      meta: { reason: "unavailable" },
    });
    expect((await down.health()).status).toBe("down");
  });
});

describe("@IPB-01-15 KMS hermetic leg: vault-transit on OpenBao 2.7.1", () => {
  defineContractSuite(
    "KMS",
    vault,
    [
      ...cases(() => keys.vault, "tnt_kv"),
      ...kmsSigningContractCases(() => ({
        ...keys.vault,
        unknown: ["no-such-signing-key", "anchor-signing:v99"],
        rotation: {
          key: vaultSigningKey,
          rotate: async (name) => {
            await vaultApi("POST", `/v1/transit/keys/${name}/rotate`);
            return name;
          },
        },
      })),
      ...kmsMacContractCases(() => ({
        tenant: "tnt_kv",
        symmetric: keys.vault.symmetric,
        signing: keys.vault.signing,
        unknown: ["no-such-mac-key", "no-such-mac-key:v1"],
      })),
    ],
    { leg: "hermetic" },
  );

  it("a pinned id signs with its own version after a rotation, and only that version verifies", async () => {
    const v = await vault();
    const name = await vaultSigningKey();
    const v1 = await v.pinSigningKey(name);
    expect(v1).toBe(`${name}:v1`);
    await vaultApi("POST", `/v1/transit/keys/${name}/rotate`);
    expect(await v.pinSigningKey(name)).toBe(`${name}:v2`);
    expect(await v.pinSigningKey(v1)).toBe(v1);
    const msg = new TextEncoder().encode("pinned");
    const sig = await v.sign(v1, msg, "ecdsa-p256-sha256");
    expect(await v.verify(v1, msg, sig, "ecdsa-p256-sha256")).toBe(true);
    expect(await v.verify(`${name}:v2`, msg, sig, "ecdsa-p256-sha256")).toBe(false);
    expect(await v.verify(name, msg, sig, "ecdsa-p256-sha256")).toBe(true);
    expect(toHex(await v.getPublicKey(v1))).not.toBe(toHex(await v.getPublicKey(`${name}:v2`)));
    await expect(v.getPublicKey(`${name}:v3`)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "key_version_unknown" },
    });
    await expect(v.sign(`${name}:v3`, msg, "ecdsa-p256-sha256")).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "key_version_unknown" },
    });
  });

  it("signatures from a rotated key version still verify", async () => {
    const v = await vault();
    const msg = new TextEncoder().encode("before rotation");
    const sig = await v.sign("anchor-signing", msg, "ecdsa-p256-sha256");
    await vaultApi("POST", "/v1/transit/keys/anchor-signing/rotate");
    expect(await v.verify("anchor-signing", msg, sig, "ecdsa-p256-sha256")).toBe(true);
  });
});
