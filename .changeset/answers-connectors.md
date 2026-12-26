---
"@infrabyx/connectors": minor
---

A customer's sign-in by passkey counts as two factors (`mfa: true`). `CustomerSignInRetention` deletes requests to reset the second factors 90 days after their end, and closing the account deletes them at once (migration `connectors/0025`). The staff realm accepts the one-time code of the step beside the present one; apply your staff realm again (R1-D-659).
