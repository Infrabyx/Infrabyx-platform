---
"@infrabyx/ai": minor
"@infrabyx/contracts": minor
"@infrabyx/vidhi": minor
"@infrabyx/testing": minor
---

PR-OH-60: `classifyInput` finds more wordings that give the AI orders, in English, Hindi and Hinglish, also behind signs that nobody sees. A tool in the manifest of a skill takes an optional `args_class`: a waiting call that holds only ids, codes, numbers, dates and hashes is kept at that class, and any other call at the skill's `data_class_max`, sealed as before. `callClass` tells which. More test texts in `INJECTION_CORPUS` and `BENIGN_INPUT_CORPUS`. No migration. R1-D-832; guide §7rq.
