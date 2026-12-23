---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

The lender's events on a booked loan (PR-UDF-113, 118, 119, 122, 124, 125, 126, 135, 137, 138): `LOAN_EVENTS` with 17 schemas (schedules, dues, DPD, asset class, closure, payments, mandates, transfers, fraud reports, collections, interest certificates), `loanEventIdempotencyKey`, `loanEventSubject`, `RE_SERVICING_DOCUMENT_TYPES`; `NOCIssued` may carry `lsp_application_ref`. `FakeLender.loanEvent`, `loanOutbox`, `interestCertificate`, `takeLoanEvent`; `lspLoanEvent` and three contract cases. R1-D-558; guide §7kp.
