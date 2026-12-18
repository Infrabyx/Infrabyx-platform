---
"@infrabyx/ui": minor
---

Draft translations are marked (owner, 18 Dec 2026; R1-D-490 (b), R1-D-493). The 79 Hindi strings drafted in R2b, R2c
and R3 (1.9.0 to 1.11.0) are listed in `DRAFT_TRANSLATIONS` with `isDraftTranslation(locale, key)` in
`@infrabyx/ui/i18n` until the owner's translation review (`docs/translation-review.md`) clears them; they still ship,
so a Hindi screen is never half English. The list is not in the browser bundle. The guide (§7iw) shows how to keep
only React Aria's `en-US` strings in the date picker's bundle (78.7 kB to 63.3 kB gzipped). Nothing to change.
