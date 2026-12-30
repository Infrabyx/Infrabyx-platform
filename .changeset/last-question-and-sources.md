---
"@infrabyx/ai": minor
"@infrabyx/contracts": minor
"@infrabyx/notify": minor
"@infrabyx/vidhi": minor
---

**`notify` (PR-EQ-1011):** `mayDeliver` asks the product just before a delivery leaves; `NotificationRequest.channel` sends on one named channel; `TenantTemplateStore` takes a legal review by language (`review`), and `TemplateRegistrations` keeps the SMS and WhatsApp texts with their state. Migration `notify/0015` also repairs the WhatsApp choices of an organisation, which the database refused with an error since `notify/0004`.

**`vidhi` (PR-OH-51):** `Notebooks.setSourceState` puts a source aside or takes it out, and what used it is old; `setPeople`, `writers` and `access` say who reads and who adds; `orders: "refuse"` refuses a paper with orders to the AI (`hasOrders` in `ai`). The people given for a single source (`addSource`, `acl`) now count; before, the list was stored and never used. Migration `vidhi/0007`. R1-D-793; guide §7qs.
