---
"@infrabyx/connectors": minor
---

The ledger no longer gets a hash of an address, a login or a visitor (PR-EQ-064, R1-D-656). `ContactVerification`, customer sign-in and `PgIdempotencyStore` take `hasher` and keep such hashes under the tenant's key. `PgIdempotencyStore` binds the request's hash to the idempotency key in every case. Give it in two deployments (guide §7nb). A second login moves to the current key at the next sign-in with it. A change of the first login that cannot be finished is taken back in every case. `vendorEventId` of Brevo and MSG91 has a new form without the address.
