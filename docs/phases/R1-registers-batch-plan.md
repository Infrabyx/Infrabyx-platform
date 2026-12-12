# R1 registers batch plan (PR-FBX-65, 66, 67, 72 and PR-UDF-097)

Owner's order of 30 Nov 2026, item 3 (R1-D-353 (8)); requests accepted in R1-D-342 (5) and R1-D-347 (9). One PR, released on its own. Spec: IPB-01 (shared capability), IPB-02 §02.4.6.1 (maker-checker), IPB-02-19 (data classes), IPB-09-28 (expand-only migrations). Base: `@infrabyx/contracts` `registers` (ADR-0016, R1-D-322), `@infrabyx/registers` 1.0.5, `@infrabyx/export` `registerExport`, `@infrabyx/regcalc` `parseExpr` / `evalExpr` and `BusinessCalendar`.

Every part is additive: optional fields on the definition and the inputs, new methods, one expand-only migration. Minors of `contracts`, `registers`, `export` and `testing`; no major.

## 1. Interfaces

### (a) PR-UDF-097: a checker per register

- `RowChangeInput.approval.levels?: ApprovalLevelInput[]`, passed to `approvals.request` unchanged; the engine's own rule applies (level 1's roles among the action's checker roles; only tightens).
- `RegisterStore.define(def, { checkerRoles? })` is not added: the level travels with each change, as the request asks first, so one product can still choose per row. Guide: put the register's checker roles in `levels: [{ checkerRoles }]`.

### (b) PR-FBX-65: derived columns

- `RegisterColumn.derived?: { expr: string }` in `contracts`: a derived column is never `required` and never entered; `parseDerived(expr)` checks the expression at `RegisterDefinition.parse` (unknown names, a column that is not in the sheet, a cycle: `definition_invalid`).
- Language: regcalc's (`{key}` reads a column, numbers, text, `IF`, `AND`, `OR`, `MIN`, `MAX`, `ABS`, comparisons, `+ - * /`) plus `DAYS(end, start)`, `WORKDAYS(start, end)` (with the caller's `BusinessCalendar`, as `addWorkingDays`) and `SUM(a, …)`. Added to regcalc's `expr` as functions behind an option, so RATIO-M01's packs are unchanged.
- `@infrabyx/registers` `deriveRow(def, sheet, data, { calendar? })` fills every derived column in decimal (a number column as a decimal string; a date as `YYYY-MM-DD`; a boolean). `create` and `correct` refuse a value given for a derived column (`row_invalid`, `derived_given`) and store the computed one; `registerExport` takes `derive?: (sheet, row) => row` and the store's `exportRows` passes `deriveRow`, so the export recomputes and never trusts a stored figure.
- Tests: for each Finbyx template formula named in the request, its Excel formula and stored result as a case (the filed workbooks under `docs/regulatory-models`); a hostile expression set (unknown function, `eval`-like names, a reference to another sheet, a cycle).

**Revised 12 Dec 2026 (R1-D-439), after measuring the 34 filed workbooks with formulas:** the language is `@infrabyx/regcalc`'s cell expressions (`parseCellExpr`, `evalCellExpr`), separate from RATIO-M01's `expr`, with blanks, dates and Excel's errors, and the functions the templates' row formulas use (IF, AND, OR, NOT, MIN, MAX, SUM, COUNT, ABS, ROUND, N, VALUE, SUBSTITUTE, SEARCH, ISERROR, ISNUMBER, ISBLANK, TODAY, DATE, YEAR, MONTH, DAY, EDATE, DAYS, DATEDIF, NETWORKDAYS, WORKDAY, `&`); `@name` reads a template's Settings cells, given by the product. `@infrabyx/registers` checks the expressions when a definition is registered (`contracts` only checks the shape). A derived number is stored as the column's type stores numbers. The fixture is every distinct row formula of the 34 workbooks; cross-row totals and summary sheets are reports, not row columns. Built in the first of two PRs: (b) first; (a), (c), (d) and (e) in the second; one version PR after both.

**Revised 12 Dec 2026 (R1-D-440):** batch 4b builds (a) PR-UDF-097's checker levels and (d) the period lock. The period
lock's migration is `registers/0003_period_lock.sql`, as 0002 shipped as the sealed columns. (c) source-fed registers
moves to batch 4c, and (e) masking waits for the owner (#272: a new use of a keyed hash).

### (c) PR-FBX-66: registers fed from a product's records

- `RegisterSource { code; sheet; idColumn; rows(tx, asOf: Date): AsyncIterable<Record<string, unknown>> }`, registered with `store.source(src)`; the rows are read inside the caller's transaction, so RLS is the caller's.
- Manual rows of such a sheet carry the source id in `idColumn` (unique per sheet among current rows: a partial unique index); the source's columns are marked `source` in the definition and are refused on write (`row_invalid`, `source_column`).
- `store.listAsOf(ctx, { code, sheet, asOf })` and `store.exportRows(ctx, …)` merge: every source row, with the current manual version keyed by its id; a manual row whose id is no longer in the source is listed with `orphan: true`, never dropped.

### (d) PR-FBX-67: the period lock

- Migration `registers/0002`: `registers.period_lock (tenant_id, register_code, sheet, closed_until date, closed_by, closed_at)`, RLS forced, one row per sheet, `closed_until` only moves later (trigger).
- `RegisterSheet.periodColumn?: string` (a `date` column) names the row's period.
- `store.closePeriod(ctx, code, sheet, until)`: ledgered (`registers.period.close`); itself an approval on `registers.period.close` when the store has `approvals` (`R2` by default).
- After it, a `create` or `correct` of a row whose period date is on or before `closed_until` needs `approval` with a risk class at least `postCloseRiskClass` (default `R3`; a store option) and the version is stored with `post_close = true` (shown as `postClose` on the version and in the export's flag column, if the definition has one).

### (e) PR-FBX-72: a masking profile in `registerExport`

- `RegisterColumn.identifies?: "person" | "party"` in `contracts`.
- `registerExport(def, rows, format, { profile?: "INTERNAL" | "EXTERNAL", mask?: { key: SecretKey; scope: string } })`: `INTERNAL` (default) as today; `EXTERNAL` needs `mask` and replaces every `identifies` cell with `HMAC-SHA-256(key, scope ‖ 0x00 ‖ value)` as 16 hex characters, so one person has the same token across one export's sheets and a different one in another scope. A REGULATED column without `identifies` is refused in EXTERNAL (`export_unmasked`), so nothing sealed leaves unmasked.
- The HMAC is the approved `hmac-sha256` registry entry (PL1-C-05's), used for a new purpose: listed in the crypto registry before use; no new algorithm.

## 2. Data model and migrations

- `registers/0002_source_period_lock.sql` (expand-only): `row_version.source_id text null` with a partial unique index on current rows `(tenant_id, register_code, sheet, source_id)`; `row_version.post_close boolean not null default false`; `registers.period_lock` as above. Data classes tagged; RLS enabled and forced; `lock_timeout` set.

## 3. Tests by IPB ID

- `@IPB-02-AT-..` maker-checker: a level's roles reach the request; a checker outside them is refused; a post-close correction without approval, or with a lower class, is refused; `post_close` is set and ledgered.
- `@IPB-02-19`: EXTERNAL masks every `identifies` column; the same value gives the same token within a scope and a different one across scopes; a REGULATED unmarked column is refused.
- `@IPB-09-28`: migration-lint; `rls-lint` on `period_lock`.
- Contract cases in `@infrabyx/testing`: `registerContractCases` gains derived, source-merge, period-lock and masking cases for any `RegisterStore`-shaped implementation.

## 4. Stubs and what stays with the products

- No product data moves; Finbyx keeps its own `RegisterSource` queries. Finbyx's and Udofin's shims are removed by them once they adopt.

## 5. Exit checklist

- [ ] IPB-09 required checks green (`ci:run`), including integration on PostgreSQL 18 and the export-map gate.
- [ ] Changesets: `contracts`, `registers`, `export`, `regcalc` (the new expression functions), `testing` minors.
- [ ] Threat model: §3 entries for derived expressions (T), source merge (I, RLS), the period lock (T, R) and the masking profile (I).
- [ ] Guide section with the adoption steps; STATUS and DECISIONS current.

## 6. Owner decisions needed

None blocking: the defaults above (`R3` after close, `R2` to close, the 16-hex token) are the conservative, reversible choices and are logged `[ASSUMED – owner review]` when built.
