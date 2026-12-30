# @infrabyx/regcalc

## 1.11.2

### Patch Changes

- 5f40da2: Points that waited for counsel or a chartered accountant are decided by the owner and marked `[OWNER-DECIDED 30 Dec 2026, on research]`. Comments, notes and source texts only; no behaviour changes and nothing is switched on. R1-D-792.

## 1.11.1

### Patch Changes

- 62cef3b: The working days moved out of the share-loan part into a file of their own; the import stays the same (C5, R1-D-724).

## 1.11.0

### Minor Changes

- d48611e: PR-FBX-961 (R1-D-461): `almModel`'s `setup.shockBp` is signed (−10,000 to 10,000, never 0; the default 200 is unchanged), and the report adds `rate.shockBp`, `rate.rise` and `rate.fall`. A new `durationGap` works DGAP = D_A − (L ÷ A) × D_L and ΔEVE ≈ −DGAP × A × Δr ÷ (1 + r) per shock (default ±100 and ±200 bp), exact and unrounded.

## 1.10.0

### Minor Changes

- 2a4205b: Batch 4a (PR-FBX-65; R1-D-439): derived register columns. `regcalc`: cell expressions (`parseCellExpr`,
  `evalCellExpr`, `cellExprRefs`, `CellDate`, `CellError`, `CELL_FUNCTIONS`), the filed templates' own subset of Excel
  with blanks, dates and Excel's errors. `contracts`: `RegisterColumn.derived` and the `derived_given`, `derived_error` and
  `derived_invalid` row problems. `registers`: `deriveRow`, `checkDerived`, `registerDeriver`, `dateIn`, and
  `RegisterStoreOptions.derive` (calendar, constants, time zone); `create` and `correct` compute every derived column and
  refuse a given one. `export`: `registerExport`'s `derive` option, so an export recomputes each row.

## 1.9.0

### Minor Changes

- b1ed598: CAP's capital module (PR-FBX-87; R1-D-420). SEC-ERBA (CAP 29 to 51) on FinbyxCl's interface, so its kernel can be swapped: `secErba`, `tranchePoints`, `trancheMaturity`, `boundedMaturity`, `erbaTotal`, `securitisationCapital`, `ERBA_TABLES`, `ERBA_LONG_GRADES`, `ERBA_SHORT_GRADES`, with exact `Dec` figures (the product rounds for display) and para 47's senior floor applied to STC as well `[VERIFY: CA]`. New `capitalRiskWeights` for CAP 18's risk-weighted assets over a book: the 18(1) rows with 18(2)(i) to (iii), the 2(e) rows' transitional proviso, credit-guarantee cover under 18(2)(iv) with the product's claim figures and (c)'s cap, the 18(4) CCFs with 18(5)'s cash margin, and the current exposure method of 18(7) to (9), gross, netted and exempt. The masters are `CAP_RW_PACK` (in force from 1 Apr 2026); `tightenCapitalPack` lets a tenant raise a weight, CCF, add-on or floor, never lower one. CDS, partial credit enhancement, repo in corporate debt and CCP collateral are refused by name.

### Patch Changes

- 5c4c377: ALM para 52 quoted at `almModel`'s `setup.gapLimits` (owner, 10 Dec 2026; R1-D-422): the interest-rate gap limits keep the base the product supplies (total assets, earning assets or equity, which the statements do not carry). Documentation only; no behaviour changes.

## 1.8.0

### Minor Changes

- 1fd47d3: Owner answers #259, #261 and #262 (R1-D-417). `almModel` now reports `mismatchLimits`: ALM paras 39 and 40's limits on the net cumulative negative mismatch over the statement's own cumulative cash outflows, the first three buckets at para 39's 10, 10 and 20 per cent with nothing from the product, the others against the Board's limits in the new `setup.boardMismatchLimits` (blank is `NOT_SET` up to one year, never a default). `exposureMonitorDirections` takes `setup.upperLayerIfcInfrastructureRoom`, off by default: on, an Upper Layer IFC gets the infrastructure room of CON paras 34 and 35's second provisos (5 points single within 30 per cent; 10 points group); the report says whether it applied. The NNPA-with-NPIs and MFI guaranteed-portion defaults are unchanged, with their sources cited.

## 1.7.0

### Minor Changes

- 1a2a2c1: The ALM stock ratios, the gap limits and DNBS04A (PR-FBX-80, PR-FBX-81; R1-D-416). New `RATIO_M01_ALM`: RATIO-M01 with para 43's six stock ratios as L11 to L16 (`Information` until a Board sets a limit) and the items they need; `RATIO_M01` is unchanged. `almModel`'s `setup.gapLimits` checks each rate bucket's gap against para 52's prudential limits (size, positive or negative, over total assets, earning assets or equity); a blank limit is `NOT_SET`. New `stdlStatement`: the short-term dynamic liquidity statement (DNBS04A) by line and bucket, with A, B, C, D and E.
- b7c2ea6: `exposureMonitorDirections`: EXP-M01 as the Concentration Directions read. A Board setting left blank is `NOT_SET` and listed, never a default; a Base Layer Board's own limits; the infrastructure room only on the infrastructure part (`infrastructureAmount`) and none for an IFC; the Upper Layer's paras 33 to 35 and 39; a whole book in one call. `exposureMonitor` is unchanged. `regcalcContractCases` runs `EXPOSURE_DIRECTIONS_CASES` when the calculator has `exposureMonitorDirections` (PR-FBX-85; R1-D-411).
- 9796037: Strict limits, the PCA proximity band and the MFI monitors (PR-FBX-84, PR-FBX-89; R1-D-415). A ratio rule may say what the ratio must be against its limit (`comparison`); RATIO-M01 1.1.0 reads P01 and P02 as "more than 50 per cent" and V02 as "below 6 per cent", so a ratio exactly on those limits is RED. Each PCA indicator reports its distance to risk threshold 1 and, with `pca.proximityBps`, whether it is near it; `pca.nonPerformingInvestments` includes NPIs in the NNPA indicator. New `mfiProvisionFloor` (MFI 25(1), 26) and `mfiQualifyingAssets` (MFI 12).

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
