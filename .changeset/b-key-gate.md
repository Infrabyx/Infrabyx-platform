---
"@infrabyx/export": minor
---

`ExportService` takes a `keyGate`: an export waits for a tenant's own key and does not fail. `restrictedKeyId` and `fieldOpener` may answer later, and get what a tenant's own key needs (PR-FBX-918, R1-D-754; guide §7pl).
