---
"@infrabyx/tenancy": patch
---

`rateLimitError` sets `meta.retryAfterSeconds`, so `toProblem` gives `retry_after_seconds` and `problemHeaders` gives `Retry-After` on every 429 from `RateLimiter.consume`; `meta.retry_after` is kept with the same value (PR-UDF-102; R1-D-348).
