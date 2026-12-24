---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

`PdfPort.extractText` places text as the page draws it: `cm`, `q`, `Q` and form matrices are followed, and a move backwards separates two texts. `order: "position"` gives the text sorted by its place. A ToUnicode table that contradicts the glyph names is not believed and the page is `needsOcr`. ASCII85 and ASCIIHex streams are read. The upload check of a PDF keeps one guess in memory at a time (PR-LD-26, R1-D-597; guide §7lq).
