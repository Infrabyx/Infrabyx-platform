---
"@infrabyx/contracts": minor
---

Checks a tenant's own CSV files against a product's templates before anything is stored (PR-FBX-104, step 1): `@infrabyx/contracts/intake` with `intakeTemplates`, `intakeTemplateCsv`, `readIntakeFile` and `checkIntakeFiles`. Findings name the row and the column, never the value. Guide §7mh; R1-D-616.
