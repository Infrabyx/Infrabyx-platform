---
"@infrabyx/testing": patch
---

`lenderContractCases` scans a message's payload for Aadhaar-like numbers without its detached `jws`, so a random ES256 signature can no longer fail the case at random (Udofin PR-UDF-132; guide §7gw).
