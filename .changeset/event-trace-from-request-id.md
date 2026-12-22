---
"@infrabyx/config": minor
---

Events take any context trace ID (FinbyxCl PR-FBX-984, R1-D-528). A W3C trace ID is kept, in lower case. Any other ID, such as a request ID, maps to the first 32 hex digits of SHA-256 over `trace:<id>`. The audit ledger keeps the ID as sent. Before this, such a change failed. `eventTraceIdOf` gives the mapping.
