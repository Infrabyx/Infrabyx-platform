---
"@infrabyx/config": patch
"@infrabyx/tenancy": patch
---

**Security:** a guard in the database on settings (Equator PR-EQ-030; R1-D-548; guide §7kg).

- Migration `config` 0010: once you load your rules, PostgreSQL refuses a value for a locked setting, and a value for a setting under maker-checker that names no approved request, whatever statement writes it. A scheduled or active version is held to the same rules. Until then nothing changes.
- `infrabyx-migrate --settings <module>` loads the rules from your `settingsRegistry` after the migrations. `syncSettingGuard` and `settingGuardStatus` in `@infrabyx/config/settings` do the same from code and compare the stored rules with your registry.
- `SettingsService.activateDue` activates the other due values when one fails, and then throws. It withdraws a scheduled value that no checker approved if its setting needs a checker by then. Before, it took effect. Until it is withdrawn, reads no longer count it.
