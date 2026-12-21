---
"@infrabyx/connectors": minor
---

ZeptoMail settings for the EMAIL adapter `smtp` (owner question #313; R1-D-513). New: `ZEPTOMAIL_IN` (Zoho ZeptoMail's India data centre: `smtp.zeptomail.in`, 587, STARTTLS, residency `IN`); `smtpRelayOptions(settings, { prefix, env })`, which builds the host, port, TLS mode and the two SECRETS paths from the `int.email.smtp.*` settings; and the option `tenantSender(tenantId)`, so each tenant mails from its own verified domain (`int.email.sender.*`), refused with `sender_domain_mismatch` when the address is off that domain. `smtp` stays unproven in `sandbox-status.json` until the owner's ZeptoMail test account exists. See guide §7jk.
