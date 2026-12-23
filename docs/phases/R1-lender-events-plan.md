# R1 plan: the lender's loan events, one minor

**Date:** 23 December 2026 · **Requests:** Udofin PR-UDF-113, 118, 119 (1), 122, 124, 125, 126, 135, 137, 138 ·
**Approval:** owner's message of 23 December 2026, answer to #331 group (1), approved in advance if every change is
additive and opt-in · **Specification:** Ecosystem v1.2 §3.2, §3.6, §6.2, §6.3, §6.4, §6.6, §6.7, §6.20

## 1. What is built

Data schemas for events that the Specification already registers and for which `@infrabyx/contracts` has none; a fake
lender that sends and takes them; contract cases. No new event, no migration, no setting, no change to a schema that has
shipped except one optional field (§2, `NOCIssued`). The platform holds no lender adapter (owner, #82; R1-D-04 note), so
"the lender adapters deliver it" stays with the products.

| File                                        | What                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------- |
| `contracts/src/events/loan-events.ts` (new) | The schemas, `LOAN_EVENTS`, `loanEventSubject`, `loanEventIdempotencyKey` |
| `contracts/src/events/servicing-events.ts`  | `NOCIssuedData` gains optional `lsp_application_ref`                      |
| `contracts/src/events/documents.ts`         | `RE_SERVICING_DOCUMENT_TYPES`, a list of its own (PR-UDF-138)             |
| `fakes/src/lender.ts`                       | `loanEvent`, `loanOutbox`, `takeLoanEvent`, `loanEventsTaken`             |
| `testing/src/ports/lender.ts`               | Cases for the above; a lender without these methods skips them            |

`LenderMessage.name` and `outbox()` keep their types: the new messages have an outbox of their own, so a product's
exhaustive `switch` over the origination names still compiles.

## 2. Rules for every schema

- Field names are the Specification's words in snake case, and Udofin's interim names where the Specification has none.
  Unknown fields pass (`loose`), as for every Ecosystem schema.
- Money is integer paise (`_paise`), as in the origination events. `Udofin`'s interim carriers use decimal strings, so it
  converts when it adopts.
- `loan_id` is required on what concerns one loan; `lsp_application_ref` and `application_id` are optional.
- **The lender's figures are never recomputed or refused for not adding up.** A schema checks form, order and
  uniqueness only. A payment event that is refused because of a rounding difference would be worse than the difference.
- Lists that the Specification or RBI gives are exported as constants, but the field is an open upper-case code, so a
  lender's extra value is not refused.
- **No personal data.** People are references. Text and unknown fields are searched for an Aadhaar number, PAN, email
  and phone number (`riskPersonalDataProblems`). A fixed list of bank and lender references
  (`utr`, `umrn`, `loan_id`, `instrument_ref` and the like) is not searched, because a 12-digit bank reference often
  looks like an Aadhaar number. `borrower_ref`, `agent_refs` and every unknown field are searched.
- Text a borrower may read has no link in it (`linkFreeText`).
- Signing follows §3.6: of these only `InterestCertificateIssued` is a regulated message. A lender may sign the others;
  a product may insist on it.

## 3. The events

| Event (domain)                                | Way     | Idempotency key                          | Fields beyond the references (`?` is optional)                                                                                             |
| --------------------------------------------- | ------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ScheduleIssued` (servicing)                  | FX → UD | loan_id, schedule_version                | `instalments`, `issued_at`, `position?`                                                                                                    |
| `ScheduleChanged` (servicing)                 | FX → UD | loan_id, schedule_version                | `reason_code`, `effective_date`, `changed_at`, `instalments?`, `borrower_wording?`, `position?`                                            |
| `DueReminderTrigger` (servicing)              | FX → UD | loan_id, due_date, seq                   | `amount_paise`, `template_id`, `triggered_at`, `position?`                                                                                 |
| `DPDChanged` (servicing)                      | FX → UD | loan_id, as_of                           | `dpd`, `position?`                                                                                                                         |
| `AssetClassificationChanged` (servicing)      | FX → UD | loan_id, as_of                           | `from`, `to`, `borrower_wording?`, `position?`                                                                                             |
| `LoanClosed` (servicing)                      | FX → UD | loan_id                                  | `closed_on`, `closure_type`, `closed_at?`                                                                                                  |
| `PaymentReceived` (payments)                  | FX → UD | loan_id, utr                             | `rail`, `amount_paise`, `collected_by`, `received_at`, `allocation?` (component, amount, `share_of?`), `payable?`, `settles?`, `position?` |
| `PaymentBounced` (payments)                   | FX → UD | loan_id, instrument_ref, presentation_no | `instrument`, `return_reason_code`, `return_reason_text?`, `returned_at`, `amount_paise?`, `charges?`, `payable?`                          |
| `MandateRegistered` (payments)                | UD → FX | umrn                                     | `lsp_mandate_ref`, `type`, `sponsor_bank`, `utility_code?`, `limits`, `validity`, `beneficiary`, `approval_ref?`, `registered_at`          |
| `LoanTransferred` (colending)                 | FX → UD | loan_id, transfer_id                     | `transferee`, `effective_date`, `mode?`, `share_bp?`, `servicer?`, `notice_ref?`, `payment_instruction?`, `transferred_at?`                |
| `ServicerChanged` (colending)                 | FX → UD | loan_id, change_id                       | `servicer`, `effective_date`, `notice_ref?`, `changed_at?`                                                                                 |
| `RiskSignalRaised` (origination)              | UD → FX | signal_id                                | `type`, `category?`, `evidence`, `reported_at`, `score?`, `payable?`; a loan or application reference                                      |
| `CollectionAllocated` (collections)           | FX → UD | allocation_id                            | `appointment_ref`, `agency_ref`, `agent_refs`, `bucket`, `contact_rules`, `territory?`, `allocated_at`                                     |
| `CollectionDeallocated` (collections)         | FX → UD | allocation_id                            | `reason_code`, `effective_at`                                                                                                              |
| `RecoveryAgentNoticeSent` (collections)       | FX → UD | allocation_id, borrower_ref              | `agency_ref`, `agent_refs`, `channel`, `notice_ref`, `sent_at`, `delivery`                                                                 |
| `CollectionActivityLogged` (collections)      | UD → FX | attempt_id                               | `allocation_id`, `channel`, `outcome`, `attempted_at`, `policy_check_id`, `agent_ref?`, `recording_ref?`                                   |
| `InterestCertificateIssued` (finance), signed | FX → UD | loan_id, tax_year, version               | `certificate_type`, `document_id`, `document_version?`, `document_sha256`, `issued_at`, `provisional?`, `income_tax_act?`, `contains?`     |

Parts used by several:

- **Instalment** (PR-UDF-124): `instalment_no`, `due_date`, `amount_paise`; `principal_paise?`, `interest_paise?`,
  `interest_from?` (the day its interest runs from), `principal_basis_paise?` (the disbursed principal it is computed on).
- **`settles`** (PR-UDF-125): `[{ schedule_version, instalment_no, applied_paise?, settled }]`; `settled` is the
  lender's own statement that the instalment is fully paid.
- **Charge** (PR-UDF-124, 126): `code`, `amount_paise`, `text?`, `in_kfs?`, `kfs_charge_ref?`. `kfs_charge_ref` needs
  `in_kfs: true`.
- **`position`** (PR-UDF-126 (3)): `as_of` with a time, `outstanding_paise`, `overdue_paise?`, `next_due_date?`,
  `next_due_paise?`.
- **`payable`**: what a payment or a report is about, by the lender's own key: `{ schedule_version, instalment_no }`,
  `{ due_date, due_seq }` or `{ exit_ref }`.
- **`borrower_wording`** (PR-UDF-126 (1)): `wording_ref`, `texts?` per language (a lender may share a document instead), and `examples?` with a date, a class and
  a text per language. It is the lender's approved text, shown as sent.

**`InterestCertificateIssued` and "rule 8" (PR-UDF-135).** Udofin asks for the certificate's own fields: names, PAN,
property address, interest. §6.20 says that amounts and statements travel by document reference and that events carry
hashes and status. So the event names the document, and `contains` lists **which** particulars the certificate states, as
codes without values (`CERTIFICATE_PARTICULARS`). Udofin can then tell a borrower what is missing, and reads the values
from the signed document. `[ASSUMED – owner review]`, OWNER-QUESTIONS #341.

**Points settled after the second reading.**

- `RE_SERVICING_DOCUMENT_TYPES`: `STATEMENT_OF_ACCOUNT`, `REPAYMENT_SCHEDULE`, `PAYMENT_RECEIPT`, `PENAL_CHARGE_NOTICE`,
  `COOLING_OFF_EXIT_CONFIRMATION`, `FORECLOSURE_STATEMENT`, `NO_OBJECTION_CERTIFICATE`. It is a list of its own because
  `ReCustomerDocumentType` is a closed type that products may cover with a `Record`.
- `as_of` on `DPDChanged` and `AssetClassificationChanged` is a calendar date: both are day-end facts, and a date gives one
  key where a time with an offset gives several. `position.as_of` has the time.
- These fields are named by the Specification but optional here, because a lender may not have them and Udofin's own
  carrier accepts their absence: `PaymentReceived.allocation`; `LoanTransferred` `mode`, `share_bp`, `servicer` and
  `notice_ref`; `ServicerChanged.notice_ref`; `CollectionAllocated.territory`; `RiskSignalRaised.score` (a borrower's
  report has none). `[ASSUMED – owner review]`, OWNER-QUESTIONS #341.
- `LoanTransferred.payment_instruction` could send a borrower's money to the wrong account, and §3.6 does not make the
  event a signed one. It is optional; the guide says that a product shows it only when the message's signature verified,
  and signing the event is proposed (PR-073).
- `MandateRegistered.beneficiary.kind` is closed: `RE` or `CO_LENDER_ESCROW` (Part 4). `loan_id` is optional there when an
  application reference is given, as a mandate can be registered before the payout.
- An instalment may be zero (a moratorium). `collected_by` has the Specification's values as a constant: `RE`,
  `APPOINTED_AGENT`, `LSP_AS_AGENT`.
- `NOCIssued` keeps schema version 1.0.0, as the origination events did when they gained optional fields (R1-D-232):
  its schema is open, so the field already passed.

## 4. Not built: proposals for the owner's filing

Written as PR-068 to PR-073 in `docs/platform-requests.md`: PR-UDF-123 (a servicing request and its answer), 128 (full
KYC completed), 129 (the KYC Identifier), 140 (the call and answer for `DataPrincipalRequest`), and the borrower's
mandate revocation request with the lender's answer (119 (2)); and signing `LoanTransferred` and `ServicerChanged`. Also noted there: a charge that the lender posts outside
a return has no event in the Specification (126 (2)).

## 5. The fake lender

- `loanEvent(name, loanId, over?)` sends one event for a loan it disbursed, with synthetic data made from that loan;
  `over` replaces fields. The result is checked against the schema, takes the loan's next `seq` and is signed when
  regulated. `NOCIssued` is
  among them. `interestCertificate` makes certificates, which come in four variants: final or provisional, under the 1961 or the 2025 Act.
- `takeLoanEvent(event)` takes what an LSP sends (`MandateRegistered`, `RiskSignalRaised`, `CollectionActivityLogged`):
  a repeat with the same data is taken once, the same key with other data is refused `idempotency_conflict`.

## 6. Tests and exit gate

- `contracts`: one valid and several refused payloads per event; the key and subject of each; the personal-data search,
  with a 12-digit UTR that must pass; the regulated flag against §3.6; the types against the Specification's domains.
- `fakes`, `testing`: the contract cases run on `FakeLender`.
- [ ] All checks of IPB-09 · [ ] `ipb-check` · [ ] export map gate · [ ] guide and threat model · [ ] a changeset for
      `contracts`, `fakes` and `testing`

**Rollback.** Nothing calls the new code until a product does; revert the pull request.
