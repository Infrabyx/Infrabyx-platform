---
"@infrabyx/ui": minor
---

Forms and shell defects from EquatorCl and OperationsHub (PR-EQ-020, PR-EQ-022 (2), PR-EQ-026 (2), and PR-OH-15, 17, 18, 20, 21, 22 (3) of 23 Dec; R1-D-542; guide §7kb).

- `BusinessDatePicker`: a date typed in part is an error and `ValidatedForm` does not post it; an empty required date is found in the browser; the summary's link focuses the first part; the hint and error are on lines of their own; "Struck dates…" is left out when none can be struck; no inline `style` on its parts. New prop `validation`.
- `ValidatedForm`: the first press on the submit button is no longer lost when an error goes away; it checks required radio card groups before the post.
- `SelectField` and `OptionCardGroup` take `validation`, like `Field`.
- `.ibx-disclosure` shows a marker that turns; `EmptyState`'s title is body size or, with `headingLevel`, a heading; "Skip to navigation" goes to the menu button when the navigation is in a closed drawer and is left out when there is none; a checkbox's label stays beside its box on a phone.
- The `/form` client grows by 1.3 kB (gzipped) for the new checks.
