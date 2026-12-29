---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
"@infrabyx/connectors": minor
---

- One manifest can name parts of a module, each with its own licence: `parts`, `attachableParts` (PR-UDF-1003, R1-D-746; guide §7pd).
- An order names its currency, and an adapter says which ones it takes; Razorpay and Cashfree take INR only, as before (PR-EQ-1001, R1-D-747; guide §7pe).
- Two new ports without an adapter: ESCROW and FX, with stand-ins and contract cases (PR-EQ-1002, PR-EQ-1003, ADR-0022; guide §7pe).
