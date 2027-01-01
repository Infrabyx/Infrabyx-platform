---
"@infrabyx/testing": patch
---

The KYC contract no longer reads a SHA-256 as an Aadhaar number. About one digest in forty has twelve digits between two letters, and the contract failed by chance. Every other value is checked as before.
