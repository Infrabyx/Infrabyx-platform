---
"@infrabyx/connectors": minor
---

`releaseUpload` checks and keeps TIFF, HEIC, text, CSV, e-mails, recordings and ZIPs, with every file inside scanned and checked like one of its own (`scanInside`; PR-EQ-055, R1-D-638). Changed on today's evidence routes (`keepOriginalAsEvidence`): a picture that names a place is stored only after the person has seen it (`place_not_shown`, `placeShown`), and one that hides a ZIP or a PDF is refused. A re-encoded copy reports `place_removed`. A photo that holds the letters `<svg` by chance is no longer refused.
