---
"@infrabyx/export": minor
---

Running headers and footers in the PDF export (ComplyCl PR-LDC-72; R1-D-391; guide §7gv). `toPdf` and `renderPdf` take `header` and `footer` (`left`, `center`, `right`, with `{page}` and `{pages}`); a `pageBreak` may change them for the pages it starts. Tagged output marks them as pagination artifacts; `blocksToHtml` writes them as CSS page-margin boxes of named pages for DOCGEN. Without them the output is unchanged.
