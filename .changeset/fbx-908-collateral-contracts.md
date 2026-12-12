---
"@infrabyx/contracts": minor
---

The §6.5 collateral domain (PR-FBX-908; R1-D-430, R1-D-432): data schemas for all eleven §6.5 events in `COLLATERAL_EVENTS` with §6.5's idempotency keys (`collateralIdempotencyKey`), the four signed ones (`CollateralPledgeCreated`, `MarginCallRaised`, `CollateralInvoked`, `CollateralReleased`) included; the eligibility-quote and cure-intent APIs (`EligibilityQuoteRequest`, `EligibilityQuoteResponse`, `CureIntentRequest`, `CureIntentResponse`, `COLLATERAL_ELIGIBILITY_QUOTE_PATH`, `MARGIN_CALL_CURE_INTENT_PATH`); `collateralOpenApi()`, an OpenAPI 3.1 fragment generated from those schemas; `isinValid` and `collateralPersonalDataProblems`.
