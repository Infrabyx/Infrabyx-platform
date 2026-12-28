---
"@infrabyx/contracts": minor
---

`IPB-PORT-001` answers 503 and `IPB-UX-007` answers 404, both 500 until now (PR-UDF-168). Strict shapes for the three external access events (PR-UDF-164) and for `ReleasePublished`, `ChangeApproved`, `ControlEvidenceCollected` and `ConnectorCertified` (PR-OH-46). The key of a grant holds its `grant_version`, and the key of a certification its result and last day (#377). `GrcPort`: the optional `publishKriBreach`, `recordLossEvent` and `publishRiskSnapshot` (PR-UDF-163; R1-D-688).
