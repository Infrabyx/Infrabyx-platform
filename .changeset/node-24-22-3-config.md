---
"@infrabyx/config": minor
---

ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

The setting `ipb.runtime.node_version` now defaults to `"24.22.3"`.
