---
"@infrabyx/export": minor
"@infrabyx/tenancy": minor
"@infrabyx/workflow": minor
---

A job of the platform for a whole tenant sees the rows of every branch (PR-FBX-117, R1-D-721). `exportWorkerContext`, `TenantSweep.tenantContext` and `timerContext` had no branch, so the database hid every row of a table that is scoped by branch: an archive ended without those rows, a sweep found nothing, and a timer's handler took its record for gone, all without an error. An export that a mapped table is hidden from by branch now fails with `IPB-EXP-003` and the reason `export_rows_hidden`. **Before you install it:** a sweep that found nothing until now will find its backlog; look at what it does first. An archive made before is not complete and must be made again.
