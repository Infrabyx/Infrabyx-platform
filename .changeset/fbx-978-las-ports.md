---
"@infrabyx/contracts": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
"@infrabyx/connectors": minor
"@infrabyx/config": minor
---

PR-FBX-978 (R1-D-474): what LAS needs of the collateral ports. A pledge's or lien's record carries its last action
(`lastAction`: closure, revocation or invocation, with the request id) so a release lodged before a restart reads
back; each line of the pledgee's and lienee's statements carries its `agreementNo`, and `pledgedLinesOfAgreement`
reads one loan's lines; `exactPriceSnapshot` answers one date's price file and never an older one; one provider
reference per pledge across the rails (`collateralProviderRef`, `parseCollateralProviderRef`); `MarginCallRaised`
takes `due_immediately` for a call due at once (CF 106(1)); and two TENANT settings,
`int.pledge_dep.pledgee_account` and `int.lien_rta.lienee_ref`. All additive; no migration; the adapters stay
stub-shaped and off.
