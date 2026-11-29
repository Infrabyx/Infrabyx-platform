# PR-053: Ecosystem Specification change proposal: `DisbursementFailed` signed, and a payout returned after `LoanDisbursed`

> **APPROVED by the owner, 29 Nov 2026 (R1-D-347 (5); owner question #232).** §1 (signed), §3 option a (`returned_utr`, `returned_at`), and a re-payout carrying its own `cooling_off_end` until counsel says otherwise [VERIFY: the lender's counsel]. Built in `@infrabyx/contracts` 1.60.0 (R1-D-350; guide §7ge). The owner applies the Specification text with the owner's pending Ecosystem filing.

Raised on 29 Nov 2026 by the platform repository for Udofin's PR-UDF-092 (R1-D-344; UdofinCl's owner question #267), for the owner's decision (owner, R1-D-342 (5)). **This file is proposed amendment text only.** Nothing under `docs/ecosystem/` is edited here. If the owner approves, the owner applies it to the Specification (as for v1.3 to v1.5), and the platform follows in a `contracts` minor.

**Version:** proposed for the next version after v1.5, together with PR-047's v1.6 if that is not yet published, else v1.7.

- **Additive for consumers.** A consumer on v1.5 ignores `X-Infrabyx-JWS` on a message that is not regulated (§3.6, "Consumer"). It is therefore unaffected when a producer starts signing `DisbursementFailed`.
- **Not breaking for producers.** No lender emits `DisbursementFailed` on a shared schema yet: `@infrabyx/contracts` had none before 1.59.0.

## 1. §3.6: add `DisbursementFailed` to the regulated messages

Proposed text, appended to the list of regulated messages added in this version:

> **Regulated messages added in v1.x:** `DisbursementFailed` (6.3). As for `LoanDisbursed`: RFC 9421 in transit and a detached JWS over the CloudEvent in `X-Infrabyx-JWS`, stored with it so the proof can be re-verified after the HTTP exchange. The consumer refuses an unsigned or wrongly signed `DisbursementFailed` with `signature-invalid` and never acts on it.

**Why:**

- It changes what a borrower is told about their money, as `LoanDisbursed` does: whether a loan they signed for was paid out, and what happens next.
- A forged failure could lead an LSP to tell a borrower that the loan was not paid, or to ask them to "add another bank account", which is a known fraud lever.
- Udofin already accepts the event only signed and only from the authenticated endpoint (its UDF-D-421, owner question #265). Listing it makes that the rule for every LSP.

## 2. §6.3: the `DisbursementFailed` row, with its fields named

The proposed row. The trigger is unchanged, and only the key payload fields are spelt out:

| Event or API                    | Producer → consumer(s) | Trigger                   | Key payload fields                                                                                                                                                                                                                                                                                                                            | Owner | Idempotency key    | SLA |
| ------------------------------- | ---------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------ | --- |
| `DisbursementFailed` (E) signed | FX → UD                | Payout failed or returned | loan_id, attempt (from 1; each payout attempt its own), reason (a code, and the lender's words when it gives them), next step (a code and the lender's words, plain text with no link and no account number), failed_at, application_id or lsp_application_ref (at least one); for a returned payout, returned_utr and returned_at (§3 below) | FX    | (loan_id, attempt) | std |

This is what `@infrabyx/contracts` 1.59.0 ships as `DisbursementFailedData`, except for the two returned-payout fields, which wait for §3.

## 3. A payout returned after `LoanDisbursed` (UdofinCl #267)

The trigger already reads "Payout failed or returned", but the Specification does not say how a return is told once `LoanDisbursed` has confirmed settlement. Udofin meanwhile refuses and holds a failure after `DISBURSED` (`U10-DSB-02`).

**Proposed (option a): the same event, naming the payout it reverses.**

- **The event.** `DisbursementFailed` with `returned_utr`, the UTR of the `LoanDisbursed` whose payout came back, and `returned_at`, when the lender learnt of the return.
  - `attempt` continues the loan's count.
  - `returned_utr` must name a `LoanDisbursed` of the same `loan_id`.
  - A failure without `returned_utr` is a payout that never settled.
- **The consumer.** It moves that disbursement from disbursed to returned and shows the lender's reason and next step. It never shows the UTR in full; Udofin shows its last four characters.
- **The next step tells what follows.**
  - A re-payout is a new `LoanDisbursed` with a new UTR on the same `loan_id`. It carries its own `cooling_off_end` [VERIFY: whether CF para 11's look-up period restarts on the re-payout; a question for the lender's counsel].
  - A cancelled loan is told by the lender's closure events (`ScheduleChanged`, and the loan's closure), never by this event alone.
- **Out of scope.** What the borrower owes for the days the money did not reach them is the lender's decision under its own terms, and stays outside this event. This proposal says only how the return is told.

**Option b:** a separate `DisbursementReturned` event, (loan_id, utr), signed. This would add a type for a case the existing trigger already names; the platform recommends option a.

## 4. Interim (until approved)

- **Shipped now:** `@infrabyx/contracts` 1.59.0 ships `DisbursementFailedData` **unsigned** (`regulated: false`), strict, with the §2 fields and without `returned_utr` or `returned_at`. The mock lender emits it for a payout that fails before it settles (`FakeLender.failDisbursement`).
- **If §1 is approved:** the event joins `REGULATED_MESSAGE_EVENTS` in a `contracts` minor, and a consumer verifies its JWS like the other regulated messages.
- **If §3 option a is approved:** the two optional fields are added in a `contracts` minor. Because the schema is strict, consumers move to that minor before a lender sends either field.
- **Until then:** a lender does not send a returned payout as `DisbursementFailed`.

## 5. Questions for the owner (owner question #232)

1. **§1:** list `DisbursementFailed` as a signed regulated message? Default meanwhile: unsigned in the shared schema, as the Specification lists it today. Udofin, being stricter, requires the signature.
2. **§3:** tell a returned payout by `DisbursementFailed` with `returned_utr` and `returned_at` (option a), or by a new `DisbursementReturned` (option b)? Default meanwhile: neither; a returned payout is not sent as this event.
3. **§3, [VERIFY]:** does a re-payout after a return start a new cooling-off period? This is for the lender's counsel; the Specification would only carry the answer.
