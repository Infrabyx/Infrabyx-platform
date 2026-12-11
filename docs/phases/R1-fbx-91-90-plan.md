# R1 plan: PR-FBX-91 and PR-FBX-90, a legal-entity scope for checklists and obligations, and a KMS-held tenant feed key for pseudonyms (batch 63)

Status: **approved by the owner on 12 Dec 2026 with all its defaults** (R1-D-430; owner question #266, with the plans for batches 60 to 62). Queued by the owner on
11 Dec 2026 (R1-D-424; placement R1-D-426). **Locked list: cryptography** (PR-FBX-90: key custody, a new KMS operation,
rotation and epochs, decisions 4 to 8). The owner approved it on 12 Dec 2026, so it is built in its batch PR.

## 1. The requests

| Request                                                                            | Asked                                                                                                                                                                                                                                                                                            | Meanwhile at FinbyxCl                                                                        |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **PR-FBX-91** (10 Dec, WP9 9b part 2 P14-213; IPB-02-12)                           | An optional `legal_entity_id` on `workflow.checklist_run` and `checklist_item` and on the `ObligationLibrary` tables, set at `start` and enforced by RLS with the product's entity-scope function or a context setting; `start` with an idempotency key per subject, so one subject gets one run | `cmp.manual_run` (forced RLS by entity) is its only way to a run, one per control and period |
| **PR-FBX-90** (10 Dec, WP8 8d-i P14-199; IPB-02 keys in KMS; Ecosystem Spec §6.22) | A per-tenant HMAC feed key held in KMS (BYOK where chosen), rotated annually with a new epoch and the earlier epochs kept for resolution, behind `pseudonymOf(tenant, internalId) → {epoch, pseudonym}` giving `ps_[epoch]_[base64url(HMAC-SHA256(tenant_feed_key, internal_id))]`               | A per-tenant key derived from a key the process makes at start, epoch 0                      |

## 2. What exists

- `workflow` 0007 and 0008: `checklist_run`, `checklist_item`, `obligation`, `obligation_task`, each with forced RLS on
  `tenant_id = current_setting('app.tenant_id', true)` only; no entity column anywhere in `workflow`;
  `ChecklistService.start(ctx, code, {subjectRef?})` makes a new run on every call. `obligation` is unique on
  (`tenant_id`, `list_code`, `sr`).
- The kernel already sets `app.entity_id` per transaction (from the token's `ent` claim, `KernelContext.entityId`), but
  no RLS policy reads it, and there is no shared "entity allowed" function (only `tenancy.branch_allowed` for branches).
- `KmsPort` has no MAC operation. HMAC today is local (`hmacSha256`, `pseudonymise`, `deriveSubKey` in `crypto`), with
  keys from SECRETS (the blind-index root). `contracts` already checks the `ps_<epoch>_<43 chars>` form
  (`RISK_PSEUDONYM`), and nothing generates it.

## 3. Approach: PR-FBX-91 (`tenancy` and `workflow`)

- **One entity check for every package:** `tenancy.entity_allowed(p_entity text)` (a `tenancy` migration, `stable`,
  `security invoker`) is true when `p_entity` is null, or when it equals `app.entity_id`. A context without an entity
  sees only rows without one (decision 1). The same function is offered to products for their own tables.
- **`workflow` migration 0009 (expand-only):** `legal_entity_id text null` (checked against the reference pattern) on
  the four tables, written once with the row (the run's items and the obligation's tasks take their parent's), and a
  second, `as restrictive` policy on each: `tenancy.entity_allowed(legal_entity_id)`. Existing rows are entity-less and
  stay visible as now.
- **`ChecklistService.start(ctx, code, {subjectRef?, legalEntityId?, idempotencyKey?})`:** `legalEntityId` defaults to
  `ctx.entityId` when the definition says `perEntity` (and is then required); with an `idempotencyKey`, a repeat with
  the same code, entity and subject returns the existing run, and with another subject is refused (`IPB-PORT-004`,
  "idempotency key reused with a different payload"). Backed by a partial unique index on (`tenant_id`,
  `checklist_code`, `coalesce(legal_entity_id, '')`, `idempotency_key`), built concurrently.
- **`ObligationLibrary.import(ctx, code, input, {legalEntityId?})`:** a list belongs to one entity, or to none; its
  obligations and tasks carry it. A list code stays unique per tenant (decision 2), so the 0008 unique key does not
  change and nothing is dropped.

## 4. Approach: PR-FBX-90 (`contracts`, `connectors`, `crypto`, `tenancy`)

- **The key stays in KMS (decision 4):** `KmsPort` gains optional `mac(keyId, message): Promise<Uint8Array>`
  (HMAC-SHA256) and `createTenantMacKey(tenantId): Promise<{keyId}>`. `AwsKms`: an `HMAC_256` key with
  `GENERATE_VERIFY_MAC` usage and `GenerateMac`; `VaultTransit`: an `hmac` key and `/transit/hmac/<name>/sha2-256`;
  `LocalKms`: a local HMAC key. The key is never exported; BYOK is a key the tenant made in its own KMS and registers
  (decision 6). The KMS contract cases gain MAC cases (a fixed vector, a different key differs, an unknown or wrong-use
  key refused, fail closed).
- **Epochs (`tenancy` migration, after batch 57's 0036):** `tenancy.feed_key` (`tenant_id`, `epoch`, `key_id`,
  `created_at`, `retired_at`, `source` `PLATFORM` or `BYOK`), forced RLS; one current epoch per tenant (a partial unique
  index); rows are never deleted while the tenant exists (earlier epochs kept for resolution, decision 7). Epochs start
  at 1, so FinbyxCl's epoch-0 pseudonyms never collide with the platform's (decision 8).
- **`FeedPseudonyms` (`@infrabyx/tenancy`):**
  - `pseudonymOf(ctx, internalId, {epoch?})` → `{epoch, pseudonym}`, the pseudonym being
    `ps_<epoch>_<base64url(mac(key_of_epoch, utf8(internalId)))>`; the current epoch unless one is named; checked
    against `RISK_PSEUDONYM`.
  - `rotate(ctx, reason)` is an R3 maker-checker request (ORG_OWNER or ORG_ADMIN, maker ≠ checker): a new key, a new
    epoch; the old one retired but kept. `rotationDue(ctx, now)` is true a year after the current epoch began; the
    product's scheduler raises the request (decision 5).
  - `registerByok(ctx, keyId)`, R3, accepted only after a `mac` probe succeeds on that key.
  - Resolution is the producing product's: it recomputes `pseudonymOf` for its own internal ids under the epoch the
    pseudonym names (HMAC is one-way, and LawDocsComply cannot reverse it, §6.22). The platform keeps no table from
    pseudonym to internal id.
- Each call is ledgered (rotation, registration); `pseudonymOf` reads only and is not ledgered.

## 5. Tests (IPB-09 required checks)

- `workflow` integration (PostgreSQL): a run for `ent_1` is invisible in a context of `ent_2` and in a context without
  an entity, and visible in `ent_1`; an insert for another entity than the context's is refused by the policy;
  entity-less rows behave as today; `start` with the same key twice returns one run, with another subject is refused;
  an obligation list for `ent_1` schedules tasks only there. 0009 runs twice without error.
- `connectors` KMS contract leg (LocalStack, OpenBao) and `crypto`: the MAC cases.
- `tenancy` integration: `pseudonymOf` is stable within an epoch, differs across epochs and tenants, matches
  `RISK_PSEUDONYM`, and an old epoch still answers after `rotate`; `rotate` by the maker alone is refused; a BYOK key
  that fails the probe is refused; the MAC key never appears in a row or a log.

## 6. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **A context without an entity:** sees only entity-less rows (strict, as FinbyxCl's `cmp.manual_run`). **Proposed:**
   as stated; the alternative lets a tenant-wide context see every entity, which a product could then not prevent.
2. **Obligation lists per entity:** a list code belongs to one entity (a product names lists per entity), so 0008's
   unique key stays and no index is dropped. **Proposed:** as stated.
3. **Idempotent `start`:** keyed per (code, entity, key); a repeat with another subject is `IPB-PORT-004`.
   **Proposed:** as stated.
4. **Locked list, cryptography: the key never leaves KMS.** A new optional `KmsPort.mac` (AWS `GenerateMac`
   HMAC_256, Vault transit `hmac`). One KMS call per pseudonym; a feed batch is cached in memory for the run only.
   **Proposed:** as stated; the alternative (a KMS-wrapped data key unwrapped in the process, HMAC computed locally)
   is faster but brings the key into memory.
5. **Rotation:** yearly, through an R3 request the product raises when `rotationDue` says so; never automatic.
   **Proposed:** as stated.
6. **BYOK:** the tenant's own key, registered by key id and checked by a MAC probe; the platform never imports key
   material. **Proposed:** as stated.
7. **Keeping earlier epochs:** a retired epoch's key is kept (not scheduled for deletion) while the tenant exists, so
   old pseudonyms stay resolvable; its deletion follows the tenant's exit. **Proposed:** as stated (no retention change
   to any other data).
8. **Numbering:** platform epochs start at 1; FinbyxCl's epoch 0 stays its own until it moves. **Proposed:** as stated.

## 7. Release and docs

- One PR: `contracts`, `connectors`, `crypto`, `tenancy` and `workflow` minors; migrations `tenancy` 0037 and 0038
  (the entity function and the feed key) and `workflow` 0009; KMS Terraform: an optional HMAC key per tenant is made at
  run time, so no new resource; decision fragment; product guide §7hp; threat model: the entity policy and the feed key
  (custody, rotation, the one-way pseudonym); platform requests PR-FBX-91 and 90 updated; released through the version
  PR.
- Products: the migrations; `ChecklistService` definitions may say `perEntity`; FinbyxCl moves its pseudonyms to
  `FeedPseudonyms` at its next epoch.

## 8. Exit

The tests above pass, on LocalStack and OpenBao for the MAC cases; every IPB-09 required check is green; released and
attested as for run 525.
