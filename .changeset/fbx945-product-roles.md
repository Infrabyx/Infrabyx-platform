---
"@infrabyx/contracts": minor
"@infrabyx/tenancy": minor
"@infrabyx/ui": minor
"@infrabyx/connectors": minor
"@infrabyx/seed": minor
---

Named product roles with their workspaces (PR-FBX-945; R1-D-463, R1-D-468, owner question #294). `@infrabyx/contracts`: `defineProductRoles` declares a product's roles (label, workspaces, an `ORG_MEMBER`, `ORG_MAKER` or `ORG_CHECKER` floor, `mfa`, required on a checker floor; help key `hlp.<prefix>.role.<role>`), with `assertProductRoleFloors` and `missingProductRoleFloors` (a product role without its floor role is refused `IPB-UX-011`), `productRoleMfaFloor`, `workspacesForRoles`, `catalogueWorkspaces` and `isCatalogueRole`. `@infrabyx/tenancy`: `PgKernelOptions.productRoles` makes every `mutate` and `read` refuse a context holding a declared product role without its floor. `@infrabyx/ui`: `navForRoles` shows a catalogue workspace only to the roles that open it, held with their floor. `@infrabyx/connectors`: `KeycloakRealmSpec` and `KeycloakIdentityOptions` take `productRoleCatalogue` (roles created with their labels, every `mfa` role on the MFA floor; `realmMfaFloor`); Zitadel's `applyInstance` creates the catalogue's project roles (`zitadelProjectRoles`). `@infrabyx/seed`: `seedAdapters.productRoleCatalogue` makes the persona check refuse an undeclared role or one whose floor is not the persona's platform role. No migration, setting or environment variable.
