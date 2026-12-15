---
"@infrabyx/contracts": minor
---

Batch 5, contracts. PR-FBX-70: `EvidenceSubmittedData` takes an optional `register` block (`code`, `sheet`, `period`, `row_count`, `definition_version`, `export_sha256`), approved by the owner as PR-064 (Ecosystem Spec §3.4); `export_sha256` must be one of the artefacts' hashes, and the payload stays open, so a consumer on the earlier schema keeps reading the event. PR-UDF-093: `RE_CUSTOMER_DOCUMENT_TYPES`, thirteen shared spellings for the regulated entity's other customer documents (deficiency and decline letters, change-of-terms notice, rate reset intimation, quarterly statement, SMA/NPA information, microfinance loan card, periodic KYC updation, beneficial ownership declaration, FPC acknowledgement, schedule of rates and charges, citizens' charter, customer feedback survey); `DocumentShared.type` stays an open code.
