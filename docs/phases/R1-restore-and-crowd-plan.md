# R1 plan: restore drill and crowd test (C2)

**29 Dec 2026.** The owner's order of common parts, C2 (R1-D-722). Decision R1-D-728, guide §7oq, threat model 3.403. A minor of `testing`; no new package, no dependency, no migration, no setting.

## What is asked

Save the database and files, set them up elsewhere, compare every table, the audit chain and the file checksums, and write the time taken. A small program that plays many visitors and measures. Three products wrote the first, one the second.

## The restore drill

1. `fingerprintDatabase`: for each table the number of rows and a sum of hashes that does not depend on their order; the sequences; each object of the schema with its rights, as a hash. In one read-only moment.
2. `restoreDrill`: refuse a target that is not empty or lacks a role; `pg_dump` at that same moment into `pg_restore`; then the checks.
3. `checkRestored`: the checks alone, for what a provider restored.
4. The checks: compare the fingerprints; recompute each tenant's chains with `verifyChain` in pages; compare files by bytes, all or one in so many; the product's own test; the times against what is allowed.

## The crowd test

`runCrowd`: visitors that come one after another, each with cookies, pauses that repeat with the same seed, answers counted by step in steps of two per cent, limits, an early end.

## Tests

- PostgreSQL with the tools of the server's image: a whole copy passes; a lost row, value, right, policy, trigger and table is found; a ledger with its tail cut or an entry changed; a missing and a changed file; too late; a target that is not empty; a failing tool; a user who does not see every row; the program.
- A small HTTP server: shares, cookies, limits, errors, no answer, an early end, what is refused, the program.

## Rollback

Development only. Take the package of the release before.
