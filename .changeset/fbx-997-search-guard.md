---
"@infrabyx/ui": patch
---

PR-FBX-997 (R1-D-497): `TopSearch` and `CommandPalette` check the query in the browser before it is sent. A protected identifier (Aadhaar, VID, PAN, card number) is cleared from the field and never sent, and the field's alert says "Search by name or reference instead."; a query too short or too long is not sent and stays for correction. Without script the form posts as before and `globalSearch` still refuses first. New markup: each field has an alert element (`#<id>-error`, `#palette-refusal` always present) named by the input's `aria-describedby`, and the top-bar form has `id="<id>-form"`. Nothing to change in a product; remove any local pre-submit check you added. The browser bundle grows by about 1.8 kB gzipped (the identifier patterns). See guide §7ja.
