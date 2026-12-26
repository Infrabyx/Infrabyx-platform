# Proposal for the Specification: the borrower's answer to an invitation to conciliate (PR-086)

**Status: for the owner to file. Nothing is built before that.** Udofin's request PR-UDF-161, 26 December 2026.

## The text

In Ecosystem Spec §6.9, add this row after `ADRReferralCreated`:

> | `ADRInvitationAnswered` (N12+) signed | UD → RS | The borrower answers an invitation to conciliate in Udofin | referral_id, party_ref, answer (`YES`, `NO`), answered_at, words_version (the version of the words shown), language | UD evidence; RS record | (referral_id, party_ref) | ≤ 15 min |

Below the table, add:

> **Invitation to conciliate.** `ADRReferralCreated` with the basis `CONCILIATION_INVITATION` may carry `answer_by`, the last day to answer (a date, India time). Only the referring lender fills it, and it is the day that its invitation names. Without it, the receiver shows the period that the law gives, today 30 days from the day the invitation was sent (A&C Act s.62(4)).
>
> The borrower answers once. A second answer with the same content is a repetition; a different one is refused with a conflict, and the borrower turns to the lender or the institution. An answer after `answer_by` is still sent, with its time; the lender decides what it means.
>
> Silence is never a yes, and Udofin never sends an answer for a borrower who gave none. Only the lender may treat silence as a refusal, and it then tells the borrower in writing.
>
> The lender passes the answer on to the institution, which records it with `ADRConsentRecorded` as before. A yes agrees to conciliation only. It is no consent to arbitration, no admission of the debt and no settlement.

In §3.6, add `ADRInvitationAnswered` to the regulated messages.

## Why

A lender's own system does not learn the answer today. Its people read it in Udofin's portal. An acceptance starts the proceedings (s.62(2)), and a refusal ends the attempt (s.62(3)), so the lender needs proof of who said what and when. That is why the message is signed.

`ADRConsentRecorded` does not serve: Equator or the lender sends it, and its key is a case that may not exist before the answer.

## For your lawyer

- **[VERIFY]** The Act asks for an acceptance _in writing_. Confirm that a yes in the portal, with time and version of the words, is enough under the Information Technology Act 2000 s.4 and s.5.
- **[VERIFY]** The Mediation Act 2023 is to replace the part of the 1996 Act on conciliation. By the Specification's §8.2 that provision was not in force on 19 October 2026. The text above says "the period that the law gives" for this reason. Confirm the state on the day of filing.

## What changes in the code afterwards

- `contracts`: the new event, and the optional `answer_by` in `ADRReferralCreated` and in the borrower's view of it.
- `connectors`, `fakes` and `testing`: the lender's side takes the answer, once for each person.
- Udofin sends it, and Finbyx or the lender's own system receives it. A lender that does not take it yet stays with the task in the portal.
