---
"@infrabyx/regcalc": minor
---

The ALM stock ratios, the gap limits and DNBS04A (PR-FBX-80, PR-FBX-81; R1-D-416). New `RATIO_M01_ALM`: RATIO-M01 with para 43's six stock ratios as L11 to L16 (`Information` until a Board sets a limit) and the items they need; `RATIO_M01` is unchanged. `almModel`'s `setup.gapLimits` checks each rate bucket's gap against para 52's prudential limits (size, positive or negative, over total assets, earning assets or equity); a blank limit is `NOT_SET`. New `stdlStatement`: the short-term dynamic liquidity statement (DNBS04A) by line and bucket, with A, B, C, D and E.
