---
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/testing": minor
---

A signed request between Infrabyx products by RFC 9421 with Ed25519, the key in the KMS: `signHttpRequest`, `HttpSignatureVerifier`, `kmsHttpSigner`. `ProductWebhookSender` sends one message to another product as a signed Standard Webhook over mutual TLS and says when to try again. `TenantMapEntry` reads an entry of the tenant map (PR-OH-50, PR-FBX-C01, R1-D-744; guide §7pb).
