# ADR-0021 — Register the MAILBOX port

- **Status:** Accepted — Operations Hub PR-OH-38, asked for by the owner on 24 Dec 2026, 14:35 IST; built in R1-D-621; no real mailbox connected, no account opened
- **Date:** 2026-12-24
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-01 §01.4.4.0 (port registration), §01.4.4.1 (common conventions), §01.4.13 (exit), IPB-01-15, IPB-01-16, IPB-02-43 (egress), IPB-02-44 (files)

## Context

Products want what people write to an address of theirs to become work: a ticket, a task, a document. The EMAIL port receives replies to a message that the platform has sent, pushed by the sending
provider. It cannot read a mailbox that belongs to an organisation and lies with a mail provider.

## Decision

| §01.4.4.0 item         | MAILBOX                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interface              | `MailboxPort.read({ after?, since, max? })` in `contracts/src/ports/mailbox.ts`: the messages as received, oldest first, each with an opaque position |
| Contract suite         | `mailboxContractCases` in `testing/src/ports/mailbox.ts`                                                                                              |
| Catalogue row          | tier 2, `int.mailbox.`; the IPB-01 §01.4.4.3 row is requested as PR-077                                                                               |
| Reference adapter      | `imap`: IMAP over TLS with a password from SECRETS; off, unproven                                                                                     |
| Alternatives           | `FakeMailbox` (green in CI). Microsoft Graph: not built, because it needs an account                                                                  |
| Config keys            | `int.mailbox.imap.enabled` (false), `int.mailbox.imap.allow_hosts` (`[]`); host, user, folder and the password's SECRETS path are the product's       |
| Residency / data class | `IN`; CONFIDENTIAL                                                                                                                                    |

**Reading only.** The port has no method that writes, so no adapter can offer one.

**The port hands over bytes; one intake reads them.** `MailboxIntake` in `@infrabyx/notify` parses, checks and counts. IMAP and Microsoft Graph both give the original message, so limits, verdicts,
attachments and "each message once" are written and tested once and not in each adapter.

**The IMAP client is our own**, about 130 lines over Node's TLS, because reading needs only a few commands. The libraries on offer bring marking, moving, deleting and OAuth, and a server's
answers would pass through code that we would have to limit from outside.

## Consequences

- A provider that takes only OAuth (Microsoft 365, and Google without an app password) cannot be read yet.
- The first real mailbox needs the owner's yes. The adapter's entry in `sandbox-status.json` then changes.
