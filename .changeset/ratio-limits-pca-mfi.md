---
"@infrabyx/regcalc": minor
---

Strict limits, the PCA proximity band and the MFI monitors (PR-FBX-84, PR-FBX-89; R1-D-415). A ratio rule may say what the ratio must be against its limit (`comparison`); RATIO-M01 1.1.0 reads P01 and P02 as "more than 50 per cent" and V02 as "below 6 per cent", so a ratio exactly on those limits is RED. Each PCA indicator reports its distance to risk threshold 1 and, with `pca.proximityBps`, whether it is near it; `pca.nonPerformingInvestments` includes NPIs in the NNPA indicator. New `mfiProvisionFloor` (MFI 25(1), 26) and `mfiQualifyingAssets` (MFI 12).
