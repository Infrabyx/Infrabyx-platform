---
"@infrabyx/seed": minor
---

Seed credentials are idempotent (PR-FBX-75; guide §7gn). Without `--rotate`, a current `SEED_CREDENTIALS.md` (or, with `--no-file`, a complete set of vault entries) is kept with its users, and only a missing user is created with the recorded password. With `--rotate`, or without a current record, an existing user's password is reset through `IdentityProvisioning.setPassword` instead of failing with IPB-PORT-004. The rotation log keeps its earlier rows. `generateCredentials` returns `CredentialsResult` (`kept`, `created` added), and `onGenerated` receives both.
