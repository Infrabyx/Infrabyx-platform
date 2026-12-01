# R1 plan — idempotent seed credentials (PR-FBX-75; batch 16)

Request: FinbyxCl PR-FBX-75, forwarded by the owner on 1 Dec 2026 (R1-D-368 (1)). UdofinCl and ComplyCl carry the same fix in their products. IPB-11 §11.3.E, §11.4.6, §11.4.7; IPB-01-33.

## Problem

`generateCredentials` (seed 1.1.6) generates a new password for every persona on every run and creates each user with it. On a second run the IdP already holds the users, so the Keycloak adapter answers `IPB-PORT-004` (its 409) and the run stops. `--rotate` only changes the rotation log's wording and fails the same way.

## Interface (`@infrabyx/seed` minor)

- `generateCredentials(o)` returns `CredentialsResult { count, path, kept, created }` (it returned `{ count, path }`); `onGenerated` also receives `kept` and `created`. Additive.
- No change to `CredentialsOptions`, the CLI flags, the guards (`SEED_REFUSED_ENVS`, `SEED_ENABLED`) or the file format.

## Behaviour

1. **Keep (no `--rotate`):** the record is current when the file passes `checkCredentialsFile` (exactly the product's personas, roles and tenants) and every persona has a password. With `--no-file`, it is current when the vault has an entry for every persona. Each persona is then created with the recorded password; an `IPB-PORT-004` means the user exists and is left alone. In file mode, a missing vault entry is written from the file. Nothing else is written: no new hash, no new file, no new vault version.
2. **New passwords (`--rotate`, or no current record):** unique passwords as before (the salted hash list, IPB-11 §11.4.7). A user that exists (`IPB-PORT-004`) has its password reset through `IdentityProvisioning.setPassword` with the same `temporary` flag the environment gives a new user. The file is rewritten; its earlier rotation-log rows are kept and a row is added (`rotation`, `regenerated (no current file)` or `initial generation`).
3. **Console:** counts only, as before (`Kept n credentials in …; created m missing users (run …)`).
4. **The platform's `dev:up`:** runs the credentials step on every run (PR-UDF-087's "realm has users" guard is removed) and passes `--rotate` through.

## Tests (`@IPB-11-AT-04`)

- (a) a second run keeps the file byte for byte, writes no vault version, and creates only a deleted user with the file's password;
- (b) `--rotate` resets all twenty users, rewrites the file and keeps the rotation log;
- a file that is not current is regenerated and existing users are reset;
- `--no-file` keeps the vault's passwords;
- the existing checks: no password in the output or `onGenerated`, 0600, `.git/info/exclude`, refusal in `prod`, `dr`, `pre-prod`, and no file after a vault failure.

The tests use an IDENTITY double that answers `IPB-PORT-004` on an existing user, as Keycloak and Zitadel do. The shared `MemoryIdentity` fake keeps overwriting, so no product test changes.

## Not changed

The guards, the persona list, the password rules, the hash list, the file's columns. Threat model §3.214; guide §7gn.

## Exit gate

`seed` build, lint, typecheck, unit; `ipb:check`; CI `ci:run` green; then its own version PR and release (batch 16), after ADR-0017's transition release.
