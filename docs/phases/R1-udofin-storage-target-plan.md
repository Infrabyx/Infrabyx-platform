# R1 plan: the rest of a lender's storage target (PR-UDF-166 (2), (3) and (5))

Owner's order of 28 Dec 2026, part B: "A new dependency or a new way to encrypt: a plan first, then my yes on that item only." Decision R1-D-693. Questions #384 and #385. Parts (1), reading back, and (4), a file larger than 256 MB, needed neither and are built. **Part A is built** (owner's yes to #385 (a), R1-D-699). **Part B is built** (owner's yes to #384, R1-D-700; guide §7vv); part C waits for a lender that names one, and SharePoint is refused (#385 (b) to (d)).

## A. A role of the lender in place of an access key (part 2)

The lender makes a role in its own AWS account. The role trusts one role of the platform and asks for an **external id**, a value that the product makes for this one target, so that nobody else can have the platform act on this lender's bucket. The platform asks AWS for credentials of at most one hour and asks again before they end.

- **New dependency:** `@aws-sdk/client-sts` 3.1152.0 (Apache-2.0), the publisher and the version of the six AWS clients that `connectors` has. Its own dependencies are packages that the lockfile has already, so the lockfile grows by one package.
- **Interface:** `S3StorageTargetOptions.role: { arn, externalId, sessionName }` in place of `credentials`. The external id is made by the product with at least 128 random bits, is shown to the lender's administrator, and is not a secret.
- **Refused:** an ARN that is not a role of a customer's account; both `role` and `credentials`; an endpoint of STS outside `ap-south-1` and `ap-south-2`.
- **Tests:** the call has the external id; the credentials are asked for again before they end; a refusal says `auth_failed` and names no account.
- **Added while building:** the test write asks for the role once without the external id and refuses the target if AWS gives it, as AWS advises for a role in somebody else's account.
- **What was ready before:** `credentials` may be a function whose answer has `expiration`. A product that asks STS itself can use a role today.

## B. An archive encrypted for the lender's own key (part 3)

The lender gives a certificate. The archive becomes one file `<archive>.zip.cms` that only the lender's private key opens.

- **Form:** CMS `AuthEnvelopedData` (RFC 5083, RFC 5084): the file under a new AES-256-GCM key, and that key under the certificate by RSA-OAEP with SHA-256 (RFC 8017), 3072 bits or more. **The lender opens it with OpenSSL 3 and needs no program of the platform:** `openssl cms -decrypt -binary -inform DER -in a.zip.cms -inkey lender.key -out a.zip`. This was tried with OpenSSL 3.0.
- **No new dependency:** `node:crypto` has both ciphers; the envelope is written in `@infrabyx/crypto`, which reads ASN.1 today and gets a small writer for it.
- **Why not OpenPGP:** it waits for the pilot, by the owner's order. CMS uses the certificate that a bank's IT has already.
- **Why it needs care:** a lost key makes every delivered archive unreadable, for the lender and for us. So the certificate is registered with the approval of two people, its fingerprint is confirmed by the lender by another way, a sealed test file is written and the lender confirms that it opens, and the platform keeps its own copy of the archive as today.
- **Changed while building:** the lender proves that the test file opens with a code that is only in that file, not with a word of "yes". The platform's own copy ends after its days as today, so it is no way back after a lost key.
- **The canary stays as it is:** it holds only a time. The file `<archive>.<first 16 digits of the fingerprint>.zip.cms` names its certificate.
- **The restore test** (part 1) can then only compare the SHA-256 of the encrypted file, because we cannot open it.

## C. Azure Blob, Google Cloud Storage and SharePoint (part 5)

| Target               | New dependencies                                                                               | Residency                                                                                                                                           | Never overwritten, and locked                                                                                                         | Recommendation                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Azure Blob           | `@azure/storage-blob` 12.34.0 and `@azure/identity` 4.14.1 (MIT), which name 19 other packages | The data interface does not name the region. It is `declared` by the operator, as for SFTP, unless the lender lets us read the account's properties | Yes, `If-None-Match`; a lock with a container that has versions and an immutability policy                                            | Yes, when a lender names it                                      |
| Google Cloud Storage | `@google-cloud/storage` 9.1.0 (Apache-2.0), which names 9 other packages                       | The provider answers: `ASIA-SOUTH1` or `ASIA-SOUTH2`                                                                                                | Yes, `ifGenerationMatch: 0`; a lock with object retention                                                                             | Yes, when a lender names it                                      |
| SharePoint           | None: Microsoft Graph over HTTPS                                                               | Only a tenant with more than one location names it; else `declared`                                                                                 | An upload can refuse a name that exists, but anybody with rights can change the file later. No lock, and no SHA-256 from the provider | No. A lender that wants it there can copy it from its own bucket |

Each would be one adapter behind the same port, off by default (`int.storage_target.<adapter>.enabled`), with the contract cases of the port against Azurite or a stub, and **unproven until a lender's account exists**. That is why each waits for a lender that names it: an adapter that nobody can try against the real service is work and a dependency without a use.

## D. Order after a yes

A, then B, each in a pull request of its own. C only when a lender names one.
