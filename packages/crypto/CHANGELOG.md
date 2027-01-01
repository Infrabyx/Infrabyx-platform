# @infrabyx/crypto

## 1.33.0

### Minor Changes

- 368f6a6: PR-OH-57: `EntitlementChanged` takes an optional, signed `state: "OVER"`: the licence is over from that version on, without an end date. `HubLicences` answers `REVOKED` for it, and `HubLicence` has `over`. New option `leftOutMeter: "zero"`, and `tenancy.entitlement_limit_kept` in SQL: a meter that a newer version leaves out counts as 0. Without either nothing changes. Migration `tenancy/0067`. R1-D-819; guide §7rf.

### Patch Changes

- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [65b0e32]
- Updated dependencies [a158c8f]
- Updated dependencies [c35652a]
- Updated dependencies [a158c8f]
- Updated dependencies [368f6a6]
- Updated dependencies [7d499ec]
- Updated dependencies [1891651]
- Updated dependencies [27af0f4]
- Updated dependencies [c637577]
- Updated dependencies [acedfdc]
- Updated dependencies [368f6a6]
- Updated dependencies [667fd17]
  - @infrabyx/contracts@1.126.0

## 1.32.1

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0

## 1.32.0

### Minor Changes

- 1ab1591: **`contracts`:** the port `VOICE_AGENT` for a call that an AI holds (PR-EQ-1008; ADR-0025), with `FakeVoiceAgent` and `voiceAgentContractCases` and no provider; `latestFxRates` and `fxUnitRate` for the FX port (PR-EQ-1006); `borrowerStep` on `PledgeRecord` and `LienRecord` while the borrower's code is awaited (PR-UDF-1005 (2)). **`connectors`:** `@infrabyx/connectors/dispatch` with `ByHandDispatch`: a person prints and posts a letter and writes down its number, the news and the scans (PR-EQ-1010). **`config`:** `int.dispatch.by_hand.enabled`, off. **`crypto`:** `DocumentAddresses` gives a short-lived address for a text or PDF that is no stored object, for one client (PR-FBX-2002). R1-D-794; guide §7qr.

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0

## 1.31.2

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0

## 1.31.1

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0

## 1.31.0

### Minor Changes

- db381ac: A licence that comes from the Operations Hub, its limits as numbers, and one trial for each workspace, off until it is built (PR-LD-69; R1-D-772; guide §7py): `HubLicences`, `signEntitlement`, `verifyEntitlementJws`, `METERS`. Migration `tenancy/0062`.

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0

## 1.30.2

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0

## 1.30.1

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/contracts@1.119.0

## 1.30.0

### Minor Changes

- f52f546: `FieldRows`, rows of fields that a person adds and removes, with `readFieldRows`; `FileFingerprint`, a file's SHA-256 in place of the file, with `@infrabyx/crypto/fingerprint-browser` (PR-FBX-943, PR-FBX-944, R1-D-752; guide §7pj).
- dadf398: `@infrabyx/crypto/expo-pinning`: certificate pins for a phone app that is built with Expo (PR-UDF-101, R1-D-756; guide §7pn).
- dadf398: A tenant's own encryption key for its sealed fields, off: `TenantKeys`, and `tenantKeyStatus`, `startKeyImport` and `finishKeyImport` in the KMS port; `RightsRequests` takes the tenant's key as `cryptoIn`. Migration `tenancy/0060` (PR-FBX-917, R1-D-754; guide §7pl).

### Patch Changes

- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
  - @infrabyx/contracts@1.118.0

## 1.29.0

### Minor Changes

- 464c90e: A signed request between Infrabyx products by RFC 9421 with Ed25519, the key in the KMS: `signHttpRequest`, `HttpSignatureVerifier`, `kmsHttpSigner`. `ProductWebhookSender` sends one message to another product as a signed Standard Webhook over mutual TLS and says when to try again. `TenantMapEntry` reads an entry of the tenant map (PR-OH-50, PR-FBX-C01, R1-D-744; guide §7pb).

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
  - @infrabyx/contracts@1.117.0

## 1.28.0

### Minor Changes

- e20f497: One product signs in at another and asks about one company (PR-OH-48 part 2, R1-D-738; guide §7ow): `MachineAsker`, `MachineGuard`, `applyKeycloakMachineClient`, `ProductLinks`, `FakeMachineIssuer`. Off (`int.machine_links.enabled`), and for Finbyx and `directory.professional:read` alone. Migration `tenancy/0058`.

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/contracts@1.116.0

## 1.27.0

### Minor Changes

- a00a144: ESIGN: `downloadSignedSoFar` gives the file with the signatures it has now, before everybody has signed, and `SignatureRecord.inFile` says which signature in the file is whose, with the file's length and SHA-256 right after it (PR-LD-59; R1-D-716; guide §7of). `padesSignatureRevisions` of `@infrabyx/crypto` reads the same from any signed PDF. Not proven with a provider yet.
- a00a144: The group's consent key has one place, `secrets/<env>/kms/blind-index/consent`, and one loader: `loadConsentKeys`, `localConsentKeys`, `consentHashes` (PR-OH-49, R1-D-725; guide §7ol).

### Patch Changes

- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
  - @infrabyx/contracts@1.115.0

## 1.26.0

### Minor Changes

- b5977d6: An archive can be delivered so that only the lender opens it (PR-UDF-166 (3), question #384; R1-D-700; guide §7vv). `registerTarget` takes `sealCertificate`; a second ORG_OWNER approves its fingerprint; `activateTarget` writes a sealed test file; and `confirmSealedTarget` takes the code from it and makes the target ACTIVE. Archives then arrive as `<archive>.<16 characters of the fingerprint>.zip.cms`, which OpenSSL 3 opens; after a lost key they can be sent again for a new certificate. **A lost private key makes the delivered archives unreadable for everybody.** New in `crypto`: `readSealCertificate`, `sealForCertificate`. New fields: `StorageTargetRecord.seal`, `ExportDelivery.sealedSha256`. Migration `export/0009` (expand-only). Nothing changes for a target without a certificate.

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [282f5f2]
  - @infrabyx/contracts@1.114.0

## 1.25.1

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0

## 1.25.0

### Minor Changes

- c9c43f9: A storage target can read a file back, checked (`openRead`, `readStorageTarget`), and the S3 target takes a file larger than 256 MB in parts (`putParts`, `describe().maxPartsBytes`). Its `credentials` may have an end. `crypto` has `Sha256Stream`. The new port methods are optional (PR-UDF-166, R1-D-693).

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0

## 1.24.3

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0

## 1.24.2

### Patch Changes

- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0

## 1.24.1

### Patch Changes

- Updated dependencies [807403f]
- Updated dependencies [b4b7170]
  - @infrabyx/contracts@1.109.0

## 1.24.0

### Minor Changes

- 5a95d3c: `valueHasher`, `keptHash` and `keptHashes`: a stored hash of a value that can be guessed, under the tenant's key (R1-D-656).

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0

## 1.23.0

### Minor Changes

- ce769e5: `loadBlindIndexRoot` accepts the UUID version of an AWS Secrets Manager secret as well as a positive integer; indexes made under an integer version do not change (PR-FBX-110, R1-D-654).

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0

## 1.22.19

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
  - @infrabyx/contracts@1.106.0

## 1.22.18

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
  - @infrabyx/contracts@1.105.0

## 1.22.17

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/contracts@1.104.0

## 1.22.16

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0

## 1.22.15

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/contracts@1.102.1

## 1.22.14

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0

## 1.22.13

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/contracts@1.101.0

## 1.22.12

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0

## 1.22.11

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0

## 1.22.10

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0

## 1.22.9

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0

## 1.22.8

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0

## 1.22.7

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0

## 1.22.6

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0

## 1.22.5

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0

## 1.22.4

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0

## 1.22.3

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1

## 1.22.2

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0

## 1.22.1

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/contracts@1.90.0

## 1.22.0

### Minor Changes

- 909c96f: A sealed store (PR-EQ-027): `SealedStore`, a product schema that only its own database role and pool reach, with every read and write logged by purpose; `SealedFieldCrypto` and `sealedStoreKeyId`, the tenant's own key for it, with no fall-back; `KmsPort.createSealedStoreKey?` on AWS KMS, Vault Transit and `LocalKms`; `tenancy.register_sealed_store` (migration 0042); the `sealed-store` rule in the RLS lint. Opt-in. R1-D-559; guide §7kq.
- cf611ea: DPoP proofs on a server (`createDpopKey`, `createDpopProof`, `sealDpopKey`, `openDpopKey`; PR-EQ-011); the EMAIL adapter `mailpit` for the local stack, off until the new setting `int.email.mailpit.enabled` is on, and the fakes `RecordingSms` and `RecordingEmail` (PR-EQ-014); `ldJson` (PR-EQ-017). R1-D-563; guide §7ku.

### Patch Changes

- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [551b4f4]
  - @infrabyx/contracts@1.89.0

## 1.21.6

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0

## 1.21.5

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0

## 1.21.4

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0

## 1.21.3

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1

## 1.21.2

### Patch Changes

- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0

## 1.21.1

### Patch Changes

- Updated dependencies [808c93e]
  - @infrabyx/contracts@1.84.0

## 1.21.0

### Minor Changes

- ce756f4: PR-FBX-999 (R1-D-506): `@infrabyx/crypto/dpop-browser`, a production DPoP proof maker (RFC 9449) for a web portal. `browserDpop()` makes an ES256 key pair with WebCrypto on first use (the private key non-extractable), keeps it in IndexedDB (`indexedDbDpopKeyStore`; `memoryDpopKeyStore` where IndexedDB is unavailable, `persistent: false`), and answers `thumbprint()` (the `dpop_jkt`), `jwk()`, `proof({ htm, htu, accessToken? })` (a fresh `jti`, `iat`, `ath` with a token; `htu` without query or fragment, https only, http for localhost), `rotate()` and `signOut()` (deletes the key; the next proof has a new one). Its proofs pass `verifyDpopProof`. No `node:` import; WebCrypto and IndexedDB only. See guide §7je.

### Patch Changes

- Updated dependencies [036ab54]
  - @infrabyx/contracts@1.83.0

## 1.20.9

### Patch Changes

- Updated dependencies [7184931]
  - @infrabyx/contracts@1.82.0

## 1.20.8

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0

## 1.20.7

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0

## 1.20.6

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0

## 1.20.5

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0

## 1.20.4

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0

## 1.20.3

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0

## 1.20.2

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0

## 1.20.1

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0

## 1.20.0

### Minor Changes

- 489d9ae: A DPoP test device (`@infrabyx/crypto/dpop-test`, `dpopTestDevice`, re-exported by `@infrabyx/testing`): a throwaway P-256 key that makes RFC 9449 proofs with `ath`, for products' sign-in, refresh and API tests. `FakeCustomerIdentity` in `@infrabyx/connectors/identity`: a customer IdP held in memory for dev and test stacks, under the unchanged `CustomerIdentityBase` rules, with opaque tokens and `lastCode`; refused in prod, dr and pre-prod (PR-FBX-906; R1-D-454).

## 1.19.1

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0

## 1.19.0

### Minor Changes

- 3c406af: PR-FBX-72 (C-33): a register column may say it `identifies` a person or a party, and `registerExportExternal` writes a keyed pseudonym (HMAC-SHA-256 through `KmsPort.mac` under the tenant's MAC key, 128 bits) in its place for a file that leaves the tenant; a REGULATED column without `identifies` is refused (IPB-EXP-004, `export_unmasked`). The crypto registry records the new use.

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0

## 1.18.1

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0

## 1.18.0

### Minor Changes

- ebb5977: Batch 63 (PR-FBX-91, PR-FBX-90; R1-D-436). `workflow`: checklists and obligations scoped by legal entity
  (`legal_entity_id`, `tenancy.entity_allowed` RLS) and an idempotent `ChecklistService.start`; migration 0009.
  `tenancy`: `tenancy.entity_allowed` (0037), the feed key's epochs (0038) and `FeedPseudonyms`
  (`ps_<epoch>_<HMAC>` pseudonyms under a KMS-held key, R3 rotation and BYOK). `contracts`: optional `KmsPort.mac` and
  `createTenantMacKey`, `KMS_MAC_MAX_BYTES`. `connectors`, `crypto`: the MAC operations on AWS KMS, Vault Transit and
  LocalKms. `testing`: `kmsMacContractCases`.

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0

## 1.17.3

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0

## 1.17.2

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0

## 1.17.1

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0

## 1.17.0

### Minor Changes

- 6777f9d: KMS signing for regulated messages (OWNER-KMS-SIGN-01; R1-D-427): `kmsRegulatedSigner`, `kmsVerifyKey`, `pinnedSigningKeyId` and `assertSigningKey` (a boot check that the key exists, is P-256 and round-trips a fixed message, else `IPB-KMS-001` with `signing_key_missing`, `signing_key_not_p256` or `signing_key_round_trip_failed`). `LocalKms` refuses a message over 1 MiB and a key that cannot sign, and gains `pinSigningKey`.

### Patch Changes

- 71610a8: Security (R1-D-429): the e-mail pattern now reads a long value in linear time; the addresses found and the values accepted are unchanged.
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0

## 1.16.4

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0

## 1.16.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0

## 1.16.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0

## 1.16.1

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0

## 1.16.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
  - @infrabyx/contracts@1.61.0

## 1.15.12

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0

## 1.15.11

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0

## 1.15.10

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0

## 1.15.9

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0

## 1.15.8

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0

## 1.15.7

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0

## 1.15.6

### Patch Changes

- Updated dependencies [4e319d1]
  - @infrabyx/contracts@1.54.0

## 1.15.5

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0

## 1.15.4

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0

## 1.15.3

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0

## 1.15.2

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0

## 1.15.1

### Patch Changes

- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0

## 1.15.0

### Minor Changes

- 24c16c4: PAdES verification is now usable against CCA India (owner answer #178; R1-D-272). `CCA_INDIA_TRUST` pins the two existing CCA India roots, CCA India 2022 and CCA India 2022 SPL, by the SHA-256 of their DER (checked at load); the expired 2014 and 2015 SPL roots are not pinned. Only roots are pinned: an intermediate carried in the signature's CMS certificate set (or in a timestamp token's, for the TSA) is accepted when the whole path validates to a pinned root (names chain, each signature verifies, every CA has cA TRUE and keyCertSign, with keyUsage required on a carried intermediate, path length constraints, at most 6 certificates, no unknown critical extension, all valid at the signing time). The search is bounded against a hostile certificate set (`PADES_LIMITS.maxChainCandidates` 16, `maxChainSignatureChecks` 32, `maxChainSearchSteps` 128; running out is `chain_untrusted`). Each signature result gains `chainSha256` (the path's certificate fingerprints, signer first, root last; null without a path) and `timestampChainSha256` (the TSA's path when the timestamp is valid). New option `requireTimestamp` (default false) refuses a signature without a verified B-T timestamp with the new outcome `timestamp_required`, reported only when no other refusal applies. Pinned intermediates in a `customTrustStore` work as before. `@infrabyx/crypto/pades-test` gains `criticalOids` on `testCertificate`.

### Patch Changes

- e98dfeb: `@infrabyx/crypto/app-attest-test` (tests only): the test root's `rootPem` no longer has a blank line before `-----END CERTIFICATE-----` when the certificate's base64 is a multiple of 64 characters, so strict PEM readers such as OpenSSL accept it (the same fix `mtls-test` had; R1-D-275).
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/contracts@1.48.0

## 1.14.1

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0

## 1.14.0

### Minor Changes

- 2a0ea72: SSH key handling for the FILE_TRANSFER `sftp` adapter (Udofin PR-UDF-071; C-29 on the owner's instruction of 21 Nov 2026, R1-D-249, R1-D-254). New `ssh.ts` on `node:crypto` only: `sshHostKeyFingerprint` (the OpenSSH `SHA256:` fingerprint of a public-key blob), `sshHostKeyPinned` (constant-time match against pinned fingerprints; no pin, no match), `assertSshEd25519PrivateKey` (exactly one unencrypted OpenSSH `ssh-ed25519` private key, check integers and public half verified; `SshKeyError` with a fixed reason `format`, `encrypted`, `key_type`, `key_count` or `mismatch`, never key material), `generateSshEd25519KeyPair`, `sshEd25519PublicBlob`, `sshPublicKeyType`, `SSH_FINGERPRINT`, `SSH_ED25519`. Registry and CBOM: `ssh-ed25519` (signature, SSH only), `curve25519-sha256` (new purpose `key-agreement`) and `chacha20-poly1305` (SSH transport only) approved; `usedFor` lines on `aes-256-gcm`, `sha-256`, `sha-512` and `hmac-sha-256`. The generic `ed25519` entry stays `planned`, so `signRecord` and the KMS port still refuse it.

### Patch Changes

- Updated dependencies [5aba118]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/contracts@1.46.0

## 1.13.0

### Minor Changes

- 5b1257d: `checkClientCredential(certificatePem, keyPem, { now? })` (Udofin PR-UDF-069; R1-D-250): checks the platform's own mTLS client certificate and key before an outbound partner call uses them. Both must parse (an encrypted key is refused), the key must be ECDSA P-256 (the approved `ecdsa-p256-sha256` entry; any other key type is `key_type` until the owner widens it, owner question #180) and must be the certificate's, the certificate must be a leaf whose extended key usage, if present, allows TLS client authentication, and it must be valid at `now`. Answers `{ ok: true, credential: { notBefore, notAfter, x5tS256, fingerprintSha256 } }` or one of the fixed labels in `CLIENT_CREDENTIAL_REFUSALS`; never the key. The registry's `ecdsa-p256-sha256` entry gains the outbound partner mTLS use line. No new primitive, dependency, setting or migration; nothing existing changes.
- 27057c2: Signer certificate summaries for ESIGN records (Udofin PR-UDF-070; R1-D-251). `signerCertificateSummary(derOrPem)` reads a certificate's serial (as Node prints it), issuer, validity, SHA-256 of the DER and the subject's most specific common name (`TypeError("not an X.509 certificate")` otherwise). `padesSignerCertificates(pdf, { maxBytes? })` names the signer certificate of each signature embedded in a PDF, in file order, only where that signature is bound to it (ByteRange, CMS digest and the CMS signature over the signed attributes, as C-28 checks them), else `null`; it does not judge trust, which stays with `verifyPadesSignatures`. Field reading and SHA-256 only: no new algorithm or registry entry. Tests only: `pades-test`'s `newSigner` takes an optional `subject`.
- f3293a2: `verifyDocumentJws` can report which descriptor verified (Udofin PR-UDF-075 (5); R1-D-258), opt-in: with the new option `reportProfile: true` a success is `{ ok: true, kid, profile: "v1" | "v2" }` (typed `DocumentJwsVerification` by an overload). Without the option the result is exactly as before, `{ ok: true, kid }` with no `profile` key, so no existing test or caller sees a change. `DocumentJwsResult`'s success member gains `profile?`; new type exports `DocumentJwsProfile`, `DocumentJwsVerification` and `DocumentJwsVerifyOptions`. No new primitive, key or algorithm.

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [beca045]
- Updated dependencies [199c930]
- Updated dependencies [a702fdc]
  - @infrabyx/contracts@1.45.0

## 1.12.0

### Minor Changes

- 461fe2c: A verify-only PAdES/CMS signature verifier (Udofin PR-UDF-059; owner answer #162, C-28; R1-D-246). `verifyPadesSignatures(pdf, { trust?, revocation?, now?, maxBytes? })` checks every CAdES-detached or PKCS#7-detached signature embedded in a PDF: the ByteRange covers the file except `/Contents` (an incremental update after the signature is its own outcome), the CMS SignedData parses, `messageDigest` equals the ByteRange digest, the signature over the signed attributes verifies with the signer certificate, the chain reaches a pinned CCA India root through pinned intermediates, every certificate is valid at the signing time (a verified B-T timestamp, the signed `signingTime`, `/M`, or the verification time), key usage allows signing, and revocation is `good` or `revoked` only from CRLs or OCSP responses the caller passes (`not_checked` otherwise; nothing is fetched). RSA PKCS#1 v1.5 and PSS with SHA-256/384/512, ECDSA P-256/SHA-256 and P-384/SHA-384; SHA-1 and MD5 are `weak_algorithm`. Results are fixed labels (`PADES_OUTCOMES`, `PADES_DOCUMENT_OUTCOMES`) and never document text. The package's own strict DER reader is used; no new dependency. The crypto registry gains `sha-384`, `sha-512`, `rsassa-pkcs1-v1_5-sha384`/`-sha512` and `rsassa-pss-sha384`/`-sha512`, each for this verification only, and existing entries a C-28 use line. **`CCA_INDIA_TRUST` has no pinned certificate yet** (owner question #178), so every chain is `chain_untrusted` until a PR adds CCA's published root and intermediates. Tests only: `@infrabyx/crypto/pades-test`, a throwaway CA that signs PDFs and makes timestamps, CRLs and OCSP responses, and `customTrustStore` (results then say `trustStore: "custom"`). No signing, setting, migration or existing behaviour changes.

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [98a1d62]
  - @infrabyx/contracts@1.44.0

## 1.11.0

### Minor Changes

- 648c511: Partner mTLS client certificates and a generic Standard Webhooks receiver (Udofin PR-UDF-064; R1-D-238). Verification only, no new primitive. `readClientCertificate({ socket } | { header, format })` reads exactly one leaf from the platform's TLS socket (`tlsAuthorized` reported; a peer the TLS layer did not authorise is refused unless `tlsAuthorization: "reported"`) or from the edge header of `docs/platform/mtls-edge-header.md` (`pem-url`, the percent-encoded PEM; or Envoy `xfcc`), and returns `x5tS256` (RFC 8705 §3.1), `fingerprintSha256`, `notBefore`, `notAfter`, `subject`, `issuer` and `serialNumber`, or a fixed `CLIENT_CERT_REFUSALS` label (answer `IPB-API-009`, 401): a forwarded chain is refused `multiple_certificates`, and a CA or server-only certificate `not_client_certificate`. `PinnedCaSet.fromPem(cas, { intermediates })` adds an optional pinned-CA check through at most two configured intermediates, ECDSA P-256 / SHA-256 issuer signatures only (others `issuer_algorithm`, owner question #170); no CRL or OCSP. `StandardWebhookReceiver` wraps `verifyStandardWebhook` with a body limit, one or two secrets, a window of at most 300 s and a replay claim made after verification (`replayKey` `delivery`, the default, or `event`), with fixed `STANDARD_WEBHOOK_REFUSALS` labels. `@infrabyx/crypto/mtls-test` makes throwaway test CAs and client certificates. No setting, no migration; nothing existing changes.

### Patch Changes

- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/contracts@1.43.0

## 1.10.0

### Minor Changes

- f62dcaa: Document JWS descriptor v2 (PR-UDF-061 item 13; R1-D-236): `signDocumentJwsV2` signs the JCS descriptor `{ application_id?, document_id, media_type, sha256, size_bytes, type, version }` on the same C-22 detached-JWS profile (ES256, `kid`), under `typ: ipb-document-v2+jws` (`DOCUMENT_JWS_V2_TYP`, type `DocumentDescriptorV2`). `verifyDocumentJws` now takes both v1 and v2 JWSs, chosen by the signed `typ`, and an optional fifth argument `{ requireV2: true }` that refuses a v1 JWS with `wrong_typ`. A v1 JWS verifies exactly as before; no new primitive, key type or algorithm.

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0

## 1.9.2

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0

## 1.9.1

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0

## 1.9.0

### Minor Changes

- 5fd012a: Documents by reference, the eSign and eStamp evidence and the lender execution-pack manifest (Udofin PR-UDF-053; R1-D-219). `contracts/events`: `DocumentSharedData` and `DOCUMENT_EVENTS` (Ecosystem Specification §6.13), `DocumentRetrieval` for `GET /v1/documents/{id}` (an India-hosted `https` URL valid at most 15 minutes, `DOCUMENT_URL_MAX_TTL_SECONDS`), `ESignCompletedData` and `EStampCompletedData` (§6.2, signed; added to `ORIGINATION_EVENTS`, so `ORIGINATION_REGULATED` now lists six), and `ExecutionPackManifest` (documents and kinds, execution mode, stamp details, summary-box page, covenant declaration, countersignature rule), shared as a document of type `EXECUTION_PACK_MANIFEST` until the Specification names a carrier (platform request PR-047). `crypto`: `signDocumentJws` and `verifyDocumentJws`, the C-22 detached JWS (`typ: ipb-document+jws`) over `{ document_id, version, sha256 }`. `fakes`: `FakeLender` shares the KFS, sanction letter, loan agreement and manifest after a sanction (`sharedDocuments()`, `getDocument`, `fetchDocument`, `executionPack`) and takes the LSP's signed `ESignCompleted` and `EStampCompleted` (`eSignCompleted`, `eStampCompleted`), verified against the new `lspKeys` option; `outbox()` is unchanged. `testing`: `lspSigner()` and four more `lenderContractCases({ lsp })`. Nothing existing changes meaning.

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0

## 1.8.0

### Minor Changes

- 3c4b588: The origination contract of Ecosystem Specification §6.2 and §6.3 and a mock lender (Udofin PR-UDF-051; R1-D-217). `contracts/events`: `EligibilityCheckRequest` and `EligibilityCheckAnswer` for the synchronous `POST /v1/eligibility-checks` (3 s budget, `lender_unavailable` past it), the v1 data schemas of `ApplicationSubmitted`, `ApplicationStatusChanged`, `AdditionalInfoRequested`, `DecisionMade`, `KFSIssued`, `SanctionLetterIssued`, `BorrowerAccepted`, `CoolingOffExitRequested` and `LoanDisbursed`, `ORIGINATION_EVENTS` (type, schema, idempotency fields, direction, regulated), `ORIGINATION_REGULATED` and `originationIdempotencyKey`. `crypto`: `localRegulatedSigner(kid)`, an ES256 signer on an in-memory key for tests and fakes only. `fakes`: `FakeLender`, which answers the calls, emits the journey's envelopes and signs the regulated ones (`keys` to verify), with `script` and `outbox` hooks. `testing`: `lenderContractCases()` and `lspEvent()`. Nothing existing changes.

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0

## 1.7.0

### Minor Changes

- dbaecff: V-CIP webhooks verified without a vendor call (Udofin PR-UDF-046; R1-D-199). `KycPort.verifyWebhook(rawBody, headers, meta?) → { eventId, vcipId, receivedAt }` (`KycWebhookReceipt`), optional on the interface, checks a webhook's size, signature, window and replay only, with no vendor call and no read-back, so a product answers 401 to an unverified event, records `eventId` in its module inbox, acknowledges within 2 s and reads the session back with `vcipStatus` from its queue (IPB-10-27). `handleWebhook` keeps its signature and, where `verifyWebhook` exists, is `verifyWebhook` and then `vcipStatus`. `contracts` adds `verifyKycWebhookWith` (the order: the body's size, at most `KYC_WEBHOOK_MAX_BODY_BYTES` (64 KiB) before anything is read; the Standard Webhooks headers; the signature and `KYC_WEBHOOK_TOLERANCE_SECONDS` (300) window; the replay claim on the delivery's id and timestamp; then the session id), `KYC_WEBHOOK_REFUSALS` (`body_too_large`, `signature_invalid`, `timestamp_stale`, `event_replayed`; `IPB-API-018`, definite), `kycWebhookRefused`, `KYC_WEBHOOK_MALFORMED` (`IPB-PORT-001` for a verified event naming no session) and `KycWebhookReplayStore`. `crypto` adds `verifyStandardWebhook` (C-13: HMAC-SHA-256 over `<id>.<timestamp>.<body>` as IPB-10-21 defines it, constant time, ±5 minutes, `whsec_` secrets, rotation, `v1` only) and `signStandardWebhookForTest`; no new algorithm. `FakeKyc` verifies Standard Webhooks (`FAKE_KYC_WEBHOOK`, `signFakeKycWebhook`, option `webhook: { secrets, replay }`, `vcipStatusVendorCalls`), and its `handleWebhook` now refuses an unsigned event. `KycFixtures.webhook` (optional) drives two new contract cases. `connectors` adds `standardWebhookKycVerifier` for an adapter whose provider signs with Standard Webhooks; `DigioKyc` and `IdfyKyc` refuse `verifyWebhook` `unsupported`; `kycMethodRouter` routes it under `vcip`. **Products: `FakeKyc.handleWebhook` and `verifyWebhook` now refuse an unsigned delivery, so a test that posts an event to the fake must sign it with `signFakeKycWebhook(body)` (from `@infrabyx/fakes` or `@infrabyx/testing`) and pass the headers it returns.** C-13 covers Standard Webhooks v1 by the owner's approval (R1-D-210); RFC 9421 is not approved.

### Patch Changes

- Updated dependencies [82dc7ef]
- Updated dependencies [1cdbf0f]
- Updated dependencies [2f9d3f8]
- Updated dependencies [b0e0b72]
- Updated dependencies [9e626ef]
- Updated dependencies [aac1c2c]
- Updated dependencies [d58d5f0]
- Updated dependencies [dbaecff]
- Updated dependencies [80a843a]
- Updated dependencies [1cdbf0f]
- Updated dependencies [ff2a74b]
- Updated dependencies [d35f7e9]
  - @infrabyx/contracts@1.37.0

## 1.6.2

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0

## 1.6.1

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0

## 1.6.0

### Minor Changes

- 3e69471: Agent request proofs (PR-FBX-46, R1-D-178): `signAgentRequest`, `verifyAgentRequest`, `generateAgentKeyPair` and `agentPublicJwk`, the C-22 profile with its own `typ` (`ipb-agent-request+jws`), bound to tenant, agent, `seq`, method, path and body digest. No new primitive.

### Patch Changes

- Updated dependencies [3e69471]
  - @infrabyx/contracts@1.34.0

## 1.5.18

### Patch Changes

- Updated dependencies [34f5e49]
  - @infrabyx/contracts@1.33.0

## 1.5.17

### Patch Changes

- Updated dependencies [6bb68c1]
  - @infrabyx/contracts@1.32.0

## 1.5.16

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0

## 1.5.15

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0

## 1.5.14

### Patch Changes

- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0

## 1.5.13

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0

## 1.5.12

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0

## 1.5.11

### Patch Changes

- Updated dependencies [0aa0f1d]
  - @infrabyx/contracts@1.26.0

## 1.5.10

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0

## 1.5.9

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/contracts@1.24.0

## 1.5.8

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0

## 1.5.7

### Patch Changes

- Updated dependencies [3c9bb25]
  - @infrabyx/contracts@1.22.0

## 1.5.6

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/contracts@1.21.0

## 1.5.5

### Patch Changes

- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0

## 1.5.4

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/contracts@1.19.0

## 1.5.3

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/contracts@1.18.0

## 1.5.2

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0

## 1.5.1

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/contracts@1.16.0

## 1.5.0

### Minor Changes

- 2a95100: C-27, Apple App Attest verification (owner answer #99; R1-D-59): `verifyAppAttestAttestation` and `verifyAppAttestAssertion`, `decodeCbor`, `appleNonceOf`, `AppAttestError`, and `APPLE_APP_ATTEST_ROOT_PEM` (pinned, fingerprint checked at load), all on `node:crypto` and verify only. C-24 is widened to the Play Integrity scope (`PLAY_INTEGRITY_SCOPE`). The algorithm registry adds `ecdsa-p384-sha384` for Apple's chain only. Tests only: `@infrabyx/crypto/app-attest-test` (`appAttestTestAuthority`, `encodeCbor`), a throwaway authority in Apple's format.

## 1.4.0

### Minor Changes

- 854e309: C-26, HS256 for LiveKit only (owner answer #89, R1-D-33, R1-D-53): `LiveKitCredentials` (API key and a secret encoding at least 32 random bytes; dev keys refused; never printed), `signLiveKitJoinToken` (one room, one identity, publish, subscribe and data grants only, at most 300 s), `signLiveKitServerToken` (exactly one server grant, room-scoped where it must be, at most 60 s) and `verifyLiveKitWebhook` (HS256 only, issuer, expiry with 60 s skew, the body's SHA-256, constant-time). A test fails if HS256 is named anywhere else in the platform's runtime sources. In the algorithm registry and CBOM as C-26.

### Patch Changes

- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
  - @infrabyx/contracts@1.15.0

## 1.3.1

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0

## 1.3.0

### Minor Changes

- 32b53ee: Blind-index keys outside test environments (Finbyx PR-FBX-25; PL1-C-05; R1-D-37). `loadBlindIndexRoot(secrets, { appEnv, product })` reads the product's root HMAC-SHA-256 key from the SECRETS port at `secrets/<env>/kms/blind-index/<product>` (at least 32 bytes, hex or base64url; the public local key is refused) with its version. `tenantBlindIndexKey` derives the tenant- and scope-specific key by HKDF-SHA-256 with the label `<product>/<scope>/v<n>/<tenant>`, which equals the `deriveSubKey(localDevKey(LOCAL_KMS_KEYS.blindIndex), "<product>/<scope>/v1/<tenant>")` a product uses locally today, so local indexes do not change. `BlindIndexer` writes under the current version, looks up under the current and previous versions during a rotation and tells a re-index job which rows to rewrite. `localBlindIndexRoot()` is the local, dev and test root.

### Patch Changes

- Updated dependencies [cff2a02]
  - @infrabyx/contracts@1.13.0

## 1.2.7

### Patch Changes

- Updated dependencies [63c5ad2]
  - @infrabyx/contracts@1.12.0

## 1.2.6

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0

## 1.2.5

### Patch Changes

- Updated dependencies [138ae44]
  - @infrabyx/contracts@1.10.0

## 1.2.4

### Patch Changes

- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0

## 1.2.3

### Patch Changes

- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0

## 1.2.2

### Patch Changes

- Updated dependencies [f5622c9]
  - @infrabyx/contracts@1.7.0

## 1.2.1

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0

## 1.2.0

### Minor Changes

- 849b8f9: DPoP proof verification for customer sessions (RFC 9449; owner answer #84, R1-D-18): `verifyDpopProof` (ES256 only, strict header, key and claim shapes, `htm`/`htu`/`ath` binding, a short `iat` window, the expected `jkt`, `jti` claimed once per key after the proof verifies), `jwkThumbprint` (RFC 7638), `accessTokenHash` and `normaliseHtu`.

### Patch Changes

- Updated dependencies [849b8f9]
  - @infrabyx/contracts@1.5.0

## 1.1.0

### Minor Changes

- 7e38652: JWS for regulated Ecosystem messages (Spec §3.6; G5, R1-D-08): `signRegulatedMessage` (detached ES256 over the JCS form of the CloudEvent, through KMS `sign`, with `kid`, `iat` and `jti` in the protected header), `verifyRegulatedMessage` (ES256 only, strict header allow-list, short `iat` window, `jti` claimed once), `RegulatedKeyRing` for rotation with overlap, and `ReplayStore` with `MemoryReplayStore`.

### Patch Changes

- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0

## 1.0.3

### Patch Changes

- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0

## 1.0.2

### Patch Changes

- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/contracts@1.0.0

## 0.4.1

### Patch Changes

- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
  - @infrabyx/contracts@0.5.0

## 0.4.0

### Minor Changes

- f6e9a88: C-24 widened to Vertex AI (owner approval OWNER-QUESTIONS #27, PL4-C-01): `VERTEX_SCOPE` and `GOOGLE_ASSERTION_SCOPES`. `signServiceAccountAssertion` now signs only for the approved Google scopes (FCM and cloud-platform) and only with Google's token endpoint as audience; any other scope or audience throws.

### Patch Changes

- Updated dependencies [2b07109]
- Updated dependencies [f6e9a88]
- Updated dependencies [200b25a]
- Updated dependencies [9af583a]
- Updated dependencies [288ae44]
- Updated dependencies [b205b1d]
- Updated dependencies [183c532]
  - @infrabyx/contracts@0.4.0

## 0.3.0

### Minor Changes

- e268b60: C-22 (PL3-D-06): `signDetachedJws` (RFC 7515 Appendix F, ES256 through a KMS DER signer),
  `verifyDetachedJws`, `derToJose`, `spkiToEs256Jwk` and `cloudEventSigningPayload` (JCS of a
  CloudEvent without its signature attribute).
- 1ed0659: C-23 `addressHash` (HMAC-SHA-256 of the normalised e-mail or E.164 phone with the group consent
  key, PL3-D-05) and C-24 `signServiceAccountAssertion` (RS256 only for the Google service-account
  assertion that FCM's OAuth requires, PL3-C-01); both added to the algorithm registry.
- 50093e9: C-25 (PL3-C-02): `verifyLeegalityMac`, HMAC-SHA1 verification only, for Leegality webhooks:
  constant-time comparison and a replay window when a timestamp is sent. `hmac-sha1` is in the
  algorithm registry for that use only.

### Patch Changes

- Updated dependencies [50093e9]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [2725b6c]
- Updated dependencies [1ed0659]
- Updated dependencies [53697f5]
- Updated dependencies [dd7a98b]
- Updated dependencies [3951517]
  - @infrabyx/contracts@0.3.0

## 0.2.0

### Minor Changes

- 9ac878e: C-11 JWT/JWS verification on node:crypto (`verifyJwt`, `verifyJws`, `JwksCache`): per-issuer
  ES256/PS256 allow-list, refused headers, strict base64url, ±60 s claim checks, 24 h JWKS cache
  with rate-limited refetch. C-13 vendor signatures (Razorpay, Cashfree, Meta) and Amazon SNS
  SignatureVersion 2 verification with pinned certificate hosts. C-19 `generateWebhookSecret`.
- 858a76a: `telemetryIdHasher` and `deriveSubKey`: HKDF-SHA-256 sub-key under `ipb/telemetry-id/v1` and
  HMAC-SHA-256 truncated to 128 bits for tenant, user and flag-context IDs in telemetry (C-21,
  PL2-C-04).
- 7a36249: Field-encryption format v2 (PL2-D-50): `FieldEnvelope.seal/open` take the C-14 context `{ tenant_id, purpose }`, wrap every data key under it and cache keys per tenant and purpose; v1 stays readable and `rewrapToV2` re-wraps a v1 data key without changing the field ciphertext. `encodeKmsContext`, `decodeKmsContext`, `assertKmsContext`; `LocalKms.generateDataKey` requires a valid context. Also fixes a flaky tamper step in the C-11 differential test.
- 13c7379: `verifyWebhookSecret(expected, presented)`: a presented C-19 inbound-webhook secret is compared in constant time (both SHA-256 hashed first), for vendors that cannot sign their webhooks (PL2-D-64).

### Patch Changes

- 5482043: Test the seed-password character draw directly: the rejection-sampled draw takes an injectable byte source, and the χ² uniformity test (bound unchanged) runs on seeded draws instead of finished passwords, whose rule-based regeneration skews digits slightly (PL1-C-08).
- 9ac878e: `LocalKms.generateDataKey` honours the optional AAD, like the KMS adapters.
- Updated dependencies [2969424]
- Updated dependencies [858a76a]
- Updated dependencies [9ac878e]
- Updated dependencies [ded1ae2]
- Updated dependencies [9c774b9]
- Updated dependencies [7a36249]
- Updated dependencies [13c7379]
- Updated dependencies [0c4535d]
  - @infrabyx/contracts@0.2.0

## 0.1.0

### Minor Changes

- 8f44a2c: PL1 crypto-provider module, the single cryptography call-site (IPB-12-05): RFC 8785 canonical JSON, SHA-256, HMAC-SHA-256 pseudonyms, AES-256-GCM field envelopes with per-tenant data keys from the KMS port (cached ≤ 5 min, rotated after 2^20 uses), HMAC blind indexes, KMS-backed ECDSA P-256 signature records, ULIDs and deterministic seed IDs, IPB-11 seed passwords, an algorithm registry with CycloneDX CBOM export, and LocalKms for local/dev/test with published dev-key fingerprints. node:crypto only (decisions PL1-C-01 to C-10).

  Audience: developer · Reg: none · Notice class: standard

### Patch Changes

- c2cf60a: PL0 toolchain baseline: pnpm 9 lockfile, Turborepo pipeline, ESLint 10 flat config with the IPB
  rules `ipb/vendor-import`, `ipb/schema-boundary` and `ipb/no-process-env` (placeholders),
  Vitest, Prettier, Renovate per IPB-01 §01.4.1.2, SHA-pinned CI and release workflows, and the
  `ipb:check` structural checks. Released with the seven PL1 packages at 0.1.0 (PL1-D-02 / D-06); the fifteen later-phase packages stay unpublished scaffolds until their own phase.

  Audience: internal · Reg: none · Notice class: standard

- Updated dependencies [c2cf60a]
- Updated dependencies [a17086c]
  - @infrabyx/contracts@0.1.0
