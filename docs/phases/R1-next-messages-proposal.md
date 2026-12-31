# Messages and a file for the next version of the Ecosystem Specification (proposal, 29 December 2026)

The owner's order of 29 December 2026: where the Specification does not give the fields, or does not know the message, write the text and build nothing on a guess. This page is that text. Nothing here is built. It becomes part of the Specification only when the owner approves it. PR-094 to PR-096: approved as proposals on 30 December 2026 (#399); merging them needs a separate yes. PR-099 to PR-103: approved as proposals on 30 December 2026 (#407); merging them needs a separate yes. PR-104 and PR-105: written on 30 December 2026 on the owner's order. PR-120: filed on 31 December 2026 with the owner's yes to file it; merging needs a separate yes. **On 31 December 2026 the owner said yes to all of them but PR-111, which is withdrawn (R1-D-814).** They go in with version 1.8.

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

---

_Added on 30 December 2026 (R1-D-775). The owner's order of that day: where a request needs new words in the Specification, write a proposal and do not change the documents. Law is named for a lawyer to confirm._

## PR-099: the lender's notice before it sells pledged security (§6.5)

| Message                             | Producer → consumer | Trigger                                                               | Fields                                                                                                                                                                                                                                                                                          | Key                  |
| ----------------------------------- | ------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `CollateralSaleNoticeGiven`, signed | FX → UD             | The lender has given the borrower notice that it will sell the pledge | `loan_id`; `margin_call_id` where there is one; `notice_ref`; `notice_given_on` (a date in India); `sale_not_before` (a date in India, the first day of a sale); the amount due on the day of the notice; the document by `document_id` and `document_sha256`; `status`: `GIVEN` or `WITHDRAWN` | (notice_ref, status) |

- **Why:** a pledgee gives reasonable notice of the sale (Indian Contract Act, 1872, s. 176) [OWNER-DECIDED 30 Dec 2026, on research]: the lender sets the day. `CollateralInvoked` names a notice only after the sale, and `MarginCallLapsed` names no day.
- **Signed (§3.6),** because it tells a person that their property will be sold. An unsigned one is never shown.
- `sale_not_before` is later than `notice_given_on`. The lender decides how much later; the consumer computes no period and shows the lender's day.
- `notice_ref` is the same as in the `CollateralInvoked` that follows. After `WITHDRAWN` the consumer takes the notice off the page. A new notice has a new reference.
- The message is no proof that the borrower was served. That is `NoticeServiceUpdated` (§6.8).

## PR-100: who pays the conciliator (`ADRReferralCreated`, §6.9)

Two optional fields, only with the basis `CONCILIATION_INVITATION`, beside `answer_by`:

| Field                  | Meaning                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `cost_borne_by`        | `LENDER` (the lender pays all) or `HALF_EACH`                                                            |
| `borrower_share_paise` | The most that the borrower would pay. Needed with `HALF_EACH`, more than zero; not allowed with `LENDER` |

- Only the lender fills them, as its invitation says. The borrower's view of the referral carries both.
- Without them the consumer names no cost and says that the lender's invitation has it.
- The amount is an upper limit: a later bill may be lower and never higher without a new invitation. No message here asks for a payment.
- By the Arbitration and Conciliation Act, 1996, s. 78 the costs are borne equally unless the agreement says otherwise [OWNER-DECIDED 30 Dec 2026, on research]: the same for a mediation.

## PR-101: data to a lender's recovery system, and its answer (§6.8)

For a lender whose recovery system is not of this ecosystem and takes a file or one address, not every message of §6.

| Message                    | Producer → consumer      | Trigger                                                                | Fields                                                                                                                                                                   | Key               |
| -------------------------- | ------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `RecoveryFeedItemSent`     | UD → the lender's system | Something happened at the LSP that the lender's recovery needs to know | `item_id`, `loan_id`, `kind`, `kind_version`, `occurred_at`, `basis` (`CONSENT`, `CONTRACT`, `LAW`) with `basis_ref`, `payload` (closed for each kind and version)       | item_id           |
| `RecoveryFeedItemAnswered` | the lender's system → UD | The system has the item, has taken it over, or refuses it              | `item_id`, `status` (`RECEIVED`, `TAKEN_OVER`, `REFUSED`), `reason_code` (needed with `REFUSED`), `answered_at`, `lender_case_ref` (optional, a reference, never a name) | (item_id, status) |

- **`kind`** is an open code. The first ones, each with the fields of the message of §6 that it comes from and nothing more: `PROMISE` (`PTPCaptured`), `SETTLEMENT_REQUEST` (`SettlementRequested`), `SETTLEMENT_ACCEPTED` (`SettlementOfferAccepted`), `NOTICE` (`NoticeServiceUpdated`), `COMPLAINT` (`GrievanceRaised`), `BORROWER_REQUEST` (`ServiceRequestRaised`), `CONSENT_WITHDRAWN` (`ConsentWithdrawn`). A signal of fraud needs a decision of its own and is not in the list.
- **Never in it:** the borrower's own words, a document, a place, a device, or another person. References, codes, dates and amounts only.
- **`REFUSED` codes, open:** `UNKNOWN_LOAN`, `NOT_ALLOWED`, `WRONG_FORM`, `TOO_OLD`. After `REFUSED` nothing is sent again by itself; a person looks at it. `TAKEN_OVER` and `REFUSED` are final.
- **It gives the lender no new right.** Each item names why it may go. An item without a reason is not sent. A lender on Finbyx gets the messages of §6 themselves and never both.
- **As a file** (§3.11) it is the same item on each line, and the answer comes back as a file in the same way.
- Not signed as a regulated message: it repeats what another message says and decides nothing.

## PR-102: what the Operations Hub signs in a licence (`EntitlementChanged`, §6.27)

Add to the row: "`entitlement_jws` is a compact JWS (RFC 7515) with its payload. The protected header holds `alg` (`ES256`), `kid` and `typ` (`ipb-entitlement+jws`) only. The payload is the JCS form (RFC 8785) of `{ contract_ref, end, entitlement_id, limits, modules, sku, start, tenantid, version }` with the values of the message. A consumer pins the Hub's keys, compares the payload with the message byte by byte, checks the signature, and keeps it with the version, so that the licence can be proved later without the message. The message itself is signed as every regulated message is (§3.6)."

Built this way (R1-D-772), off. `modules` keep their order. `end` is `null` for a licence without an end.

## PR-103: the fields of four signed messages (§6.31, §6.32)

| Message                   | Fields                                                                                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AgreementExecuted`       | `agreement_id`, `version`, `business_ref`, `type`, `parties[]` {`party_ref`, `role`}, `executed_at`, `document_id`, `document_sha256`, `stamp_refs[]` (empty where no duty is due), `dispute_clause` {`institution`, `seat`, `rules_ref`} or `null`                                         |
| `CourtOrderRecorded`      | `court_case_id`, `order_id`, `order_type` (the code table of entity 25), `directions[]` {`text`, `due_date`}, `document_id`, `document_sha256`                                                                                                                                              |
| `SigningRequestCompleted` | `signing_request_id`, `version`, `document_id`, `signed_sha256`, `esp_transaction_ids[]`, `certificate_summary` {`issuer`, `serial_hash`, `valid_to`}, `signers[]` {`signer_ref`, `signing_method`, `signed_at`}, `evidence_pack_ref`, `link_ref`. **Closed:** every other field is refused |
| `StampInstrumentVerified` | `stamp_id`, `version`, `state` (ISO 3166-2), `article`, `duty_paise`, `certificate_no`, `stamp_verification_method`, `document_sha256`                                                                                                                                                      |

- `party_ref` and `signer_ref` are references, never names. `serial_hash` is the hash of the certificate's serial number, never the number.
- Built this way (R1-D-771). No product sends them yet, so a name can still change.

## PR-104: an answer that was reviewed at the lender (`GrievanceUpdated`, §6.12)

Asked for by Udofin (PR-UDF-171). A complaint that is refused, or only partly accepted, must be read by somebody senior before the borrower gets the answer, and at some lenders by the Internal Ombudsman (RBI/CEPD/2025-26/384, paragraph 14 [OWNER-DECIDED 30 Dec 2026, on research]). The message says nothing about it today, so the product holds such an answer until a second person has read it. **Not built.**

Three optional fields, **all or none**:

| Field                | Form                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `reviewed_by_role`   | A code of the lender for the role, for example `PRINCIPAL_NODAL_OFFICER`. Capital letters, digits and `_`. Never a name |
| `reviewed_at`        | Date and time, RFC 3339                                                                                                 |
| `internal_ombudsman` | Either {`reviewed_on`: a date} or {`not_applicable`: `STAFF`, `COURT` or `CREDIT_BUREAU`}. Never both                   |

- **A minor version** of the message. A message of today stays valid and means: nothing is known about a review.
- **What a receiver does with it:** with the three fields it may show a partial yes or a no at once. Without them it goes on as today. A full yes never needs them.
- **What it does not say:** that the review was right. It is the lender's own statement, signed with the message as today.
- `reviewed_at` is not after `time`, and `reviewed_on` is not after the day of `time` in India.
- **Open:** a lender that has no Internal Ombudsman at all. The three reasons do not name that case. Proposed: a fourth reason, `NOT_REQUIRED` [OWNER-DECIDED 30 Dec 2026, on research].

## PR-105: the host of the schemas (§3.3, Annex A)

ADR-0024 (owner, 30 December 2026, #403) fixes the host that Annex A leaves to an ADR. Three places change from `registry.infrabyx.example` to `registry.infrabyx.com`: the sentence at the start of Annex A, which then says "the registry host, ADR-0024", and `dataschema` in both examples. §3.2 keeps `[registry-base]` and gets one line: "`[registry-base]` is `https://registry.infrabyx.com`. A receiver does not fetch it."

## PR-109: the signed picture of a loan (§3.5, §3.6, §6.3)

Asked for by Udofin (PR-UDF-136). §3.5 says that an owner exposes `GET /v1/[aggregate]/{id}` with the last `seq`, and no such answer has fields. **Not built.**

**`GET /v1/loans/{loan_id}?min_seq=`**, producer the lender, consumer the LSP that the loan came through. Answer:

| Field                       | Form                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `loan_id`, `application_id` | As in `LoanDisbursed`; `application_id` where the lender sent it                                   |
| `seq`                       | The number of the last message of this `loan_id` that the picture holds                            |
| `as_of`                     | When the picture was taken                                                                         |
| `status`                    | `ACTIVE`, `CLOSED`, `CANCELLED`; open                                                              |
| `disbursements[]`           | As told: `utr`, `amount`, `value_date`, `kind`, `cooling_off_end`, `returned_at` (if it came back) |
| `schedule`                  | The `ScheduleIssued` or `ScheduleChanged` that counts, with its `schedule_version`                 |
| `position`                  | The position of `PaymentReceived`, with its date                                                   |
| `dpd`, `classification`     | Each with its `as_of`, in the wording that the lender approved                                     |
| `charges[]`                 | The highest version of each `ChargePosted`                                                         |
| `closed_on`, `noc_document` | Once told                                                                                          |

- **It repeats messages and says nothing new.** A field that no message told is not in it.
- **Signed** by detached JWS (§3.6) over the canonical form of the answer, in `X-Infrabyx-JWS`. An unsigned one is refused.
- **What the consumer does:** it takes the picture, drops waiting messages with a `seq` up to that number and goes on with the next. A picture older than what it has is refused.
- `min_seq` higher than what the lender has: `409`, and the consumer asks again later.
- A loan of another LSP answers as an unknown one.

## PR-110: who receives what in `consent_purposes` (`ApplicationSubmitted`, §6.2)

Asked for by Finbyx (PR-FBX-2001). Today each entry has `purpose` and `consent_ref`. **Not built.** Two optional fields for each entry, and four codes:

| Field           | Form                                                                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purpose` codes | `SHARE_APPLICATION_STATUS`, `SHARE_REPAYMENT_STATUS`, `SHARE_ARREARS_STATUS`, `SHARE_COLLATERAL_STATUS`, for what the lender tells the LSP; the list stays open |
| `recipient`     | {`party_ref`, `role`: `LENDER`, `LSP` or `OTHER`}. `party_ref` is the id of §4.1, never a name                                                                  |
| `valid_until`   | A date, where the consent ends by itself                                                                                                                        |

- The lender tells an LSP only what an entry covers whose recipient is that LSP. Without an entry a person at the lender records the consent, as today.
- `ConsentWithdrawn` (§6.14) with the same `consent_ref` ends it.
- A message of today stays valid.

## PR-111: the loan that another one replaces (`LoanDisbursed`, §6.3)

**Withdrawn on 31 December 2026** (R1-D-814). Finbyx withdrew its request, and the first loan's number stays. The text below is history.

Asked for by Finbyx (PR-FBX-2010). One optional field, `replaces_loan_id`: the loan whose only payout came back and in whose place this one stands. **Not built.**

- It is never the same as `loan_id`. The earlier loan was told by a `LoanDisbursed`, and by `DisbursementFailed` with `returned_utr`.
- It does not close the earlier loan: the lender's own closure messages do.
- §6.3 says that a new payout keeps the `loan_id`. The field is for a lender that has to book a new loan.
- The consumer shows both as one loan, with the new figures.

## PR-112: the totals of a month that a product invoiced itself (`billing`, §6.27)

Asked for by Equator (PR-EQ-1005). **Not built.**

| Message                            | Producer → consumer | Trigger                                                                  | Fields                                                                                                                                                                                             | Key                                  |
| ---------------------------------- | ------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `InvoiceMonthTotalled`, not signed | EQ → OH             | A product closes a month in which it wrote documents of its own invoices | `tenantid`, `month`, `currency`, `version` (from 1), `totals[]` {`document_type`: `INVOICE`, `CREDIT_NOTE` or `RECEIPT_VOUCHER`; `count`, `taxable`, `cgst`, `sgst`, `igst`, `total`}, `closed_at` | (tenantid, month, currency, version) |

- **Closed:** no party, no case, no number of a document. An unknown field is refused.
- `total` is the sum of the four amounts, in paise or the smallest unit of the currency. A credit note counts with its own positive amounts.
- A month with nothing is told with an empty list. A correction is a higher `version` with the whole month.
- **Small numbers:** a month with one or two documents tells the amount of a single case. The Hub shows it to the people of the group's accounts only.

## PR-113: loans against securities (§6.2, §6.3, §6.5, Part 7.3)

Asked for by Udofin (PR-UDF-1005 (1), (3), (4)). **Not built.** The lender decides each figure; the LSP shows them.

**The lender's list of securities.** `ProductCatalogPublished` names its version only. Proposed: `GET /v1/securities-lists/{version}`, signed by detached JWS, never changed under the same version.

| Field                                     | Form                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `haircut_table_version`, `effective_from` | The version of `ProductCatalogPublished`                                                       |
| `items[]`                                 | {`isin` or `scheme_code`, `group`, `haircut_pct`, `max_units` or `max_value` (optional)}       |
| `limits`                                  | {`minimum_loan`, `maximum_loan`, `maximum_share_pct` of one security in the pledge}            |
| `margin`                                  | {`permitted_ltv_pct`, `call_at_ltv_pct`, `cure_working_days`}, as `MarginCallRaised` uses them |
| `price_max_age_working_days`              | From when on a price is too old for a drawdown                                                 |

**A drawdown.** `POST /v1/facilities/{loan_id}/drawdowns`, with `Idempotency-Key`:

| Side   | Fields                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asks   | `amount`, `requested_at`, `acr`, `auth_time`. No account: the lender pays to the verified account that it holds                                                       |
| Answer | `drawdown_id`, `decision` (`ACCEPTED`, `REJECTED`), `reason_code` with `REJECTED`: `ABOVE_AVAILABLE`, `FROZEN`, `PRICES_TOO_OLD`, `NOT_ACTIVE`, `OTHER`; `decided_at` |

`ACCEPTED` is no payout. The money is told by `LoanDisbursed` with `kind` `DRAWDOWN`, which then also carries `drawdown_id`.

**The figures of the facility.** `GET /v1/facilities/{loan_id}/summary`: `loan_id`, `limit`, `utilised`, `drawing_power`, `available`, `frozen`, `freeze_reason` (a code, where frozen), `prices_as_of`, `as_of`. The LSP shows `available` as it is and works out none of its own.

## PR-120: an exit request names its payment (§6.3)

Asked for by Finbyx (PR-FBX-2011); Udofin needs it too. **Built** (R1-D-813; guide §7rb).

| Place                                                           | Old words                                                                                                                 | New words                                                                                                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `CoolingOffExitRequested`, key payload fields                   | requested_at, evidence                                                                                                    | requested_at, evidence; optional: `disbursement_utr`, the UTR of the `LoanDisbursed` the borrower exits from                                 |
| `CoolingOffExitRequested`, idempotency key                      | loan_id                                                                                                                   | loan_id; with `disbursement_utr`: (loan_id, disbursement_utr)                                                                                |
| `CoolingOffExitAnswered`, key payload fields                    | loan_id, exit_ref, exit amount (paise: principal and proportionate APR), payment instruction (text, no link), answered_at | the same, and: `disbursement_utr` when the request had it                                                                                    |
| "A payout returned after `LoanDisbursed`", as its last sentence | none                                                                                                                      | "An exit request after a re-payout names that payment by `disbursement_utr` and is a new request; the lender answers once for each payment." |
