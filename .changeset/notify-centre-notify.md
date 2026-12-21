---
"@infrabyx/notify": minor
---

Notifications for PR-FBX-15 (plan §6.4, owner question #312; R1-D-511). Three catalogue classes: `approval.decided` (maker-checker, urgent, to the maker, `outcome` `approved`, `rejected` or `returned`), `settings.change_scheduled` and `settings.change_effective` (transactional, digest-first). New on `NotifyService`: `unreadCount(ctx)`, `markRead(ctx, ids)` (1 to 100 ids) and `markAllRead(ctx)`, on the caller's own in-app list only, ledgered as `notify.inapp.read`. New: `ApprovalNotifier.decided(tx, record, outcome)`, `notifySettingsNotifier(notify, members)` for the config version observer, and `isActionItemClass`. In-app stays on for action items (maker-checker classes): a preference turning it off is refused with `IPB-NTF-001`. See guide §7ji.
