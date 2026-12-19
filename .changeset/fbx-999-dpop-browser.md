---
"@infrabyx/crypto": minor
---

PR-FBX-999 (R1-D-506): `@infrabyx/crypto/dpop-browser`, a production DPoP proof maker (RFC 9449) for a web portal. `browserDpop()` makes an ES256 key pair with WebCrypto on first use (the private key non-extractable), keeps it in IndexedDB (`indexedDbDpopKeyStore`; `memoryDpopKeyStore` where IndexedDB is unavailable, `persistent: false`), and answers `thumbprint()` (the `dpop_jkt`), `jwk()`, `proof({ htm, htu, accessToken? })` (a fresh `jti`, `iat`, `ath` with a token; `htu` without query or fragment, https only, http for localhost), `rotate()` and `signOut()` (deletes the key; the next proof has a new one). Its proofs pass `verifyDpopProof`. No `node:` import; WebCrypto and IndexedDB only. See guide §7je.
