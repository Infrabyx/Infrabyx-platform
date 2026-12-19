---
"@infrabyx/ui": patch
---

R1-D-508 (FinbyxCl's returns dashboard): charts with `measure={{ kind: "count" }}` show whole numbers without decimals in their direct labels, the stacked column's total and the table view ("3", not "3.00"). Amounts keep two places in ₹ lakh or ₹ crore and the exact rupees and paise; per cent is unchanged. `Sparkline`'s default figures drop the decimals when every value is a whole number. See guide §7jg.
