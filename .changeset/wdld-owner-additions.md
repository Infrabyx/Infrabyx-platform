---
"@infrabyx/returns-packs": minor
"@infrabyx/returns-kernel": minor
---

The owner's additions to the WD/LD files (R1-D-472, owner answer #295): Annex I records carry `thresholdAmountPaise` (para 11(2): the outstanding plus unapplied interest, or the suit amount), supplied by the product and compared unrounded with ₹1 crore before field 9 is rounded; it is required in Annex I and refused in Annex II, so **add it to every Annex I record**. A blank Government-undertaking name is `required_missing`; the legend is `Govt. of <name> undertaking` (e.g. `Govt. of India undertaking`). Pack `rbi-wdld-358` 1.1.0 records the readings (field 11 by file, `SUBST` over field 12's `SUBSTD`, PANs exactly 10 characters, Annex II gated by layer in the product, no SFTP transport). Still `unproven` until a CIC accepts a test file.
