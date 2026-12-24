---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/notify": minor
"@infrabyx/config": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.
