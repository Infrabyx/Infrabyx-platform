# R1 plan: PR-FBX-15, the settings framework (effective-dated values first)

Status: **accepted by the owner on 18 Dec 2026 (owner question #308, R1-D-500, R1-D-501); part (2) next.** Asked in the owner's addendum of 18 Dec 2026,
17:45 IST: part (2) first, in its own minor; then parts (3) and (4); parts (1) and (5) after that. The request has
been open since 29 Oct 2026 (FinbyxCl P3-D1, read read-only at `01b427c`). Until it is built, Finbyx's settings
apply on approval and its class, citation and owner live in `FBX_SETTING_META`.

Reason (owner): the pilot lender may change interest rates and charges only prospectively and with notice to the
borrower (RBI (NBFC – Responsible Business Conduct) Directions, 2025, para 15), so a loan-term setting cannot apply
on approval.

Spec: IPB-07-36, IPB-07-38, IPB-07-39 (settings), IPB-07 §07.6.3 (scope precedence), IPB-02 §02.4.6.1
(maker-checker), IPB-02-12 (RLS), IPB-02-19 (data classes), IPB-09-28 and IPB-09-29 (expand-only migrations,
idempotent backfills), IPB-10 (errors, events). Base: `@infrabyx/config` 1.28.2 (`SettingsService`,
`config.setting_value`, `config.setting_change`, maker-checker through the approvals gateway at each key's `mc`
class).

## 1. Part (2): effective-dated values (`config` and `contracts` minors)

### Data model: migration `config/0007` (expand-only)

- New table `config.setting_version`, one row per proposed value at one scope:
  `id` (`stv_` ULID), `key`, `tier`, `scope_id`, `tenant_id` (the same checks as `setting_value`),
  `value` jsonb (CONFIDENTIAL), `effective_from` timestamptz, `status`, `reason` text (1 to 500 characters,
  CONFIDENTIAL), `mc_request_id`, `created_by`, `created_at`, `decided_at`, `activated_at`, `superseded_at`,
  `superseded_by`. RLS enabled and forced, policies as `setting_value`'s; append-and-transition only (a trigger
  allows only the lifecycle's transitions and never changes `value` or `effective_from` after DRAFT).
- Lifecycle: `DRAFT → PENDING_APPROVAL → SCHEDULED → ACTIVE → SUPERSEDED`, with `REJECTED` (the checker said no)
  and `WITHDRAWN` (the maker took it back, from DRAFT, PENDING_APPROVAL or SCHEDULED). A partial unique index
  allows one `ACTIVE` version per scope and one `SCHEDULED` or `PENDING_APPROVAL` version per scope and instant.
- `config.setting_value` stays the projection of the value in force now, so every current read and caller works
  unchanged; activation updates it, writes `setting_change` and the ledger in the same transaction.
- Backfill (idempotent, batched): each stored `setting_value` becomes an `ACTIVE` version effective from its
  `updated_at`; each earlier `setting_change` row becomes a `SUPERSEDED` version effective from its `changed_at`.
  Before the first record a read answers the definition's default, marked as such.

### Rules

- **Never retroactive:** `effective_from` must be at or after the instant the version is approved (or submitted,
  for a key without maker-checker). An approval that completes after the chosen instant is refused
  (`IPB-UX-013 setting_not_retroactive`); the maker withdraws and proposes a new date.
- **`effectiveMode` on the definition** (`effective_mode` in `settings-tree.yaml`), the earliest instant a value may
  take effect; the maker may choose a later one of the same kind:
  - `immediate` (the default; today's behaviour): from the approval instant.
  - `next_business_date`: 00:00 in the tenant's zone of the first business date after approval, from a
    `BusinessCalendar` the product passes to `SettingsService` (the interface `workflow` and `regcalc` already
    declare). A definition with this mode and no calendar is refused at registration.
  - `next_open_period`: the start of the next open accounting period, from a `PeriodCalendar` the product passes
    (`nextOpenPeriodStart(tenantId, after)`); none in the platform, so required like the calendar.
- **Value in force for any instant:** the version whose `effective_from` is the latest at or before the instant,
  among `SCHEDULED`, `ACTIVE` and `SUPERSEDED` versions. Correct whether or not the activation job has run: the job
  only moves statuses and the projection.
- **Activation:** a `WorkflowTimers` kind `config.setting.activate` at each version's instant, plus
  `activateDue(tx, now)` for a product's sweep; idempotent. The `SettingChanged` event and the cache invalidation
  are emitted at activation, not at approval.
- **Maker-checker unchanged:** submission raises the approval request at the key's existing `mc` class with the
  value, the instant and the reason in the payload, so the checker approves the date as well as the value (as rule
  publication's `effectiveFrom`, R1-D-113). Withdrawing a `SCHEDULED` version needs a checker at the same class.
  No new approval policy.
- **USER tier:** `eraseUser` erases a person's versions as it erases their values (config/0004's rule).

### Interfaces

- `SettingsService.propose(tx, key, target, value, { effectiveFrom?, reason })` → a DRAFT version;
  `submit(tx, versionId)`; `withdraw(tx, versionId, { reason })`; `versions(tx, key, target, { status?, cursor })`.
- `resolve(…, { asOf })`, `explain(…, { asOf })` and `valueAt(tx, key, scope, asOf)`: the value in force at an
  instant, with the version id, its `effective_from` and its approval request.
- `set()` stays: for an `immediate` key it is `propose` + `submit` with `effectiveFrom` now and the reason
  required from 2.0 (optional, recorded when given, until then). For a key with another mode `set()` is refused
  (`IPB-UX-014 setting_effective_mode`), so a loan-term key cannot be applied on approval by mistake.
- `contracts`: the lifecycle and mode types, `SettingVersion`, codes `IPB-UX-013` and `IPB-UX-014`.
- Ledger actions `settings.setting.propose`, `.submit`, `.withdraw`, `.schedule`, `.reject`, `.activate`,
  `.supersede`.

### Tests by IPB ID

- @IPB-07-AT (settings): proposing, submitting, approving to SCHEDULED, activating, superseding; WITHDRAWN and
  REJECTED; the transition trigger refusing every other move and any change to value or instant.
- Never retroactive: an approval after the chosen instant refused; no read at any instant before approval returns
  the new value (property test over random sequences of proposals, approvals and reads).
- `valueAt` over the backfilled history equals the history `setting_change` records.
- Each mode with a fake calendar: weekends, a holiday, the last day of a period; registration refused without one.
- RLS (`rls-lint`, cross-tenant reads and writes refused); backfill run twice gives the same rows.
- Maker ≠ checker and the class unchanged (existing approvals tests extended to the payload's instant).

### Size estimate

About 1,800 lines with tests: `config` (migration, store, service, timer, backfill), `contracts` (types and two
codes), a guide section, the threat model and the adoption note. **One session**, one PR, then its version PR and
a verified release.

## 2. Parts (3) and (4): definition metadata and `floor_violation` (`config` and `contracts` minors)

- `SettingDef` gains `class` (`REGULATORY_FLOOR`, `COMMERCIAL`, `FIXED`), `citation` (`instrumentRef`, `section`,
  optional https `url`, the shape rule schedules use, R1-D-175), `owner` (a function such as `FN:CCO`),
  `checkerRole` (the role or function that must check a change, passed to the approval request; it narrows the
  existing class's checkers, never widens them), and `uiGroup`, `levelsAllowed` and `stepUp` from the request.
- A `FIXED` key refuses every write but the pipeline's; a `REGULATORY_FLOOR` key that would be relaxed below its
  floor is refused with `IPB-UX-015 floor_violation` (title "Below the regulatory floor") instead of `IPB-UX-008`,
  with the citation in the problem's detail. `IPB-UX-008` keeps its meaning for scope precedence.
- Tests: each class, the citation's shape, the floor refusal at every tier, the checker role narrowing.
- **Size: about 700 lines; half a session.**

## 3. Later: parts (1) and (5)

- **(1) Product, branch and role levels** between ENTITY and USER: tier checks widened (expand-only), the resolution
  chain, RLS and `explain`. About 1,000 lines; one session.
- **(5) A settings page generated from the definitions** in `ui`: grouped by `uiGroup`, each field typed, the
  version history and the pending and scheduled versions shown, propose and withdraw as forms. About 1,200 lines;
  one session.
- **(6) A reason with each change** is built with part (2).

Whole request: about **3.5 sessions** (part (2): 1; parts (3) and (4): 0.5; part (1): 1; part (5): 1).

## 4. Owner decisions needed (owner question #308)

1. The order: part (2), then (3) and (4), then (1) and (5). R4 has already shipped (`ui` 1.14.0, 18 Dec), so "ahead
   of R4" is read as "next after `ui` 1.15.0".
2. An approval that completes after the chosen instant is refused, not moved to the next permitted instant.
3. Withdrawing a SCHEDULED version needs a checker at the key's class.
4. A `minNoticeDays` on the definition (the earliest instant is also at least that many days after approval), for
   the notice to the borrower the reason names. Default: **built with part (2)**, 0 unless set.
5. Before the first record a past-date read answers the definition's default of the running package, marked as a
   default (the platform never stored defaults).

## 5. Exit gate for part (2)

- [ ] Migration `config/0007` expand-only, RLS lint clean, backfill idempotent.
- [ ] The tests above green; existing `config` tests unchanged.
- [ ] Threat model, guide section, adoption note (Finbyx: register `effective_mode` on loan-term keys and pass a
      `BusinessCalendar`), changesets (`config`, `contracts` minors).
- [ ] Version PR merged and the release verified (BOM signature, attestations, registry checksums).
