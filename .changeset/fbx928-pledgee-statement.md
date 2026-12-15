---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/connectors": minor
"@infrabyx/testing": minor
---

The pledgee's daily statement (PR-FBX-928; R1-D-452, R1-D-460): optional `PledgeDepPort.pledgeeStatement({ pledgeeAccount, asOf })` and `LienRtaPort.lieneeStatement({ lieneeRef, asOf })` list every pledge (`CONFIRMED`, `CLOSURE_REQUESTED`, `INVOCATION_REQUESTED`) or lien (`MARKED`, `REVOCATION_REQUESTED`, `INVOCATION_REQUESTED`) in force in that name at the end of `asOf` in India, one entry per pledge and ISIN or lien and scheme, with the provider's own `statementRef`; ids and units only. A date after today in India, or more than 10,000 entries (`STATEMENT_MAX_ENTRIES`), is refused `unsupported`, never cut short. `PledgeeStatementSchema`, `LieneeStatementSchema` and `indiaDate` are exported. The fakes implement both; `cdsl-las`, `nsdl-epledge`, `mf-central`, `cams` and `kfintech` speak stub-shaped statement paths (off and unproven); the stubs and contract cases in `@infrabyx/testing` cover both.
