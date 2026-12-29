# R1 plan: keeping periods and legal holds (C3)

Order of the owner, 29 Dec 2026, part C3. Decision R1-D-726; guide §7om. Minors of `contracts` and `tenancy`; one migration, `tenancy/0057`; nothing breaks, and nothing is on.

## What is there

A file can be locked (`putWithRetention`) and its lock lengthened (`extendRetention`). The clean-ups of the platform ask `LegalHoldCheck` and the erasures ask `ErasureChecks`, but each product must keep the holds and the periods itself. Nobody has a list of its records with the law, the period and the day it counts from.

## What is built

1. **`@infrabyx/contracts/keeping`**, plain data and functions:
   - `RecordClass`: a name, one or more periods, and what a person should do at the end (`review`, `erase`, `anonymise`, `hand_over`). Each period names its source with the date it was read, whether counsel confirmed it, the event it counts from, and the day from which the rule applies;
   - `keepingOf(class, facts, today)`: until when, because of which period, and what is missing. The longest period counts. While an event has not happened, or a period is not confirmed, the answer is never "ended";
   - `PROCESSING_YEAR`: one year from the last processing, from 13 May 2027, not confirmed yet.
2. **`LegalHolds` in `tenancy`**: one register of holds, on everything, a class, a record or a person. One person places one; two lift it. It gives the clean-ups their `LegalHoldCheck` and the erasures their `hold`, under the lock they already share.
3. **`FileLocks` in `tenancy`**: the fixed lock of files as a choice for each class and tenant. Off until one person asks and another approves, both with a fresh sign-in; only for a class whose periods are all confirmed. `put` writes the file locked, `take` takes in one that is locked already, `extendDue` lengthens before the end. A lock never becomes shorter, in the service and in the database. Ending the choice needs two people as well: then no lock is lengthened, and each runs out.
4. **`keepingCheck`**, the `retention` of the erasures, from the same classes.

## What is not built

No deletion, no list of classes of any product, no legal period as a fact, no screen. The lock of the buckets `AUDIT` and `REGULATED` stays as it is.

## Tests

The longest of several periods; the end of a financial year; an event that has not happened; a period that is not confirmed; a rule that begins later; a hold of each kind against a clean-up and an erasure; the asker cannot approve or lift; SQL around the service; a lock that is lengthened, held, never shortened, and left alone when the choice ended; another tenant sees nothing.
