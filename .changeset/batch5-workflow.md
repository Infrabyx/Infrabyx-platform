---
"@infrabyx/workflow": minor
---

`draftChecklistFromDocx` drafts a checklist definition from a filed `.docx` with its SHA-256 (`ChecklistDefinition.source`) (PR-FBX-68, PR-UDF-096). `DocumentIssuer` records which filed template and which approval of its text a document came from (`template` on the policy, `templateApproval` reader, `template_unapproved`), checked at every issue and written once; migration `workflow/0010` (PR-UDF-095; R1-D-449). Now depends on `@infrabyx/export`.
