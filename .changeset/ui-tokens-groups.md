---
"@infrabyx/ui": minor
---

Tokens, a prefix on `Field`, and choice groups in `ValidatedForm` (FinbyxCl PR-FBX-983 and PR-FBX-1001, R1-D-536). Additive.

- New colour tokens in the four themes, each pair checked for contrast: `--color-panel`, `--color-on-panel`, `--color-on-panel-muted`, `--color-primary-fill`, `--color-on-primary-fill` and `--color-border-control`. `--color-primary-tint` already ships.
- `Field` takes `prefix` ("+91"): shown before the input, read with the label, never posted.
- `ValidatedForm` treats a radio or checkbox group as one field: a server error named by the group's name, its fieldset's id or a wrapper's id clears from the cards and the summary as soon as a choice changes. `OptionCardGroup` takes `id`.
- `BusinessDatePicker` keeps "DD-MM-YYYY, IST" on one line at narrow widths.
