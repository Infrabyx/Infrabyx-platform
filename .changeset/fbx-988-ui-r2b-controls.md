---
"@infrabyx/ui": minor
---

R2b of the opt-in design style: form controls (PR-FBX-988; R1-D-487, owner question #301; guide §7ir).

- `Button`: `loading` (spinner, busy, posts nothing), `disabledReason` (focusable, posts nothing, the reason shown
  under it), `icon`; `ButtonLink`: `icon`. Markup without the new props is unchanged.
- `Field`: `validation` messages, `pattern`, `minLength`, `inputMode`, `readOnly` with a reason; `FieldError`,
  `fieldMessageAttributes`.
- New subpath `@infrabyx/ui/form`: `ValidatedForm` (a changed field checked on blur; on submit with errors nothing is
  posted and a summary of links takes focus; the server's summary is focused on load) and `AmountField` (₹, lakh and
  crore grouping on blur, the amount in words in English and Hindi).
- New subpath `@infrabyx/ui/date-picker`: `BusinessDatePicker` on React Aria Components (DD-MM-YYYY typed entry, ISO
  post, Monday weeks, the business date marked, holidays and weekly offs struck and refused).
- `Banner`, `RegulatoryReference`, `InfoPopover` (native popover with a regulatory reference).
- `@infrabyx/ui/i18n`: `parseAmountInr`, `AmountParseError`, `formatAmountInput`, `amountInWordsInr`.

**What FinbyxCl switches or changes:** wrap forms in `ValidatedForm` instead of a hand-written summary; use
`AmountField` for every rupee input and parse the post with `parseAmountInr`; use `BusinessDatePicker` with the
tenant's business date, weekly offs and holidays for business dates; replace `disabled` with `disabledReason` where a
reason exists; put page-level conditions in `Banner` and regulatory explanations in `InfoPopover`. Keep validating
on the server. Optionally strip React Aria's locales to en-IN and hi-IN in the bundler. No setting, migration or
environment variable.
