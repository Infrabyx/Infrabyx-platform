# Messages and a file for the next version of the Ecosystem Specification (proposal, 29 December 2026)

The owner's order of 29 December 2026: where the Specification does not give the fields, or does not know the message, write the text and build nothing on a guess. This page is that text. Nothing here is built. It becomes part of the Specification only when the owner approves it (question #399).

## PR-094: parts of the recovery messages that have no names yet (§6.7, §6.8, §6.10)

Built already (R1-D-745): the lender's full messages with every field that the Specification names. Open objects until this is filed:

| Message                 | Field            | Proposed parts                                                                                                                     |
| ----------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `SettlementRequested`   | `proposal`       | `amount`, `months` (both optional, one of them given), `reason_code`; `answers` {settlement_id, offer_version} for a counter-offer |
| `SettlementApproved`    | `terms`          | `amount`, `sacrifice`, `schedule[]` {instalment_no, due_date, amount}                                                              |
| `SettlementBreached`    | `breach_details` | `instalment_no`, `due_date`, `unpaid`                                                                                              |
| `AssetRepossessed`      | `inventory[]`    | `item`, `quantity`, `condition`                                                                                                    |
| `LitigationCaseUpdated` | `substitution`   | `party_ref` of the one who leaves and of the one who comes, `order_id`                                                             |
| `NoticeServiceUpdated`  | `channel`        | Beside `UDOFIN_APP` also `UDOFIN_SMS_LINK` and `UDOFIN_EMAIL_LINK`                                                                 |

**The form for the borrower's product.** The Specification calls it a projection with its own subject, `[EventName].lsp`, and says only "`legal_stage`, RE wording, next action" (§4.5). Proposed fields, closed: an unknown field is refused, so that nothing of the lender's side slips through.

| Projection                                                            | Fields                                                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every one                                                             | the idempotency key of the full message, `loan_id`, `occurred_at`, `borrower_wording` (approved by the lender), `next_action`, `legal_stage` where the stage changes                 |
| `SettlementOfferIssued.lsp`                                           | also `document`, `amount`, `schedule[]`, `valid_until`, `payment_instructions` (the lender's own account), whether it counts as a restructuring, and what the credit report will say |
| `LegalNoticeIssued.lsp` (only if the lender permits the copy)         | also `instrument`, `statute_ref`, `language`, `template`, `document`, `dispatch_modes`                                                                                               |
| `HearingScheduled.lsp`                                                | the date only                                                                                                                                                                        |
| `AuctionScheduled.lsp`, `AuctionConcluded.lsp`, `SurplusRefunded.lsp` | also the date; the amount of a surplus                                                                                                                                               |
| Never in any                                                          | the sacrifice, the approver and the Board reference, the lender's strategy, the shares of other lenders, privileged material, another party's details                                |

## PR-095: the layout `daily_reconciliation_v1` for `DailyReconciliationFile` (§6.4, Part 12)

One file for each pair of sides, lender and business date, in each direction, by 06:00 IST. Key (producer, business_date), as §6.4 says, with the counterpart and `reid` in the file name of §3.11. NDJSON, or CSV with the same columns.

| Row    | Fields                                                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FLOW` | `event_type`, `direction` (SENT, RECEIVED), `count`, `amount_total` where the message has an amount. One row for each message type, also with a count of 0 |
| `ITEM` | `event_type`, `direction`, `event_id`, `idempotency_key`, `data_sha256` (of the canonical data), `amount` where it has one, `event_time`                   |

- The manifest of §3.11 carries the counts and control totals again and is signed by detached JWS. So **the file is signed**, also when a person hands it in.
- No personal data: references and hashes only.
- A difference becomes `ReconciliationBreakRaised` (§6.16): missing here, missing there, or another hash.

## PR-096: two messages from the lender that the Specification does not know

Both tell of something that the lender has done. They move no money.

| Message                                                        | Producer → consumer | Trigger                                                                      | Fields                                                                                                                                                                                                                                | Key                          |
| -------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `PaymentReversed` (§6.4, `payments`), signed as proposed below | FX → UD, CL, EQ     | A receipt told by `PaymentReceived` is taken back: the money was never there | `utr` of that message, `reversed_amount`, `reason` (INSTRUMENT_RETURNED, WRONG_LOAN, DUPLICATE, OTHER), `allocation` taken back by component, `reversed_at`, the position after it                                                    | (loan_id, utr, reversal_seq) |
| `LoanReopened` (§6.3, `servicing`), signed as proposed below   | FX → UD, CL         | A loan told by `LoanClosed` is open again                                    | `closed_on` of that message, `reason` (PAYMENT_REVERSED, CLOSED_IN_ERROR, OTHER), `reopened_at`, the position after it, `noc_recalled` (whether the no-objection certificate counts no longer), the lender's wording for the borrower | (loan_id, reopen_seq)        |

- **Signed (§3.6):** proposed for both, because each makes a person a debtor again.
- `PaymentBounced` stays for an instrument that fails before a receipt was told.
- The consumer shows the lender's wording and asks for no payment of its own.

## Not needed: a message for a withdrawn consent

Finbyx asked for one (PR-FBX-C03). The Specification has it: `ConsentWithdrawn` (§6.14), from whoever took the consent to everybody who received data under it. Its schema was missing and is built (R1-D-745).
