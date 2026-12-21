---
"@infrabyx/config": minor
---

`SettingsService` takes an optional `versionObserver` (`scheduled`, `effective`) called in the deciding or activating transaction with a `SettingVersionNotice` (version id, key, section, tier, scope, effective date, maker, checker, owner function); no values. Pass `notifySettingsNotifier` from `@infrabyx/notify` to send `settings.change_scheduled` and `settings.change_effective` (R1-D-511). See guide §7ji.
