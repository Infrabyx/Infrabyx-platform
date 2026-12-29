---
"@infrabyx/tenancy": minor
---

A product can name roles of its own that may ask for and approve the erasure of one account (PR-UDF-170, R1-D-711): `tenancy.erasure_names_role(role, asks, approves, why)` in a migration of the product. Two different people, a role held before the request and a fresh sign-in stay. Lists of accounts, files and workspaces know no such role. Nothing changes for a product that names none, and no erasure is turned on. Migration `tenancy/0056`.
