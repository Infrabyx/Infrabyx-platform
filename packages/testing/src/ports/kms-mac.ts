// KMS MAC contract cases for the tenant feed key (PR-FBX-90; batch 63 decision 4, R1-D-436). Every
// KMS adapter that offers `mac` passes them: `AwsKms` (LocalStack) and `VaultTransit` (OpenBao) in
// `@infrabyx/connectors`, and `LocalKms` in this package's unit suite. A product with its own KMS
// adapter runs them too.
//   1. a MAC is 32 bytes and stable for one key and message, and differs for another message;
//   2. two keys made for one tenant are two keys: the same message gives two MACs;
//   3. fail closed: an unknown key, a symmetric (encryption) key and a signing key never MAC;
//   4. an empty message, or one over `KMS_MAC_MAX_BYTES`, is refused, never truncated.
import { expect } from "vitest";
import { KMS_MAC_MAX_BYTES, type KmsPort } from "@infrabyx/contracts/ports";
import { toHex } from "@infrabyx/crypto";
import type { ContractCase } from "../contract.js";

/** The keys an adapter's MAC cases use. */
export interface KmsMacCaseKeys {
  /** A tenant whose MAC keys the cases may create. */
  tenant: string;
  /** An encryption key, which must not MAC. */
  symmetric: string;
  /** A signing key, which must not MAC. */
  signing: string;
  /** Key ids that name no key. */
  unknown: string[];
}

const utf8 = (s: string) => new TextEncoder().encode(s);

function macOf(p: KmsPort): NonNullable<KmsPort["mac"]> {
  if (!p.mac || !p.createTenantMacKey) throw new Error(`${p.descriptor.adapter} has no mac`);
  return p.mac.bind(p);
}

async function refusedWith(
  run: Promise<unknown>,
  code: string,
  reason: string | readonly string[],
): Promise<void> {
  const reasons = typeof reason === "string" ? [reason] : reason;
  const settled = await run.then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  if (settled.ok) throw new Error(`expected ${code}, got a result`);
  const e = settled.e as { code?: string; meta?: { reason?: string } };
  expect(e.code).toBe(code);
  expect(reasons).toContain(e.meta?.reason);
}

/** The MAC cases for one adapter; `k` is read when a case runs (keys made in `beforeAll`). */
export function kmsMacContractCases(k: () => KmsMacCaseKeys): Array<ContractCase<KmsPort>> {
  return [
    {
      name: "PR-FBX-90: a MAC is 32 bytes, stable for one key and message, different for another",
      async run(p) {
        const mac = macOf(p);
        const { keyId } = await p.createTenantMacKey!(k().tenant);
        const a = await mac(keyId, utf8("loan_01HZX"));
        expect(a.byteLength).toBe(32);
        expect(toHex(await mac(keyId, utf8("loan_01HZX")))).toBe(toHex(a));
        expect(toHex(await mac(keyId, utf8("loan_01HZY")))).not.toBe(toHex(a));
      },
    },
    {
      name: "PR-FBX-90: each key made for a tenant is another key (a new epoch never reuses one)",
      async run(p) {
        const mac = macOf(p);
        const one = await p.createTenantMacKey!(k().tenant);
        const two = await p.createTenantMacKey!(k().tenant);
        expect(two.keyId).not.toBe(one.keyId);
        const m = utf8("party_01HZX");
        expect(toHex(await mac(two.keyId, m))).not.toBe(toHex(await mac(one.keyId, m)));
      },
    },
    {
      name: "PR-FBX-90: fails closed: an unknown, an encryption or a signing key never MACs",
      async run(p) {
        const mac = macOf(p);
        const m = utf8("x");
        for (const id of k().unknown)
          await refusedWith(mac(id, m), "IPB-PORT-001", ["key_unknown", "key_version_unknown"]);
        await refusedWith(mac(k().symmetric, m), "IPB-PORT-001", "not_a_mac_key");
        await refusedWith(mac(k().signing, m), "IPB-PORT-001", "not_a_mac_key");
      },
    },
    {
      name: "PR-FBX-90: an empty message, or one over KMS_MAC_MAX_BYTES, is refused",
      async run(p) {
        const mac = macOf(p);
        const { keyId } = await p.createTenantMacKey!(k().tenant);
        expect((await mac(keyId, new Uint8Array(KMS_MAC_MAX_BYTES))).byteLength).toBe(32);
        await refusedWith(
          mac(keyId, new Uint8Array(KMS_MAC_MAX_BYTES + 1)),
          "IPB-PORT-003",
          "message_too_large",
        );
        await refusedWith(mac(keyId, new Uint8Array(0)), "IPB-PORT-003", "message_empty");
      },
    },
  ];
}
