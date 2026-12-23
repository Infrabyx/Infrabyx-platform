---
"@infrabyx/tenancy": minor
"@infrabyx/testing": minor
---

Security: the client's address behind trusted proxies, for a rate-limit key (EquatorCl PR-EQ-016, R1-D-539, R1-D-541; guide §7jz). The first entry of `X-Forwarded-For` is the client's own text, so a limit keyed on it can be avoided with a new value for each request.

- `tenancy`: `clientLimitKey({ forwardedFor, peer }, trust)`, with `trust` a count of proxies or their networks. IPv6 is limited per /64, IPv4 per address, and an IPv4-mapped address counts as IPv4. `null` means no trusted proxy names the client: use one shared key and log a warning. `clientAddress` returns the full address, for audit.
- `testing`: `clientAddressContractCases` proves on your own wiring that nothing the client sends changes the key.
- The scaffold's public site keys its form limit this way, without the User-Agent. `APP_TRUSTED_PROXIES` defaults to 1 below staging and must be set from staging upwards; 0 uses the socket's address.
