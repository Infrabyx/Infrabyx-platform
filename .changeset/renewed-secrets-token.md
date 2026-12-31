---
"@infrabyx/connectors": minor
---

PR-OH-55: `VaultSecrets` takes `auth: { kind: "token-provider", token: async () => … }`, as `VaultTransit` does. The token is asked for at each call, so a renewed one needs no new start. Both adapters refuse an empty token before anything is sent, and never show what the provider threw. R1-D-819; guide §7re.
