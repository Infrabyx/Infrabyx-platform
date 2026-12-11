# R1 plan: KMS signing for regulated events and approvals above staging (OWNER-KMS-SIGN-01)

**Status: approved by the owner on 11 Dec 2026 with all six §6 defaults (R1-D-426; owner question #264). Built in the KMS signing build PR.**

The owner's request, 10 Dec 2026 (R1-D-422, item 5): above staging, Finbyx must sign `CapitalRatioComputed` and `LimitBreached` events, and approvals, with a key held in KMS, and must fail closed when it has none. The platform first checks what the KMS port and connectors already provide, then plans only what is missing: a signing operation on the port, the reference adapter plus one alternative, and contract cases. This build goes ahead of batch 57. Decision R1-D-423. Spec of record: IPB-01 §01.4 KMS (reference AWS KMS, alternative Vault Transit; `IPB-KMS-001`, fail closed), IPB-02-20 and C-14 (approved algorithms), C-22 and R1-D-08 (the regulated-message JWS profile), Ecosystem Spec §3.6 (regulated messages are signed). Nothing under `docs/ipb/` or `docs/ecosystem/` is edited.

## 1. What already exists (checked 10 Dec 2026)

| Piece                           | Where                                                                                                                                                                                                                                                 | State                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A signing operation on the port | `@infrabyx/contracts/ports` `KmsPort.sign(keyId, message, alg)` returns a DER signature; `verify`, `getPublicKey` (SPKI DER) and `listAlgorithms`                                                                                                     | **Exists.** `ecdsa-p256-sha256` is the only approved signing algorithm (C-14); anything else is refused with `IPB-PORT-001` |
| Reference adapter               | `@infrabyx/connectors/kms` `AwsKms`: an `ECC_NIST_P256` key, `ECDSA_SHA_256`, the digest computed locally and sent with `MessageType: DIGEST` (PL1-D-09)                                                                                              | **Exists, signs**                                                                                                           |
| Alternative adapter             | `VaultTransit`: an `ecdsa-p256` key, `sha2-256`, ASN.1 DER; `verify` checks every key version                                                                                                                                                         | **Exists, signs**                                                                                                           |
| Developer adapter               | `@infrabyx/crypto` `LocalKms` (`local:sign:*` keys); `@infrabyx/config` refuses the `local` KMS adapter in staging, demo, pre-prod, prod and dr                                                                                                       | **Exists**, so above staging only a real KMS can sign                                                                       |
| The regulated-message signature | `@infrabyx/crypto` `signRegulatedMessage`, `verifyRegulatedMessage`, `RegulatedKeyRing`, `ReplayStore` (detached ES256 JWS with `kid`, `iat` and `jti`; C-22, R1-D-08). The signer is any `DerSigner`, wired by the product to `kms.sign`             | **Exists**; Finbyx already uses it this way (`kms:regulated-message`)                                                       |
| Signatures over records         | `@infrabyx/crypto` `signRecord` and `verifyRecord` (`SignatureRecord`: alg, key id, time, DER value), verifiable with the public key alone                                                                                                            | **Exists** (audit anchors)                                                                                                  |
| Contract cases                  | `connectors/src/kms/__tests__/kms.contract.test.ts`, hermetic against LocalStack 4.12.0 and OpenBao 2.7.1: algorithm refusal, malformed signature, and @IPB-02-AT-15 (an audit anchor signed through each adapter verifies with the public key alone) | **Exist**, for anchors only                                                                                                 |
| Infrastructure                  | `infra/terraform/modules/aws/kms`: the platform key and compartment keys, all symmetric                                                                                                                                                               | **No signing key** (only the sandbox CloudFormation has one)                                                                |

So the signing operation, the reference adapter and the alternative are already in place, and no new cryptography is needed: ES256 through KMS is approved (C-14, C-22). The work is the gaps below.

## 2. The gaps

1. **No contract case signs a regulated message through a real adapter.** The anchor case shows that `sign` works. Nothing shows that a `CapitalRatioComputed` or `LimitBreached` CloudEvent, signed with `signRegulatedMessage` over `AwsKms` or `VaultTransit`, is accepted by `verifyRegulatedMessage` using a key ring built from `getPublicKey`. Nothing shows the same for a signature over an approval record.
2. **The port promises too little on message length.** `KmsPort.sign` says "a message of at most 4096 bytes". The signing input of a regulated JWS is the protected header plus the base64url JCS form of the whole event, so a capital run with its lineage can be larger than that. Both real adapters already accept longer input (AWS hashes locally; Vault takes the input), but an adapter written to the 4096-byte promise would refuse a large event above staging.
3. **A Vault signing key that is rotated cannot be verified by key id.** `VaultTransit.getPublicKey` returns the newest version's key, and the version used to sign is not returned. A message signed before a rotation, with `kid` set to the key name, then fails for any verifier that builds a `RegulatedKeyRing` from the public key (every consuming product). AWS KMS asymmetric keys never rotate in place (a new key has a new id), so only the alternative has this problem.
4. **No startup check.** A product finds out that its signing key is missing, or is not a P-256 signing key, only at the first approval. The owner's rule is to fail closed. Refusing that approval already does this, but a check at startup would show the problem before a user meets it.
5. **No Terraform for a signing key.** A deployer has to write the key by hand.

## 3. Design

### 3.1 Port (`@infrabyx/contracts/ports`, minor)

- `KmsPort.sign`: the length note changes to "a message of any length up to 1 MiB (`KMS_SIGN_MAX_BYTES`); the adapter or the KMS hashes it (PL1-D-09)". A longer message is refused with `IPB-PORT-003` `message_too_large`, so that no adapter quietly truncates. _Default (a): 1 MiB._
- New, optional: `pinSigningKey?(keyId): Promise<string>`. It returns a **version-pinned key id**, a key id that always names one public key. `sign`, `verify` and `getPublicKey` accept it. The product uses it as the JWS `kid`, so a verifier always resolves the exact key. It is optional, so adapters outside the platform do not break; without it, the key id is the pinned id. _Default (b)._

### 3.2 Adapters (`@infrabyx/connectors`, minor; `@infrabyx/crypto` `LocalKms`, minor)

- `AwsKms.pinSigningKey` returns the key's ARN (from `DescribeKey`). It refuses a key whose `KeyUsage` is not `SIGN_VERIFY` or whose `KeySpec` is not `ECC_NIST_P256`, with `IPB-PORT-001` `not_a_signing_key`. `sign` adds the 1 MiB refusal.
- `VaultTransit.pinSigningKey` returns `<name>:v<n>` for the newest version. `sign` with a pinned id sends `key_version: n`; `getPublicKey` with a pinned id returns that version's key, and an unknown version is refused (`IPB-PORT-001` `key_version_unknown`). An unpinned id keeps today's behaviour, so the anchor path is unchanged. A rotated key keeps all its versions for verification. `min_decryption_version` is never raised by the adapter.
- `LocalKms.pinSigningKey` returns the key id unchanged (local keys are fixed). The `fakeKms` of `@infrabyx/testing` does the same, so product tests keep working.
- **Fail closed in every adapter.** Signing with a symmetric key, an unknown key, a disabled key or a pinned version that is not there throws a `PortError` (`IPB-PORT-001`, or `IPB-KMS-001` when the KMS says the key is unavailable). It never returns an empty or unsigned result.

### 3.3 Helpers (`@infrabyx/crypto`, minor)

- `kmsRegulatedSigner(kms, keyId)` returns `{ kid, sign }` for `signRegulatedMessage`: the `kid` is the pinned id, and `sign` is `kms.sign(kid, input, "ecdsa-p256-sha256")`. Products stop writing the lambda by hand.
- `kmsVerifyKey(kms, kid, { notBefore?, notAfter? })` returns a `RegulatedVerifyKey` from `getPublicKey(kid)`, for a `RegulatedKeyRing`.
- `assertSigningKey(kms, keyId)` is the startup check. It confirms that the public key is EC P-256 and that a fixed test message signs and verifies. It throws with a fixed reason (`signing_key_missing`, `signing_key_not_p256` or `signing_key_round_trip_failed`). A product calls it at boot above staging and stays not-ready until it passes. _Default (d)._ The platform does not decide where a product calls it.

### 3.4 Approvals

Ecosystem Spec §3.6 signs regulated messages. An approval in Finbyx is made durable by the signed event it publishes (`CapitalRatioComputed` on R2 `fin.capital.approve`). When a product also wants a signature over the approval record itself (maker, checker, decision, time and the hash of what was approved), the existing `signRecord` over the record's JCS form, with the same KMS key, is the path. The contract cases below prove both. _Default (c): no new approval API; both paths are proven._

### 3.5 Infrastructure (`infra/terraform/modules/aws/kms`)

- A new variable `signing_keys` (a list of names, empty by default). Each name gets an `aws_kms_key` with `key_usage = "SIGN_VERIFY"`, `customer_master_key_spec = "ECC_NIST_P256"`, multi-region, the module's deletion window, a DR replica, and the alias `alias/<name>-sign-<key>`. AWS cannot rotate asymmetric keys automatically, so rotation means a new name and a new `kid`, with the old key kept for verification (§3.2). The key policy stays with the deployer, as for the other keys. _Default (e): off; nothing is applied and no account is opened._ A `terraform test` case covers the plan.

## 4. Contract cases (`kms.contract.test.ts`, both adapters, hermetic)

Each case names the C-22 profile in its title and runs against `AwsKms` (LocalStack) and `VaultTransit` (OpenBao), and the first four also run against `LocalKms` in the unit suite.

1. **Regulated message round trip.** A `CapitalRatioComputed`-shaped event and a `LimitBreached`-shaped event, signed with `kmsRegulatedSigner`, are accepted by `verifyRegulatedMessage` against a ring built with `kmsVerifyKey`. The result carries the pinned `kid`.
2. **Tamper, wrong key, replay.** Change one field of `data` → `signature`. Use a ring holding a different key under the same `kid` → `signature`. Use an unknown `kid` → `kid`. Present the same message twice → `replay`.
3. **Large event.** A 64 KiB event signs and verifies. A message over 1 MiB is refused with `message_too_large`.
4. **Approval record.** `signRecord` over the JCS form of an approval record verifies with `verifyRecord` and the public key alone. Changing the checker fails.
5. **Rotation.** Sign under the pinned id, then rotate (Vault: `rotate`; AWS: a new key). Sign again. A ring holding both pinned ids verifies both messages. A ring holding only the new id refuses the old message (`kid`).
6. **Fail closed.** `sign` with a symmetric key id, an unknown id or an unknown pinned version throws a `PortError` and never returns. `assertSigningKey` throws `signing_key_missing` for an unknown key and `signing_key_not_p256` for a symmetric key, and passes for the signing key.
7. **Unchanged.** @IPB-02-AT-15 (anchors) and the algorithm refusal still pass with unpinned ids.

## 5. Records and documents

Changesets for `contracts`, `connectors`, `crypto` and `testing` (all minor). Decision fragment R1-D-423. Threat model: a new section on the version-pinned `kid`, the length bound and the startup check, with the risk (a verifier that trusts a key name across rotations) and its control. Product guide §7hl, "Signing regulated events and approvals with a KMS key". README "KMS" note. Platform request OWNER-KMS-SIGN-01 updated. No migration, no settings key, no new dependency and no new algorithm.

## 6. Owner decisions needed (defaults proposed)

| #   | Question                           | Default                                                                                                                                  | If changed                                                                                                                                                            |
| --- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) | The longest message `sign` accepts | 1 MiB, refused beyond that                                                                                                               | Any bound of 64 KiB or more works for the events in view; a smaller one would refuse large capital runs                                                               |
| (b) | How a rotated key stays verifiable | A version-pinned key id as the `kid` (Vault `<name>:v<n>`, AWS the key ARN)                                                              | Alternative: forbid in-place rotation of Vault signing keys and rotate only by a new key name; simpler, but a Vault operator's `rotate` would then break verification |
| (c) | Approvals                          | No new approval API: the signed event, plus `signRecord` over the approval record when a product wants it, both proven by contract cases | A dedicated approval-signature type would be a new port surface and needs a plan of its own                                                                           |
| (d) | Startup check                      | `assertSigningKey` provided; the product calls it at boot above staging                                                                  | Without it, the first approval is still refused (fail closed); a missing key is just found later                                                                      |
| (e) | Terraform signing keys             | Optional `signing_keys`, empty by default; nothing applied, no account opened                                                            | Leave the keys to each deployer by hand                                                                                                                               |
| (f) | Ed25519                            | Not added (#184 stays open); ES256 is the C-22 profile                                                                                   | Adding it is a cryptography choice on the locked list                                                                                                                 |

## 7. Exit gate

- [ ] IPB-09 required checks green (verify on 24.22.1 and 24.22.3, integration, contract, consumer-smoke).
- [ ] The KMS contract legs green on LocalStack and OpenBao, cases 1 to 7.
- [ ] `terraform test` for the kms module green with `signing_keys` empty and with one name.
- [ ] `decisions:check`, `ipb:check`, changesets for the four packages.
- [ ] Release through its own version PR (minors), recorded in STATUS.

## 8. Order

One PR for this plan (approval). After approval: one build PR (port, adapters, helpers, cases, Terraform, docs), then the version PR. Batch 57 (PR-FBX-82) follows.
