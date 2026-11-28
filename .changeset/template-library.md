---
"@infrabyx/cms": minor
---

Templates item (f), the template library (R1-D-334): `TemplateLibrary` (`publish`, `versions`, `current`, `download`, `submit`, `approvalPolicy`, `refreshApproval`, `submission`, `submissions`) with migration `0006_template_library.sql` (expand-only: `cms.library_template_version`, platform-published and readable by every tenant, immutable; `cms.library_submission`, tenant-scoped; RLS forced). Templates are published at their SHA-256 (read back from STORAGE); downloads are 300 s attachment URLs with the SHA-256; a filled copy is the upload pipeline's `UploadRelease`, kept under the tenant's prefix, linked to its version, flagged `stale` when that is no longer current, and approved by a checker who is not the maker where the template says so.
