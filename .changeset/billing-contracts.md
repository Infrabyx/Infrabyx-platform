---
"@infrabyx/contracts": minor
---

Billing events of Ecosystem Specification §6.27 as strict shapes, `BILLING_EVENTS` and `billingIdempotencyKey` (PR-OH-42, R1-D-644). PAYMENTS port: hosted payment pages (`createPaymentPage`, `paymentPage`, `cancelPaymentPage`), `settlementEntries` and `findRefund`, all optional; `subscription.charged`, `subscription.pending`, `subscription.halted` and `payment_page.updated` as kinds of `PaymentEvent`, with `subscriptionId` and `pageId` (PR-OH-41, PR-OH-43, R1-D-645, R1-D-646).
