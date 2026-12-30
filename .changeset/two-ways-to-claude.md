---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/ai": minor
"@infrabyx/config": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
"@infrabyx/vidhi": patch
---

Two ways to Claude (PR-OH-52): `anthropic_direct` (US or GLOBAL, public and internal data only; off), and `bedrock_claude_in` for profiles that begin with `in.`, which starts only when the account keeps no data in both Indian regions. A monthly limit for each caller, prices with their day, the cost of cached tokens and batches, `effort`, and a refusal or a cut-off answer as results of their own. **Changed for Bedrock:** only a model id with its maker or an `in.` profile is accepted, no ARN, and the role needs two more read permissions. Migration `ai/0008`; three settings. A notebook no longer keeps an output that was refused or cut off. R1-D-787; guide §7ql.
