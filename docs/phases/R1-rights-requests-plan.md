# Plan: one register of data principal requests (PR-EQ-026 (1))

**Status: approved as recommended** (owner, 24 Dec 2026, 01:15 IST, #345) **and built** (R1-D-587): steps 1 and 2 of §4, and `importOpen` for step 3. Every product needs a place to receive what people ask about their own data under
the Digital Personal Data Protection Act 2023, ss. 11 to 14: access, correction, erasure, a nominee, a grievance. Equator has built its own
(`apps/api/src/modules/privacy/requests.ts` in EquatorCl), and Udofin plans one. This is the shared one.

## 1. Where it goes

A new capability of `@infrabyx/consent`, which already knows the notices, the DPO's settings and the person's reference. It is a register
and a desk. **It never deletes, corrects or sends anything itself.**

## 2. What it does

| Part              | Content                                                                                                                                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kinds             | `access`, `correction`, `erasure`, `nomination`, `grievance`. One open request of a kind for each person; what they add joins it                                                                                                                      |
| Two dates         | The outer date (90 days by default) never moves. The product's own date (30 days by default) stands still while the person has a question to answer. Both are settings; the outer one can only be shortened                                           |
| The exchange      | Request, question, answer, reply: each is sealed with the tenant's field key, kept in order and never changed. The ledger, events and inbox carry ids and kinds only                                                                                  |
| The desk          | A queue for the DPO, the oldest outer date first; reminders through `WorkflowTimers` and the Work Inbox. Only a named person with the DPO role answers, never about themself, and never an agent                                                      |
| The outcome       | `fulfilled`, `partly_fulfilled` or `refused` with a reason from a fixed list and words for the person. An erasure can be closed as fulfilled only with the reference of the product's own approved erasure                                            |
| The summary       | Each module of the product registers a function that returns its part for one person. If a part fails, the summary says so and is not handed over as complete. A module whose data may identify other people marks the part for the DPO to read first |
| The person's side | The product's own screens, on a small API: make a request, see it, answer, withdraw, fetch the summary after a step-up                                                                                                                                |

The law's text sets a time limit for grievances only (DPDP Rules 2025, r. 14(3): 90 days; Udofin's reading of the text on file). Using it
as the outer date of every kind is the stricter choice, as Equator did [VERIFY: counsel].

## 3. Tables (`consent` schema, one additive migration)

- `consent.rights_request`: id, person's reference, kind, status, both dates, when a question began to wait, outcome, reason, version. RLS forced.
- `consent.rights_entry`: request, order, kind, sealed text. Insert and read only.

## 4. Order of work

1. Contracts, migration, the register with its two dates, the desk and the reminders. Size M.
2. The summary with the modules' parts. Size M. The file a person takes away waits for PR-UDF-134's format; until then the product shows
   the summary on the screen.
3. Equator moves over. Its open requests are copied by a job of its own, with their dates unchanged. Then its tables become read only.

Everything is opt-in. A product that does not switch it on has two empty tables.

## 5. For the owner

These touch retention or policy, so none has a default:

1. **How long is a closed request kept?** Recommended: as long as the consent ledger, since it is evidence of the same kind.
2. **May the DPO's role be held by the person who approves erasures?** Recommended: no. Two people.
3. **What happens when no DPO is appointed?** Recommended: requests are still received, and every organisation owner gets the reminder.
4. **Which product first?** Recommended: Equator, whose register is the model, then Udofin's phase 11b.
