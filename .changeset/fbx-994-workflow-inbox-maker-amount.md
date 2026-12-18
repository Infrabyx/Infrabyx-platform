---
"@infrabyx/workflow": minor
---

The Work Inbox records who an item is from and its amount (FinbyxCl PR-FBX-994; R1-D-495), so a product can show
"From" and "Amount" columns. Migration `workflow/0012` (expand-only) adds `maker_id` (a principal id, never a name),
`amount_minor` and `amount_currency` (set together or not at all). `raise` takes `makerId` (default: the excluded
principal, so an approval item names its maker) and `amount` (`{ minor, currency }`, checked by
`assertInboxAmount`); an escalation keeps both. `list` returns `maker: { id, displayName }` and `amount`; the display
name comes from the product's `makerNames(ctx, ids)` lookup (`createWorkflow({ makerNames })`), called once per page
after the read's transaction, and is `null` without one. No name is stored in the inbox.
