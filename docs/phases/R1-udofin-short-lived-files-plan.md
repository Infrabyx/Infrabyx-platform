# Plan: a bucket class for regulated files that live for days (PR-UDF-169)

Asked for by the owner on 29 December 2026. **Nothing is built yet.** The class deletes files by itself and needs an exception to IPB-01-28, so it waits for the owner's answer to question #390.

## Why

Some regulated files are needed for days only: a copy under scan, a file that waits to be signed or converted. `REGULATED` locks them for years, so they cannot go when their work is done. Udofin uses `QUARANTINE` for them today. That class has the right key and no lock, but nothing ends the life of a file there, and its name says something else.

## What would be built

1. **A class `TRANSIENT`** beside the six of today. The tenant's named key is required, as in `REGULATED`; without one the call is refused. No Object Lock, no replica, no compartment.
2. **A life for each file.** `put` needs `livesDays`, a whole number from 1 to 30. The adapter keeps the last day with the file, and `get` refuses it from the next day on.
3. **Two ways to its end.** `eraseObject` succeeds at any time before the last day, with every version. After it, a job of the platform erases what the product left, in batches and with an entry in the ledger.
4. **The bucket's own rule as the last resort.** The storage modules delete every file 31 days after it was written, and its earlier versions one day later. So nothing stays when the job stands still.
5. **A legal hold** is not placed here. A file that has to be kept is copied to `REGULATED` first; `promotedObjectMeta` gets this class as a source.
6. **The other adapters and the fake** answer the same; the port's contract tests run on each.

## What must never be in it

The only copy of anything that has to be kept: a signed agreement, a KYC record, a notice, evidence. The guide says so at its head, and `put` asks for the reason (`purpose`) and keeps it with the file.

## What the Standard would say (PR-089)

IPB-01-28, one sentence more: "A bucket of the class `TRANSIENT` holds regulated files in process for at most 30 days, under the tenant's own key and without a lock; it never holds the only copy of a record that has to be kept."

## Size

One minor of `contracts`, `connectors`, `fakes` and `testing`, and the storage modules of three clouds. No migration and no new dependency. Products that do not use the class see no difference; the new bucket is made only where a product turns it on.

## Reversal

Before a product uses it: take the class away. Afterwards: stop writing to it, and it is empty within 32 days.
