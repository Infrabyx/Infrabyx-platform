# Plan: OpenPGP for outgoing files (PR-FBX-114 (2))

**Status: built on 29 December 2026 and off (R1-D-757; guide §7po).** Approved by the owner on 26 December 2026 (OWNER-QUESTIONS #371); the order of 29 December lifted "after the pilot". The yes is for `openpgp`, exactly 6.3.2, with an exception for its licence LGPL-3.0, and for the algorithms below. RSA with 2048 bits stays refused until the owner says yes for the bureau that needs it. It is unproven until a bureau's test system has opened a file.

## Why

A credit bureau may take a file only when it is encrypted to the bureau's own OpenPGP key (Spec §12.2). Finbyx uploads such a file by hand today
and keeps doing so for the pilot. This is therefore not needed for the pilot to start.

## What it does, and what it does not

- `encryptFile(file, recipient)` gives one encrypted file. It can be opened only with the recipient's private key.
- It can also sign the file with the sender's key, if the bureau asks for that. Off by default.
- It does not decrypt. A file that a bureau sends back encrypted would be a request of its own.
- It does not send. The file goes out through `FILE_TRANSFER` or by hand, as today.

## Which library

| Choice                     | Licence           | For                                                                            | Against                                                                     |
| -------------------------- | ----------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| **`openpgp` (OpenPGP.js)** | LGPL-3.0 or later | The usual library for Node.js, maintained, no install script, no other program | The licence needs your exception (see below)                                |
| `kbpgp`                    | BSD-3-Clause      | A licence we allow already                                                     | Twelve small dependencies, a much smaller circle of users, old algorithms   |
| GnuPG as a program         | GPL-3.0           | The reference everybody tests against                                          | A second program in every image, with its own key store on disk and updates |
| Our own code               | ours              | No dependency                                                                  | Never write cryptography ourselves                                          |

**Recommended: `openpgp`, exactly 6.3.2,** of 24 September 2026. The npm registry lists no known vulnerability for it (asked on 26 December 2026).

**Not 6.3.3, the newest.** Every release since 6.0 had no dependency at all. 6.3.3, of 20 November 2026, takes in `eckey-utils` 0.7, a package by one
other person whose 0.7 line was last changed in 2023. That may be harmless. But it would handle keys, so somebody reads its code, and the reason for
it, before we take a version that has it. Renovate gets a rule that holds `openpgp` back until then.

## The licence

LGPL-3.0 lets a closed product use the library when three things hold, and they do here:

1. It stays unmodified and a package of its own in `node_modules`, so anybody could replace it. It is never bundled and never sent to a browser.
2. `NOTICE` names it and its licence, and the licence text ships with it.
3. Nothing in our terms forbids a customer to look into how the library works together with ours.

The licence check refuses LGPL today. It would get one exception for this package, as for `libvips` (#53). For a product delivered to a customer's own
servers, a lawyer should confirm point 3 against the licence agreement.

## How it is built

- **Where:** an adapter in `packages/connectors/src/file-encryption/`, behind a small port `FILE_ENCRYPTION`, with a fake for tests. The library is
  loaded only when the adapter is made. Off by default.
- **The recipient's key** is a setting of the tenant: the public key and its full fingerprint. A change needs a second person, because whoever swaps
  the key reads the files. The adapter compares the fingerprint before each use and refuses a key that has ended, was withdrawn, or cannot encrypt.
- **The sender's signing key** is a name in SECRETS (Spec §12.2: the tenant's vault). Its value is read for one file, and is never logged.
- **Algorithms:** AES-256 for the file, with its integrity check always on. The recipient's key is Curve25519, a NIST curve, or RSA with 3072 bits or
  more. A bureau that has only RSA 2048 is refused until you say yes for that bureau. SHA-1, 3DES, CAST5 and a file without an integrity check are refused.
- **Compression off,** so that the size tells nothing about the content.
- **The ledger** gets the hash of the file before and after, the fingerprint and the size. Never the content.
- **Limits:** 256 MiB for one file, as for `FILE_TRANSFER`, and in a worker, so that a large file does not stop other requests.

## Tests

- What it makes is opened by GnuPG in the test container, with a key of each kind, and the other way round for the signature. GnuPG is in the test only.
- A changed byte, a wrong fingerprint, an ended key, a withdrawn key and a weak key are each refused.
- No key, no file name and no content in a log or an error.

## Order and size

One pull request for port, adapter, fake and tests, with a second reader. No migration. One minor each of `contracts`, `connectors`, `fakes` and
`config`. Before it is switched on, one file is tried with the bureau's own test system; that needs the bureau's consent and is the owner's step.

## What the owner decided (#371, 26 December 2026)

1. Yes to `openpgp` 6.3.2 with the exception for LGPL-3.0.
2. Yes to the algorithms above. RSA 2048 waits for a yes of its own, for the bureau that needs it.
3. After the pilot has started.
