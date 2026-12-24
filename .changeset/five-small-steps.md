---
"@infrabyx/consent": minor
"@infrabyx/seed": minor
"@infrabyx/export": minor
---

`PurposeConsents` takes `noticeMakerRoles`, more roles that may draft a consent notice (Operations Hub PR-OH-30). The Hub's personas include two CRM administrators, a director, a register administrator and a data protection officer (PR-OH-34). The archive's README says to open the CSV files as text; the reference map is `REF-EXPORT-1.12` (PR-OH-37).

export_map: REF-EXPORT-1.12

**For customers:** the README of an archive now says to open its CSV files as text, because a value that starts with `=`, `+`, `-` or `@` may be read as a formula by a spreadsheet. The files themselves have not changed.
