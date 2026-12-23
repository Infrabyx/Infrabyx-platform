---
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
"@infrabyx/seed": minor
---

Which provider a person came through, a factor for a newly granted role, and three seed defects (EquatorCl PR-EQ-025 (1), PR-EQ-029; R1-D-545; guide §7kd).

- `VerifiedClaims.idp`: the alias of the tenant's identity provider a session came through, set by the Keycloak adapter once it has checked it.
- `IdentityPort.requireSecondFactor(user, roles)`: call it after a role grant the identity provider does not see. It asks for a factor at the person's next sign-in when a role is on the floor and none is set up.
- **The platform seed no longer takes away roles a product granted:** it adds a persona's missing role and removes none. Your own seed modules get the same with `addTo` on `upsert`.
- `infrabyx-seed credentials` works in a git worktree, and excludes the file from git before it writes anything.
