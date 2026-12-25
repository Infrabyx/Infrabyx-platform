---
"@infrabyx/contracts": minor
---

Uploads: `UPLOAD_TYPES` takes TIFF, HEIC, text, CSV, `.eml`, MP3, M4A, WAV, MP4 and ZIP; route options `zip` and `mail`; `UploadRelease` has `places` and `inside`; limits `UPLOAD_ZIP_LIMITS`, `UPLOAD_MAIL_LIMITS`, `UPLOAD_TEXT_MAX_BYTES` (PR-EQ-055, R1-D-638). `UploadKind`, `UploadRefusalReason`, `UploadStep` and the format of `MediaProbe` have more values: a `switch` over all of them needs the new cases.
