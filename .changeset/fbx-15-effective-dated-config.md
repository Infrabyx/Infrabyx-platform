---
"@infrabyx/config": minor
---

PR-FBX-15 part (2), effective-dated settings (R1-D-500, R1-D-503). Migration `config/0007` adds `config.setting_version` (expand-only; existing callers unchanged). A key may declare `effective_mode` (`immediate` by default, `next_business_date`, `next_open_period`) and `min_notice_days` (0–366) in `settings-tree.yaml`. New `SettingsService` methods: `propose`, `submit`, `withdraw`, `versions`, `valueAt`, `activateDue` and `backfillVersions` (service principal), `rejectRequest` and `applyApprovedWithdrawal` for the approvals engine; `get` and `explain` take `{ asOf }`. A change never takes effect before it is approved and its notice has run (`IPB-UX-013`); a conflicting version is refused with `IPB-UX-014`. `set` is refused for a non-immediate key. Options: `businessCalendar`, `periodCalendar`, `utcOffsetMinutes` (default 330), `scheduleActivation` and `now`. Apply the migration; nothing else changes until a key declares a mode. See guide §7jd.
