---
"@infrabyx/connectors": minor
---

PR-FBX-998 (R1-D-507): the EMAIL alternative `smtp` (`SmtpEmail`), for a mail provider's SMTP submission service. TLS required: `tls: "implicit"` (465) or `"starttls"` (587; the server must offer STARTTLS, nothing but EHLO goes before it, and plaintext after its reply is refused); TLS 1.2 or later, the certificate checked against `host`. Credentials from SECRETS (`usernamePath`, `passwordPath`), read on every connection; AUTH PLAIN or LOGIN inside TLS only. The host must resolve to public addresses only. Rendered content (`content`) with attachments; a template message, `sendRaw`, `getStatus`, `verifyWebhook`, `verifyDomain` and `suppress` are refused as unsupported. 4xx is `IPB-PORT-002`, 5xx `IPB-PORT-001` with `definite: true`. Off (`enabled`, from `int.email.smtp.enabled`) and listed as unproven in `sandbox-status.json` until the owner picks a relay. See guide §7jf.
