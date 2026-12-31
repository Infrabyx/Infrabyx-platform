---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/fakes": minor
---

PR-EQ-1007 (2): `verifyWebhook` of Cashfree and Razorpay answers `payment.disputed` when a bank asks a payment back, with `dispute` (id, state, last day, code of the reason). Before it was `other`. A message alone: the port has no call to answer it. `FakePayments.dispute()` makes one in your tests. R1-D-804; guide §7qy.
