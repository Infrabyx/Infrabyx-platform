---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
---

`PdfPort.extractText` places text as the page draws it: `cm`, `q`, `Q` and form matrices are followed, and a move backwards separates two texts. `order: "position"` gives the text sorted by its place. A ToUnicode table that contradicts the glyph names is not believed and the page is `needsOcr`. ASCII85 and ASCIIHex streams are read. The upload check of a PDF runs in a worker of its own with a memory limit (640 MiB), a time limit (10 s) and two files at once (`pdfCheck`, `checkPdfIsolated`). (PR-LD-26, R1-D-597; guide §7lq).
