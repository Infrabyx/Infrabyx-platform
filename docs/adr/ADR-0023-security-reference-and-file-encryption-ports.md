# ADR-0023 — Register the SECURITY_REFERENCE and FILE_ENCRYPTION ports

- **Status:** Accepted — Finbyx PR-FBX-930, PR-FBX-931 and PR-FBX-114 (2), ordered by the owner on 29 Dec 2026 (R1-D-739, R1-D-751, R1-D-757); the library and the algorithms of FILE_ENCRYPTION by owner answer #371 of 26 Dec 2026
- **Date:** 2026-12-29
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01 §01.4.4.0 (port registration), IPB-01-14, IPB-01-15, IPB-02-19 (data classes), IPB-12 (cryptography); ADR-0009 for the pattern

## Context

A lender against securities needs two kinds of published data: the code of an ISIN at each exchange, and corporate actions that change a pledged balance. A credit bureau may take files only under its own OpenPGP key. IPB-01 has a port for neither.

## Decision

| §01.4.4.0 item         | SECURITY_REFERENCE                                       | FILE_ENCRYPTION                                                                            |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Interface              | `SecurityReferencePort` (`listings`, `corporateActions`) | `FileEncryptionPort.encryptFile`                                                           |
| Files                  | `packages/contracts/src/ports/security-reference.ts`     | `packages/contracts/src/ports/file-encryption.ts`                                          |
| Contract suite         | `securityReferenceContractCases`                         | `fileEncryptionContractCases`                                                              |
| Catalogue row          | tier 3, `int.security_reference.`                        | tier 2, `int.file_encryption.`                                                             |
| Reference adapter      | None. The source is a contract of the product's          | `openpgp`, OpenPGP.js 6.3.2, an optional package                                           |
| Alternatives           | `FakeSecurityReference`                                  | `FakeFileEncryption`                                                                       |
| Config keys            | None yet                                                 | `int.file_encryption.openpgp.enabled` (off), `org.file_encryption.recipients` (two people) |
| Residency / data class | `IN`, INTERNAL                                           | `IN`, REGULATED                                                                            |

**One port for both kinds of reference data.** The same sources publish them, and neither names a client.

**FILE_ENCRYPTION is not part of FILE_TRANSFER.** A file may be uploaded by hand, and a counterparty may take plain files over SFTP. The port does not send and does not decrypt.

**A caller names a recipient and brings no key.** Whoever can swap the key can read the files, so the keys stand in one setting that two people change.

**The library is optional and pinned.** Its licence is LGPL-3.0, and 6.3.3 brings a new dependency that nobody has read yet.

## Verification

Contract suites green against the stand-ins, and for `openpgp` against GnuPG with every accepted kind of key (`port-contract` leg FILE_ENCRYPTION).

## Consequences

- The first adapter of SECURITY_REFERENCE brings its keys, a `PORT_EXIT` entry, a `port-contract` leg and a second adapter.
- FILE_ENCRYPTION has one real adapter. A second one comes when a counterparty asks for another format; until then the way out is the counterparty's own upload page.
- The rows of IPB-01 §01.4.4.3 are requested as PR-098.
