---
"@infrabyx/ui": minor
---

`BusinessDatePicker` stops the post of any form that would lose a date typed in part, not only `ValidatedForm`; new `checkFields(root)` in `@infrabyx/ui/form` checks one step of a form; what is in a disabled fieldset is left out (PR-EQ-035). The date picker's client baseline goes from 78693 to 79754 B for it. R1-D-584; guide §7le.
