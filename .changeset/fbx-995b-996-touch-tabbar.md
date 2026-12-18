---
"@infrabyx/ui": minor
---

PR-FBX-995 (b) and PR-FBX-996 (R1-D-499). `BusinessDatePicker`'s calendar button is at least 44 × 44 px in every style, density and theme (it was 44 × 40, and 36 px wide in the compact density); it covers the field's border, so a comfortable date field stays 44 px tall, level with the fields beside it. `TabBar` takes `height={64}` (default 56) for larger targets; the page's bottom padding and the toasts follow it. The current tab is marked in every style by a 3 px bar above it and its label in the accent colour (`--color-primary`, contrast-checked in every theme; `Highlight` in forced colours), and no label is underlined any more. Nothing to change unless you want the 64 px bar. See guide §7jc.
