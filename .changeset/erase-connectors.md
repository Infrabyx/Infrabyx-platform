---
"@infrabyx/connectors": minor
---

`S3Storage.eraseObject`, off until the option `erasure` is given (PR-EQ-060, R1-D-658). It removes every version and marker in both regions, and nothing while any of them is locked.
