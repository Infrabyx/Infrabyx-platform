---
"@infrabyx/testing": minor
---

`regcalcContractCases` adds ICAAP-M01's cases (owner answer #235): the post-stress CRARs, Tier 1 ratio, shortfall and reverse stress loss ICAAP reads from ST-M01, and with the new optional `capitalAfterStressTotals` the pre-stress CRAR and Tier 1 ratio, the total loss and the stress capital buffer; `REGCALC_ORACLES.icaap`; the stress methods take `RegcalcStressBase` and `RegcalcReverseStressInput` (R1-D-356).
