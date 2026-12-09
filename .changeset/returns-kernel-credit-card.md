---
"@infrabyx/returns-kernel": patch
---

The consumer (TUDF) writer tests "CREDIT CARD" first when it maps a product's text to the account type, so "Credit Card" (and "Gold Credit Card", "Personal Credit Card") is written as 10, never as 01 (auto loan) as the Returns Desk tools as filed do; a card row is then also exempt from the overdue-without-DPD rule, as it should be. Owner question #256 (b), R1-D-408; guide §7ha. Every other product text maps as before; the golden fixtures are regenerated from the oracle copy with the same order.
