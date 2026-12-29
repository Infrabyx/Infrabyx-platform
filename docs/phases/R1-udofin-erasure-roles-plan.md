# Plan: a product's own roles for the erasure of one account (PR-UDF-170)

Asked for by the owner on 29 December 2026. It turns no erasure on: the platform setting, the product's own switch and the owner's recorded decision for each kind stay as they are.

## What changes

1. **One table,** `tenancy.erasure_role`: a role of the product, whether it may ask, whether it may approve, and why. Only a migration can write it. The app reads it.
2. **Two lists in the database,** `erasure_askers` and `erasure_approvers`. The service and the triggers of `tenancy/0052` both read them, so they cannot differ.
3. **One account only.** A list of accounts, files and a workspace know no such role.
4. **Who holds such a role sees** the erasures of one account and no others.

## What stays

- Two different people, matched by both ids. The role was held before the request. A fresh proof at every step. The 72 hours, the 30 days, the messages, the register, and the three checks (`hold`, `openRequest`, `retention`).
- `ORG_OWNER`, `ORG_ADMIN` and `ORG_CHECKER` keep their rights. A product that names nothing sees no difference.
- Who asked, an owner or a security officer cancels. A named role that did not ask cannot.
- Roles of the platform (`ORG_`, `PLT_`, `OPS_`, `AGT_`, `SVC_`) cannot be named.

## Tests

`@IPB-02-AT-12`: without a name nothing changes and the app cannot name a role; the whole way with two people of the privacy office; every other kind refused; a role got after the request; the same through SQL that goes round the service; a name taken away stops an open erasure.

## Reversal

A migration of the product with `erasure_names_role(role, false, false, …)`. An open erasure in which such a person took part then needs a new request.
