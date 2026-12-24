# Plan: erasing accounts, workspaces and stored files (PR-LD-17, PR-LD-20, PR-LD-24)

**Status: approved by the owner on 24 December 2026, 08:55 IST, to be built switched off** (R1-D-596, R1-D-600). A second reader checked it on
the same day against IPB-02-80 and IPB-02-81. **The two open points are answered (#351, #352; R1-D-618), so the code
may be built, switched off.** Nothing is erased outside tests.
Turning it on needs the owner's separate yes, for each product and each kind of erasure.

## What the Standard asks

| Rule                    | What it says                                                                                                                                                        | In this plan                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IPB-02-80               | Maker-checker and a wait for a tenant delete, a bulk delete and a key deletion: 72 hours, 7 days for a tenant. Any `ORG_OWNER` or `PLT_SECURITY_OFFICER` can cancel | All three kinds are R5. The waits are floors in code. A product may lengthen the 72 hours; the seven days are fixed (`trust.approvals.r5_delay_hours`: "tenant delete 168 locked")                    |
| IPB-02 risk classes, R5 | Two checkers for a tenant delete, "locked"; no agent as the one who asks                                                                                            | Two checkers for a workspace. IPB-02-80 alone asks for maker-checker; this row makes the second checker a rule of the Standard, not only our default. One checker would need a change of the Standard |
| IPB-02-81               | Soft delete first; the hard purge only by the retention job after the window; nothing under Object Lock before its date                                             | The data is closed first. The retention job purges it later, after a person has started it; a locked object is refused (`IPB-STOR-003`)                                                               |
| IPB-02-24               | A 30-day window between the soft delete and the hard purge; purges are approved and ledgered; legal retention comes first                                           | See "The 30 days"                                                                                                                                                                                     |
| IPB-01-28               | Buckets with REGULATED or audit data use compliance mode, "never governance mode"                                                                                   | No lock that can be lifted                                                                                                                                                                            |

## Rules for all three kinds

1. **Two switches, both off.** A platform setting that names the product, the kind and the owner's recorded decision, and the product's own
   option in code. Both are read again at every step. Whoever changed the setting cannot ask, check or start.
2. **People only.** One person asks, others approve and, after the wait, one of the checkers starts the run, each with a fresh proof. A person
   is matched by user id and by subject, so two accounts of one person count once. Checkers must have held their role before the request was
   made. All are checked again at the start. An agent, a service or a job can do none of these; the job only carries on a run that a person
   started. The database refuses a deletion without a complete approval and a start by a person.
3. **What stops it:** a legal hold, an open request about the same data, or a legal retention period that has not ended (`IPB-SEC-022`).
   Checked at the request, at each approval, at the start and for each batch. Placing a hold and deleting a batch take the same lock. What
   lies outside the database is disabled first, checked again, then deleted. No clear answer means that nothing is deleted. A product that
   gives no check for holds, open requests and retention cannot switch an erasure on.
4. **Cancel:** the person who asked, any `ORG_OWNER` of the tenant and any `PLT_SECURITY_OFFICER`, alone, until the purge starts. Every
   `ORG_OWNER` is told at the request.
5. **An approval lapses** 14 days after it could first be used.
6. **What stays:** the audit ledger, the consent ledger and the proof of consent, the rows they point to, and records under a legal retention
   period.
7. **The report** says what was erased, what stayed and why, and until when copies remain in backups. It holds the run's id, counts, table
   names and reasons; no personal data. It is signed like an export.
8. **Half-way:** progress is recorded in the transaction of each batch, so a run goes on where it stopped. At the end each place is counted
   again. Only when every count is zero, or explained by a reason to stay, does the run end as done; otherwise it ends as "not complete" and
   names what is left.
9. **Another tenant:** rows are deleted under the tenant's row-level security. Files, search entries, caches and accounts are not covered by
   it: they are matched by a verified key prefix or tenant filter, and anything that does not match stops the run.
10. **The ledger** has an entry for the request, each approval, each refusal, a cancellation, the start, each batch and the end.

## Backups and restores

- A product states how long its backups are kept, with the write-ahead log and copies at a second provider. Without that no erasure can be
  asked for. The report gives the date, counted from the purge.
- **An erasure register outside the database:** write-once files in STORAGE, signed and chained, that few may read. An entry is written
  **before** the first deletion and closed at the end; if it cannot be written, nothing is deleted. It holds ids, versions of files, the
  cut-off time and the evidence of the approval, but no names or addresses. Ids still point to people, so it is treated as personal data.
- The database keeps the number of the last entry. If the register is ahead of the database, the database was restored. The restore step also
  sets a mark. A register that is empty or cannot be read counts as "not known", never as "nothing to do".
- **After a restore** nobody signs in until the entries have been applied again, except two named `PLT_SECURITY_OFFICER`s, on a page that can
  do only that. A repetition never touches anything newer than the entry's cut-off time. An entry that a new hold stops is recorded as held:
  that workspace or account stays closed, and the others can sign in. So nobody can be locked out for good.

## PR-LD-17: a customer's account at the identity provider

- **Today:** `retireLogin` disables the account. Its user name, a hash of the address, stays.
- **One account:** `eraseAccount` signs every device out and deletes the account at the identity provider. One person asks, one other checks,
  72 hours.
- **Accounts nobody ever signed in to:** a list of at most 500, one person asks, one other checks, 72 hours. Only accounts at least 30 days
  old whose code was never confirmed and that have no record of any kind; the product answers for its own records. Each is checked again at
  the moment of removal, in the same transaction that claims it. One that has changed is skipped and named in the report. Accounts opened
  before `connectors` 0020 count as used.
- **Effect to know:** the address is free again, and a later sign-up is a new account with a new id.

## PR-LD-20: a whole workspace

- **Two checkers and seven days.** Nobody decides twice, and the person who asked never checks.
- **Each package names its tenant tables** and, for each, whether its rows are erased or stay and why. The product does the same for its own.
  A table with a tenant column that nobody names stops the request.
- **The request** shows a count per table first, and offers the full export.
- **The run:** rows in batches, then files and their replicas, search entries, caches, export archives, waiting messages, and what providers
  hold. A place that the platform cannot reach is named in the report as "not erased here", with who must do it.
- **Tables without a tenant column** are listed by each module too, with a reason. One that is not listed stops the request.
- **People:** an account is deleted only when the person has no other workspace and no other product uses the realm. This is read across
  tenants, with a ledger entry and under a lock. No clear answer means that the account stays.
- **A workspace of one person:** the customer asks with a fresh code; two people of the platform's staff check. The number is fixed at two in
  code (owner, R1-D-618: no later step to one checker).
- **The customer is told** at the request, two days before the end of the wait and after the erasure, and can cancel until the run starts. If
  the message two days before the end was not sent, the run cannot start. The address for the last message is kept only until it is sent.
- **A workspace that cannot fill both places itself** (#352): its own second person is asked first. The platform's staff fill the missing
  places, only as many as are missing; never the person who asked, and never two accounts of one person.

## PR-LD-24: stored files

- **`eraseObject`** removes every version of an object and its delete markers, and then lists again to prove that none is left,
  in the replica bucket too, because a replica does not follow the removal of one version. One person
  asks, one other checks, 72 hours.
- **It refuses** an object under Object Lock in either mode, under the storage's own legal hold, or under a hold of the product.
- **The guide must say:** a compliance lock is for REGULATED and audit data only. A product must NOT put ordinary customer files in such a
  bucket, or they can never be erased before the lock's date.
- **Not built:** a lock that can be lifted (IPB-01-28), and destroying a key in place of the files (one key serves many files, and it is a
  cryptography choice).

## The 30 days (#351, answered)

IPB-02-24 asks for "a 30-day delay window" between the soft delete and the hard purge, and IPB-02-80's wait comes before the action. So the two
add up:

- After the seven days or 72 hours the data is **closed**: nobody can sign in, and nothing is shown, sent or processed.
- **30 days later** a checker starts the purge, on the same approval. Holds, open requests and retention periods are checked again on that day.
- Until then it can be cancelled, and opened again at the customer's request with a fresh proof.
- **The customer is told both dates at the request,** and again two days before the closing and two days before the purge.

Final removal is then on about day 37 for a workspace and day 33 for accounts and files. Rule 5 counts from the end of the 30 days.

## Order and tests

1. The parts all three share: switches, checks, approvals with proof, register, report. 2. PR-LD-17. 3. PR-LD-24. 4. PR-LD-20. Each is its own
   pull request, checked by a second reader before it is merged.

Tests for each: each switch off; an agent, a service and one person alone are refused at every step; a run before the end of the wait is
refused (`IPB-SEC-008`); each of the three people can cancel; a hold, an open request and a retention period stop it, also when they come after
the approval or during the run; a check that fails deletes nothing; a run that breaks at any step goes on and ends once; a place that keeps a
row ends as "not complete"; a restored database refuses sign-in until the erasure is repeated; the report holds no personal data; a second
tenant's rows, files and accounts are the same before and after, also where one person belongs to both; two accounts of one person count once;
who changed the switch is refused; @IPB-02-AT-12 and @IPB-02-AT-13 pass.
