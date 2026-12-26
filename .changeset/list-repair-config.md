---
"@infrabyx/config": minor
---

`SettingsService.unusableCheckerList`: what is wrong with a stored list of checkers that nobody can meet. The key `mc.checker_roles.settings_setting_change` has an entry of its own, which the platform's removal action may clear; run `infrabyx-migrate --settings` (R1-D-660).
