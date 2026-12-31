---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/config": minor
---

PR-UDF-181: a product can keep the record that a sign-in code was asked for up to 400 days (`int.identity.customer.retention.challenge_hours`, now at most 9600; default 24 as before). Above 720 hours `CustomerSignInRetention` takes out what the check of the code needed, so only the record stays. The new setting `int.identity.customer.retention.signed_out_record_days` (0 to 400, default 0) keeps the record of a signed-out browser apart from the days in which it counts as known. A legal hold keeps such a record (`connectors.customer_otp_challenge` in `LEGAL_HOLD_RESOURCES`). Migration `connectors/0036` (two indexes). R1-D-816; guide §7rc.
