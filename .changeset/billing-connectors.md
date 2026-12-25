---
"@infrabyx/connectors": minor
---

Razorpay (PR-OH-41, PR-OH-43, R1-D-645, R1-D-646): hosted payment pages behind `paymentPages`, off by default and refused with a live key; settlement entries, and lines behind `settlementLines`; `findRefund`. **`subscription.charged`, `subscription.pending` and `subscription.halted` no longer arrive as `mandate.updated`.** Mended: an earlier refund with the same key is looked for among all refunds of the payment, not the first ten; a refund refused for a used reference is answered or unknown, never "not made"; an answer without its list is an error, never "none"; `reconcile` no longer stops at 1,000 entries in silence.
