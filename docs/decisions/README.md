# Decision fragments

`docs/DECISIONS.md` is the record of decisions. A PR does not append a row to it: it writes one file per new decision in `docs/decisions/pending/`, named by the decision's id (owner, 2 Dec 2026; R1-D-387 (3), R1-D-390). Two PRs then never collide on the table's last line.

```markdown
# R1-D-400

- **Date:** 2026-12-03
- **Reason:** owner, 3 Dec 2026; IPB-14 §14.4 step 6
- **Spec section affected:** `docs/platform-requests.md`

`[OWNER]` **A short title.** The decision, as prose. Its lines are joined with spaces into the table's
Decision cell; a `|` is escaped there. No headings or table rows.
```

- **Assembly:** `pnpm decisions:assemble` appends the pending fragments to the table, by date and then by id (numbers compared as numbers), formats it and deletes the fragments. The version PR runs it (`pnpm version-packages`), and so does the session's handover PR.
- **Checks:** `pnpm ipb:check` parses the table and every fragment, refuses an id recorded twice or a fragment whose id is already recorded, and proves that assembling reproduces the table followed by exactly the fragments' rows; a fragment marked `[ASSUMED – owner review]` needs its entry in `docs/OWNER-QUESTIONS.md`, as a row does. On a pull request, CI's `decisions-check` compares with the base: a recorded row is never removed, edited or moved; a row added to the table must come from a fragment the base had pending and the PR removed, rendered exactly; and no fragment disappears without its row.
- **A correction** to a recorded decision is a new decision that names the one it changes.
