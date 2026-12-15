---
"@infrabyx/crypto": minor
"@infrabyx/testing": minor
"@infrabyx/connectors": minor
---

A DPoP test device (`@infrabyx/crypto/dpop-test`, `dpopTestDevice`, re-exported by `@infrabyx/testing`): a throwaway P-256 key that makes RFC 9449 proofs with `ath`, for products' sign-in, refresh and API tests. `FakeCustomerIdentity` in `@infrabyx/connectors/identity`: a customer IdP held in memory for dev and test stacks, under the unchanged `CustomerIdentityBase` rules, with opaque tokens and `lastCode`; refused in prod, dr and pre-prod (PR-FBX-906; R1-D-454).
