# @infrabyx/regcalc

## 1.6.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

## 1.5.0

### Minor Changes

- 9d8a307: `capitalAfterStress` (ST-M01's capital after stress), `reverseStress` (the loss that breaks the minimum CRAR, and its restatements) and `lossToFloor` (the reverse stress by bisection to any floor); ST-M01's worked example as the oracle (PR-FBX-63; R1-D-352).

## 1.4.0

### Minor Changes

- 04fd7c7: `exposureMonitor` (EXP-M01: single party and group limits, sectors, states, sensitive sectors, the twenty largest, concentration) and `almModel` (ALM-M01: structural liquidity, rate sensitivity, the Liquidity Coverage Ratio, funding ratios); both worked examples as oracles on every formula cell (PR-FBX-71; R1-D-351).

## 1.3.1

### Patch Changes

- 42557f7: RATIO-M01's breach list: a blank limit or trigger is `null` with status `NOT_SET` and gives no RAG band, never 0 (`RatioBreach`, with the rule's `id`); the workbook's 0 is a model difference (owner #234 (2); R1-D-349).

## 1.3.0

### Minor Changes

- cd63dac: RATIO-M01 and SEC-M01 (PR-FBX-62; R1-D-346): `ratios(input, RATIO_M01)` evaluates the owner's 63 ratio rules as data (applies, RED / AMBER / GREEN, headroom, trend, breaches, the PCA position under the Miscellaneous Supervisory Directions, 2026, paras 16 and 17, and the checks); `securitisationPool` gives each loan's eligibility, holding period and retention rate and the pool's minimum retention requirement and form test (`DEFAULT_SECURITISATION_PACK`); `parseExpr` / `evalExpr`, the safe rule language. Both worked examples are oracles, every formula cell.

## 1.2.0

### Minor Changes

- c5e66d6: A working-day calendar for the cure of a loan against shares (PR-FBX-61; CF para 106(1); R1-D-345): `shareLtv(loans, positionOn, pack, { calendar })`, `networkDays(from, to, calendar?)`, `addWorkingDays`, `holidayCalendar(holidays)` and the `BusinessCalendar` shape (the same as `@infrabyx/workflow`'s). Each result now carries `cureDueOn`, the cure's last working day. Without a calendar the count is Monday to Friday, as before.

## 1.1.1

### Patch Changes

- c915088: The `app-m01-nbfc` pack 1.0.1 (PR-FBX-64; R1-D-343): DNBS13 applies to every NBFC, with a NIL return when there is none (Supervisory Returns Directions para 21 item 10); the FMR and the Fraud Update Application apply to the Upper and Middle Layers and to the Base Layer from ₹500 crore (items 17 and 18). Every other line gives the same result as 1.0.0.

## 1.1.0

### Minor Changes

- 5cc5b05: PR-FBX-60 (R1-D-340): `aprNominalOnDates`, the APR on actual dates annualised as the RBC Annex illustration annualises (each period's share of a year by the product's day count), and `kfsAprOnDates`, the higher of the charged and unrounded figures on it. PR-UDF-091 (R1-D-341): every APR solve is about ten times faster on long loans and returns the same Decimal as 1.0.0 to the last digit.

## 1.0.0

- First release (LawDocsComply LDC-66, Finbyx PR-FBX-58; ADR-0015; plan `docs/phases/R1-regcalc-plan.md`; owner approval R1-D-301; R1-D-305 to R1-D-308, R1-D-311, R1-D-312): pure decimal calculations for the regulated lending figures. `schedule` and `apr` (KFS-M01, the RBC Annex illustration), `kfs`, `dlg`, `ltv` and `microfinance` (LEND-M01), `ews` (EWS-M01) and `applicability` (APP-M01 to APP-M07, with the default packs). Every output cell of the owner's worked examples is reproduced. Runtime dependencies: `decimal.js` 10.6.0 and `zod` only; no `@infrabyx/*` package at runtime.
