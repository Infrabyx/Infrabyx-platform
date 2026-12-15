---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/connectors": minor
"@infrabyx/testing": minor
---

The AA_FIU port carries the AA's identity, the signed consent artefact and signature results as evidence (PR-FBX-92; R1-D-462, owner question #291). `@infrabyx/contracts`: a shared `SignatureCheck` (`VERIFIED`, `NOT_VERIFIED` or `FAILED`, by `PLATFORM`, `PROVIDER` or `NONE`, with `alg`, `keyId`, `checkedAt` and `reason`), `signatureNotVerified`, `CompactJws`, `isCompactJwsShape`, `AA_ID_REGEX`, `aaIdFromHandle` and `AaConsentEvidence`; optional `aaId`, `artefactJws` and `artefactSignature` on `AaConsent` and `fipSignature` on `FiPayload`. `@infrabyx/fakes`: the fake AA fills them with a synthetic artefact and NOT_VERIFIED results, with options and `sendArtefact` for other results; `fakeConsentArtefactJws`. `@infrabyx/connectors`: `setu-aa` fills `aaId` from the handle's suffix (kept in an optional `aaId` on `SetuConsentRecord`) and NOT_VERIFIED results; no artefact yet. `@infrabyx/testing`: contract cases for the shapes, for no result VERIFIED by the platform and for a malformed or oversize artefact never returned. No signature is verified: RS256 is not an approved algorithm.
