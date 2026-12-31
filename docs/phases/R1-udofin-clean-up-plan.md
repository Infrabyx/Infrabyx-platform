# Three requests of Udofin: what may go, and when

31 December 2026. PR-UDF-178, PR-UDF-179 and PR-UDF-180, received from the owner on this day. All three are built off. They delete data, so each needs the owner's own yes before it is turned on. The owner said yes to PR-UDF-179 and PR-UDF-180 on 31 December 2026 (R1-D-809). The plan of PR-UDF-178 has the owner's yes too (R1-D-812), and a product whose law asks for more than eight years sets the longer time.

| Request    | What it is                                                          | State                                                            |
| ---------- | ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| PR-UDF-179 | A job that deletes old messages, and sent envelopes in every outbox | Built, off (R1-D-806; guide §7qz)                                |
| PR-UDF-180 | A workspace that has left is erased by the product's own people     | Built, off (R1-D-822; guide §7ri)                                |
| PR-UDF-178 | The oldest part of the ledger ends, and the chain stays provable    | Built, off (R1-D-826; guide §7rl). The first line is due in 2034 |

## PR-UDF-180: the workspace that has left

**Today** only an owner of the workspace asks, and two people approve, first of all its own. A workspace that has left may have nobody who still signs in.

**(a) Who asks and approves**

1. A product names, in a migration of its own, the roles of its staff that may ask for the erasure of a workspace. Without that nothing changes. It is the function that exists for one account (`tenancy.erasure_names_role`), for one more kind.
2. The request needs three facts, and PostgreSQL refuses it without them:
   - **the client's written yes:** the key of the stored file, its SHA-256 and its date. The file is of the class `REGULATED`, so it stays longer than the workspace;
   - **the exit is complete:** a check of the product, `exitComplete`, that answers `clear`. It is asked again at every step and before every batch;
   - **no hold and no open request:** the three checks that every erasure has.
3. One person asks, two others approve ("always two people", the owner). None of them is among those who changed the switch. Each uses the hardware passkey. In all, three people of the product's staff.
4. The waits stay: seven days before the closing, and 30 days between the closing and the purge. In both, one owner of the workspace or one security officer of the platform cancels it alone.
5. It has a decision of its own in `trust.erasure.decisions`, as PR-LD-75 has. The decision for the ordinary way does not open this one.

**(b) Signing in after the closing, for the start alone**

1. Staff who approved are not people of the closed workspace. They sign in to the platform's own workspace, which stays open. So with (a) they need no new way in.
2. For an approver who belongs to the closed workspace: `Erasures.startSession(claims, id)` answers yes only for a person who approved this erasure and still holds the role, after the 30 days, with a fresh proof. The product then gives a session of 15 minutes that can do two things: start this erasure, or cancel it. The kernel lets these two actions through, by name, and nothing else. No read of any other row.
3. Each such session is in the ledger, and the owners are told.

**Tests:** each fact missing, one after the other; the exit that is no longer complete; a hold in between; one person in two roles; a restore; the session of (b) that tries to read, to write, comes too early, twice, or for another erasure.

**Migration:** one, in `tenancy`, expand-only. **Size:** one pull request for (a), one for (b).

## PR-UDF-178: the end of the ledger's oldest part

**Today** the ledger refuses every deletion, and every line holds the hash of the line before it. That is a control of IPB-02 (IPB-02-51: append-only; IPB-02-52: eight years at least), so this needs new words there: PR-119 in `docs/platform-requests.md`, approved with the owner's own words (R1-D-814).

1. **What goes:** the lines of whole days, up to the last line of a day that has a signed anchor. Never a line that is younger than eight years, whatever the product sets. PostgreSQL holds the eight years. **They are the least, not the rule** (the owner, R1-D-814): a line also stays for every longer period that a law, a running contract, open proceedings or the product's own retention policy asks for, because a loan can run longer than eight years. The product says before each cut from which day on something must stay. If it cannot say, nothing goes. A day in which one line must still stay is not removed, and no later day either, because a chain can only end at its old side.
2. **What stays for good:** every anchor, its signed file in the bucket `AUDIT`, and one row for each cut: the day, the number and hash of the last line that went (for every lane), how many went, who asked, who approved. That row is itself signed and is a line of the ledger.
3. **`verify` begins at the last cut.** `verifyChain` takes a starting point already. It first checks that the signature of the anchor is good and that its hash is the one in the row of the cut. A cut without a good anchor is a broken chain.
4. **Two people**, each with the passkey, 72 hours, and a count beforehand. Refused under a legal hold: any hold in the workspace stops it, because a line can speak about anybody.
5. **How:** by a role of its own that can delete by the rule in point 1 and do nothing else, as the eraser of workspaces. The app never gets that right.
6. **The statutory edit log** (`audit.capture`) and the security events (`audit.security_event`) are not part of it. Each has a law of its own and would need its own yes.
7. **A line that corrects an old one** keeps its reference; the reader shows "older than the ledger".

**Tests:** a chain with several lanes, before and after two cuts; a changed anchor; a cut at a day without an anchor; a hold; one line in the middle that must stay; a product that cannot say; a restore from a backup older than the cut; an auditor who has only the anchor files.

**Migration:** one, in `audit`, expand-only. **Size:** one pull request. **When:** before the first product asks for it; nothing is late before 2033.
