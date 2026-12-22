---
"@infrabyx/testing": minor
---

ESLint rule `ipb/no-native-date-input` (R1-D-530): refuses `<input type="date">`, `type="datetime-local"` and a
`Field` of those types (option `components` names others); use `BusinessDatePicker`. Opt-in: add
`"ipb/no-native-date-input": "error"` to your config. It is planned to be on by default from the next minor.
