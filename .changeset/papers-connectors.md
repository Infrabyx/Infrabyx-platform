---
"@infrabyx/connectors": minor
---

The PDF adapter `pdf-bundle`: `bundle`, `merge` and `stamp` (PR-EQ-063). `renderHtmlBytes` of the Gotenberg adapter (PR-OH-45).

`watermark` of `pdf-mark` reads content packed with LZW or run lengths too, closes text and layers that a page left open, and is no longer lost where programs read a page's content in different ways. A page whose own drawings leave a layer open is refused (`malformed`).
