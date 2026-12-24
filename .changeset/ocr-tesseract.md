---
"@infrabyx/connectors": minor
"@infrabyx/config": minor
"@infrabyx/contracts": patch
"@infrabyx/testing": patch
---

`TesseractOcr` in `@infrabyx/connectors/ocr` reads the text in pictures and scans, in English and Hindi, inside the product, with limits of time and memory for each page (PR-OH-39 with PR-LD-09). A page that could not be read is `UNREADABLE`, never an empty one. It needs four optional packages, and is off until `ai.ocr.tesseract.enabled` is set. Guide §7mi.
