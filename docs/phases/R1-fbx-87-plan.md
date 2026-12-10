# R1 plan: PR-FBX-87, `regcalc` capital (CAP 18 and SEC-ERBA, batch 56), and PR-FBX-82, a declared attribute on a function assignment (batch 57)

Status: **approved by the owner on 10 Dec 2026 with all eight defaults of §6 as proposed (R1-D-422).** Written 10 Dec 2026 (fifty-fifth session) under the owner's instruction of 10 Dec (reply to the fifty-fourth
handover, item 1: "write the plan, post it and stop for my approval"; R1-D-419). **No code is written until the owner
approves.** Both batches are covered so that one approval covers them. Neither is on the locked list: batch 56 is a pure
calculation (no money movement, no cryptography, no data deletion, no approval policy); batch 57 adds a label to an
assignment that still goes through the existing maker-checker request, with no policy loosened. The owner's order
stands: batch 56, then FinbyxCl's KMS signing request (its #544) if it has arrived, then batch 57.

## 1. The requests

| Request                                  | Asked                                                                                                                                                                                                                                                                                                                                                        | Finbyx meanwhile                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| **PR-FBX-87** (10 Dec, WP8 plan P14-186) | Pure decimal functions for CAP (RBI/DOR/2025-26/345) 18(1)'s on-balance rows, 18(3)'s CCFs, 18(2)(iv)'s credit-guarantee cover (0 % up to the maximum permissible claim), 18(7) to (9)'s current exposure method, and SEC-ERBA (29 to 51); the masters as a versioned pack a tenant may tighten, never loosen; **para 48's illustration as a contract case** | Its own kernel, `packages/domain-kernel/src/capital/sec-erba.ts` (SEC-ERBA only), to be replaced by `regcalc` |
| **PR-FBX-82** (8 Dec, WP6 P14-166)       | An optional attribute on a function assignment, declared per function (for example `role: "HEAD"` for the ALCO's head, ALM Directions Chapter II para 8), unique per entity where the function's policy says so, readable by `holdersIn`                                                                                                                     | Keeps the head as a flag in its own register (`risk.alco_member.head`)                                        |

The CAP text was read in FinbyxCl's filed copy (`docs/regulations/rbi/RBI-DOR-2025-26-345.pdf`, SHA-256
`2083b2cc…f450`, read-only at `b173587`), the same copy FinbyxCl's kernel cites.

## 2. Batch 56: approach

A new `regcalc` module, `capital.ts`, in two parts. Both are pure functions over figures the product passes (no I/O,
no clock, no settings read), as every `regcalc` module is (ADR-0015).

1. **SEC-ERBA, matching FinbyxCl's interface.** The same names and fields as `sec-erba.ts`: `tranchePoints`,
   `trancheMaturity`, `boundedMaturity`, `secErba`, `erbaTotal`, `securitisationCapital`, `ERBA_TABLES`,
   `ERBA_LONG_GRADES`, `ERBA_SHORT_GRADES`. FinbyxCl's 344-line test file is ported as `regcalc` tests, so the kernel
   can be swapped once `regcalc` passes the same tests (FinbyxCl D8). Per paragraph:
   - Unrated exposures (29) carry a capital charge equal to the exposure.
   - A and D (33, 34); MT (38), floored at one year and capped at five.
   - The 42 and 44 tables, read with linear interpolation between one and five years (45(i)).
   - Non-senior thickness: × (1 − min(T, 50 %)) (45(ii)).
   - Floors: 15 % (47), never below the senior tranche of the same rating and maturity (47); STC 10 % senior, 15 % non-senior (49 to 51).
   - Caps: a position's capital at most its exposure (30); an originator's total at most the unsecuritised pool's charge (31), and at least that charge with implicit support (32).
2. **CAP 18 risk weighting**, a new `capitalRiskWeights(input)` over a book's lines. Each line is one of four kinds,
   each priced by its row in the masters pack (§4):
   - **On-balance (18(1), 18(2)(i) to (iii)):** amount × the row's weight. Netting only where provisions were made; an asset deducted from owned fund at 0 %; cash margin, caution money or security deposits with a right of set-off netted from the funded exposure. The high-quality infrastructure rows (2(e)(i) and (ii): 75 % and 50 %) take, where the caller gives one, the extant lower weight under the transitional proviso until the next review or renewal, or 31 Mar 2027, whichever is earlier (`asOf` is an input).
   - **Credit-guarantee cover (18(2)(iv)):** 0 % up to the maximum permissible claim, the rest at the counterparty's weight ((b)). For a portfolio-level guarantee, the first-loss part is reported as a capital deduction, the rest pro rata at the counterparty's weight, the charge capped at the exposure treated as unguaranteed ((c)).
   - **Non-market off-balance (18(3) to (5)):** (amount − cash margin) × the instrument's CCF × the counterparty's weight (0 % government, 20 % banks, 100 % others, 18(3)).
   - **Market-related (18(7) to (9), current exposure method):** for each counterparty, the credit equivalent is the gross positive mark-to-market plus each contract's notional × its add-on factor (18(8)(iii)'s table by residual maturity and kind). With an effective bilateral netting contract (18(9)), the net replacement cost is used with A_Net = 0.4 × A_Gross + 0.6 × NGR × A_Gross (18(8)(v)). Exchange-traded, margined instruments are exempt (18(7)(iv)), and CCP trade exposures are 0 (18(7)(v)).

   It returns each line's exposure, weight, RWA and citation; the deductions; and the RWA by kind and in total, for
   `CapitalRatioComputed` (contracts 1.65.0) and `capitalAfterStress`.

**Not modelled** (not asked; refused by name if a line claims them): credit default swaps (18(11)), partial credit
enhancement (18(6)), repo in corporate debt (18(10)), and securities posted with CCPs (18(7)(vi)). FinbyxCl raises any
of them as a new request when its WP8 needs it.

## 3. Batch 57: approach

- **Policy:** `FunctionPolicy` gains `attributes?: Record<string, { unique?: boolean }>`. An attribute the function's
  policy does not declare is refused. `unique` means at most one active holder per tenant, or per entity when
  `perEntity`, carries that attribute. FinbyxCl declares `FN:ALCO_MEMBER: { perEntity: true, attributes: { HEAD: { unique: true } } }`.
- **Writes:** `assign`, `request` and `assignIn` take an optional `attribute`. A request carries it, and approving the
  request applies it, so the maker-checker path is the existing one. Changing a holder's attribute is a revoke and a
  new assignment, never an update in place. That keeps the audit trail one row per state.
- **Reads:** `holdersIn` and `list` return `attribute` (null when none).
- **Storage, migration `0036_function_assignment_attribute.sql` (expand-only, concurrent):**
  - Adds `attribute text null` (checked against `^[A-Z][A-Z0-9_]{0,31}$`) and `attribute_unique boolean not null default false` to `tenancy.function_assignment`.
  - Adds a partial unique index on `(tenant_id, function, coalesce(entity_ref, ''), attribute)` where `revoked_at is null and attribute_unique`.
  - The application checks uniqueness first, under the same check `singleHolder` uses, so a refusal is a clear error rather than a constraint violation. The index is the backstop.
  - No existing row changes.
- **Contracts:** the `TenantFunctions` port and its fakes gain the optional field (a `contracts` minor).
- **Threat model:** §3.224 updated (one more column; the attribute is a label, not a permission: granting rights still goes through roles).

## 4. Interfaces

```ts
// @infrabyx/regcalc (minor)
export const CAP_RW_PACK: CapitalPack; // version 1.0.0, effective 2026-04-01 (the Amendment of 1 Jan 2026)
export function capitalRiskWeights(input: CapitalInput, pack?: CapitalPack): CapitalReport;
export function tightenCapitalPack(base: CapitalPack, overrides: CapitalOverrides): CapitalPack; // looser refused
export {
  secErba,
  tranchePoints,
  trancheMaturity,
  boundedMaturity,
  erbaTotal,
  securitisationCapital,
  ERBA_TABLES,
};

// @infrabyx/testing (minor)
export const CAPITAL_CASES; // para 48, a CAP 18 book (one line per kind), a guarantee-cover case
// RegcalcCalculator gains optional secErba(...) and capitalRiskWeights(...)

// @infrabyx/contracts and @infrabyx/tenancy (minors)
interface FunctionPolicy {
  attributes?: Record<string, { unique?: boolean }>;
}
interface FunctionAssignment {
  attribute: string | null;
}
```

## 5. Tests (by package; IPB-09 required checks)

- **`regcalc`:**
  - FinbyxCl's SEC-ERBA tests, ported one for one: para 48, the tables, maturity, thickness and floors, unrated, the caps, the refusals.
  - CAP 18: every row of the 18(1) table and the 18(3) CCF table read from the pack; 18(2)(i) to (iv) one test each; CEM gross, netted and exempt; a tightened pack taken, a looser one refused.
  - The high-quality infrastructure rows and their transitional proviso: the extant lower weight until the next review or renewal, or 31 Mar 2027, whichever is earlier, and refused after.
- **`testing`:** `CAPITAL_CASES`, run when a calculator has `secErba` or `capitalRiskWeights`. Wrong-calculator tests: the printed 790.315 taken as the total; interpolation over five years instead of four; the floor skipped.
- **`tenancy` (integration, PostgreSQL):**
  - An undeclared attribute is refused.
  - A second `HEAD` in the same entity is refused, while one in another entity is allowed.
  - Revoke and re-assign moves the head.
  - The request path carries the attribute, and `holdersIn` returns it.
  - Migration 0036 runs concurrently and twice without error, and the index exists.
- **`contracts`:** the port's fakes keep the same behaviour.

## 6. Owner decisions needed (defaults proposed; each reversible in a minor)

1. **Output form (56):** `regcalc` returns exact `Dec`, as every module does, and the contract case compares to 1e-9.
   FinbyxCl's kernel rounds the weight to six decimals of a per cent and the RWA to four decimals of a rupee for
   display. **Proposed:** exact values from the platform; the product rounds for display.
2. **Para 48's total (56):** the case asserts the rows' exact sum, 790.3125. The printed 790.315 is the text's own sum
   with Note C printed at 255.94 (337.5 + 196.875 + 255.94), so it is a display rounding, not a different rule. The case
   states both figures (FinbyxCl's V1 under its #518). **Proposed:** as stated.
3. **Para 47's senior floor for STC (56):** the filed STC paragraphs (49 to 51) do not repeat it. **Proposed:** apply it
   to STC as well, as FinbyxCl does (the conservative reading) `[VERIFY: CA]`.
4. **Scheme-specific claim formulas (56):** CAP 18(2)(iv)(e)'s examples (CGFSF, CGFSD, CGFMU's formula with CP, C and
   SLA, CGTMSE). **Proposed:** the product passes the maximum permissible claim and any first-loss part. The examples
   become tests, not built-in formulas, because a new scheme would otherwise need a release.
5. **Tightening (56):** a tenant may raise a weight, a CCF, an add-on factor or a floor, and never lower one. A lower
   figure is refused with the field named. **Proposed:** as stated.
6. **What is left out (56):** CDS, PCE, repo in corporate debt and CCP collateral (§2). **Proposed:** left out until asked.
7. **Attribute uniqueness (57):** checked in the application and backed by a partial unique index that only counts
   attributes declared `unique`. **Proposed:** as stated; the alternative is the application check alone.
8. **Changing a holder's attribute (57):** revoke and assign, never update in place. **Proposed:** as stated.

## 7. Release and docs

- Batch 56 is one PR: `regcalc` and `testing` minors, guide §7hj, decision R1-D-420.
- Batch 57 is its own PR: `contracts` and `tenancy` minors, migration 0036, guide §7hk, threat model §3.224, decision R1-D-421.
- Each PR is released through the version PR once every required check is green.
- Products: FinbyxCl replaces `domain-kernel/src/capital/sec-erba.ts` and drops `risk.alco_member.head` in favour of
  `attribute: "HEAD"` (its own migration). `tenancy` brings migration 0036; there is no new setting or environment variable.

## 8. Exit

- Batch 56: FinbyxCl's SEC-ERBA tests and `CAPITAL_CASES` pass against `regcalc`; every IPB-09 required check is green;
  released and attested as for run 518.
- Batch 57: the integration tests above pass; migration 0036 is applied in CI's PostgreSQL leg; released likewise.
