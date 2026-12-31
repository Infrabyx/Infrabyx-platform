# @infrabyx/hlp

## 1.12.0

### Minor Changes

- c1de2fb: Bank payouts, step 4, off: the screens for the list, the approval, the stop and the differences with the bank's statement. R1-D-785; guide §7qj.

## 1.11.0

### Minor Changes

- 4c007b3: The vendor of a service chosen in the settings (`int.connections.<service>`, two people), `@infrabyx/connectors/connections`, and the page "Connections" (R1-D-760, R1-D-761; guide §7pq). While nobody has chosen, nothing is different.

## 1.10.0

### Minor Changes

- 5d59a4a: Help for the reset of second factors by the platform (R1-D-661).

## 1.9.1

### Patch Changes

- 2bb7ef2: Help entries for incidents at the provider (PR-FBX-111, R1-D-653).

## 1.9.0

### Minor Changes

- ed1c740: Help entry `hlp.approvals.checker_list` (R1-D-630).

## 1.8.0

### Minor Changes

- 3238634: `ExportServiceOptions.personalWorkspace`: the only member of a workspace made for one person may make a full export without a second `ORG_OWNER`, by passing their own MFA step-up (at most 300 seconds old) to `request`. Off until a product gives the function; the platform checks the membership itself (PR-LD-21, R1-D-599; guide §7ls). The person is told by e-mail: `personalWorkspace.tell`, `notifySoleMemberExport` and the class `export.sole_member`.

## 1.7.0

### Minor Changes

- fb39de4: One register of what people ask about their own data (`RightsRequests`): access, correction, erasure, nomination and grievance, with two dates, a desk, reminders and a summary. It never deletes or sends anything. Off until a product builds it. Migration `consent` 0009; settings `priv.requests.answer_days` and `priv.requests.outer_days`; events `RightsRequestReceived` and `RightsRequestClosed`. PR-EQ-026 (1); R1-D-587; guide §7lh.

  `WorkflowTimers`: a timer that is set again while it fires keeps its new time; before, it could be marked as fired and never run.

## 1.6.0

### Minor Changes

- e40a59c: Security (R1-D-592; guide §7lm): the checks of text that people outside the product write read it as a browser does.

  - `notify`: a tenant's own HTML email. A template that uses unusual spaces or character references to hide something is refused when it is proposed, and an active one stops its delivery. The person who proposed it and the organisation's administrators are told, in the Work Inbox or, without one, in the app (migration `notify` 0011).
  - `brand`: the SVG logo cleaner drops styles that load a file through an escape, a split word or `image-set`.
  - `testing`: `markupCorpusCases("html" | "svg")`, for every field of yours that takes such text. `cms` runs it and needed no change.
  - `contracts`: `ResolvedTemplate.source`, optional. `hlp`: the entry `hlp.notify.template_refused`.

## 1.5.0

### Minor Changes

- 5b2c685: Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

## 1.4.0

### Minor Changes

- 551b4f4: Time-limited elevation for platform staff (PR-EQ-028): `StaffElevation` (request, approve, decline, end, open, list), `assertHardwarePasskey`, `KernelContext.elevationGrantId`, the kernel's check on every transaction with the options `requireStaffElevation` and `elevatedActions` (off by default), the event `StaffElevationGranted` and the mandatory notice class `staff.elevation` (migration 0043). R1-D-560; guide §7kr.

## 1.3.0

### Minor Changes

- ae1f30e: Help entries for the new notification classes and the preferences form: `hlp.notify.approval.decided`, `hlp.notify.settings.change_scheduled`, `hlp.notify.settings.change_effective`, `hlp.notify.quiet_hours` and `hlp.notify.digest` (R1-D-511).

## 1.2.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

## 1.1.2

### Patch Changes

- 3e918a9: Templates item (e), obligation tasks (R1-D-333; LDC-71). `workflow`: `ObligationLibrary` (`import`, `schedule`, `recordEvent`, `complete`, `obligations`, `tasks`, `rows`) with migration `0008_obligation.sql` (expand-only: `workflow.obligation`, `workflow.obligation_task`, RLS forced), and the vocabulary `Recurrence` with `nextDue` and `eventDue`: once, daily to annual on the financial year, event ± a span, and LDC-71's interval of a count and a unit (hours, days, weeks, months, years; business days with a `BusinessCalendar`). A filed frequency or responsible value missing from the product's reviewed tables is refused, named, never guessed. `hlp`: `hlp.obligation.list`, `hlp.obligation.task_due`.

## 1.1.1

### Patch Changes

- 51f612d: Two help entries for checklists: `hlp.checklist.run` and `hlp.checklist.item_not_met` (R1-D-326).

## 1.1.0

### Minor Changes

- 0ce89ca: Udofin PR-UDF-080 (R1-D-269): new public help entry `hlp.int.storage_integrity` ("File failed its safety check"), the help key of `IPB-STOR-005`: the file no longer matches the saved copy, so it was not opened or used, and trying again will not help.

## 1.0.1

### Patch Changes

- 955cc67: TallyPrime agent key notices (owner answer #139 (1); R1-D-186). `TallyAgentService.sendKeyNotices(ctx)` tells the tenant's administrators on day 80 and again on day 85 of an agent's key, once each, through the new platform notification class `accounting.agent_key_expiring` (mandatory, in-app and email); `TallyAgentView.keyNoticeDay`; `TALLY_AGENT_KEY_NOTICE_DAYS` and `TALLY_AGENT_KEY_NOTICE_CLASS`. From day 90 the gateway's 403 says how to re-enrol (`keyExpiredDetail`). Migration `connectors/0009` (expand-only): `tally_agent.key_notice_day`. Help entry `hlp.notify.accounting.agent_key_expiring`.

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

## 0.1.0

### Minor Changes

- e8e83cb: The help system for PL5 (IPB-07 §07.3.4–§07.3.5):

  - **Registry:** the glossary entry schema and registry loader, with popover content resolved per locale (falling back to Hindi, then English).
  - **Public glossary:** published public entries only (`@IPB-07-AT-17`).
  - **`infrabyx-hlp lint`:** reports `IPB-HLP-001` to `004` (`@IPB-07-AT-02`, `@IPB-07-AT-15`). It collects keys from components, the settings tree, the error catalogue and the notification catalogue.
  - **Tours:** at most seven steps, never on a regulated step, resumable where skipped (`IPB-TUT-003`, `@IPB-07-AT-19`).

  The package stays private until the PL5 gate.

- b7de3c6: PL5 session 7: the platform help registry ships with the package (`registry/<module>.yaml`, `PLATFORM_REGISTRY_DIR`, `@infrabyx/hlp/registry/*`), with an entry for every help key the platform packages use. `hlp-lint` now counts only quoted `hlp.*` literals in code (expressions such as `v.help` and comment lines are not keys) and `help_key:`/`help:` fields in YAML and JSON, skips generated files and quoted key prefixes ending in a dot (`"hlp.web.field."`).
- b50922c: PL5 session 8a: the platform registry gains the `studio` module (`hlp.studio.*`, internal): the help of every Studio screen field.

### Patch Changes

- 1076df2: PL5 session 8b: help entries for the Policies, Consent texts and Feedback screen fields (`hlp.studio.*`).
- f1da214: PL5 session 9: the `hlp.studio.persona` help entry (the reference console's fixture sign-in).
