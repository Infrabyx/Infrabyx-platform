---
"@infrabyx/config": minor
---

Per-user UI preferences (PR-FBX-15 plan §6.3, owner question #311; R1-D-512). Migration `config/0008` adds `config.ui_preference` (a person's small JSON values per surface and key, at most 4 KiB, forced RLS to its owner). New in `@infrabyx/config/views`: `UiPreferences` with `get(ctx, surface)`, `set(ctx, surface, key, value)` and `clear(ctx, surface, key?)`, people only, ledgered as `ux.preference.set`; a value holding a protected identifier is refused with `IPB-UX-003`; at most 50 keys per surface. `SettingsService.eraseUser` deletes the person's preferences too and reports `preferences`. See guide §7jj.
