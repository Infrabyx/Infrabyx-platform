# The rest of the platform (owner's order of 29 December 2026, 19:30 IST; R1-D-739)

This list is the state of the order. Whoever takes the session lock goes on with the first item that is not done. Everything new is off by default; small steps go together (OWNER-BATCH-01); each group gets one release.

**Before it:** the pull requests C3 with PR-LD-61 and C6, C2 with C4, the sign-in of one product at another (off), and their release. **Keycloak 26.8.4-2** goes before whatever is open on 30 December, 17:33 IST. **#381 with both documents** needs the owner's own yes on the day; READY FOR BYPASS shows the full list of what changes.

## Group A: requests that had not reached the platform

| No. | Request                              | What is built                                                                                                                                                                                                                                              | State                                  |
| --- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | LDC-95                               | A product's own check at the moment of a decision. It can only refuse, never allow more                                                                                                                                                                    | Built (R1-D-740)                       |
| 2   | PR-LD-67                             | A mark "needs two people" for each tenant and setting, set by one person and taken off by two                                                                                                                                                              | Built (R1-D-741)                       |
| 3   | PR-LD-65                             | One message with a secret link to a signed-out account by its id; nothing of the secret is kept                                                                                                                                                            | Built (R1-D-743)                       |
| 4   | PR-LD-66                             | A database function that says whether named rows of a rule set are reviewed and released; answers name the rows that do not count, and why                                                                                                                 | Built (R1-D-742)                       |
| 5   | PR-OH-50, PR-FBX-C01                 | One helper that signs and checks a request by RFC 9421 with ed25519, with Node's own functions; the sender of outgoing webhooks; the schema of an entry of the tenant map (4.1). `second_admin_email` is released already                                  | Built (R1-D-744)                       |
| 6   | PR-UDF-1001, 1002; PR-FBX-C02 to C04 | Shapes of the promise, settlement, notice and case messages; the layout of the daily comparison file; a withdrawn consent, a receipt taken back, a loan opened again. Where the Specification gives no fields or no message: a proposal, and nothing built | Built (R1-D-745); three proposals wait |
| 7   | PR-UDF-1003                          | One manifest that can attach one part of a module, each with its own licence                                                                                                                                                                               | Built (R1-D-746)                       |
| 8   | PR-EQ-1001 to 1003                   | An order names its currency; a port for an escrow partner; a daily reference rate. Ports and stand-ins only; no money moves                                                                                                                                | Built (R1-D-747); no adapter           |
| 9   | PR-EQ-065                            | Adding and removing a participant of a video room. Only when a video service is chosen                                                                                                                                                                     | Waits                                  |

## Group B: requests that were postponed

| Request               | What is built                                                                            | State                                                               |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| PR-FBX-940, PR-FBX-94 | A caller from outside with a token bound to its key or certificate, on the list of links | Built, off (R1-D-753)                                               |
| PR-FBX-919            | More clean-ups ask for a hold; C3 had covered most                                       | Built (R1-D-748). The erasure of a whole tenant waits for the owner |
| PR-FBX-922            | The record of an incident (C4) with an owner                                             | Built (R1-D-748)                                                    |
| PR-FBX-932            | A job with a time of day and a record of each run                                        | Built (R1-D-749)                                                    |
| PR-FBX-929            | A file that a person uploads: its versions and who uploaded which                        | Built (R1-D-750)                                                    |
| PR-FBX-930, 931       | The port SECURITY_REFERENCE: codes at the exchanges and corporate actions                | Built, no adapter (R1-D-751)                                        |
| PR-FBX-943, 944       | Rows of fields that a person adds; a file's fingerprint                                  | Built (R1-D-752)                                                    |
| PR-FBX-917, 918       | A tenant's own key; long jobs wait for it                                                | Built, off (R1-D-754; question #400)                                |
| PR-UDF-094            | A letter as an ODT file                                                                  | Built, off (R1-D-755)                                               |
| PR-UDF-101            | Certificate pins of a phone app                                                          | Built (R1-D-756)                                                    |
| PR-FBX-114 (2)        | OpenPGP, as answered in #371                                                             | Built, off (R1-D-757)                                               |

## Group C: at least two vendors for each service

| No. | Step                                                                                                                                                                                       | State                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | One table: each port, its adapters, which methods each adapter really has, and what is missing                                                                                             | Built (`docs/connections/README.md`)                                                                                                       |
| 2   | CKYC; Experian, Equifax, CRIF High Mark; a second account aggregator; a second check of a PAN                                                                                              | Second PAN check and three bureaus built, off (R1-D-758, R1-D-759). CKYC and the second account aggregator built, off (R1-D-776, R1-D-777) |
| 3   | Bank payouts: they move money, so a plan only, then the owner's yes                                                                                                                        | Plan approved: steps 1 to 4, off (#402)                                                                                                    |
| 4   | One shared page "Connections": for each service the vendors, on or off, tried or not tried, a test button, two people for a change; secrets are never shown. It extends the settings pages | Built (R1-D-760)                                                                                                                           |
| 5   | A test that swaps one vendor for another in each port, and a line in the exit runbook on how long it took                                                                                  | Built (R1-D-761)                                                                                                                           |

**Rules.** Only documents that a vendor publishes; no field name is guessed. Where a document goes to customers only: the frame, the stand-in and its tests, and a list of what the owner asks the vendor for. No confidential document, and nothing copied from one, enters this public repository. The lender itself is the member of the bureaus and the registered user of CKYC and the account aggregators; that stays in code. No Aadhaar number is stored.

## Group D: later topics

Amounts in Indian words and the Tally file are built. Microsoft 365, the frame of a phone app, and labour rules with payroll get a plan of one page each and no code until a second product needs it. **All done** (R1-D-763 to R1-D-765; the plans are in `docs/plans/`).

## Limits

A major version, the exception for #381, a new licence other than that of `openpgp`, a new account or cost, and anything on the locked list wait for the owner. A check is never weakened. If the weekly limit runs short: finish the open pull request, hand over, set the lock FREE.
