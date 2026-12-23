# R1 plan: a sealed store with its own key, role and log (PR-EQ-027), and time-limited elevation (PR-EQ-028)

IPB files read: IPB-01 (§01.4.6 tenancy, KMS port), IPB-02 (02-06, 02-12, 02-13, 02-20, 02-51, §02.4.2, §02.4.3.2, §02.4.7.1), IPB-09 (09.4.6), IPB-12 (12-05). Owner's approval: 23 Dec 2026, on the conditions quoted in each part. Everything is additive and opt-in: a product that turns nothing on sees no change.

## Part 1. Sealed store (PR-EQ-027 (1), (2), (3))

**The owner's conditions.** The same approved algorithm and envelope as the first key; no new cryptography; its own key id in every KMS adapter; its own rotation; its own database role and pool; no fall-back to the first key: if the second key is missing, the read and the write are refused.

A sealed store has a short name (`^[a-z][a-z0-9_]{1,30}$`, for example `posh`). A tenant has one key for each sealed store its product declares, apart from its field key.

### 1.1 Key

| Adapter         | First key (today)           | Sealed store's key                  |
| --------------- | --------------------------- | ----------------------------------- |
| `local`         | `local:tenant:<tenant>`     | `local:sealed:<store>:<tenant>`     |
| `aws-kms`       | `alias/ipb/tenant/<tenant>` | `alias/ipb/sealed/<store>/<tenant>` |
| `vault-transit` | `tenant-<tenant>`           | `sealed-<store>-<tenant>`           |

- `KmsPort.createSealedStoreKey?(tenantId, store)`: optional, idempotent, no failover. AWS: a new `SYMMETRIC_DEFAULT` key, automatic rotation on, tags `ipb:tenant_id`, `ipb:purpose = tenant-sealed`, `ipb:sealed_store`; Vault: `aes256-gcm96`, `auto_rotate_period` 8760h. So each key turns on its own, and a key policy can name the sealed keys alone.
- `sealedStoreKeyId(kms, tenantId, store)`; an adapter without a convention is refused.
- `SealedFieldCrypto(kms, tenantId, store)`: the existing `FieldCrypto` and `FieldEnvelope`, bound to that one key id. A value under any other key id, the first key's included, is refused before the KMS is called. There is no option that names a second key id. Every KMS error, whatever the adapter raised, comes out as the refusal `IPB-KMS-001`, never another key.
- No data key is cached for a sealed store, so a key that is disabled or gone is refused at once and not after the envelope's five minutes. A value in the old format 1, which carries no KMS context, is refused.
- The C-14 context stays `{ tenant_id, purpose: "field" }`: no new purpose, no format change. What separates the stores is the key itself; the AAD (tenant, table, column, row) is unchanged.
- Vault makes a missing key on `encrypt/`, not on `datakey/`; the envelope uses only `datakey/` and `decrypt/`. The adapter's contract test proves that a missing key is refused and is not made.
- `LocalKms` derives keys from their names, so a missing key cannot be seen there. The guide says so.

### 1.2 Role and pool

Tenancy migration 0042 adds `tenancy.register_sealed_store(schema, store)`, called from the product's own migration, again after each new table:

- makes the role `sealed_<store>` (no login, no superuser, no bypass of RLS, no inherit) and never grants it to `app_rw`, `app_ro`, `app_external` or a service role;
- refuses a schema with a table that lacks forced RLS or `tenant_id`, or that is registered for statutory capture (the capture copies rows where `app_rw` reads them);
- revokes everything in the schema from `public` and the application roles, and grants the new role `usage`, and `select, insert` on its tables. An `update` or `delete` is the product's own explicit grant;
- grants what a kernel transaction needs: append to `audit.ledger`, `tenancy.tenant_sandbox()`, and the read log below.

The product gives the store a login of its own that is a member of `sealed_<store>` only, and a pool with that login. `SealedStore` takes the pool and builds its own `PgKernel` with that role for reads and writes. The application's pool cannot assume the role: PostgreSQL refuses it.

Registration refuses a role of that name that already exists with a login, superuser, bypass or create right, or that is a member of another role. Capture can be registered later, and roles are shared by a whole cluster, so `rls-lint` checks all of this again, with a definer function outside the schema that names it.

`rls-lint` gains the rule: no application role or service role reaches a `sealed_*` role by INHERIT or SET, or holds any right in a registered schema.

### 1.3 Access and its log

The caller never gets the transaction, and there is no callback. `SealedStore.read(ctx, { purpose, table, columns, where, limit })` answers rows, and `SealedStore.write(ctx, { purpose, changes })` takes inserts and, for a table declared as changeable, updates by id. The store declares its tables, their id column and their columns, builds each statement itself, and a write answers no row. So what was read is what the log says.

- The purposes are declared with the store: a code, whether it reads, writes or reads the log, and the roles that may use it. Any other is refused (`IPB-SEC-005`).
- `tenancy.sealed_access`: tenant, store, actor, `read` or `write`, purpose, table, the ids of the rows, their number, time. It is written in the same transaction, and the caller gets the rows only after the commit. Append-only by trigger and grant, forced RLS; a sealed role sees only its own store's rows; the application roles have no right on it.
- The hash-chained ledger gets a fixed action (`security.sealed_store.read` or `.write`) and the id of the log row: no store name, table, record, digest or business id. A tenant's administrators read the ledger, and a complaint must not show there (POSH Act 2013, s. 16).
- Refused in both: agents, support access, impersonation, break-glass, elevation (Part 2), external grantees, service readers, platform scope and any `PLT_*` role.
- `SealedStore.log(ctx, { purpose, … })`: the log, for the roles of a purpose declared for it; itself logged.

### 1.4 Limits, said in the guide

Create each tenant's sealed keys when the tenant is set up: a key made at the first complaint would show that there is one. The ledger still shows that a person used some sealed store and when; row counts in PostgreSQL's statistics and the time of a related core row can also hint. Two pools are two transactions: write the sealed record first, under an id that makes a repeat harmless, then the core row. The database owner and the KMS administrator are outside this boundary.

## Part 2. Time-limited elevation of platform staff (PR-EQ-028)

**The owner's conditions.** A second platform administrator approves, never the person who asks; at most 4 hours; a stated scope and reason; a hardware passkey; an end by itself; an audit entry and a notice to the DPO; no emergency bypass; until a second administrator exists, nobody can be elevated.

- `tenancy.elevation_grant` (migration 0043), platform tenant only: requester, reason (10 to 500 characters), scope (one tenant, 1 to 50 modules, `read` or `read_write`), minutes (1 to 240), state `requested`, `active`, `declined`, `ended`, and `opened_at`.
- `StaffElevation`: `request`, `approve`, `decline`, `end`, `open`, `list`.
- **Who.** The requester is a named active member of the platform tenant with a `PLT_*` role other than `PLT_SUPPORT` (its access needs the tenant's consent). The approver is an active member who holds `PLT_SUPER_ADMIN` now, in the database and not only in the token, and is another `tenancy.user`. At least two active holders of `PLT_SUPER_ADMIN` and one of `PLT_DPO` must exist; otherwise the request is refused.
- **In the database.** Triggers hold every rule, so SQL that goes round the service meets them too: a row starts as `requested` with the actor as requester; the approver is the actor, another person, and a present administrator (the membership rows are locked); two administrators exist; the request is under 24 hours old; the database sets the times; scope, reason, requester and minutes never change; no row is deleted.
- **What it cannot reach.** `read_write` is refused for the schemas that hold authority (`tenancy`, `audit`, `config`, `connectors`): a membership written in four hours would outlast them.
- **Hardware passkey.** Requester at the request and at `open`, and approver at the approval, each show verified claims with `acr` equal to `aal3` and `auth_time` at most 300 seconds old and not ahead (`assertHardwarePasskey`), whose subject, user id and tenant are the context's own. `amr` must name `hwk` too (found with PR-EQ-031: a password sign-in through another client renews `auth_time` and leaves the first client's `acr`), but neither it nor `mfa` is enough, because they cannot tell a hardware key from a synced one. A realm that never issues `aal3` elevates nobody. The Keycloak side (a level that asks for a key from a list of approved models) is built with PR-EQ-031.
- **Kernel.** `open` returns the context for the grant's tenant, with `KernelContext.elevationGrantId`; that is the only way in. On every transaction the kernel asks the database for the grant (a definer lookup, for the write and the read role): active, opened, not past its end, the principal's own; the context's tenant is the grant's; no write under `read`; no statement outside the modules (the guard a scoped break-glass has). It asks again just before the commit, by the wall clock, so a long transaction does not outlive the grant. A refusal is ledgered in the tenant touched. A call joins an ambient mutation only when both carry the same grant. Scoped branch reads refuse elevation.
- **Elevation cannot be skipped.** `PgKernelOptions.requireStaffElevation` refuses any `PLT_*` person in a customer's tenant, for reads and writes, without a live elevation or break-glass grant (`PLT_SUPPORT` keeps its own path). `elevatedActions` lists further actions that need one. Both are off by default, as today; the guide tells products to turn the first on.
- **End.** Nothing has to run. The requester or any `PLT_SUPER_ADMIN` can end it sooner.
- **Record.** A ledger entry for each step in the platform tenant, and one in the tenant touched at `open`, so that the tenant sees it.
- **DPO.** The approval writes `StaffElevationGranted` to the outbox in its own transaction (the outbox is a required option), and the product sends it to the DPO with the mandatory notice class `staff.elevation`. No email goes out from inside the approval, so a rolled-back approval tells nobody anything.
- **No bypass.** No option, setting or environment lifts any of this. Break-glass (IPB-02-06) stays as it is and is another path with its own rule; a context never carries both. Its approver may be a security officer and it asks for no passkey, so OWNER-QUESTIONS #342 asks whether the owner wants the same conditions there.
- **Limit.** One person with two staff accounts is two people to the platform. Joiners and leavers must see to that.

## Tests

Part 1: key ids per adapter; a value of the first key refused by the sealed one and the reverse; missing key refused on AWS and Vault with no key made; keys differ per store and tenant; the `app_rw` and `app_ro` logins refused on read, write and `set role`; a sealed login refused outside its schema; another store's log not seen; read not returned when the log fails; unlisted purpose; each refused principal; capture and missing RLS refused at registration; lint findings.

Part 2: `@IPB-02-06`-style cases for each condition above, direct SQL attempts on each database rule, expiry in mid-use, two concurrent approvals, one administrator only, the same person under two subjects, a failed notice.

## Rollback

Both migrations only add. Not calling `register_sealed_store` and not passing `elevationGrantId` or `elevatedActions` leaves behaviour as today.

## Exit gate

- [x] Second reader's twelve findings answered in this text
- [ ] Unit, integration, contract (KMS), lint, type and migration checks
- [ ] Guide, threat model, request rows, decisions, one Changeset per package
