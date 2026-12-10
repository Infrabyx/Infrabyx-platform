# R1 plan: PR-FBX-77, 78 and 79, `TenantFunctions` for the officers (batch 35)

Status: written 10 Dec 2026 (fifty-fourth session), under the owner's instruction of 10 Dec (item 2: FinbyxCl's
pre-pilot requests first; R1-D-410). All three were accepted by the owner (R1-D-382 (2), R1-D-388 (1)). Nothing here
is a new locked-list decision: the maker-checker rule is unchanged (a maker never checks, the assignee never approves),
and PR-FBX-78's executor-side assignment was accepted by the owner with that rule.

## 1. The requests (FinbyxCl, read read-only)

| #   | Asked                                                                                                                                                                          | Why                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 77  | `FN:WHOLE_TIME_DIRECTOR` and `FN:MD_CEO` as platform functions with `OFFICER_POLICY` (Companies Act, 2013, s. 2(94))                                                           | A Board-designated whole-time director is a regulated approver in Finbyx (its owner answer #480); today a product-local function                  |
| 78  | `TenantFunctions.assignIn` and `revokeIn`, called inside a product's own approved maker-checker executor, with the same checks and ledger entries; `assignedAt` for a backfill | Finbyx's officer designations already pass its own R2 maker-checker; a second `tenancy.function.assign` request would change their approval route |
| 79  | For a per-entity function, one active assignment per tenant, person, function **and entity**                                                                                   | One person may be the Compliance Officer (or CRO) of two legal entities in one tenant                                                             |

## 2. Design

### 2.1 PR-FBX-77 (`contracts`, `tenancy`)

- `PLATFORM_FUNCTIONS` gains `FN:WHOLE_TIME_DIRECTOR` and `FN:MD_CEO` (`contracts` minor; both match `FN:<CODE>`).
- `TenantFunctions` gives the two `OFFICER_POLICY` unless the product passes its own policy for them
  (`policies`). The existing three keep no default (a product's policy for them is unchanged).
- Note for products: `OFFICER_POLICY` is single-holder per entity. A company may have several whole-time directors;
  the function is the Board's _designated_ one (as Finbyx asked). A product that needs several holders passes a
  policy without `singleHolder`.

### 2.2 PR-FBX-79 (`tenancy`, migration 0035)

- `0035_function_assignment_per_entity.sql`, `-- infrabyx:no-transaction` (one statement at a time, PR-UDF-031):
  1. `create unique index concurrently if not exists function_assignment_entity_active_idx on
tenancy.function_assignment (tenant_id, user_id, function, coalesce(entity_ref, '')) where revoked_at is null;`
  2. `drop index concurrently if exists tenancy.function_assignment_active_idx;`
     The new index is looser than 0011's only where `entity_ref` differs, so building it cannot fail on existing rows;
     a tenant-wide row (`entity_ref` null) still has one active assignment per person and function (`''`). 0011 is not
     edited (it has shipped). A failed run drops an invalid index and re-runs, as 0014 says.
- `checkFree`: "already holds" compares the entity too (`coalesce(entity_ref, '') = $4`). The single-holder check and
  the separation-of-duties checks between functions are unchanged.
- Readers that key by person and function (`functionsOf`, `authzAttributes`) already list entities per function; a
  test covers a person holding one function for two entities.

### 2.3 PR-FBX-78 (`tenancy`)

```ts
assignIn(tx: Tx, d: {
  userId: string; function: string; reason: string; entityRef?: string; registerRef?: string;
  approval: { requestRef: string; makerId: string; approvedBy: string };  // the product's approved request
  assignedAt?: Date;                                                       // a backfill: not in the future
}): Promise<{ assignmentId: string }>;
revokeIn(tx: Tx, assignmentId: string, d: {
  reason: string; approval: { requestRef: string; approvedBy: string }; revokedAt?: Date;
}): Promise<void>;
```

- Called with the product's executor transaction (`tx.ctx` the tenant). The same checks as `executeAssign`: known
  function, policy in force, entity and register rules, membership, `checkFree`; `approvedBy` is neither the maker nor
  the assignee (`IPB-SEC-006`, and 0011's check constraint); `requestRef` matches the product's reference pattern
  (`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$`) and is stored in `request_id`. The same audit entries
  (`tenancy.function.assign`, `tenancy.function.revoke`), with `request_id` the product's reference and `via:
"product"`, so a reader can tell which route approved it.
- `assignedAt` / `revokedAt` (a backfill of history): not in the future; `revokedAt` not before `assigned_at`.
  Omitted: `now()` as today.
- `revokeIn` ends any assignment, also a `checkedRevocation` one (the product's request is the check); `revoke` and
  `requestRevoke` are unchanged.
- **Trust boundary:** the platform cannot see the product's approval. `assignIn` is a library call, not a route; a
  product that calls it outside an approved executor bypasses its own maker-checker. The threat model records this as
  the residual, as it does for `ApprovalsEngine` executors.

## 3. Tests (by IPB ID where one applies)

- 77: the two functions known, `OFFICER_POLICY` by default, a product's policy taking precedence.
- 79 (`@IPB-02` isolation unchanged): one person, `FN:COMPLIANCE_OFFICER` for entities `E1` and `E2` at once; a
  second active row for `E1` refused (index and `checkFree`); a tenant-wide function still once per person; the
  migration applied on a table with rows (integration, concurrently).
- 78: `assignIn` and `revokeIn` write the row and the ledger entries in the caller's transaction (a rollback leaves
  nothing); the assignee or the maker as `approvedBy` refused; a future `assignedAt` refused; a backfill history
  (assign, revoke, assign again) in the right periods; single-holder and entity checks as for `executeAssign`.

## 4. Release and docs

`contracts` minor, `tenancy` minor (migration 0035). Guide section; decision fragment; threat model entry (§2.3's
boundary); STATUS. FinbyxCl then re-runs its backfill (`docs/phases/phase-14-tenantfunctions-plan.md` §2) and drops
its shim. No setting or environment variable.

## 5. Exit

Every required check green on the PR (one `ci:run`); the version PR merged; the release attested and verified.
