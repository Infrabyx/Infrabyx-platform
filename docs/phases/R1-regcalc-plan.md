# R1 — Regulated calculations for the lending products (LDC-66 + PR-FBX-58)

**Status: approved by the owner, 27 Nov 2026 15:45 IST (#211, R1-D-301), with the answers in §4a. Built next, in the order of §5.**

One combined request: LawDocsComply LDC-66 and Finbyx PR-FBX-58. Finbyx (LMS) and Udofin (DLA) compute these figures for borrowers; LawDocsComply (CT) tests them. One implementation and one set of oracles mean the three agree by construction.

## 1. The package

| Item         | Proposal                                                                                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name         | `@infrabyx/regcalc` (packages/regcalc). The IPB-14 §14.2 list has no calculation package, so an ADR (ADR-0015) and a platform request add it, as for `@infrabyx/fakes` (ADR-0011, PR-045)                                                                                                          |
| What it is   | Pure functions: no I/O, no clock (dates are inputs), no randomness, no settings read, no logging. Same inputs, same outputs, on every runtime                                                                                                                                                      |
| Dependencies | `decimal.js` 10.6.0 (MIT, July 2025, past the 7-day rule) and `zod` (already in every package). Nothing else; no `@infrabyx/*` at runtime                                                                                                                                                          |
| Numbers      | Every amount, rate and ratio is a `Decimal` (or a decimal string at the boundary), never a JavaScript `number`. Inputs accept strings or `Decimal`; a `number` is refused, so a float never enters                                                                                                 |
| Errors       | Coded refusals (`RegcalcError` with a `reason` label: `no_solution`, `input_out_of_range`, `rule_pack_invalid` …), never `NaN` or `Infinity`. Whether these become catalogue codes (`IPB-CALC-*`, a new area) is owner question 4                                                                  |
| Basis        | Every result carries `basis: { citation, model, cell? }`: the paragraph of the Directions and the owner's model it reproduces, so a product can show why                                                                                                                                           |
| Parameters   | Limits and thresholds (DLG 5 %, the gold slabs, LTV ceilings, EWS weights) are **data with effective dates**, passed in, with a default pack built from the owner's models and their citations. A change of rule is a new pack version, not a code change (the dated-parameters pattern, R1-D-175) |
| Version      | A new package first publishes at 1.0.0, as `@infrabyx/fakes` did (R1-D-181). Publishing 1.0.0 is on the stop list, so the owner's approval of this plan is asked to cover it (owner question 1)                                                                                                    |

## 2. Modules, oracles and contract cases

The oracles are the owner's worked examples in `docs/regulatory-models/` (fictitious NBFC). The owner recalculated them in Excel, so every formula cell holds its stored result. A test reads each workbook with `@infrabyx/export`'s bounded XLSX reader (a dev dependency) and asserts that the code reproduces **every output cell**: money to the paisa, rates to 1e-10, flags exactly.

| Module          | Computes                                                                                                                                                                                                                                                                                                                                                                         | Oracle (owner's model)                                                                                                                                              | Contract cases                                                                                                                                                                                                                                                                                 | Size |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `apr`           | The all-inclusive APR (RBC para 29(3)): the IRR that equates the **net amount received** (loan less upfront charges) with the borrower's outflows (instalments and charges, by when they fall due). Two methods, each named on the result: **equal periods** (the periodic rate × periods a year, as the Annex illustration) and **actual dates** (Act/365 on each flow's date). | KFS-M01 worked example (the `RATE(n, -(instalment + recurring), net)` row in its APR sheet); the RBC Annex illustration as a transcribed fixture (owner question 7) | The RBC Annex APR illustration reproduced exactly; the KFS-M01 worked example (every output cell); zero-rate loan; all-positive flows refused `no_solution`; a charge after the last instalment; a 1-instalment loan; actual-dates APR equal to equal-periods APR when dates are evenly spaced | M    |
| `schedule`      | The equated instalment (`PMT`, principal and interest, reducing balance; rate 0 → loan ÷ instalments) and the reducing-balance schedule (opening, interest, principal, closing per instalment), with the rounding the loan system applies and the last instalment absorbing the difference                                                                                       | KFS-M01 worked example (instalment and schedule sheets)                                                                                                             | Every schedule row of the worked example; the closing balance is exactly 0; rounding to the rupee and to the paisa; the sum of principal equals the loan                                                                                                                                       | S    |
| `dlg`           | The default loss guarantee cap: cover as a share of the amount disbursed out of the portfolio, against the cap (5 %, Credit Facilities Directions para 24); headroom; invocation due by days overdue                                                                                                                                                                             | LEND-M01 worked example (Guarantee Input, Guarantee Monitor)                                                                                                        | Every Guarantee Monitor cell; cover exactly at the cap passes, one paisa over fails; invocation on the day it falls due                                                                                                                                                                        | S    |
| `ltv`           | Loan-to-value for loans against gold and silver (consumption slabs per borrower in total: up to ₹2.5 lakh, to ₹5 lakh at 80 %, above at 75 %; the internal limit for income-generating loans) and against shares (para 43 and the share-loan paragraphs), per loan and per borrower                                                                                              | LEND-M01 worked example (Gold Input, Shares Input and their monitors)                                                                                               | Every monitor cell; a borrower's total crossing a slab boundary; the boundary values themselves; silver priced separately from gold                                                                                                                                                            | S    |
| `ews`           | The early-warning indicator library: indicators (family, weight, threshold, all data), account flags → weighted score → alert band, with the indicators that fired. The Directions (para 19) prescribe no list, weight or score, so the default pack is the owner's model, marked as management choice                                                                           | EWS-M01 worked example                                                                                                                                              | Every account score and alert of the worked example; a weight of 0; an unknown indicator refused; thresholds as data (a new pack changes the result without code)                                                                                                                              | S    |
| `applicability` | Profile + rule pack → for each item (policy, committee, role, return): `applies`, `does_not_apply` or `good_practice`, with the citation and the rule that decided. Profiles cover the NBFC layers and categories (APP-M01) and the sector profile questions (APP-M02 to APP-M07)                                                                                                | APP-M01 to APP-M07 worked examples; `maps/app*_rules.json`, `data/applicability_register.json`, `data/sector_engines.json`                                          | Every decision of each worked example; an unanswered question gives `needs_answer`, never a guess; a pack that fails its schema refused `rule_pack_invalid`; the same profile and pack always give the same answer                                                                             | M    |
| Oracle harness  | Reads each worked example's input cells (by the `maps/*_map.json` keys) and output cells, runs the module, compares                                                                                                                                                                                                                                                              | all of the above                                                                                                                                                    | A changed stored result in a workbook fails the hash check (R1-D-297) before it can change an oracle                                                                                                                                                                                           | M    |

Product-side checks exported for LawDocsComply: `testing` gains `regcalcContractCases` (each oracle as a named case), so the compliance tool can run the same cases against a lender's own figures.

## 3. What stays product-local

- Loan products, fee schedules and the decision of which charges count as upfront or recurring (the product passes cash flows; the package does not know a product's fee names).
- The KFS document itself (DOCGEN, plan (c) of the templates plan), its languages and delivery.
- ECL, IRAC, ALM, ICAAP, stress testing and the business plan (Finbyx's core or LawDocsComply's): not in this request. They can join the package later the same way.
- Where results are stored, ledgered and shown.

## 4. Owner decisions needed

1. **Publish `@infrabyx/regcalc` at 1.0.0** (new package, as `fakes`), with ADR-0015 and a platform request to add it to IPB-14 §14.2?
2. **The APR the KFS shows:** equal periods (as the Annex illustration) by default, with actual dates available and named? Rounding: the APR to two decimals of a percent, half-up?
3. **Rounding of instalments:** the product passes its rule (rupee or paisa, half-up or half-even, last instalment absorbs), with half-up to the rupee as the default?
4. **Error codes:** a new catalogue area `IPB-CALC-*` (a platform request for IPB-01 §01.6.3), or labels on a generic 422?
5. **Default parameter packs:** ship the packs built from the owner's models (with citations and effective dates) in the package, or have each product load them from `docs/regulatory-models` data? Shipping them makes a rule change a package release.
6. **Applicability rule content:** the evaluator and schema in the package, the owner's rule tables (`app*_rules.json`) as the default pack, versioned?
7. **The RBC Annex APR illustration:** the filed KFS-M01 files (worked example, master and `build_pricing.py`) hold no sheet for it, although the models' README lists an "RBI illustration test". This repository does not hold the Directions' text. May the fixture be the Annex's inputs and stated APR, typed into a test with the paragraph cited (figures only, no Annex text), from figures the owner or LawDocsComply supplies?

## 4a. The owner's answers (27 Nov 2026 15:45 IST; R1-D-301)

1. **Publish** `@infrabyx/regcalc` at **1.0.0**, with ADR-0015 and the platform request for IPB-14 §14.2, once this plan's exit is met.
2. **The KFS APR** is by equal periods (the periodic IRR × periods a year, as the Annex), to two decimals of a percent, half-up.
   - It is computed on the cash flows the borrower actually pays: the rounded instalments and every charge, net of upfront charges.
   - A second test reproduces RBI's own figure on the unrounded instalment, to prove the method. RBI states 17.07 %, the IRR × 12 of the unrounded ₹969.73 monthly instalment; on the ₹970 actually charged it is 17.10 %. The lower figure is never shown.
   - Actual dates are available and named on the result. The result carries the method and the basis. **[VERIFY: counsel]** on this choice.
3. **Rounding:** the product passes its rule; the default is half-up to the rupee, the last instalment absorbing the difference.
4. **Errors:** no new code area. The existing validation problem (422) with `reason` labels; an `IPB-CALC-*` area only if a product later needs codes.
5. **Packs:** the defaults ship in the package, built from the owner's models, with citations and effective dates, versioned; a rule change is a package release. A product may load a stricter tenant pack (a Board-approved internal limit) through maker-checker. A pack looser than the regulatory floor is refused by the package.
6. **Applicability:** the evaluator and schema in the package; the owner's `app*_rules.json` tables are the default pack, versioned. An unanswered question gives `needs_answer`, never a guess.
7. **The RBC Annex illustration** is a typed fixture of figures only, citing RBI/DOR/2025-26/362 (NBFC Responsible Business Conduct Directions, 28 Nov 2025), para 29(3)(i) and (ii). No Annex text. The figures:
   - sanctioned amount ₹20,000; 24 monthly EPIs of ₹970 (₹969.73 before rounding); first repayment 30 days after sanction; fixed rate 15 %;
   - total interest ₹3,274; fees ₹400 (₹240 to the NBFC, ₹160 to third parties through it); net disbursed ₹19,600;
   - total to be paid ₹23,274 (₹23,280 at the rounded ₹970);
   - APR 17.07 % (IRR on the net disbursed amount, reducing balance);
   - the 24-row schedule of para 29(3)(ii): instalment 1 opens at 20,000 with principal 720 and interest 250; instalment 24 opens at 958 with principal 958 and interest 12; every instalment 970. The remaining rows are typed into the fixture from the products' filed copy of the Directions (pages 11 to 13), figures only; the document is not copied.

## 5. Order, releases and exit

1. ADR-0015 and the platform request; the package skeleton with the oracle harness (no module yet).
2. `schedule` and `apr` with the KFS-M01 and Annex oracles (one PR).
3. `dlg` and `ltv` with LEND-M01 (one PR).
4. `ews` and `applicability` with EWS-M01 and APP-M01 to M07 (one PR).
5. Each PR released when green (`regcalc` minor after 1.0.0, `testing` minor). Threat model: a pure package with no data flow; one entry for the parameter packs' integrity.

**As built, step 4 (`applicability`, 28 Nov 2026; R1-D-311).** APP-M01's worked example is an
oracle like the others. The six sector engines (APP-M02 to M07) are filed as unfilled masters that
openpyxl wrote and no spreadsheet ever recalculated: every formula cell has an empty cached value,
so they hold no result to reproduce. Each filed master, filled with a synthetic profile and
recalculated by LibreOffice Calc (`packages/regcalc/scripts/app-fixtures.py`, hashed fixtures), is
their oracle instead, as is a second APP-M01 profile; and every pack line is checked against the
filed workbook's own formula for it (owner question #221).

**Exit met, 28 Nov 2026 (R1-D-312):** `regcalcContractCases` in `testing`; `regcalc` published at 1.0.0 by the next release run.

Exit: every output cell of the five oracle workbooks reproduced; `ipb-check`, lint, typecheck, unit; licence check for `decimal.js`; owner decisions recorded.

## 6. After 1.0: the APR on actual dates and a faster solve (owner, 29 Nov 2026; R1-D-337 (4))

One `regcalc` minor carries two product requests.

- **PR-FBX-60 (FinbyxCl; R1-D-340):** `aprNominalOnDates(net, flows: { amount, fraction }[])`, the annual rate i with net = Σ amount_k ÷ Π_{j≤k} (1 + i × fraction_j), each fraction the period's share of a year by the product's day count (Finbyx owner answer #192 (d)). With every period a twelfth it is `aprEqualPeriods`; with no charge it is the contract rate. `kfsAprOnDates` applies the higher-of rule (R1-D-306) to the flows charged and the unrounded flows. Contract cases: FinbyxCl's APR-G1 to APR-G6 and its no-charge cases (flows from its own schedule engine, a hashed fixture), and UdofinCl's APR-check golden cases on the Annex loan (17.07, 17.10, 17.08).
- **PR-UDF-091 (UdofinCl; R1-D-341):** the same bisection, every midpoint and decision as 1.0.0, but each decision read from the root (located once at 80 digits and checked) wherever the midpoint is further from it than f's 40-digit rounding error can reach; nearer, f is evaluated as before. Results identical to the last digit (an equivalence test against 1.0.0's solver, copied verbatim); a timing test.

## 7. Addendum, 29 Nov 2026: the product requests of R1-D-342 (PR-FBX-61, PR-FBX-62, PR-FBX-71)

The owner forwarded these in order and approved them as requests (R1-D-342 (5)); each is a `regcalc` minor with its contract cases in `testing`, under the rules of §1 (pure, decimal, coded refusals, the owner's worked examples as oracles).

| Item      | Module                                                                          | Oracle                                                                                 | Status           |
| --------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------- |
| PR-FBX-61 | `lending`: `BusinessCalendar`, `addWorkingDays`, `holidayCalendar`, `cureDueOn` | LEND-M01 unchanged without a calendar; five hand-counted holiday cases                 | Built (R1-D-345) |
| PR-FBX-62 | `securitisation` (SEC-M01), `ratios` and `expr` (RATIO-M01)                     | Both worked examples, every formula cell; the ratio pack against the master's formulas | Built (R1-D-346) |
| PR-FBX-71 | `exposure` (EXP-M01), `alm` (ALM-M01)                                           | Both worked examples, every formula cell                                               | Next session     |
| PR-FBX-63 | `stress` (reverse stress by bisection, CRAR after loss; ICAAP-M01, ST-M01)      | Both worked examples                                                                   | After PR-FBX-71  |

Exit for each: the oracles and the contract cases green, the guide section, the threat model line, the changesets.
