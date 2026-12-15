# R1 plan: PR-FBX-945, named product roles with their workspaces

Status: **approved 15 Dec 2026 with its five defaults (#292, R1-D-464); built 15 Dec 2026 (R1-D-468, owner question
#294).** Written 15 Dec 2026 on owner answer #281 (R1-D-452: "945 (a plan first)").

## 1. The request

| Request                                                                        | Asked                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PR-FBX-945** (LAP and Home WP7; IPB-02; master prompt Appendix G.2, E and C) | Named tenant roles (or role groups) a product may map screens and actions to, with their workspaces: Annex G gives the property screens to the collateral team, credit and credit policy, and the policy's check to the CRO or credit head. |

Today FinbyxCl maps the property screens and actions to `ORG_*` roles only (its interim).

## 2. What the platform already has

- **Product roles exist as names.** `PRODUCT_ROLE_REGEX` (`^[A-Z]{2,4}_[A-Z][A-Z0-9_]*$`, e.g. `FBX_CREDIT_HEAD`) is a
  valid `Role` (`RoleSchema`). The tenancy kernel carries such roles from the verified context into the database session
  (`app.roles`), `rules` takes a product's own checker roles (R1-D-86), seeds give personas product roles (R1-D-325), and
  the Keycloak realm's MFA floor can name them (R1-D-182).
- **Functions** (`FN:*`, R1-D-39) are statutory positions held by one named person, assigned under maker-checker; they
  are not teams, and stay as they are.
- **Navigation** (PR-FBX-976, guide §7ic): `NavTree` with groups (workspaces) and `filterNavTree(tree, keep)`.

What is missing is a **declared catalogue**: which product roles exist, what each is called, which workspaces it opens,
and the rules that keep a product role from widening a platform control.

## 3. Approach

### 3.1 `contracts`: a product role catalogue

```ts
export const FBX_ROLES = defineProductRoles("FBX", {
  FBX_COLLATERAL: {
    label: "Collateral team",
    workspaces: ["collateral-legal"],
    floor: "ORG_MAKER",
  },
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_POLICY: { label: "Credit policy", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});
```

- `defineProductRoles(prefix, roles)` checks: the prefix is the product's (2 to 4 capitals), every name matches
  `PRODUCT_ROLE_REGEX` with that prefix, at most 64 roles, a label of 2 to 60 characters, workspace ids in the
  `NavTree` id form, and a `floor` from `ORG_MEMBER`, `ORG_MAKER`, `ORG_CHECKER` (never `ORG_OWNER` or `ORG_ADMIN`).
- `mfa: true` is required for a role whose floor is `ORG_CHECKER` (IPB-02-02 names `ORG_CHECKER` for MFA).
- Help keys for each label are the product's (`hlp.<product>.role.<role>`), linted as other help keys.

### 3.2 The floor: a product role never widens a platform control

- A product role **adds** to the floor role and never stands in for it: a person holding `FBX_CREDIT_HEAD` must also hold
  `ORG_CHECKER` at the IdP, and the kernel refuses a session with a product role but without its floor
  (`IPB-UX-011`).
- Platform checks (approvals, settings, exports) keep naming `ORG_*` roles and functions. A product role counts for a
  platform action only where the product lists it on that action (`checkerRoles`, `publishCheckerRoles`), as today.
- Maker ≠ checker, agents never check and the IPB-03 locked actions are unchanged.

### 3.3 Assignment

Roles are assigned where `ORG_*` roles are today, at the IdP, and arrive in the verified token: no new table. The realm
specs (`KeycloakRealmSpec`, the Zitadel project spec) take the catalogue: they create each role, and add every `mfa` role
to the MFA floor. An assignment is an IdP change, audited by the IdP adapter's admin flow as now.

### 3.4 Workspaces and screens

- `ui`: `navForRoles(tree, roles, catalogue)` keeps a workspace (a `NavGroup` id) for a person holding any role that
  opens it, and the `ORG_*` floor entries as today; it builds on `filterNavTree`.
- Screens and actions map to roles in the product's AUTHZ policy (Cerbos), which may name product roles; the catalogue
  gives the policy lint the list of known roles, so a typo is caught in CI.

### 3.5 Seeds and tests

`seed` personas can hold catalogue roles (R1-D-325 already carries `productRoles`); the persona check refuses a role not
in the catalogue or without its floor.

## 4. Packages and releases

| Package      | Change                                                                | Release |
| ------------ | --------------------------------------------------------------------- | ------- |
| `contracts`  | `defineProductRoles`, `ProductRoleCatalogue` type, checks             | minor   |
| `tenancy`    | the kernel refuses a product role without its floor (catalogue given) | minor   |
| `ui`         | `navForRoles`                                                         | minor   |
| `connectors` | realm specs take the catalogue (roles created, MFA floor)             | minor   |
| `seed`       | the persona check uses the catalogue                                  | minor   |

No migration. One PR per package group, each with its Changeset; threat model section for the floor rule.

## 5. Tests by IPB ID

- IPB-02-02: every `mfa` role is in the realm MFA floor; a floor-`ORG_CHECKER` role without `mfa` is refused.
- IPB-02-06 and IPB-02-10: a product role does not let the maker check, or an agent check.
- `catalogue` checks: wrong prefix, bad name, `ORG_OWNER` or `ORG_ADMIN` floor, duplicate, too many: refused.
- Kernel: a session with `FBX_CREDIT_HEAD` and no `ORG_CHECKER` is refused; with both, accepted.
- `navForRoles`: a credit person sees the credit workspace, not the collateral one; an empty workspace is dropped.

## 6. Exit gate

The IPB-09 required checks green on each PR; the tests above; guide section; STATUS; Changesets.

## 7. Owner decisions needed (#292)

1. **Catalogue in `contracts`**, declared by each product (not a tenant-editable table). Default: yes.
2. **The floor rule (§3.2)**: a product role always comes with its floor `ORG_*` role and never replaces it. Default: yes.
3. **Assignment at the IdP** (no platform table, no maker-checker in the platform for assigning a team role). Default:
   yes; the alternative is an R3 request like functions, heavier for a team role.
4. **`mfa: true` required for a floor-`ORG_CHECKER` role.** Default: yes.
5. **Order:** build after the pre-pilot queue, `contracts` and `tenancy` first. Default: yes.
