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
- **Built 19 Dec 2026** with §6.2's attention reads (R1-D-509, owner question #314): the floor is `floor` or the
  default and binds every tier, PLATFORM included, on write and read; `stepUp` and `levelsAllowed` as above;
  `checkerRole` on change requests. Exit gate: the IPB-09 required checks, `metadata.test.ts` (10) and
  `settings-attention.int.test.ts` (3, PostgreSQL), with every `config` (107), `contracts` (560) and settings
  integration test passing.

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

- [x] Migration `config/0007` expand-only, RLS lint clean; the backfill is an idempotent, batched job
      (`backfillVersions`), not SQL in the migration (R1-D-503).
- [x] The tests above green (unit and PostgreSQL integration); existing `config` tests unchanged.
- [x] Threat model §3.264, guide §7jd with the adoption note (Finbyx: register `effective_mode` on loan-term keys and
      pass a `BusinessCalendar`), changesets (`config`, `contracts` minors).
- [ ] Version PR merged and the release verified (BOM signature, attestations, registry checksums).

## 6. The owner's addendum of 19 Dec 2026, 05:45 IST (R1-D-505; owner questions #310 to #312)

From the owner's review of FinbyxCl's settings page (too cluttered, no sign of what needs action). Written, not
built, this session; the order stays part (2), then (3) and (4), then (1) and (5).

### 6.1 Part (5)'s layout

FinbyxCl builds it first as a product page; the generated page in `ui` follows the same layout:

- **Home:** a search field that filters as the person types (keys, labels, help text; the `ui` search guard
  applies, so a protected identifier is never sent).
- **"Needs your attention"**, above the sections: awaiting your approval; your drafts; taking effect in the next
  N days; setup incomplete (required keys with no tenant value). Each line a count and a link to the filtered list;
  the block is absent when all four are zero.
- **Sections as whole-box cards** (the card is the link, never a stacked text link), one per `uiGroup`, each with a
  status chip: pending, scheduled, setup incomplete or up to date (the first that applies, in that order), text
  always beside the colour.
- **Inside a section, rows**: the label; the class (`REGULATORY_FLOOR` with a lock icon and its citation,
  `COMMERCIAL`, `FIXED`); the value in force; its effective date; its status (the pending or scheduled version, if
  any, with its date); the maker-checker action the caller may take (propose, approve, withdraw), or none.
- **Filter chips** over the rows: needs action, pending, scheduled, regulatory floor, changed in the last 30 days.

### 6.2 The reads behind it (built with part (3))

Part (3) adds `uiGroup`, `class` and `checkerRole`, which the counts need, so the reads go there rather than being
split across two releases. Part (3) also adds `required: true` to `SettingDef` (and `required` in
`settings-tree.yaml`): a key that has no safe default for a tenant and must be set before go-live.

`SettingsService.attention(ctx, { withinDays })` (1–90, default 7), read-only, under RLS, in the caller's tenant:

- `pending`: per `uiGroup`, the count of PENDING_APPROVAL versions and the roles eligible to check them (the key's
  `mc` class and `checkerRole`; role names, never people);
- `myDrafts`: the caller's own DRAFT versions (id, key, `uiGroup`, created at);
- `scheduledSoon`: SCHEDULED versions whose `effectiveFrom` falls within `withinDays` (id, key, `uiGroup`, instant);
- `setupIncomplete`: per `uiGroup`, the `required` keys with no TENANT-tier value and no version in force.

No values are returned by any of the four, so nothing sealed or CONFIDENTIAL leaves the table; the page reads a
value only through `explain`, which already applies the read rules. Tests: each list under RLS (another tenant
sees nothing), the window's edges, a withdrawn or rejected version leaving the counts, a required key set at
ENTITY only still counted. Part (3)'s size grows from about 700 to about 1,000 lines; still about half a session.

### 6.3 Per-user UI preferences (owner question #311)

**What exists:** USER-tier settings (registered keys such as `ux.density` and `ux.appearance.landing_route`) and,
for tables only, `config.saved_view` and `config.table_layout` (config/0002). **What does not:** a generic
per-user store for a page's own choices (pinned, hidden and ordered sections) that needs no key registered for
each choice.

Plan, a small `config` minor: migration `config/0008`, `config.ui_preference` (tenant, user, `surface` such as
`fbx.settings.home`, `key`, `value` jsonb of at most 4 KiB, updated at; `dataclass:INTERNAL`; RLS forced, owner-only
read and write); `UiPreferences.get(ctx, surface)`, `set(ctx, surface, key, value)`, `clear(ctx, surface, key?)`
through the mutation kernel with a `ux.preference.set` ledger entry (digests only); a value matching a protected
identifier pattern is refused (the saved views' rule), so the store stays free of CONFIDENTIAL data; rows erased
with the person's USER settings (the config/0004 rule). **Size:** about 450 lines, a quarter of a session.

### 6.4 Notifications (owner question #312)

**What exists:** the shell's bell is an `IconButton` in the top bar's utilities with a `badge` count; the product
passes the count and the link, and nothing in `ui` sits behind it. `notify` has the `inapp` channel
(`notify.inapp_message` with `read_at`) and `NotifyService.inapp(ctx, limit)` to list a person's messages, but no
unread count and no mark-read. Per-user preferences exist as settings: `ntf.user.channels` (a channel on or off per
class), `ntf.user.digest_time` and `ntf.quiet_hours`, with no UI. The catalogue has `approval.requested`,
`approval.reminder`, `approval.escalated` and the inbox classes; none for an approval's outcome or a scheduled
change taking effect.

Plan (one `notify`, one `ui` and one `config` minor):

- **Classes:** `approval.decided` to the maker (approved, rejected or returned, with the action and a deep link,
  never the payload); `settings.change_scheduled` (to the maker and the checker, with the instant) and
  `settings.change_effective` (to the maker, and to the key's `owner` function from part (3)). From the approvals
  engine's decision (workflow and tenancy) and from config's version events (part (2)'s `scheduleActivation` and
  activation, through the outbox).
- **`notify`:** `unreadCount(ctx)`, `markRead(ctx, ids)`, `markAllRead(ctx)` (an update of `read_at` only, already
  granted), ledgered.
- **`ui`:** `NotificationCentre`, the panel the bell opens (unread first, each item a link, mark read, mark all read,
  an empty state; a disclosure, not a modal; keyboard and screen-reader checked), and `NotificationPreferences`, a
  form over `ntf.user.channels` per class, with the mandatory classes shown locked and quiet hours.
- **Channels:** in-app first; email through the EMAIL port once PR-FBX-998's SMTP adapter ships, with the routing and
  quiet hours already in `notify`.

**Size:** about 1,300 lines, one session.

## 7. Part (1): product, branch and role levels (written 21 Dec 2026; R1-D-516; owner question #320)

**Built 22 Dec 2026** (R1-D-525; owner answer #320 accepted the plan as written). The write rule the plan left open is
owner question #324, accepted on 22 Dec 2026 (R1-D-526): BRANCH only for the caller's branches; PRODUCT and ROLE
for any id of the tenant.

**What exists:** the chain PLATFORM → PLAN → BRAND → TENANT → ENTITY → UNIT → USER (`resolve.ts`,
`@infrabyx/contracts/tiers`), with UNIT an organisation unit, department or function (PR-042), several units
resolving outermost first; `setting_value` (config/0001) and `setting_version` (config/0007) check the tier list
and the scope rule per tier; `explain` names the tier that supplied a value.

**Plan** (`contracts`, `config` minors; migration `config/0009`, expand-only):

- **Tiers:** PRODUCT, BRANCH and ROLE, in that order between ENTITY and UNIT, so the chain reads PLATFORM → PLAN →
  BRAND → TENANT → ENTITY → PRODUCT → BRANCH → ROLE → UNIT → USER. PRODUCT is the lender's product (a loan
  product's code), BRANCH a branch of the entity, ROLE one of the person's roles; all three are tenant-scoped and
  need `tenant_id` like ENTITY.
- **Opt-in per key**, as UNIT is: `productOverride`, `branchOverride`, `roleOverride` on `SettingDef` (and in
  `settings-tree.yaml`); a key that does not declare one refuses that tier (`tierAllowed`), so no existing key
  changes meaning.
- **Several roles:** a person can hold more than one; each held role with a row is consulted in the order the
  product's `ResolutionScope.roleIds` gives, and the floors and `tightenOnly` rules apply to each step, so the
  strictest permitted value wins for a tighten-only key; for any other key the last role in the given order wins
  (the product orders roles from least to most specific). At most 8 roles, as for units.
- **Migration `config/0009`:** widen the `tier` checks of `config.setting_value` and `config.setting_version`
  (drop and re-add the named constraints with the three tiers added; expand-only, no row changes) and the scope
  rule (`tenant_id` and `scope_id` not null for the three).
- **RLS:** unchanged in shape: the tenant policy covers the new tiers because they carry `tenant_id`.
- **`explain`:** names the tier and the scope id (`PRODUCT:<code>`), and lists every consulted step.
- **Tests by IPB ID:** IPB-07-38 (the chain order, each tier opt-in, several roles in order, tighten-only across
  roles), RLS (another tenant's product rows unseen), the effective-dated versions at the new tiers, the migration
  lint and checksums. **Size:** about 1,000 lines, one session.

**Owner decisions needed (question #320, defaults as written):** (1) the order PRODUCT → BRANCH → ROLE between
ENTITY and UNIT; (2) opt-in per key; (3) several roles in the order the product gives, strictest wins for
tighten-only keys; (4) `contracts` minor: `SettingTier` gains three members, which a product with an exhaustive
`switch` over it must handle (a compile error, not a runtime change), so it is called out in the changeset.
