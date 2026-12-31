---
"@infrabyx/connectors": minor
---

For a product that keeps the record of its sign-ins for longer (PR-UDF-181): "sign out everywhere", the removal of a device, a new sign-in with the same browser and the erasure of an account no longer delete that record. It is locked in `connectors.customer_sign_in_locked`, seen by nobody, opened by `LockedSignInRecords` for a legal hold or an authority's written order, and deleted by `CustomerSignInRetention` when its days are over. Without the longer time nothing changes. Migration `connectors/0037` (one new, empty table). R1-D-817; guide §7rd.
