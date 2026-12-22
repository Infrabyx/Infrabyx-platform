---
"@infrabyx/config": minor
---

`SettingDef.checkerLevels` (FinbyxCl PR-FBX-987, R1-D-533): in place of `checkerRole`, a key under maker-checker can name 1 to 5 approval levels, decided in order, each with 1 to 16 roles (any one decides) and 1 to 3 distinct checkers. They are passed as the approval request's `levels`, so they only narrow the action's checkers. `definitionErrors` checks them, the registry YAML takes `checker_levels`, and `attention()` lists them. Opt-in per key: a key without them behaves as before.
