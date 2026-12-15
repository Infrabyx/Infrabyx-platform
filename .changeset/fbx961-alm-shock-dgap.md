---
"@infrabyx/regcalc": minor
---

PR-FBX-961 (R1-D-461): `almModel`'s `setup.shockBp` is signed (−10,000 to 10,000, never 0; the default 200 is unchanged), and the report adds `rate.shockBp`, `rate.rise` and `rate.fall`. A new `durationGap` works DGAP = D_A − (L ÷ A) × D_L and ΔEVE ≈ −DGAP × A × Δr ÷ (1 + r) per shock (default ±100 and ±200 bp), exact and unrounded.
