---
"@infrabyx/consent": patch
---

`ConsentPurge.sweep` reaches every due record, also behind ones that must stay. Migration `consent` 0007: a tenant's first run only reports what is due and deletes nothing (OWNER-QUESTIONS #337 (2); R1-D-551; guide §7ki).
