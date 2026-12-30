---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
---

The OpenAPI document of a product from its Zod schemas (PR-FBX-47): `@infrabyx/contracts/openapi` has the contract of a route, the OpenAPI 3.1 document made from a set of them, the drift check against the committed file, the scope check, the check of a request with the place of each error, and the answer of `/v1/meta`. `@infrabyx/tenancy/nest` puts a handler on its contract (`@Contract`, `@ContractInput`), finds handlers without one and serves `/v1/openapi.json` and `/v1/meta`. Nothing changes for a product that does not use it. R1-D-790; guide §7qo.
