# R1 plan: PR-FBX-85, `exposureMonitor` as the Concentration Directions read (batch 52)

Status: written 10 Dec 2026 (fifty-fourth session), under the owner's instruction of 10 Dec (item 2: FinbyxCl's
pre-pilot requests first, without stopping for approval except for the locked list; R1-D-410). Nothing here is on the
locked list: a calculation option, no money movement, no cryptography, no data deletion, no approval policy.

## 1. The request

FinbyxCl PR-FBX-85 (filed 9 Dec with its WP7 plan, P14-181; read read-only at `4b6e624`). `regcalc`'s
`exposureMonitor` is the owner's EXP-M01 workbook as code (PR-FBX-71, R1-D-351), its worked example the oracle. Where
the workbook differs from the Concentration Risk Management Directions, 2025 (CON, RBI/DOR/2025-26/351) as FinbyxCl's
owner read them (its answers #353 and #359, both "default kept", `[VERIFY: counsel]`), Finbyx works around it:

| #   | `regcalc` 1.6.0 (the workbook)                                                                               | Asked (CON; owner answer)                                                                                                                        | Finbyx's shim                                                        |
| --- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| R1  | A blank single, group, trigger or internal limit takes a default (25 %, 40 %, 0.85, CME 40 %, CRE 15 %, ...) | Base Layer limits are Board settings with no default; an unset limit is "not recorded", never a figure (CON 6, 8; #359)                          | Passes every limit; drops results whose limit it did not pass        |
| R2  | A non-Upper limit above 25 % or 40 % is refused as input                                                     | A Base Layer Board may fix its own limits (CON 6, 8)                                                                                             | Refuses such a limit `EXPOSURE_LIMIT_UNSUPPORTED`; the check blocked |
| R3  | The infrastructure room (5 or 10 points) is added to the whole exposure when flagged, also for an IFC        | Room only for the infrastructure part (proviso to CON 13); none for an IFC under CON 14 (#353 (a))                                               | Two calls; the worse result stands                                   |
| R4  | Upper Layer: group default 40 %; no IFC or infrastructure provisos                                           | CON 35: group 25 % of the eligible capital base; IFC +20 points; infrastructure +10; single 20 %, provisos and caps (CON 33 to 35, 39; #353 (b)) | Passes 25 %; refuses a proviso it cannot express                     |
| R5  | At most 300 borrowers and 40 groups per call                                                                 | A whole book                                                                                                                                     | Calls chunked by whole groups; portfolio figures on the 300 largest  |

For the pilot tenant (Base Layer), R1 and R2 decide whether its Board limits can be tested at all; R3 to R5 make the
figures right for the whole book.

## 2. Approach: one option, the workbook stays the default

**As built (R1-D-411):** a second entry point, `exposureMonitorDirections(input)`, takes the place of the
`setup.reading` option below, because the option would have widened `ExposureReport`'s types (nullable limits,
`NOT_SET`) for every TypeScript caller in a 1.x minor. `exposureMonitor` is byte for byte 1.6.0's; `notSet` and the
infrastructure shares are on the new report only. R4's figures were checked against CON 33 to 35 and 39 and all hold;
an IFC gets no infrastructure room in either layer (owner question #259).

The workbook is the oracle the owner approved (R1-D-351), and FinbyxCl's readings are the owner's with
`[VERIFY: counsel]`. So the change is **additive**: a new `setup.reading` option.

- `reading: "workbook"` (the default; what 1.6.0 does): every output byte for byte as today; the EXP-M01 oracle and
  every existing contract case unchanged.
- `reading: "directions"`: R1 to R5 as asked. Each rule names its paragraph in the report's `basis`, as `regcalc`
  does elsewhere.

A product chooses per call; FinbyxCl will pass `"directions"` and drop its shims. Reversible: the option can be
removed in a major, never silently changed.

## 3. Behaviour under `reading: "directions"`

1. **No default limit (R1).** A blank single, group or internal limit (top twenty, unsecured, capital market,
   commercial real estate, group companies) or trigger is **not set**: the row's limit is `null`, its RAG `NOT_SET`,
   and the report lists it in `notSet` with the setting's name. This is the rule `ratios` already follows for a blank
   breach-list limit (owner #234 (2), R1-D-349). Middle and Upper Layer single and group limits keep the Directions'
   figures as their defaults (they are regulatory limits, not Board settings).
2. **A Base Layer Board's own limit (R2).** For the Base Layer, any single or group limit from 0 to 100 % is accepted.
   For the Middle and Upper Layers the ceilings stay (a Board may be stricter, never looser).
3. **Infrastructure room on the infrastructure part (R3).** A borrower (or group) may carry `infrastructureAmount`
   (the part of its exposure on account of infrastructure, at most its total). Under `"directions"` it breaches if
   either total > base + room or (total − infrastructure part) > base; the report gives both shares. A borrower flagged
   `infrastructure: true` with no amount is taken as wholly infrastructure (today's input stays valid). **No room for
   an IFC** (CON 14 has no proviso).
4. **Upper Layer (R4).** Single 20 % of the eligible capital base, Board may allow +5 points (para 34), IFC +5,
   infrastructure +5, never above the caps the paragraphs state; group 25 % (CON 35), IFC +20, infrastructure +10.
   Each figure is checked against the CON text before the PR merges `[VERIFY: CON 33 to 35, 39]`; any figure the text
   does not support is left as the workbook's and named in the PR.
5. **A whole book (R5).** The 300-borrower and 40-group bounds go; the bounds become 1,000,000 borrowers and 100,000
   groups (input sanity only). Group and name matching move to maps keyed by the case-folded name (today's matching
   is case-insensitive, as COUNTIF). The report's tables that the workbook bounds (the twenty largest, sectors, states)
   are unchanged; the borrower and group result lists cover every row.

## 4. Interfaces

- `ExposureSetup.reading?: "workbook" | "directions"` (default `"workbook"`).
- `ExposureBorrower.infrastructureAmount?: DecimalInput`; the group entry gains the same (or the sum of its borrowers'
  amounts when blank).
- Results: `limit: Dec | null`, `rag: ExposureRag | "NOT_SET"` under `"directions"` only; `nonInfrastructureShare` when
  a part is given; `ExposureReport.notSet: string[]` (empty under `"workbook"`).
- No change to `RegcalcError` codes; an input above a layer's ceiling stays `input` with the field named.

## 5. Tests

- The EXP-M01 oracle and every existing exposure test, unchanged, under the default.
- New: R1 (a Base Layer setup with no limits gives `NOT_SET` rows, no defaults); R2 (a Base Layer Board limit of 30 %
  and 45 % accepted; a Middle Layer 30 % refused); R3 (an IFC with a flagged borrower gets no room; a mixed borrower
  breaching only on its non-infrastructure part); R4 (an Upper Layer group at 26 % RED, at 24 % GREEN; the IFC and
  infrastructure provisos); R5 (5,000 borrowers in 600 groups in one call, the totals equal to the sum of chunked
  calls).
- Contract cases in `@infrabyx/testing` (`regcalcContractCases`): the five as cases, beside the oracle's.

## 6. Release and docs

`regcalc` minor and a `testing` minor; guide section (FinbyxCl drops the shims of its WP7 plan §2); decision
fragment; STATUS. No migration, setting or environment variable. The threat model is unchanged (a pure function).

## 7. Exit

Every required check green on the PR (one `ci:run`); the version PR merged; the release attested and verified.
