// KMS signing contract cases for regulated events and approvals (OWNER-KMS-SIGN-01, R1-D-426;
// C-22, Ecosystem Spec §3.6). Every KMS adapter that signs passes them: the platform's `AwsKms`
// (LocalStack) and `VaultTransit` (OpenBao) in `@infrabyx/connectors`, and `LocalKms` in this
// package's unit suite. A product with its own KMS adapter runs them too.
//   1. a `CapitalRatioComputed` and a `LimitBreached` CloudEvent, signed with `kmsRegulatedSigner`,
//      verify with `verifyRegulatedMessage` against a ring built with `kmsVerifyKey`, under the
//      pinned `kid`;
//   2. a changed field, another key under the same `kid`, an unknown `kid` and a replay are refused;
//   3. a 64 KiB event signs and verifies; a message over 1 MiB is refused `message_too_large`;
//   4. a signature over an approval record (`signRecord`) verifies with the public key alone, and
//      not once the checker is changed;
//   5. after a rotation, a ring holding both pinned ids verifies both messages and a ring holding
//      only the new one refuses the old (`kid`);
//   7. a request between products (RFC 9421, `kmsHttpSigner`) verifies with the public key alone,
//      and neither key signs for the other's use;
//   6. fail closed: a symmetric or unknown key never signs, and `assertSigningKey` refuses it.
import { expect } from "vitest";
import {
  CAPITAL_RATIO_COMPUTED_TYPE,
  CapitalRatioComputedData,
  LIMIT_BREACHED_TYPE,
  LimitBreachedData,
} from "@infrabyx/contracts/events";
import {
  KMS_HTTP_SIGNATURE_ALG,
  KMS_SIGN_MAX_BYTES,
  type KmsPort,
} from "@infrabyx/contracts/ports";
import {
  HttpSignatureKeyRing,
  HttpSignatureVerifier,
  MemoryReplayStore,
  RegulatedKeyRing,
  assertHttpSigningKey,
  assertSigningKey,
  canonicalize,
  kmsHttpSigner,
  kmsHttpVerifyKey,
  kmsRegulatedSigner,
  kmsVerifyKey,
  localRegulatedSigner,
  signHttpRequest,
  signRecord,
  signRegulatedMessage,
  ulid,
  verifyRecord,
  verifyRegulatedMessage,
} from "@infrabyx/crypto";
import type { ContractCase } from "../contract.js";

/** The keys an adapter's signing cases use. */
export interface KmsSigningCaseKeys {
  /** An ECDSA P-256 signing key id, unpinned. */
  signing: string;
  /** A symmetric key id: it must never sign. */
  symmetric: string;
  /** Key ids that do not exist (an unknown name, an unknown pinned version); each must never sign. */
  unknown?: readonly string[];
  /** An Ed25519 key for signed requests between products (PR-OH-50); omit to skip its case. */
  http?: string;
  /**
   * Case 5: `key()` makes a fresh signing key; `rotate(keyId)` rotates it and answers the key id
   * to sign with next (Vault: the same name; AWS: a new key). Omit to skip the case.
   */
  rotation?: { key(): Promise<string>; rotate(keyId: string): Promise<string> };
}

const SOURCE = "//infrabyx.in/contract/kms-signing";
const T = "2026-12-11T09:00:00+05:30";

const envelope = (type: string, data: Record<string, unknown>): Record<string, unknown> => ({
  specversion: "1.0",
  id: ulid(),
  source: SOURCE,
  type,
  time: new Date().toISOString(),
  datacontenttype: "application/json",
  data,
});

/** A synthetic `CapitalRatioComputed` event (§6.22); its data passes the platform schema. */
export function capitalRatioComputedEvent(extra: Record<string, unknown> = {}) {
  const data = CapitalRatioComputedData.parse({
    legal_entity_id: "le_01JA0000000000000000000001",
    run_type: "QUARTERLY",
    as_of: "2026-12-31",
    run_no: 1,
    layer: "BASE",
    owned_fund_paise: 5_000_000_000,
    tier1_paise: 4_800_000_000,
    tier2_paise: 300_000_000,
    rwa_total_paise: 25_000_000_000,
    rwa_by_class: [{ class: "CAP18_1_E", rwa_paise: 25_000_000_000 }],
    crar: "0.204",
    tier1_ratio: "0.192",
    headroom: "0.054",
    rule_pack_version: "cap-2026.1",
    ...extra,
  });
  return envelope(CAPITAL_RATIO_COMPUTED_TYPE, data as Record<string, unknown>);
}

/** A synthetic `LimitBreached` event (§6.22); its data passes the platform schema. */
export function limitBreachedEvent(extra: Record<string, unknown> = {}) {
  const data = LimitBreachedData.parse({
    legal_entity_id: "le_01JA0000000000000000000001",
    limit_id: "lim_con_single",
    episode_id: "ep_01",
    update_seq: 1,
    limit_type: "REGULATORY",
    status: "OPEN",
    unit: "RATIO",
    value: "0.2134",
    limit: "0.2",
    first_breach_at: T,
    projected: false,
    citation: "RBI/DoR/2025-26/351 CON 33",
    ...extra,
  });
  return envelope(LIMIT_BREACHED_TYPE, data as Record<string, unknown>);
}

const ringFor = async (p: KmsPort, kids: readonly string[]) =>
  new RegulatedKeyRing(await Promise.all(kids.map((kid) => kmsVerifyKey(p, kid))));

/** Expect `run` to fail closed: a typed port error, never a value. */
async function failsClosed(run: () => Promise<unknown>): Promise<void> {
  let settled: unknown;
  try {
    settled = await run();
  } catch (e) {
    expect(e).toMatchObject({ name: "PortError" });
    expect(["IPB-PORT-001", "IPB-PORT-003", "IPB-KMS-001"]).toContain(
      (e as { code?: string }).code,
    );
    return;
  }
  throw new Error(`expected a refusal, got ${String(settled)}`);
}

/** The signing cases for one adapter; `k` is read when a case runs (keys made in `beforeAll`). */
export function kmsSigningContractCases(k: () => KmsSigningCaseKeys): Array<ContractCase<KmsPort>> {
  return [
    {
      name: "C-22: CapitalRatioComputed and LimitBreached signed through KMS verify under the pinned kid",
      async run(p) {
        const signer = await kmsRegulatedSigner(p, k().signing);
        if (p.pinSigningKey) expect(signer.kid).toBe(await p.pinSigningKey(k().signing));
        const ring = await ringFor(p, [signer.kid]);
        const replay = new MemoryReplayStore();
        for (const event of [capitalRatioComputedEvent(), limitBreachedEvent()]) {
          const jws = await signRegulatedMessage({ event, kid: signer.kid, sign: signer.sign });
          const r = await verifyRegulatedMessage(event, jws, { keys: ring, replay });
          expect(r).toMatchObject({ ok: true, kid: signer.kid });
        }
      },
    },
    {
      name: "C-22: a changed field, another key under the kid, an unknown kid and a replay are refused",
      async run(p) {
        const signer = await kmsRegulatedSigner(p, k().signing);
        const event = limitBreachedEvent();
        const jws = await signRegulatedMessage({ event, kid: signer.kid, sign: signer.sign });
        const ring = await ringFor(p, [signer.kid]);
        const tampered = {
          ...event,
          data: { ...(event.data as Record<string, unknown>), value: "0.1999" },
        };
        expect(
          await verifyRegulatedMessage(tampered, jws, {
            keys: ring,
            replay: new MemoryReplayStore(),
          }),
        ).toEqual({ ok: false, reason: "signature" });
        const other = new RegulatedKeyRing([
          { kid: signer.kid, key: localRegulatedSigner("other").publicKey },
        ]);
        expect(
          await verifyRegulatedMessage(event, jws, {
            keys: other,
            replay: new MemoryReplayStore(),
          }),
        ).toEqual({ ok: false, reason: "signature" });
        const stranger = new RegulatedKeyRing([
          { kid: "some-other-kid", key: await p.getPublicKey(signer.kid) },
        ]);
        expect(
          await verifyRegulatedMessage(event, jws, {
            keys: stranger,
            replay: new MemoryReplayStore(),
          }),
        ).toEqual({ ok: false, reason: "kid" });
        const replay = new MemoryReplayStore();
        expect((await verifyRegulatedMessage(event, jws, { keys: ring, replay })).ok).toBe(true);
        expect(await verifyRegulatedMessage(event, jws, { keys: ring, replay })).toEqual({
          ok: false,
          reason: "replay",
        });
      },
    },
    {
      name: "C-22: a 64 KiB event signs and verifies; a message over 1 MiB is refused, not truncated",
      async run(p) {
        const signer = await kmsRegulatedSigner(p, k().signing);
        // An unknown field travels with the event (the schemas are loose); 64 KiB of plain text,
        // added after the schema check: the case is about the message's size, and the schema's
        // personal-data scan over 64 KiB takes seconds on a busy runner.
        const base = capitalRatioComputedEvent();
        const data = { ...(base.data as Record<string, unknown>), notes: "a".repeat(64 * 1024) };
        const event = { ...base, data };
        const jws = await signRegulatedMessage({ event, kid: signer.kid, sign: signer.sign });
        const r = await verifyRegulatedMessage(event, jws, {
          keys: await ringFor(p, [signer.kid]),
          replay: new MemoryReplayStore(),
        });
        expect(r.ok).toBe(true);
        await expect(
          p.sign(signer.kid, new Uint8Array(KMS_SIGN_MAX_BYTES + 1), "ecdsa-p256-sha256"),
        ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "message_too_large" } });
        expect(
          (await p.sign(signer.kid, new Uint8Array(KMS_SIGN_MAX_BYTES), "ecdsa-p256-sha256"))
            .byteLength,
        ).toBeGreaterThan(0);
      },
    },
    {
      name: "an approval record signed through KMS (signRecord) verifies with the public key alone",
      async run(p) {
        const signer = await kmsRegulatedSigner(p, k().signing);
        const approval = {
          approval_id: `apr_${ulid()}`,
          action: "fin.capital.approve",
          maker: "usr_maker",
          checker: "usr_checker",
          decision: "APPROVED",
          decided_at: T,
          subject_sha256: "a".repeat(64),
        };
        const bytes = new TextEncoder().encode(canonicalize(approval));
        const record = await signRecord(p, signer.kid, bytes);
        expect(record.key_id).toBe(signer.kid);
        const pub = await p.getPublicKey(signer.kid);
        expect(verifyRecord(record, bytes, pub)).toBe(true);
        const changed = new TextEncoder().encode(
          canonicalize({ ...approval, checker: "usr_someone_else" }),
        );
        expect(verifyRecord(record, changed, pub)).toBe(false);
      },
    },
    {
      name: "C-22 rotation: both pinned kids verify their own messages; the new kid alone refuses the old",
      async run(p) {
        const rotation = k().rotation;
        if (!rotation) return;
        const key = await rotation.key();
        const before = await kmsRegulatedSigner(p, key);
        const oldEvent = capitalRatioComputedEvent({ run_no: 1 });
        const oldJws = await signRegulatedMessage({
          event: oldEvent,
          kid: before.kid,
          sign: before.sign,
        });
        const after = await kmsRegulatedSigner(p, await rotation.rotate(key));
        expect(after.kid).not.toBe(before.kid);
        const newEvent = capitalRatioComputedEvent({ run_no: 2 });
        const newJws = await signRegulatedMessage({
          event: newEvent,
          kid: after.kid,
          sign: after.sign,
        });
        const both = await ringFor(p, [before.kid, after.kid]);
        const replay = new MemoryReplayStore();
        expect((await verifyRegulatedMessage(oldEvent, oldJws, { keys: both, replay })).ok).toBe(
          true,
        );
        expect((await verifyRegulatedMessage(newEvent, newJws, { keys: both, replay })).ok).toBe(
          true,
        );
        expect(
          await verifyRegulatedMessage(oldEvent, oldJws, {
            keys: await ringFor(p, [after.kid]),
            replay: new MemoryReplayStore(),
          }),
        ).toEqual({ ok: false, reason: "kid" });
      },
    },
    {
      name: "C-40: a request signed through KMS (Ed25519) verifies with the public key alone",
      async run(p) {
        const http = k().http;
        if (!http) return;
        const { kid } = await assertHttpSigningKey(p, http);
        const signer = await kmsHttpSigner(p, http);
        expect(signer.kid).toBe(kid);
        const body = new TextEncoder().encode('{"tenantid":"tnt_a"}');
        const headers = { "content-type": "application/json", "idempotency-key": "key-00000001" };
        const url = "https://api.hub.example.in/v1/tenants?state=ACTIVE";
        const add = await signHttpRequest({ method: "POST", url, headers, body }, signer);
        const verifier = new HttpSignatureVerifier({
          origin: "https://api.hub.example.in",
          keys: new HttpSignatureKeyRing([await kmsHttpVerifyKey(p, kid, "FINBYX")]),
          replay: new MemoryReplayStore(),
        });
        const request = {
          method: "POST",
          path: "/v1/tenants?state=ACTIVE",
          headers: { ...headers, ...add },
          body,
        };
        expect(await verifier.verify({ ...request, path: "/v1/tenants" })).toEqual({
          ok: false,
          reason: "signature",
        });
        expect(await verifier.verify(request)).toMatchObject({ ok: true, kid, product: "FINBYX" });
        const base = new TextEncoder().encode("one key, one use");
        const sig = await p.sign(kid, base, KMS_HTTP_SIGNATURE_ALG);
        expect(await p.verify(kid, base, sig, KMS_HTTP_SIGNATURE_ALG)).toBe(true);
        expect(await p.verify(kid, body, sig, KMS_HTTP_SIGNATURE_ALG)).toBe(false);
        await failsClosed(() => p.sign(kid, base, "ecdsa-p256-sha256"));
        await failsClosed(() => p.sign(k().signing, base, KMS_HTTP_SIGNATURE_ALG));
        await failsClosed(() => p.sign(kid, new Uint8Array(4097), KMS_HTTP_SIGNATURE_ALG));
        for (const id of [k().signing, k().symmetric, ...(k().unknown ?? [])])
          await expect(assertHttpSigningKey(p, id)).rejects.toMatchObject({ code: "IPB-KMS-001" });
      },
    },
    {
      name: "fail closed: a symmetric or unknown key never signs, and assertSigningKey refuses it",
      async run(p) {
        const msg = new TextEncoder().encode("must not sign");
        await failsClosed(() => p.sign(k().symmetric, msg, "ecdsa-p256-sha256"));
        await expect(assertSigningKey(p, k().symmetric)).rejects.toMatchObject({
          code: "IPB-KMS-001",
          meta: { reason: "signing_key_not_p256" },
        });
        for (const id of k().unknown ?? []) {
          await failsClosed(() => p.sign(id, msg, "ecdsa-p256-sha256"));
          await expect(assertSigningKey(p, id)).rejects.toMatchObject({
            code: "IPB-KMS-001",
            meta: { reason: "signing_key_missing" },
          });
        }
        const { kid } = await assertSigningKey(p, k().signing);
        expect(kid).toBe((await kmsRegulatedSigner(p, k().signing)).kid);
      },
    },
  ];
}
