# Plan: erasing accounts, workspaces and stored files (PR-LD-17, PR-LD-20, PR-LD-24)

**Status: waits for the owner. No code before the answer.** Asked for by the owner on 24 December 2026 (R1-D-596).

## Rules for all three

1. **Off** in every product until the product turns it on, through a registered setting that itself needs a checker.
2. **Two people for each erasure:** one asks, another approves with a fresh proof. The database refuses a run without that approval.
3. **A legal hold stops it.** Holds are read in the transaction that deletes. If the check fails or cannot be read, nothing is deleted.
4. **Nothing runs by itself.** A person starts each erasure. A job only carries out one that was approved.
5. The audit ledger, the consent ledger and records under a legal retention period stay. The report names what was kept, and why.
6. Every step has its ledger entry, with ids and counts only.

## PR-LD-17: a customer's account at the identity provider

- **Today:** `retireLogin` disables the account. Its user name, a hash of the address, stays.
- **Build:** `eraseAccount` on the customer IDENTITY adapter. It signs every device out, deletes the account at the identity provider, and
  leaves a ledger entry with the account's id. It may be started again after a failure.
- **Accounts nobody ever signed in to:** a list and one erasure for the whole list, approved by a second person like any other. Accounts
  opened before `connectors` 0020 count as used, so they are never on the list.
- **Effect to know:** the address is free again, and a later sign-up is a new account with a new id.

## PR-LD-20: a whole workspace

- **IPB-02-80 and the R5 class already set stricter rules:** two checkers beside the person who asks, and seven days in which it can be
  stopped. The plan keeps both.
- **Build:** each package names its tenant tables and what must be kept. A request shows a count per table first. After the approvals and the
  seven days the job deletes in batches, then the files, then the search entries, and writes a signed report.
- **A module that names no rule for one of its tables stops the whole erasure before it begins.**
- **A workspace of one person** has no checkers of its own: the platform's staff check it, and never the person who prepared it.
- **Backups** keep the data until they expire. The report says until when.

## PR-LD-24: stored files

- **A lock that can be lifted: not proposed.** IPB-01-28 says buckets with REGULATED or audit data use compliance mode, "never governance
  mode". It would need a change of the Baseline Standard by the owner.
- **Build instead:** `eraseObject`, which removes every version of an object and its marker, with a record. An object under a compliance lock is
  refused until its date. A product that must be able to erase a file stores it without that lock.
- **Destroying a key** instead of the files is not proposed: one key can serve many files, and it is a cryptography choice.

## Questions for the owner

1. Workspace erasure: two checkers and seven days, as IPB-02-80 says? **Recommended: yes.**
2. For a one-person workspace, may two of the platform's staff check? **Recommended: yes.**
3. Unused accounts: one approval for a list of at most 500? **Recommended: yes.**
4. PR-LD-24: leave the removable lock out? **Recommended: yes.**

## Order and tests

PR-LD-17, then PR-LD-24, then PR-LD-20, which uses both. Each is its own pull request with its own migration. Tests for each: the switch is off;
one person alone is refused; a hold stops it, also one placed after the approval; a hold check that fails deletes nothing; another tenant's
data is untouched; a run that broke off can be finished; the report matches what is left. A second reader checks each before it is merged.
