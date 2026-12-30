---
"@infrabyx/config": minor
"@infrabyx/connectors": minor
"@infrabyx/contracts": minor
"@infrabyx/crypto": minor
"@infrabyx/fakes": minor
"@infrabyx/testing": minor
---

**`contracts`:** the port `VOICE_AGENT` for a call that an AI holds (PR-EQ-1008; ADR-0025), with `FakeVoiceAgent` and `voiceAgentContractCases` and no provider; `latestFxRates` and `fxUnitRate` for the FX port (PR-EQ-1006); `borrowerStep` on `PledgeRecord` and `LienRecord` while the borrower's code is awaited (PR-UDF-1005 (2)). **`connectors`:** `@infrabyx/connectors/dispatch` with `ByHandDispatch`: a person prints and posts a letter and writes down its number, the news and the scans (PR-EQ-1010). **`config`:** `int.dispatch.by_hand.enabled`, off. **`crypto`:** `DocumentAddresses` gives a short-lived address for a text or PDF that is no stored object, for one client (PR-FBX-2002). R1-D-794; guide §7qr.
