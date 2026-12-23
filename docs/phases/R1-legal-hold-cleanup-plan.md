# Plan: clean-up jobs skip records the product holds

**For:** PR-OH-24 of 23 Dec (OperationsHub), second part. **State:** approved by the owner ("Build legal-hold check", 23 Dec 2026) and built (R1-D-547, guide §7kf). **Size:** M, one PR.

**IPB files read:** IPB-02 §02.4, IPB-08 (IPB-08-37), IPB-01 §01.4.

## 1. The problem

A product may keep its own register of legal holds. The platform's clean-up jobs do not know it. `consent`, `trust` and `ai` skip records under their own holds; `cms`, `feedback` and `export` have none. A product that starts these jobs can lose a record it must keep, so the Hub starts none of them.

## 2. The change

One optional function, the same for every job:

```ts
/** Which of these records are under legal hold now. Return their ids. */
type LegalHoldCheck = (
  q: {
    tenantId: string;
    resourceType: string;
    records: Array<{ id: string; subjectRef?: string }>;
  },
  tx: Tx,
) => Promise<readonly string[]>;
```

1. The job selects a batch, as today.
2. It asks the function in the same transaction, just before the delete. A product with its register in the same database reads it through `tx`.
3. It deletes the rest of the batch and moves past the held records. They must not stop the job or be counted as an empty batch.
4. The purge's ledger entry gains the number of held records it skipped.

**It can only delete less.** The retention periods, PostgreSQL's own delete rules and the packages' own holds stay as they are. If the function throws, that batch is rolled back, nothing is deleted and the job reports the failure. Without the function a job works as today.

## 3. Which jobs

| Job                                                                    | Records                                                | Included                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------- |
| `ConsentPurge.sweep`, `sweepPurposes`, `purgePurposesFor`              | Consent records, purpose records, status rows          | Yes                                            |
| `CmsPurge.sweep`                                                       | Soft-deleted content, redirects, media and their files | Yes                                            |
| `feedback` purge                                                       | Items closed for 3 years                               | Yes                                            |
| `trust` purge                                                          | Acknowledgements                                       | Yes, beside its own hold                       |
| `ai` run retention                                                     | AI run log                                             | Yes, beside its own hold                       |
| `ExportService.sweep`                                                  | Expired archives in storage                            | Yes                                            |
| `ai` retired search indexes                                            | Copies of text the product still has                   | No: derived data                               |
| One-time codes, KYC and idempotency rows in `connectors` and `tenancy` | Kept for minutes or days                               | No: some must be deleted by law or by contract |

No migration, setting or new role. Packages: `contracts`, `consent`, `cms`, `feedback`, `trust`, `ai`, `export` (minors).

## 4. Tests

For each job: a held record stays and its neighbour goes; a batch made only of held records does not end the run; a function that throws deletes nothing; without the function the result is today's. One shared case list in `testing`, so a product can run it against its own function.

## 5. Decisions for the owner (all three approved as recommended, 23 Dec 2026)

1. **Build it as above?** Recommended: yes. It touches retention, so it does not start without your word.
2. **The two exclusions in §3.** Recommended: as listed.
3. **A product that gives no function.** Recommended: the job runs as today. The alternative, refusing to run, would break products that keep no holds.

## 6. As built, where it differs

- No row lock while the function is asked: the job's role may not lock consent records. The delete repeats every condition.
- A held consent record also keeps the same person's later records; a held grant keeps its withdrawal (OWNER-QUESTIONS #337).
- `subjectRefs`, a list, in place of `subjectRef`: a signed-in person's cookie choice names both the person and the visitor.
- The parent of a held page stays, because deleting it would change the held page.
- An answer that is no list, or names a record the job did not ask about, fails the job like an error.

## 7. Rollback

Revert the PR. No data is changed; records kept because of a hold are deleted by the next run if they are due.
