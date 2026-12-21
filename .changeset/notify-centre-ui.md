---
"@infrabyx/ui": minor
---

`NotificationCentre` (a bell in the shell's top bar opening a panel of whole-row items, unread ones marked "New", "Mark all read" and an empty state) and `NotificationPreferences` (a fieldset per notification class with its channels; in-app locked on for action items; email shown off until a relay is live; quiet hours and digest time), server-rendered without script (R1-D-511). `Field` accepts `type="time"`; `CheckboxField` gains `disabledReason` and `postWhenDisabled`. Twenty `ui.notify.*` strings, with Hindi drafts. See guide §7ji. The root import's size baseline rises from 8045 to 9311 B gzipped, because Tooltip's view carries the base catalogue, which these strings grow.
