---
"@infrabyx/tenancy": minor
---

`PLATFORM_MIGRATION_PACKAGES` includes `@infrabyx/registers` (R1-D-335), now published at 1.0.0: `infrabyx-migrate` applies `registers/0001_init.sql` and `0002_sealed.sql` when the package is installed, and skips it otherwise.
