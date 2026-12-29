# R1 plan: a value for one client (C6)

**29 Dec 2026.** The owner's order of common parts, C6 (R1-D-722). Decision R1-D-727, guide §7on, threat model 3.402. Minors of `contracts` and `config`; no new package, no dependency.

## What is asked

A setting with its own value for a company, client or lender, from a day on, inside a range nobody can pass, with two people. A case keeps the value it began with. The Operations Hub built this on top of `config` today; its text was read first.

## What exists already

- Tiers with precedence, a range (`min`, `max`, `values`), the regulatory floor, maker-checker, the history, the ledger and the guard in the database.
- `propose`, `submit`, `activateDue` for a first day, and `valueAt` for a moment in the past (PR-FBX-15).
- `ENTITY`: a company's own value.

## What is added

1. The tier `CLIENT` between `UNIT` and `USER`, and `clientOverride` (`client_override`) on a key. Refused at the start of a product unless the key has a range and `mc`.
2. `clientId` in the scope of a read.
3. `startOfDay(day)`: midnight in the tenant's zone.
4. Migration `config/0017`: the tier in the checks of three tables and in the order of the guard's function.

## Tests

- Unit: which keys may have it; the start of a day.
- PostgreSQL with the approvals engine and the guard: the client alone gets its value; the order client, company, default; another tenant sees nothing; the asker cannot approve; outside the range refused; SQL around the service refused; a day in the past, a day more than a year ahead and a late approval refused; the eve and the day; the value a case began with.
- The other settings tests stay as they are.

## Rollback

No key uses the tier. Take the packages of the release before; the migration can stay.
