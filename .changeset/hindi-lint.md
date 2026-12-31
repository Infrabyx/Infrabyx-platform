---
"@infrabyx/cms": minor
---

PR-EQ-1013: `findPhrases` reads every script: Unicode word borders, the danda, quotation marks and brackets, and Hindi negations. `HINDI_WORDS` is a Hindi list that a product turns on with `wordList(HINDI_WORDS)`. An English phrase that begins or ends with a sign, such as `#1`, is now found in quotation marks too. R1-D-821; guide §7rh.
