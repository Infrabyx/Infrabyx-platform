---
"@infrabyx/contracts": minor
"@infrabyx/config": minor
"@infrabyx/ui": minor
---

Fields that a tenant adds to a record type (PR-LD-07): `@infrabyx/contracts/custom-fields` checks definitions, changes and values; the settings service refuses a wrong definition of `cst.custom_fields.<record_type>` and the removal of a field in use; `@infrabyx/ui/form` draws them (`CustomFields`, `customFieldSummary`). `Field` takes `min` and `max`. No migration. Guide §7mg; R1-D-614.
