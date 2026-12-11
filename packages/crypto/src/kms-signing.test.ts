// OWNER-KMS-SIGN-01 (R1-D-426): the KMS signing helpers on LocalKms and on stub ports. The same
// paths run against AWS KMS (LocalStack) and Vault Transit (OpenBao) in the connectors contract legs.
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PortError } from "@infrabyx/contracts/errors";
import { KMS_SIGN_MAX_BYTES, type KmsPort } from "@infrabyx/contracts/ports";
import {
  LocalKms,
  MemoryReplayStore,
  RegulatedKeyRing,
  assertSigningKey,
  kmsRegulatedSigner,
  kmsVerifyKey,
  pinnedSigningKeyId,
  signRegulatedMessage,
  verifyRegulatedMessage,
} from "./index.js";

const SIGNING = "local:sign:regulated-test";
const event = {
  specversion: "1.0",
  id: "e1",
  source: "//infrabyx.in/test",
  type: "in.infrabyx.risk.LimitBreached.v1",
  data: { limit_id: "lim_1", update_seq: 1 },
};

/** A KMS port whose methods are LocalKms's, with some replaced. */
const stub = (over: Partial<KmsPort>): KmsPort => Object.assign(new LocalKms(), over);

describe("KMS signing helpers (OWNER-KMS-SIGN-01)", () => {
  it("kmsRegulatedSigner signs under the pinned kid; kmsVerifyKey's ring verifies it", async () => {
    const kms = new LocalKms();
    const signer = await kmsRegulatedSigner(kms, SIGNING);
    expect(signer.kid).toBe(SIGNING);
    const jws = await signRegulatedMessage({ event, kid: signer.kid, sign: signer.sign });
    const notAfter = new Date(Date.now() + 60_000);
    const vk = await kmsVerifyKey(kms, signer.kid, { notAfter });
    expect(vk.notAfter).toBe(notAfter);
    expect(vk.notBefore).toBeUndefined();
    const r = await verifyRegulatedMessage(event, jws, {
      keys: new RegulatedKeyRing([vk]),
      replay: new MemoryReplayStore(),
    });
    expect(r).toMatchObject({ ok: true, kid: SIGNING });
  });

  it("uses pinSigningKey's id as the kid, and the key id itself without pinning", async () => {
    const pinned = stub({ pinSigningKey: async (k) => `${k}:v7` });
    expect(await pinnedSigningKeyId(pinned, "k")).toBe("k:v7");
    // An adapter outside the platform with no pinning (the method is optional on the port).
    const plain = Object.assign(new LocalKms(), { pinSigningKey: undefined }) as unknown as KmsPort;
    expect(await pinnedSigningKeyId(plain, "k")).toBe("k");
    const calls: string[] = [];
    const recording = stub({
      pinSigningKey: async () => SIGNING,
      sign: async (kid, m, alg) => {
        calls.push(kid);
        return new LocalKms().sign(SIGNING, m, alg);
      },
    });
    const s = await kmsRegulatedSigner(recording, "unpinned-name");
    await s.sign(new Uint8Array([1]));
    expect(calls).toEqual([SIGNING]);
  });

  it("LocalKms refuses a message over 1 MiB and a symmetric key, with typed reasons", async () => {
    const kms = new LocalKms();
    await expect(
      kms.sign(SIGNING, new Uint8Array(KMS_SIGN_MAX_BYTES + 1), "ecdsa-p256-sha256"),
    ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "message_too_large" } });
    expect(
      (await kms.sign(SIGNING, new Uint8Array(KMS_SIGN_MAX_BYTES), "ecdsa-p256-sha256")).byteLength,
    ).toBeGreaterThan(0);
    for (const call of [
      () => kms.sign("local:platform", new Uint8Array([1]), "ecdsa-p256-sha256"),
      () => kms.getPublicKey("local:platform"),
      () => kms.pinSigningKey("local:platform"),
    ])
      await expect(call()).rejects.toMatchObject({
        code: "IPB-PORT-001",
        meta: { reason: "not_a_signing_key" },
      });
    expect(await kms.pinSigningKey(SIGNING)).toBe(SIGNING);
  });

  it("assertSigningKey passes a P-256 signing key and answers its pinned kid", async () => {
    expect(await assertSigningKey(new LocalKms(), SIGNING)).toEqual({ kid: SIGNING });
  });

  it("assertSigningKey refuses a missing, a non-P-256 and a broken key, each by its reason", async () => {
    const reason = async (kms: KmsPort, keyId = SIGNING) => {
      try {
        await assertSigningKey(kms, keyId);
      } catch (e) {
        expect(e).toBeInstanceOf(PortError);
        expect((e as PortError).code).toBe("IPB-KMS-001");
        return (e as PortError).meta?.reason;
      }
      return "passed";
    };
    const unknown = new PortError("IPB-PORT-001", "KMS", { meta: { reason: "key_unknown" } });
    expect(await reason(stub({ pinSigningKey: async () => Promise.reject(unknown) }))).toBe(
      "signing_key_missing",
    );
    expect(await reason(new LocalKms(), "local:platform")).toBe("signing_key_not_p256");
    const p384 = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey;
    expect(
      await reason(
        stub({
          getPublicKey: async () => new Uint8Array(p384.export({ format: "der", type: "spki" })),
        }),
      ),
    ).toBe("signing_key_not_p256");
    expect(await reason(stub({ getPublicKey: async () => new Uint8Array([1, 2, 3]) }))).toBe(
      "signing_key_not_p256",
    );
    // A signature from another key, an empty one, or a KMS that cannot sign now.
    const other = await new LocalKms().sign(
      "local:sign:other",
      new Uint8Array([1]),
      "ecdsa-p256-sha256",
    );
    expect(await reason(stub({ sign: async () => other }))).toBe("signing_key_round_trip_failed");
    expect(await reason(stub({ sign: async () => new Uint8Array() }))).toBe(
      "signing_key_round_trip_failed",
    );
    const down = new PortError("IPB-KMS-001", "KMS", { meta: { reason: "unavailable" } });
    expect(await reason(stub({ sign: async () => Promise.reject(down) }))).toBe(
      "signing_key_round_trip_failed",
    );
  });
});
