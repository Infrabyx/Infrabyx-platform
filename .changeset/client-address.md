---
"@infrabyx/tenancy": minor
"@infrabyx/testing": minor
---

Security: the client's address behind trusted proxies, for a rate-limit key (EquatorCl PR-EQ-016, R1-D-539; guide §7jz). The first entry of `X-Forwarded-For` is the client's own text, so a limit keyed on it can be avoided with a new value for each request.

- `tenancy`: `clientAddress({ forwardedFor, peer }, trust)`, with `trust` a count of proxies (Next.js, which has no socket peer) or their networks. `null` means no trusted proxy names the client: use one shared key.
- `testing`: `clientAddressContractCases` proves on your own wiring that nothing the client sends changes the result.
- The scaffold's public site keys its form limit this way, without the User-Agent, and takes `APP_TRUSTED_PROXIES` (default 1).
