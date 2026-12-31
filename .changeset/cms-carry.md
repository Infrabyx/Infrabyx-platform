---
"@infrabyx/cms": minor
---

PR-EQ-1012: `ContentCarry` writes the published items, their claims with sources and the policies in effect into one file with hashes, and reads such a file in as drafts, which people of the other environment approve as always. `openCarryFile` checks a file. `CmsStudio.saveDraft` takes `source: "import"`. No migration. R1-D-824; guide §7rk.
