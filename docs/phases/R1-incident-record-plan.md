# R1 plan: the record of an incident (C4)

**29 Dec 2026.** The owner's order of common parts, C4 (R1-D-722). Decision R1-D-729, guide §7op, threat model 3.404. Minors of `contracts` and `trust`; no new package, no dependency.

## What is asked

One record with its clocks (CERT-In six hours, the others as data with source and date), who was told and when, and drafts of the notices. A person sends; the software never does.

## What exists already

- `ProviderIncidents` (PR-FBX-111): the other side, a provider that tells its tenants. It stays as it is, and its `onNotice` may open a record here.
- The classes, severities and statuses of an incident, and CERT-In's categories, in `contracts`.
- Working days of an entity (C5).

## What is added

1. `@infrabyx/contracts/incident`: a clock as data; five clocks to begin with, each unconfirmed; the record as it stands, worked out from its entries; drafts with what is missing.
2. `Incidents` in `trust`, with migration `trust/0005`: two tables that only grow. A later entry corrects an earlier one.
3. A clock ends in two ways: a person writes down whom they told, or two people say that it does not count. An incident with an open clock cannot be closed.
4. `due` for an alarm that the product rings itself.

## What it does not do

It sends nothing, it has no screen, and it does not decide that a law applies.

## Tests

- Unit: each clock and its end, India's day, a change of class, an earlier time, working days with and without a calendar, the ways in which a clock ends, the drafts.
- PostgreSQL: numbers, rights, tenants apart, no more time, closing, two people, the alarm, a job's key, the ledger without a text, and SQL around the service.

## Rollback

Take the packages of the release before; the two tables can stay.
