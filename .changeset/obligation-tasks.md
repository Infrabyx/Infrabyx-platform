---
"@infrabyx/workflow": minor
"@infrabyx/hlp": patch
---

Templates item (e), obligation tasks (R1-D-333; LDC-71). `workflow`: `ObligationLibrary` (`import`, `schedule`, `recordEvent`, `complete`, `obligations`, `tasks`, `rows`) with migration `0008_obligation.sql` (expand-only: `workflow.obligation`, `workflow.obligation_task`, RLS forced), and the vocabulary `Recurrence` with `nextDue` and `eventDue`: once, daily to annual on the financial year, event ± a span, and LDC-71's interval of a count and a unit (hours, days, weeks, months, years; business days with a `BusinessCalendar`). A filed frequency or responsible value missing from the product's reviewed tables is refused, named, never guessed. `hlp`: `hlp.obligation.list`, `hlp.obligation.task_due`.
