---
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/connectors": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

ESIGN: `downloadSignedSoFar` gives the file with the signatures it has now, before everybody has signed, and `SignatureRecord.inFile` says which signature in the file is whose, with the file's length and SHA-256 right after it (PR-LD-59; R1-D-716; guide §7of). `padesSignatureRevisions` of `@infrabyx/crypto` reads the same from any signed PDF. Not proven with a provider yet.
