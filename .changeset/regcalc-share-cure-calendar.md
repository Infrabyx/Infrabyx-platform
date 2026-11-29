---
"@infrabyx/regcalc": minor
---

A working-day calendar for the cure of a loan against shares (PR-FBX-61; CF para 106(1); R1-D-345): `shareLtv(loans, positionOn, pack, { calendar })`, `networkDays(from, to, calendar?)`, `addWorkingDays`, `holidayCalendar(holidays)` and the `BusinessCalendar` shape (the same as `@infrabyx/workflow`'s). Each result now carries `cureDueOn`, the cure's last working day. Without a calendar the count is Monday to Friday, as before.
