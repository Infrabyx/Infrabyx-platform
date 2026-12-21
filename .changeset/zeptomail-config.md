---
"@infrabyx/config": minor
---

Settings for the ZeptoMail relay (owner question #313; R1-D-513): `int.email.smtp.host` (default `smtp.zeptomail.in`), `int.email.smtp.port` (587), `int.email.smtp.tls` (`starttls`), `int.email.smtp.credential_path` (the SECRETS folder, default `email/smtp`), and per tenant `int.email.sender.address` and `int.email.sender.domain` (no default). `int.email.smtp.enabled` stays off. See guide §7jk.
