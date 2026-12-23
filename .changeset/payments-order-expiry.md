---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

PAYMENTS: an optional order expiry (`OrderSpec.expiresAt`), and a checkout page only on a host the adapter publishes (`AdapterDescriptor.checkoutHosts`, `assertCheckoutUrl`); a late capture is still reported. `FakePayments` in `fakes`; the gateway stubs keep an expiry (PR-UDF-120). R1-D-561; guide §7ks.
