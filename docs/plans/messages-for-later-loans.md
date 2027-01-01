# Messages for loans with a security, a course, an invoice or a household behind them

**Date:** 1 January 2027. **State:** text request PR-131 (question #431), approved by the owner on 1 January 2027 (R1-D-836). Version 1.9 of the Specification (#970) holds the words.

## The point

Udofin has built the borrower's and the lender's pages for eight more kinds of loan: home, against property, vehicle, business, education, supply chain, gold, microfinance. Today the lender's people read and enter everything by hand in Udofin's portal, because four facts have no message (Udofin PR-UDF-1007). The package has the schemas now, marked as proposed. They are additive, and nothing is sent.

**Recommended answer: yes to all five rows and the sentence for 3.6.**

## New words

**§6.2, five more rows** (old words: none):

| Message                              | Producer → consumer | Trigger                                                                                                | Fields                                                                                                                                                                                                                                                                                             | Key                                      |
| ------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `LoanDetailsProvided`                | UD → FX             | The borrower answered the questions for this kind of loan                                              | `application_id`, `details_version`, `loan_kind` (a code of `productfamily`), `consent_ref`, `answers[]` {`question`, and one of `amount_paise`, `number`, `grams`, `date`, `yes`, `code`, `text`}, `provided_at`                                                                                  | (application_id, details_version)        |
| `LoanStepRecorded`                   | FX → UD             | The lender took a step: title checked, valued, mortgage signed, stage reached, metal tested and others | `application_id`, `step_ref`, `step`, `done_on` (a date in India), `stage_pct` with `STAGE_REACHED` only, `recorded_at`                                                                                                                                                                            | (application_id, step_ref)               |
| `PayeeConfirmationRequested`, signed | FX → UD             | The lender wants to pay somebody else in place of the borrower                                         | `application_id`, `confirmation_id`, `status` (`ASKED`, `WITHDRAWN`), `payee_role` (`SELLER`, `BUILDER`, `DEALER`, `SUPPLIER`, `INSTITUTION`, `CURRENT_LENDER`), `payee_name`, `amount_paise`, `paid_pct` and `stage_pct` for a building, `asked_at`, `answer_by`, `withdrawn_at` with `WITHDRAWN` | (confirmation_id, status)                |
| `PayeeConfirmationAnswered`, signed  | UD → FX             | The borrower answered                                                                                  | `application_id`, `confirmation_id`, `answer` (`YES`, `NO`), `payee_role`, `amount_paise` as the borrower saw them, `answered_at`, `evidence_ref` and `evidence_sha256` (optional)                                                                                                                 | confirmation_id                          |
| `MetalPricePublished` (§6.5)         | FX → UD             | The lender has its price of gold or silver for the day                                                 | `metal` (`GOLD`, `SILVER`), `price_date`, `version`, `fineness`, `average_30d_paise` and `close_paise` for one gram, `source` (`IBJA`, `EXCHANGE`), `published_at`                                                                                                                                 | (metal, price_date, version), per lender |

Under the rows:

- **One fact, one message.** A charge, metal in the vault, and metal or papers given back are told by `CollateralChargeRegistered`, `CollateralPledgeCreated` and `CollateralReleased`, never by `LoanStepRecorded`. `CollateralPledgeCreated` takes an optional `application_id`, and `CollateralReleased` an optional `application_id` and `loan_id`.
- **The question never changes.** Another payee or another amount is a new `confirmation_id`. No answer by `answer_by` is a no. The answer is no order to pay.
- **No account number** of the payee, no PAN and no telephone number is in any of them.
- A price of the day feeds an indicative figure only. A higher `version` corrects it.

**§3.6, one more line** (old words: none): "**Regulated messages added in v1.9** _(v1.9)_: `PayeeConfirmationRequested` and `PayeeConfirmationAnswered` (6.2), on the same terms as those of v1.6."

**Why signed:** the two decide whether borrowed money goes to somebody other than the borrower. An unsigned one could be made up by anybody in between.

## Who needs it

| Product | What it does                                                                                               |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| Udofin  | Sends the answers and the borrower's yes or no; takes the steps, the question and the price. Asked for it  |
| Finbyx  | The other side. It has no pages for these loans yet, so until then a lender's people go on working by hand |

The other four products need nothing.

## If the answer is no, or other words

No release holds these schemas yet. Names and the signature can change without harm until the next release; after it, only by an addition.
