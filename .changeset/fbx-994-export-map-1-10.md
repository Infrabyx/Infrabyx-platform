---
"@infrabyx/export": minor
---

The reference archive map is now `REF-EXPORT-1.10` (R1-D-495): a Work Inbox item's `maker_id`, `amount_minor` and
`amount_currency` (`workflow/0012`, PR-FBX-994) join the `inbox_item` dataset, with their data classes (the amount
CONFIDENTIAL). `REF_EXPORT_MAP_1_9` stays emitted for the 90-day dual run; the golden archives are regenerated.

export_map: REF-EXPORT-1.10

Customer note: a full-tenant archive now says who each Work Inbox item came from (as a person's id, as for the
assignee) and the amount it carried, where it had one.
