# R1 plan — the principal's `tenancy.user` id (PR-EQ-010)

EquatorCl PR-EQ-010, forwarded by the owner on 1 Dec 2026 as a defect for every product (R1-D-374 (1)). Decision row R1-D-378.

## The defect

`Principal.id` is documented as `usr_…` (`@infrabyx/contracts/kernel`), and product tables reference `tenancy.user(id)`. But `contextFromClaims` sets it to the token's `sub`, which on Keycloak is the IdP's own user id. The seed also writes `tenancy.user.idp_subject` as `seed:<usr_id>`, not as the IdP's subject. So a signed-in staff member's context cannot be joined to their `tenancy.user` row or their `tenancy.membership`. EquatorCl found its role list empty and built a lookup shim. FinbyxCl, UdofinCl and OperationsHub read `tenancy.membership where user_id = $1` with the principal id, which works only in tests that insert a user whose id equals the subject.

## The fix (expand-only; minors)

1. **A `uid` claim** (`contracts` minor). `VerifiedClaims.uid` is optional and must match `usr_<ULID>`; `ProvisionUserSpec.userId` is optional; `Principal.subject` is optional and holds the IdP subject.
2. **The context** (`tenancy` minor). `contextFromClaims` sets `principal.id` to `uid` when the token carries it, else to `sub` as before, and always keeps `sub` in `principal.subject`. Revocation, logout and impersonation keep using `sub`, unchanged.
3. **The IdP** (`connectors` minor):
   - `toVerifiedClaims` reads `uid`. Zitadel reads it from the `user_id` metadata.
   - Keycloak's realm maps the user attribute `user_id` to the `uid` claim on the API client. `applyRealm` adds the mapper to an existing realm.
   - `provisionUser({ userId })` writes the attribute.
   - The attribute is admin-only. The realm's unmanaged-attribute policy is already `ADMIN_EDIT` (IPB-02-13, as for `tenant_id`), so a user cannot set their own `user_id` from the account console.
4. **A lookup for tokens without `uid`** (`tenancy` minor). `principalUserId(tx)` returns the active `tenancy.user` id whose `idp_subject` is `principal.subject` (or `principal.id`), read under the caller's RLS. It returns the principal id itself when that already is a user id, and `null` otherwise. It is EquatorCl's shim made shared.
5. **The seed** (`seed` minor). `infrabyx-seed credentials` passes each persona's `userId` to `provisionUser`, so the token carries `uid`. With `DATABASE_URL` set, it also links `tenancy.user.idp_subject` to the IdP id that `provisionUser` returns. That is one ledgered `seed.user.link` per persona, and only a row still holding `seed:<usr_id>` or the same id is changed.

## Tests

- `contracts`: `uid` must be `usr_<ULID>`; a malformed value is refused (the token is refused, not the claim dropped).
- `tenancy` unit: `contextFromClaims` with and without `uid`; `principal.subject` is always the `sub`.
- `connectors` unit: `toVerifiedClaims` and `zitadelClaims` carry `uid`; `ipbRealm` has the `uid` mapper; `provisionUser` sends the `user_id` attribute.
- `seed` unit: `generateCredentials` passes `userId` and reports each `{ userId, idpSubject }` to `onProvisioned`.
- `tenancy` integration: `principalUserId` finds the user by `idp_subject`, by id, and not across tenants.

## Products (guide §7gr)

1. Re-apply your staff realm (`KeycloakIdentity.applyRealm`) and re-run `infrabyx-seed credentials` with `DATABASE_URL`.
2. Then `ctx.principal.id` is the `usr_` id: join to `tenancy.user` and `tenancy.membership` on it.
3. Use `principalUserId(tx)` where a token may lack `uid` (for example users made before the realm was re-applied: set their `user_id` attribute, or link `idp_subject`).
4. Anything you stored under the old principal id (the Keycloak id) in dev data is keyed by `principal.subject` from now on.

EquatorCl retires `principal-user.ts` and its seed relink.

## Threat model

§3.216: an attacker who sets their own `user_id` would act as another user. The attribute is admin-only (`ADMIN_EDIT`); the claim is signed with the token; `uid` must be `usr_<ULID>`. The ledger's actor is the `usr_` id from then on, which the audit export already resolves.
