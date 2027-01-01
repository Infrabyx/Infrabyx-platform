# @infrabyx/config

## 1.62.0

### Minor Changes

- 27af0f4: PR-124: `HubSilence` tells the product's own staff when the Operations Hub has not answered for some days (setting `int.hub.silence_days`, 1 to 30, 7 at first). It changes no licence and tells no client. Off until a product runs it. Migration `tenancy/0072`. R1-D-836; guide §7rv.

### Patch Changes

- c35652a: PR-UDF-178: `LedgerCuts` ends the oldest part of the audit ledger, off. Whole days go up to a signed anchor, after eight years at least; two people of the platform's staff decide, and any legal hold stops it, also in PostgreSQL: of `LegalHolds`, of `consent` and of `trust`. `verify` compares what went with what the ledger says. `AuditService.verify`, the anchors and the restore drill begin at the last cut; `verifyAgainstAnchor` takes the anchor to begin from. `beginsAfter` says where the ledger begins. `retiredAnchorKeyIds` names the anchor keys of before. `@infrabyx/audit` now depends on `@infrabyx/tenancy`. Migrations `audit/0018`, `consent/0011`, `trust/0006`. R1-D-826; guide §7rl.
- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [65b0e32]
- Updated dependencies [a158c8f]
- Updated dependencies [c35652a]
- Updated dependencies [a158c8f]
- Updated dependencies [368f6a6]
- Updated dependencies [7d499ec]
- Updated dependencies [1891651]
- Updated dependencies [27af0f4]
- Updated dependencies [c637577]
- Updated dependencies [acedfdc]
- Updated dependencies [368f6a6]
- Updated dependencies [667fd17]
  - @infrabyx/contracts@1.126.0
  - @infrabyx/crypto@1.33.0

## 1.61.0

### Minor Changes

- ec2d968: PR-UDF-179: a daily job deletes messages (`MessageCleanup`) and sent envelopes of every outbox (`OutboxCleanup`) that are older than the product's days. Off: it needs the setting `trust.cleanup.decisions` and the same decision in code. A year at least; the first run counts only; the product names what has to stay. `LEGAL_HOLD_RESOURCES` has two more: `notify.notification` and `outbox`. Migrations `tenancy/0066`, `notify/0017` and `notify/0018`. R1-D-806; guide §7qz.
- 9e8c673: Two people release `kill.payouts`; one still turns it on. `FlagAdmin.set` answers `pending` for the release and needs `approvals` and the action `FLAG_RELEASE_ACTION`. The record of a payout is kept 10 years. Migrations `config/0019`, `connectors/0035`. R1-D-803; guide §7qx.
- 30d4421: Bank payouts through Cashfree, step 1: `CashfreePayouts` of `@infrabyx/connectors/payouts`, off (`int.payouts.cashfree.enabled`) and never tried. New: `PAYOUT_ACTION`, `payoutApprovalPayload`, `PgPayoutRecordStore`, `startCashfreePayoutsStub`. `PAYOUTS` is REGULATED by default. Migration `connectors/0032`. R1-D-782; guide §7qg.
- 6353dd0: Bank payouts, step 2, off: limits with ceilings that are zero until the owner names them, a receiver whose name the bank confirmed, a day's wait after a changed account, and a stop that one person presses and two release (`PayoutStop`). Migration `connectors/0033`. R1-D-783; guide §7qh.
- 755a3a6: PR-UDF-181: a product can keep the record that a sign-in code was asked for up to 400 days (`int.identity.customer.retention.challenge_hours`, now at most 9600; default 24 as before). Above 720 hours `CustomerSignInRetention` takes out what the check of the code needed, so only the record stays. The new setting `int.identity.customer.retention.signed_out_record_days` (0 to 400, default 0) keeps the record of a signed-out browser apart from the days in which it counts as known. A legal hold keeps such a record (`connectors.customer_otp_challenge` in `LEGAL_HOLD_RESOURCES`). Migration `connectors/0036` (two indexes). R1-D-816; guide §7rc.

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0
  - @infrabyx/crypto@1.32.1

## 1.60.0

### Minor Changes

- f8f79a2: Two ways to Claude (PR-OH-52): `anthropic_direct` (US or GLOBAL, public and internal data only; off), and `bedrock_claude_in` for profiles that begin with `in.`, which starts only when the account keeps no data in both Indian regions. A monthly limit for each caller, prices with their day, the cost of cached tokens and batches, `effort`, and a refusal or a cut-off answer as results of their own. **Changed for Bedrock:** only a model id with its maker or an `in.` profile is accepted, no ARN, and the role needs two more read permissions. Migration `ai/0008`; three settings. A notebook no longer keeps an output that was refused or cut off. R1-D-787; guide §7ql.
- 1ab1591: **`contracts`:** the port `VOICE_AGENT` for a call that an AI holds (PR-EQ-1008; ADR-0025), with `FakeVoiceAgent` and `voiceAgentContractCases` and no provider; `latestFxRates` and `fxUnitRate` for the FX port (PR-EQ-1006); `borrowerStep` on `PledgeRecord` and `LienRecord` while the borrower's code is awaited (PR-UDF-1005 (2)). **`connectors`:** `@infrabyx/connectors/dispatch` with `ByHandDispatch`: a person prints and posts a letter and writes down its number, the news and the scans (PR-EQ-1010). **`config`:** `int.dispatch.by_hand.enabled`, off. **`crypto`:** `DocumentAddresses` gives a short-lived address for a text or PDF that is no stored object, for one client (PR-FBX-2002). R1-D-794; guide §7qr.

### Patch Changes

- 5f40da2: Points that waited for counsel or a chartered accountant are decided by the owner and marked `[OWNER-DECIDED 30 Dec 2026, on research]`. Comments, notes and source texts only; no behaviour changes and nothing is switched on. R1-D-792.
- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/crypto@1.32.0

## 1.59.1

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/crypto@1.31.2

## 1.59.0

### Minor Changes

- f440c6b: CKYC search and download under the registry's version 2.0 through Digio (`digio-ckyc`; `ckycDownloadStart`, `ckycDownloadFinish`), and Cashfree as a second provider for account aggregators (`cashfree-aa`). Both off and never tried. Two new settings, no migration. R1-D-776, R1-D-777; guide §7qb, §7qc.

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/crypto@1.31.1

## 1.58.2

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0

## 1.58.1

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/crypto@1.30.2

## 1.58.0

### Minor Changes

- 4c007b3: The vendor of a service chosen in the settings (`int.connections.<service>`, two people), `@infrabyx/connectors/connections`, and the page "Connections" (R1-D-760, R1-D-761; guide §7pq). While nobody has chosen, nothing is different.
- 4c007b3: `ExperianBureau`, `EquifaxBureau`, `CrifBureau` and `creditBureaus`: the frame of a credit bureau, whose interface the lender brings as a `BureauDialect`. All off. The record of a pull now names its `bureau` (R1-D-759; guide §7ps).
- 4c007b3: The KYC router takes the workspace's choice (`chosen`, `takenBy`). An answer of a vendor that is not JSON is refused without its text, in every adapter. `CashfreeKyc`: a second check of a PAN, a face and a photo, off (`int.kyc.cashfree.enabled`) and unproven (R1-D-758; guide §7pr).

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/contracts@1.119.0
  - @infrabyx/crypto@1.30.1

## 1.57.0

### Minor Changes

- dadf398: `odt` as a render format, off: `SofficeOdtConverter` runs LibreOffice in a worker of the product (PR-UDF-094, R1-D-755; guide §7pm).
- dadf398: A new port FILE_ENCRYPTION with the adapter `openpgp`, off: a file that only one counterparty can open. The product installs `openpgp` 6.3.2 itself (PR-FBX-114, R1-D-757, ADR-0023; guide §7po).
- dadf398: A tenant's own encryption key for its sealed fields, off: `TenantKeys`, and `tenantKeyStatus`, `startKeyImport` and `finishKeyImport` in the KMS port; `RightsRequests` takes the tenant's key as `cryptoIn`. Migration `tenancy/0060` (PR-FBX-917, R1-D-754; guide §7pl).

### Patch Changes

- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
  - @infrabyx/contracts@1.118.0
  - @infrabyx/crypto@1.30.0

## 1.56.0

### Minor Changes

- d9345d5: A tenant marks a setting "needs two people": `org.settings.two_people.<key>`, set by one person and taken off by two (PR-LD-67, R1-D-741; guide §7oy). Migration `config/0018`; run `infrabyx-migrate --settings` after it. `approvalActions` may stand on any key that is not locked.

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
  - @infrabyx/contracts@1.117.0
  - @infrabyx/crypto@1.29.0

## 1.55.0

### Minor Changes

- e9049b0: A setting may have its own value for one client, customer or lender (`client_override`, tier `CLIENT`), from a day on (`startOfDay`); only for a key with a range and maker-checker. No key uses it; migration `config/0017` (common part C6, R1-D-727; guide §7on).
- e20f497: One product signs in at another and asks about one company (PR-OH-48 part 2, R1-D-738; guide §7ow): `MachineAsker`, `MachineGuard`, `applyKeycloakMachineClient`, `ProductLinks`, `FakeMachineIssuer`. Off (`int.machine_links.enabled`), and for Finbyx and `directory.professional:read` alone. Migration `tenancy/0058`.

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/contracts@1.116.0
  - @infrabyx/crypto@1.28.0

## 1.54.0

### Minor Changes

- 62cef3b: Two settings, both empty: `org.calendar.days.{calendar}` for a list of holidays and `org.calendar.entity` for the lists of a company; `calendarFor` reads them (C5, R1-D-724; guide §7ok).
- f0e17b9: A bucket class `TRANSIENT` for regulated files that are needed for 1 to 30 days, and `TransientFiles` (`@infrabyx/connectors/transient`), which notes why a file may lie there, asks for a legal hold before every removal, copies a held file to `REGULATED` first and ends the life of the others (PR-UDF-169; R1-D-717; guide §7og). Off: it takes no file before the owner's decision for a product. Migration `connectors/0031`.
- 62cef3b: `@infrabyx/config/security-headers` (C1, R1-D-723): `pageSecurity` gives a page its nonce, content policy and security headers, `apiSecurityHeaders` is the same for an API, and `checkSecurityHeaders` is a test that every product can run against its started app. Nothing changes until you call them (guide §7oj).
- 786f7d8: `pol.grievance.intermediary_resolve_days` is 7, no longer 15, and `pol.grievance.intermediary_removal_hours` (36) is new; both are locked to the IT Rules, 2021, as amended from 20 Feb 2026 (PR-LD-60, R1-D-732; guide §7os). Two more periods of the same rules have a key that may be shortened and never made longer: `pol.grievance.intermediary_order_hours` (3) and `pol.grievance.intermediary_urgent_removal_hours` (2). A `REGULATORY_FLOOR` number can now carry `lawLines`: each period a law has set, with its first day and source; the registry answers with the line in force (R1-D-737).

### Patch Changes

- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
  - @infrabyx/contracts@1.115.0
  - @infrabyx/crypto@1.27.0

## 1.53.0

### Minor Changes

- 6c79074: A database address names one server, and that is the one `pg` calls (PR-LD-55, security; R1-D-706). `databaseConnection` and the guard `db-tls` refuse `host`, `hostaddr`, `port`, `user`, `db`, `dbname`, `database`, `options`, `service`, `servicefile`, `passfile`, `target_session_attrs` and `load_balance_hosts` behind the "?", in any case of letters, and an address that names no server. New: `targetNamesIn` and `namesServer`.

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [282f5f2]
- Updated dependencies [b5977d6]
  - @infrabyx/contracts@1.114.0
  - @infrabyx/crypto@1.26.0

## 1.52.3

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/crypto@1.25.1

## 1.52.2

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0

## 1.52.1

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0
  - @infrabyx/crypto@1.24.3

## 1.52.0

### Minor Changes

- cb115e1: The setting `trust.erasure.decisions`, empty: no erasure is switched on. `platformSettingAuthors` names who changed a platform setting (R1-D-667).
- f52be71: The setting `connectors.intake.decisions`, empty (PR-FBX-104, R1-D-675).

### Patch Changes

- 1f91abd: A migration says what an erased workspace leaves in the tables of this package. Off until the owner's yes (PR-LD-20, R1-D-674).
- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/crypto@1.24.2

## 1.51.0

### Minor Changes

- 2315067: `databaseEnv` and `databaseConnection`: an app that names a database and no checked TLS does not start from staging up (PR-LD-51).
- 807403f: `a11y.text.scale` can be set for an organisation, as the theme and the density can (PR-LD-40).
- 4333eb1: An `ORG_OWNER` too sets theme, density and text size for the organisation (PR-LD-47).

### Patch Changes

- Updated dependencies [807403f]
- Updated dependencies [b4b7170]
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.50.0

### Minor Changes

- 5d59a4a: `SettingsService.unusableCheckerList`: what is wrong with a stored list of checkers that nobody can meet. The key `mc.checker_roles.settings_setting_change` has an entry of its own, which the platform's removal action may clear; run `infrabyx-migrate --settings` (R1-D-660).

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/crypto@1.24.0

## 1.49.0

### Minor Changes

- b7c5246: `approvalActions` on a key under maker-checker: the settings guard accepts an approved request of these actions too, and `scheduleApproved` is open to such a key (PR-FBX-1011, R1-D-648). Migration `config/0015`; then run `infrabyx-migrate --settings`.

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0

## 1.48.0

### Minor Changes

- 7d4254e: The organisation's administrator can set the theme (`a11y.display.theme`) and the row height (`ux.density`) as the first value for its people or a unit, the platform's administrator for everybody (PR-LDC-81, R1-D-639).

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/crypto@1.22.19

## 1.47.0

### Minor Changes

- 687f5d7: Three settings for customers' second factors (R1-D-636): `int.identity.customer.factors.enabled` (off), `.mfa_hours` and `.reset_wait_hours`.
- 6547968: The setting `int.identity.customer.retention.signed_out_key_days`: 0 to 30, 30 by default (#358, R1-D-637).

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
  - @infrabyx/contracts@1.105.0
  - @infrabyx/crypto@1.22.18

## 1.46.0

### Minor Changes

- ed1c740: A list of checkers that names none of the possible roles of its action is refused when it is saved (R1-D-630). A gateway wrapped by hand must pass `checkerListProblem` through. Guide §7mp.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/contracts@1.104.0
  - @infrabyx/crypto@1.22.17

## 1.45.0

### Minor Changes

- 10f4461: Security (PR-EQ-054 (2)): the approval policy tells "nobody set it" from "it could not be read". A tenant's `mc.*` setting that cannot be read, or whose stored value is not usable, now refuses the request, the decision or the run; before, the platform's own rule was used and an organisation's stricter one dropped. One failing timer no longer keeps the others waiting. `explain` of `@infrabyx/config` marks a stored value that was left out only because it is looser. R1-D-627; guide §7mm.

## 1.44.0

### Minor Changes

- ca48272: A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/crypto@1.22.16

## 1.43.0

### Minor Changes

- c7b9e2b: `TesseractOcr` in `@infrabyx/connectors/ocr` reads the text in pictures and scans, in English and Hindi, inside the product, with limits of time and memory for each page (PR-OH-39 with PR-LD-09). A page that could not be read is `UNREADABLE`, never an empty one. It needs four optional packages, and is off until `ai.ocr.tesseract.enabled` is set. Guide §7mi.

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/contracts@1.102.1
  - @infrabyx/crypto@1.22.15

## 1.42.0

### Minor Changes

- a3b7c0c: A tenant's own field needs a checker only when it holds personal data (owner answer #353). A field that looks like personal data cannot be classed `none`; a field for an Aadhaar number, a password, a PIN or a one-time code is refused. Migration `config/0014`, then `infrabyx-migrate --settings`. Guide §7mg; R1-D-619.
- a3b7c0c: Fields that a tenant adds to a record type (PR-LD-07): `@infrabyx/contracts/custom-fields` checks definitions, changes and values; the settings service refuses a wrong definition of `cst.custom_fields.<record_type>` and the removal of a field in use; `@infrabyx/ui/form` draws them (`CustomFields`, `customFieldSummary`). `Field` takes `min` and `max`. No migration. Guide §7mg; R1-D-614.

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/crypto@1.22.14

## 1.41.0

### Minor Changes

- f83bfb0: `EndpointLimits`, `endpointLimits` of `createEgress` and `ipAllowed` (Operations Hub PR-OH-33). `SettingsService.scheduleApproved` schedules a value that a product's own approval decided (Finbyx PR-FBX-103); a key with `minNoticeDays` no longer changes at once through `set`; a `date` setting refuses a day that does not exist (PR-FBX-107). `TenantSelfServeCreated` and `TenantBootstrap.openSelfServe` (LawDocs PR-LD-16).

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/contracts@1.101.0
  - @infrabyx/crypto@1.22.13

## 1.40.6

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/crypto@1.22.12

## 1.40.5

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/crypto@1.22.11

## 1.40.4

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/crypto@1.22.10

## 1.40.3

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/crypto@1.22.9

## 1.40.2

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/crypto@1.22.8

## 1.40.1

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/crypto@1.22.7

## 1.40.0

### Minor Changes

- 92f49a4: A refused, cancelled or expired approval request closes its waiting setting version in the same transaction, and `createWorkflow({ onClosed })` tells the product (PR-EQ-041). `changeAt` on a setting names other roles for a tier, such as UNIT (PR-EQ-039). `setIn` also takes a person's own USER value; `null` goes back to the inherited one (PR-EQ-046). R1-D-585; guide §7lf.
- 92f49a4: A third density, `spacious` (rows 56 px, controls 52 px, text unchanged), for a product that offers it with `withSpaciousDensity`, `spaciousHref` and `offerSpacious` (PR-EQ-032). Migration `config` 0013 lets a saved table layout hold it. R1-D-586; guide §7lg.

## 1.39.0

### Minor Changes

- 80b1db0: Security (owner answer #347). Guide §7lo; R1-D-594. Migrations `config` 0012 and `tenancy` 0048.

  `SettingsService` and the database guard: for a key where only switching off needs a checker, `false` needs one whenever the setting is on at that moment, stored or by default. A version that is due and another role's value count as well, and `setInitial` refuses such a `false`.

  `StaffKeys`: a passkey added to a staff account and removed again between two reads is announced too, from Keycloak's own events (`passkeyEventsOf`; `applyRealm` turns them on in a staff realm). New warning `key_events_off`.

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/crypto@1.22.6

## 1.38.0

### Minor Changes

- fb39de4: One register of what people ask about their own data (`RightsRequests`): access, correction, erasure, nomination and grievance, with two dates, a desk, reminders and a summary. It never deletes or sends anything. Off until a product builds it. Migration `consent` 0009; settings `priv.requests.answer_days` and `priv.requests.outer_days`; events `RightsRequestReceived` and `RightsRequestClosed`. PR-EQ-026 (1); R1-D-587; guide §7lh.

  `WorkflowTimers`: a timer that is set again while it fires keeps its new time; before, it could be marked as fired and never run.

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/crypto@1.22.5

## 1.37.0

### Minor Changes

- 1b24281: An approval level may name the legal entity whose officer decides it (`entityRef`), up to ten levels, and a delayed approval may run in its approver's name (`runDelayedAs: "approver"` with `approverNow`); both off until a product names them. Migrations `tenancy` 0046 and 0047. An executor's `ConflictError` in a timer's run is now retried and reported. PR-OH-22, PR-OH-24; R1-D-582, R1-D-583; guide §7ld.

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0
  - @infrabyx/crypto@1.22.4

## 1.36.2

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/crypto@1.22.3

## 1.36.1

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/crypto@1.22.2

## 1.36.0

### Minor Changes

- 5b2c685: Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.35.0

### Minor Changes

- c6de14b: A customer can add a second login to the account and remove one again (PR-EQ-013): `startLoginLink`, `confirmLoginLink`, `startLoginUnlink`, `confirmLoginUnlink`, `secondLogin`; `CustomerOtpSender.notice` and `noticeClasses`. Off until `int.identity.customer.second_login.enabled`. Migration `connectors` 0019 must run before this version starts: every customer sign-in reads its table. R1-D-557; guide §7ko.
- 860c06b: A refused setting change is recorded (`settings.setting.refused`, `recordRefusal`; PR-UDF-143); `digestEntries` reads what an in-app digest carried (migration 0010; PR-FBX-1005 (b)); `NotificationPreferences` has a table layout with groups (PR-FBX-1006). R1-D-564; guide §7kv.
- cf611ea: DPoP proofs on a server (`createDpopKey`, `createDpopProof`, `sealDpopKey`, `openDpopKey`; PR-EQ-011); the EMAIL adapter `mailpit` for the local stack, off until the new setting `int.email.mailpit.enabled` is on, and the fakes `RecordingSms` and `RecordingEmail` (PR-EQ-014); `ldJson` (PR-EQ-017). R1-D-563; guide §7ku.

### Patch Changes

- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [cf611ea]
- Updated dependencies [551b4f4]
  - @infrabyx/contracts@1.89.0
  - @infrabyx/crypto@1.22.0

## 1.34.6

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/crypto@1.21.6

## 1.34.5

### Patch Changes

- 3904728: `SettingsService` stores a templated setting under the key you pass, not under the template's name (R1-D-550; guide §7ki).

## 1.34.4

### Patch Changes

- f6cb4a5: **Security:** a guard in the database on settings (Equator PR-EQ-030; R1-D-548; guide §7kg).

  - Migration `config` 0010: once you load your rules, PostgreSQL refuses a value for a locked setting, and a value for a setting under maker-checker that names no approved request, whatever statement writes it. A scheduled or active version is held to the same rules. Until then nothing changes.
  - `infrabyx-migrate --settings <module>` loads the rules from your `settingsRegistry` after the migrations. `syncSettingGuard` and `settingGuardStatus` in `@infrabyx/config/settings` do the same from code and compare the stored rules with your registry.
  - `SettingsService.activateDue` activates the other due values when one fails, and then throws. It withdraws a scheduled value that no checker approved if its setting needs a checker by then. Before, it took effect. Until it is withdrawn, reads no longer count it.

## 1.34.3

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/crypto@1.21.5

## 1.34.2

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/crypto@1.21.4

## 1.34.1

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/crypto@1.21.3

## 1.34.0

### Minor Changes

- 16f53c0: `SettingDef.checkerLevels` (FinbyxCl PR-FBX-987, R1-D-533): in place of `checkerRole`, a key under maker-checker can name 1 to 5 approval levels, decided in order, each with 1 to 16 roles (any one decides) and 1 to 3 distinct checkers. They are passed as the approval request's `levels`, so they only narrow the action's checkers. `definitionErrors` checks them, the registry YAML takes `checker_levels`, and `attention()` lists them. Opt-in per key: a key without them behaves as before.

### Patch Changes

- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/crypto@1.21.2

## 1.33.0

### Minor Changes

- c4c3bdb: Events take any context trace ID (FinbyxCl PR-FBX-984, R1-D-528). A W3C trace ID is kept, in lower case. Any other ID, such as a request ID, maps to the first 32 hex digits of SHA-256 over `trace:<id>`. The audit ledger keeps the ID as sent. Before this, such a change failed. `eventTraceIdOf` gives the mapping.

## 1.32.0

### Minor Changes

- 808c93e: PRODUCT, BRANCH and ROLE setting levels (PR-FBX-15 part (1), owner answer #320; R1-D-525). Migration `config/0009` (expand-only) admits them in the value, change and version tables. A key opts in with `product_override`, `branch_override` or `role_override`, and a read names its product, branch and roles: `get(ctx, key, { productCode, branchId, roleIds })`, where the branch defaults to `ctx.branchId` and roles are given in the product's order. For a tighten-only key the strictest role wins. `explain()` adds `fromScopeId` and `consulted`. A BRANCH value is written only for the caller's `branchIds`. No existing key changes meaning.

### Patch Changes

- Updated dependencies [808c93e]
  - @infrabyx/contracts@1.84.0
  - @infrabyx/crypto@1.21.1

## 1.31.0

### Minor Changes

- ae1f30e: `SettingsService` takes an optional `versionObserver` (`scheduled`, `effective`) called in the deciding or activating transaction with a `SettingVersionNotice` (version id, key, section, tier, scope, effective date, maker, checker, owner function); no values. Pass `notifySettingsNotifier` from `@infrabyx/notify` to send `settings.change_scheduled` and `settings.change_effective` (R1-D-511). See guide §7ji.
- ae1f30e: Per-user UI preferences (PR-FBX-15 plan §6.3, owner question #311; R1-D-512). Migration `config/0008` adds `config.ui_preference` (a person's small JSON values per surface and key, at most 4 KiB, forced RLS to its owner). New in `@infrabyx/config/views`: `UiPreferences` with `get(ctx, surface)`, `set(ctx, surface, key, value)` and `clear(ctx, surface, key?)`, people only, ledgered as `ux.preference.set`; a value holding a protected identifier is refused with `IPB-UX-003`; at most 50 keys per surface. `SettingsService.eraseUser` deletes the person's preferences too and reports `preferences`. See guide §7jj.
- ae1f30e: Settings for the ZeptoMail relay (owner question #313; R1-D-513): `int.email.smtp.host` (default `smtp.zeptomail.in`), `int.email.smtp.port` (587), `int.email.smtp.tls` (`starttls`), `int.email.smtp.credential_path` (the SECRETS folder, default `email/smtp`), and per tenant `int.email.sender.address` and `int.email.sender.domain` (no default). `int.email.smtp.enabled` stays off. See guide §7jk.

## 1.30.0

### Minor Changes

- 036ab54: PR-FBX-15 parts (3) and (4) (R1-D-509): `SettingDef` (and `settings-tree.yaml`) gains `class` (`REGULATORY_FLOOR`, `COMMERCIAL`, `FIXED`), `citation`, `floor`, `owner`, `checkerRole`, `uiGroup`, `levelsAllowed`, `stepUp` and `required`, checked when a registry is built. A `REGULATORY_FLOOR` value past its floor is refused at every tier with `IPB-UX-015` and the citation, and ignored on read; a `FIXED` key is written by the pipeline only; `checkerRole` becomes the change request's first approval level; a `stepUp` key needs `{ stepUp: { mfa, iat } }` within 300 seconds on `set`, `setIn`, `propose`, `submit` and `withdraw`. New: `SettingsService.attention(ctx, { withinDays })` (pending per section with their checkers, the caller's drafts, changes due soon, required keys unset at TENANT; no values) and the version stores' `openWork`. See guide §7jh.
- 1e0a398: PR-FBX-998 (R1-D-507): registers `int.email.smtp.enabled` (bool, default false, PLATFORM, `PLT_SUPER_ADMIN`, R4), the off switch of the EMAIL adapter `smtp`, until the owner picks a relay. See guide §7jf.

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [ce756f4]
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0

## 1.29.0

### Minor Changes

- 7184931: PR-FBX-15 part (2), effective-dated settings (R1-D-500, R1-D-503). Migration `config/0007` adds `config.setting_version` (expand-only; existing callers unchanged). A key may declare `effective_mode` (`immediate` by default, `next_business_date`, `next_open_period`) and `min_notice_days` (0–366) in `settings-tree.yaml`. New `SettingsService` methods: `propose`, `submit`, `withdraw`, `versions`, `valueAt`, `activateDue` and `backfillVersions` (service principal), `rejectRequest` and `applyApprovedWithdrawal` for the approvals engine; `get` and `explain` take `{ asOf }`. A change never takes effect before it is approved and its notice has run (`IPB-UX-013`); a conflicting version is refused with `IPB-UX-014`. `set` is refused for a non-immediate key. Options: `businessCalendar`, `periodCalendar`, `utcOffsetMinutes` (default 330), `scheduleActivation` and `now`. Apply the migration; nothing else changes until a key declares a mode. See guide §7jd.

### Patch Changes

- Updated dependencies [7184931]
  - @infrabyx/contracts@1.82.0
  - @infrabyx/crypto@1.20.9

## 1.28.2

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/crypto@1.20.8

## 1.28.1

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/crypto@1.20.7

## 1.28.0

### Minor Changes

- 570c90b: PR-FBX-978 (R1-D-474): what LAS needs of the collateral ports. A pledge's or lien's record carries its last action
  (`lastAction`: closure, revocation or invocation, with the request id) so a release lodged before a restart reads
  back; each line of the pledgee's and lienee's statements carries its `agreementNo`, and `pledgedLinesOfAgreement`
  reads one loan's lines; `exactPriceSnapshot` answers one date's price file and never an older one; one provider
  reference per pledge across the rails (`collateralProviderRef`, `parseCollateralProviderRef`); `MarginCallRaised`
  takes `due_immediately` for a call due at once (CF 106(1)); and two TENANT settings,
  `int.pledge_dep.pledgee_account` and `int.lien_rta.lienee_ref`. All additive; no migration; the adapters stay
  stub-shaped and off.

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/crypto@1.20.6

## 1.27.7

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/crypto@1.20.5

## 1.27.6

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/crypto@1.20.4

## 1.27.5

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/crypto@1.20.3

## 1.27.4

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/crypto@1.20.2

## 1.27.3

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/crypto@1.20.1

## 1.27.2

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0

## 1.27.1

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/crypto@1.19.1

## 1.27.0

### Minor Changes

- fde31a3: Folder profiles, restricted folders, delivery to a tenant's storage and archive retention (PR-FBX-903; R1-D-441, R1-D-443). `export`: `defineFolderProfile` and `PLATFORM_REFERENCE_V1`; restricted folders (`hr`, `legal`, `collections`) asked through `submit` by a holder of `FN:EXPORT_RESTRICTED_<CLASS>`, approved by another holder or an ORG_OWNER, sealed with AES-256-GCM under a fresh data key wrapped by the tenant's KMS key; `requestKeyRelease`, `decideKeyRelease` and `releaseKey` (once, to the requester); `registerTarget`, `decideTarget`, `activateTarget`, `disableTarget`, `listTargets`; `destination: { targetId }`, `deliverArchive`, `decideDelivery`, `completeDelivery`, `getDelivery`; options `profile`, `kms`, `restrictedKeyId`, `storageTargets`, `archiveRetentionDays`; map `REF-EXPORT-1.9`, whose verifier opens a restricted folder with `--key` and `--out`; migration `0006_targets_restricted.sql`. `contracts`: KMS purpose `export`; `RESTRICTED_FOLDER_CLASSES` and `restricted_folders` in the archive manifest; `IPB-EXP-013` to `IPB-EXP-015`. `config`: `dat.export.archive_retention_days` (TENANT, 7 to 3,650, default 30).

  export_map: REF-EXPORT-1.9

  Customer note: an archive may now hold restricted folders (HR, legal, collections), each sealed so that only the person
  who asked for it can open it, with a key released once after another person approves. The offline verifier opens one
  with `--key` and `--out`. Archives can also be delivered to your own storage once it is registered and approved.

- 8764b18: The `STORAGE_TARGET` port (PR-FBX-904; R1-D-441, R1-D-442, ADR-0020). `contracts`: `StorageTargetPort` (`describe`, `verifyResidency`, `testWrite`, `put` with a SHA-256 and write-once or a COMPLIANCE lock, `head`, `list`, `retentionInfo`), `STORAGE_TARGET_PURPOSES`, `prepareStorageTargetPut` and the refusal labels; catalogue entry `STORAGE_TARGET`. `fakes`: `FakeStorageTarget` and its fixtures. `testing`: `storageTargetContractCases`. `connectors` (`./storage-target`): `SftpStorageTarget` (`target-sftp`, the reference, through the FILE_TRANSFER SFTP client) and `S3StorageTarget` (`target-s3`, a tenant's bucket in India), both off and unproven. `config`: `int.storage_target.sftp.enabled`, `int.storage_target.sftp.allow_hosts`, `int.storage_target.s3.enabled`.

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0

## 1.26.3

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/crypto@1.18.1

## 1.26.2

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0

## 1.26.1

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/crypto@1.17.3

## 1.26.0

### Minor Changes

- 1dfa3be: The pledge, lien and price-feed ports (PR-FBX-909; R1-D-430, R1-D-433, ADR-0019). `contracts`: `PledgeDepPort`, `LienRtaPort` and `PriceFeedPort` with Part 7.3's states (`PLEDGE_TRANSITIONS`, `LIEN_TRANSITIONS`), request schemas, refusal helpers and `priceSnapshotAge`; catalogue entries `PLEDGE_DEP`, `LIEN_RTA`, `PRICE_FEED`; `collateralPersonalDataProblems` takes the identifier fields to skip. `fakes`: `FakePledgeDepository`, `FakeLienRta`, `FakePriceFeed` and their fixtures. `testing`: `pledgeDepContractCases`, `lienRtaContractCases`, `priceFeedContractCases`, `collateralSamples` and the stubs `startPledgeDepStub`, `startLienRtaStub`, `startPriceFileStub`. `connectors`: stub-shaped adapters `cdsl-las`, `nsdl-epledge` (`./pledge-dep`), `mf-central`, `cams`, `kfintech` (`./lien-rta`), `nse-bhavcopy`, `amfi-nav`, `bond-valuer` (`./price-feed`), all off and unproven. `config`: their `enabled` and `host` settings, off and empty.

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/crypto@1.17.2

## 1.25.6

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/crypto@1.17.1

## 1.25.5

### Patch Changes

- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0

## 1.25.4

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/crypto@1.16.4

## 1.25.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/crypto@1.16.3

## 1.25.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/crypto@1.16.2

## 1.25.1

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/crypto@1.16.1

## 1.25.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

  The setting `ipb.runtime.node_version` now defaults to `"24.22.3"`.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0

## 1.24.14

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/crypto@1.15.12

## 1.24.13

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/crypto@1.15.11

## 1.24.12

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/crypto@1.15.10

## 1.24.11

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/crypto@1.15.9

## 1.24.10

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/crypto@1.15.8

## 1.24.9

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/crypto@1.15.7

## 1.24.8

### Patch Changes

- c45aaa0: LDC-65 (R1-D-299; guide §7fe): `LocalFileSecrets` (adapter `local-file`, `@infrabyx/connectors/secrets`), a SECRETS adapter backed by a 0600 JSON file (default `.infrabyx/local-secrets.json`) or by memory, for a product's local stack and tests, so `seed:credentials` runs without Vault. Refused in every `APP_ENV` but `local` and `test`, and listed unproven (off by the new `int.secrets.local_file.enabled`) so the routing check refuses it in staging and above. `config` registers the setting.
- Updated dependencies [4e319d1]
  - @infrabyx/contracts@1.54.0
  - @infrabyx/crypto@1.15.6

## 1.24.7

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/crypto@1.15.5

## 1.24.6

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/crypto@1.15.4

## 1.24.5

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0
  - @infrabyx/crypto@1.15.3

## 1.24.4

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0
  - @infrabyx/crypto@1.15.2

## 1.24.3

### Patch Changes

- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0
  - @infrabyx/crypto@1.15.1

## 1.24.2

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0

## 1.24.1

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/crypto@1.14.1

## 1.24.0

### Minor Changes

- 2769b78: Registers the FILE_TRANSFER `sftp` adapter's settings (Udofin PR-UDF-071; R1-D-254, ADR-0014): `int.file_transfer.sftp.enabled` (bool, default false, PLATFORM, `PLT_SUPER_ADMIN`, R4) and `int.file_transfer.sftp.allow_hosts` (json, default `[]`, PLATFORM, `PLT_SUPER_ADMIN`, R4: the India-hosted allow-list `[{ host, residency: "IN", attestation? }]`, exact host names or IP literals; empty refuses every connection). Nothing existing changes.

### Patch Changes

- Updated dependencies [5aba118]
- Updated dependencies [2a0ea72]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/contracts@1.46.0
  - @infrabyx/crypto@1.14.0

## 1.23.1

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [beca045]
- Updated dependencies [5b1257d]
- Updated dependencies [199c930]
- Updated dependencies [27057c2]
- Updated dependencies [a702fdc]
- Updated dependencies [f3293a2]
  - @infrabyx/contracts@1.45.0
  - @infrabyx/crypto@1.13.0

## 1.23.0

### Minor Changes

- 2d543fe: PR-UDF-054 (E8; R1-D-245): four new platform settings, all `bool`, default `false`, changed by `PLT_SUPER_ADMIN` under R4. `int.esign.nsdl.enabled` (the NSDL eSign shell, whose request signing is refused until the owner approves it), `int.estamp.shcil.enabled` (SHCIL e-stamp read-back), `int.estamp.digio.enabled` (Digio e-stamp read-back) and `int.estamp.manual_paper.enabled` (physical stamp paper and franking records). No existing key changes; nothing to set for a product that does not use them.

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/crypto@1.12.0

## 1.22.3

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0

## 1.22.2

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0

## 1.22.1

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/crypto@1.9.2

## 1.22.0

### Minor Changes

- 053e16a: Borrower email with byte-identical attachments and a delivery receipt, and the verified email (Udofin PR-UDF-055; R1-D-224). `contracts`: `NotificationRequest.attachments` (`NotificationAttachment`: STORAGE key, SHA-256, file name, PDF, PNG or JPEG; at most 10), `DeliveryRecord.vendorRef` and `DeliveryRecord.attachments` (the receipt), `EmailMessage.files` (`EmailAttachment`: verified bytes, sent unchanged, only to an adapter with `attachments: "native"`), `EMAIL_ATTACHMENT_LIMITS`, `EMAIL_ATTACHMENT_MEDIA_TYPES`, `emailAttachmentTypeOf`, `attachmentExtensionFits`; optional `CustomerIdentityPort.startEmailVerification`, `confirmEmailVerification` and `verifiedEmail` (`VerifiedCustomerEmail`). `config`: the settings `ntf.email.attachments.enabled` (tenant), `ntf.email.attachments.confidential` and `int.identity.customer.email_capture.enabled` (platform), all off. `notify`: attachments read from STORAGE at send and checked (class, type, SHA-256, 10 MiB) before the adapter; the receipt in `deliveryStatus`; migration `0008_email_attachments` (two nullable columns; expand-only). `connectors`: `ses` and `brevo` take `files` and check each SHA-256 again; the verified-email capture in the customer IDENTITY adapters (`emailCapture` option, `readCustomerEmailCapture`, `CustomerAuthStore.saveVerifiedEmail` and `verifiedEmail`, optional); migration `0015_customer_verified_email` (expand-only). `testing`: the SES and Brevo stubs record each attachment's SHA-256. Everything is off by default; nothing existing changes. Apply `notify/0008` and `connectors/0015` before turning either feature on.

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/crypto@1.9.1

## 1.21.0

### Minor Changes

- 3b57c29: The GRC port and the §6.15 GRC events (Finbyx PR-FBX-51; R1-D-220; ADR-0013). `contracts/events` adds the v1 data schemas `ControlTestResultPublishedData`, `ComplianceIssueRaisedData`, `ReturnStatusUpdatedData`, `PolicyAttestedData` and `SecurityIncidentNotifiedData` with their type constants (`in.infrabyx.grc.<Event>.v1`) and enums, `GRC_EVENTS` (type, schema, idempotency fields, direction, regulated; with `EvidenceSubmitted` and `ObligationPublished`), `grcIdempotencyKey`, `grcPersonalDataProblems` (every schema refuses an Aadhaar-like number or a PAN anywhere in the data), `GRC_MASKED_ID`, `RETURN_PERIOD` and `securityIncidentClockCopy` (the OH13 copy). `contracts/ports` adds `GrcPort` on the Ecosystem Spec §9.2 generic connector contract: `listObligations({ updatedSince?, cursor?, limit? }, call?)` → `{ items: GrcObligation[], nextCursor? }` and `publishControlTestResult`, `submitEvidence`, `raiseIssue`, `notifyIncident`, `updateReturnStatus`, `recordPolicyAttestation` (the event data, `call?`) → `GrcReceipt`, with `GRC_POST_METHODS`, `GRC_REFUSALS`, `grcRefusal`, `assertGrcClass`, `prepareGrcPost`, `prepareGrcObligationQuery` and the catalogue entry (tier 2, `int.grc.`, in `R1_PORTS`). Every POST is keyed (the caller's key, else the event's own); the same key and body answer the same receipt, another body is `IPB-PORT-004`; incident updates are taken in `update_seq` order (`out_of_order`); a call above CONFIDENTIAL and any personal data are `IPB-PORT-003`. `config` registers `int.grc.generic.enabled` (false) and `int.grc.generic.host` (empty). `connectors` adds `@infrabyx/connectors/grc`: `GenericGrc` (`generic-grc`), the §9.2 REST contract to one configured host with a bearer token from SECRETS, stub-shaped where §9.2 is silent, off and unproven; its router method table and exit entry. `fakes` adds `FakeGrc`, `GrcFixtures` and `grcFakeFixtures`; `testing` adds `grcContractCases`, `grcSamples`, `grcObligations` and `startGrcStub`. No migration; nothing existing changes.

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0

## 1.20.1

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0

## 1.20.0

### Minor Changes

- ff2a74b: The STATEMENT_ANALYSIS port, its adapters and its fake (Udofin PR-UDF-048; R1-D-202; ADR-0012). `contracts` adds `StatementAnalysisPort`: `analyse({ subjectRef, inputs: [{ fiType, storageKey, sha256 }], reportPrefix }, call?) → StatementAnalysis` (`analysisId` `sta_<ULID>`, `state` `COMPLETED`, `PENDING` or `FAILED`, `report?: { storageKey, sha256 }`, `failureReason?`, `adapter`, `method`, `vendorRef`, `checkedAt`), `status(analysisId, call?)` and `handleWebhook(rawBody, headers, meta?)`, with `StatementAnalysisRequest` (strict; STORAGE references and SHA-256s only, up to 24 inputs in the report prefix's tenant, no Aadhaar-like subject reference; every field REGULATED), `StatementAnalysisResult`, `statementAnalysisResultOnly`, `STATEMENT_ANALYSIS_FAILURES`, `STATEMENT_ANALYSIS_REFUSALS`, `assertStatementAnalysisClass`, `statementInputFormat`, the catalogue entry (tier 2, `int.statement_analysis.`, in `R1_PORTS`), the `sta` id prefix and `PORT_DEFAULT_DATA_CLASS.STATEMENT_ANALYSIS = "REGULATED"`. `config` registers `int.statement_analysis.platform.enabled`, `int.statement_analysis.http.enabled` (both false) and `int.statement_analysis.http.host` (empty). `connectors` adds `@infrabyx/connectors/statement-analysis`: `PlatformStatementAnalyser` (`platform-statement`, the reference: in-platform, no vendor or egress, a checksum-summary report and nothing from a statement's content) and `HttpStatementAnalyser` (`http-statement`, a vendor-neutral HTTP alternative, every vendor shape stub-shaped), both off and refusing `handleWebhook` `unsupported`; `StatementAnalysisStore`, `PgStatementAnalysisStore`, `MemoryStatementAnalysisStore` and the migration `0014_statement_analysis.sql` (`connectors.statement_analysis`, forced RLS, hashes and references only, 24 hours); keyed retries answer the same analysis with one analyser call and the key with another request is `IPB-PORT-004`; an input outside the REGULATED class, or a call class other than REGULATED, is `IPB-PORT-003` before any analyser call, and the router's method table refuses an instance that cannot carry REGULATED. `fakes` adds `FakeStatementAnalysis` (its webhook signed with the approved C-22 profile under a development key), `signFakeStatementAnalysisNotification`, `fakeStatementAnalysisWebhookKeys` and `StatementAnalysisFixtures`; `testing` adds `statementAnalysisContractCases`, `statementAnalysisFakeFixtures`, `contractStatement`, `startStatementAnalysisStub` and the ESLint plugin's port default. Run `infrabyx-migrate` for `connectors/0014` if you wire the adapters' PostgreSQL store.

### Patch Changes

- Updated dependencies [82dc7ef]
- Updated dependencies [1cdbf0f]
- Updated dependencies [2f9d3f8]
- Updated dependencies [b0e0b72]
- Updated dependencies [9e626ef]
- Updated dependencies [aac1c2c]
- Updated dependencies [d58d5f0]
- Updated dependencies [dbaecff]
- Updated dependencies [80a843a]
- Updated dependencies [1cdbf0f]
- Updated dependencies [ff2a74b]
- Updated dependencies [d35f7e9]
  - @infrabyx/contracts@1.37.0
  - @infrabyx/crypto@1.7.0

## 1.19.0

### Minor Changes

- 4af2688: Owner answer #132 (4) and (5) (R1-D-187). A reveal names a purpose code (`RevealRequest.purposeCode`; `RevealRule.purposeCodes`, default `REVEAL_PURPOSE_CODES`; refused `purpose_code_invalid`), recorded as the business id `purpose:<code>`. Refused reveals are kept as security audit events in `audit.security_event` (migration `audit/0012`; `PgSecurityEvents`, `SecurityEventSink`), outside the business ledger, never with the value; the threshold-th refusal of one principal within the window raises `RevealRefusalsRepeated` (settings `rules.reveal.refusal_alert_threshold`, `rules.reveal.refusal_alert_window_minutes`). A `revealRule` now requires `securityEvents`, `refusalCounter` and `outbox`. `defineRulesRevealContract` sends a purpose code and checks its refusal.

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/crypto@1.6.2

## 1.18.1

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/crypto@1.6.1

## 1.18.0

### Minor Changes

- 3e69471: TallyPrime settings (PR-FBX-46, R1-D-178): `int.accounting.tally.enabled` (TENANT, off, R4), `int.accounting.tally.poll_timeout_seconds` (25, 1 to 55) and `int.accounting.tally.job_expiry_days` (7, 1 to 30).

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0

## 1.17.0

### Minor Changes

- 34f5e49: Inbound mail replies (PR-LDC-50, R1-D-177): `ntf.reply.enabled` (TENANT, off, R4), `ntf.reply.domain` (TENANT, empty, R4) and `ntf.reply.token_days` (TENANT, 30, 1 to 90).

### Patch Changes

- Updated dependencies [34f5e49]
  - @infrabyx/contracts@1.33.0
  - @infrabyx/crypto@1.5.18

## 1.16.0

### Minor Changes

- 6bb68c1: Four settings for web snapshots (PR-LDC-40, R1-D-176): `int.egress.governed.enabled` and `int.web_snapshot.enabled` (PLATFORM, off, R4), `int.web_snapshot.allow_hosts` (TENANT, empty, ORG_ADMIN, R4) and `int.web_snapshot.per_hour` (PLATFORM, 60).

### Patch Changes

- Updated dependencies [6bb68c1]
  - @infrabyx/contracts@1.32.0
  - @infrabyx/crypto@1.5.17

## 1.15.2

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/crypto@1.5.16

## 1.15.1

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/crypto@1.5.15

## 1.15.0

### Minor Changes

- 1089dc7: Registers `int.av.clamav.enabled` (PLATFORM, default off, R4) for the ClamAV AV adapter (PR-LDC-41).
- 1089dc7: List settings may declare `minItems`, `maxItems` and `uniqueItems` (`min_items`, `max_items`, `unique_items` in `settings-tree.yaml`; PR-LDC-56), checked on every write path and when a registry is built (`definitionErrors`).
- 1089dc7: `SettingsService.setIn(tx, key, target, value)`: a UNIT or TENANT write inside the caller's transaction with every check `set` makes; a maker-checker key still answers `pending` (PR-LDC-42).
- 1089dc7: Storage compartments (PR-LDC-60): `ObjectMeta.compartment` (`BOARD_CONFIDENTIAL`, `SEALED`) within `CONFIDENTIAL` or `REGULATED`. The S3 and MinIO adapters write each compartment to its own bucket under its own SSE-KMS key (platform or tenant CMK) and refuse a missing or shared bucket or key; `int.storage.bucket.{class}.{compartment}`; `MemoryStorage` keeps the compartment.

### Patch Changes

- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0
  - @infrabyx/crypto@1.5.14

## 1.14.0

### Minor Changes

- 15be78b: Registers `int.av.clamav.enabled` (PLATFORM, default off, R4) for the ClamAV AV adapter (PR-LDC-41).
- 15be78b: `SettingsService.setIn(tx, key, target, value)`: a UNIT or TENANT write inside the caller's transaction with every check `set` makes; a maker-checker key still answers `pending` (PR-LDC-42).

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/crypto@1.5.13

## 1.13.4

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/crypto@1.5.12

## 1.13.3

### Patch Changes

- 0aa0f1d: Register `config.outbox` for the outbox relay (`config` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.13.2

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/crypto@1.5.10

## 1.13.1

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/contracts@1.24.0
  - @infrabyx/crypto@1.5.9

## 1.13.0

### Minor Changes

- d3888de: The Gotenberg DOCGEN adapter (OWNER-QUESTIONS #120, R1-D-100; R1-plan M71): `GotenbergDocgen` (`@infrabyx/connectors/docgen`) renders `renderHtml` requests to PDF or PDF/A (PDF/A-2b with PDF/UA) through an in-cluster Gotenberg's Chromium route, so Hindi, Punjabi and other Indic text is shaped with the Noto fonts in its image (`fonts-noto-core`); the PDF goes to the tenant's STORAGE under the request's output prefix with its SHA-256 and page count. It sends one `index.html` and nothing else, fails on console exceptions, talks HTTPS to its configured host only, and is off behind the new setting `int.docgen.gotenberg.enabled` (PLATFORM, default false, R4). The template methods are declared unsupported. `@infrabyx/testing` adds `docgenHtmlContractCases` and the pinned `gotenberg` test image (8.39.0); `port-contract` gains a DOCGEN leg; `PORT_EXIT` has the DOCGEN entry. With `renderPdf` from `@infrabyx/export`, vernacular KFS and notices render for every product.

## 1.12.1

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/crypto@1.5.8

## 1.12.0

### Minor Changes

- 3c9bb25: DPDP erasure of a person's USER settings (OWNER-QUESTIONS #110, R1-D-95): `SettingsService.eraseUser(ctx, userId, { requestRef, reason })` deletes the person's USER values and USER change history in the caller's tenant in one transaction, ledgered as `settings.user.erase` with the counts and the request reference (never a value). Callers: the product's erasure workflow (a service principal), ORG_OWNER or ORG_ADMIN; agents, externals and platform contexts are refused. Migration `config/0004` adds `config.setting_erasure` and the history's only delete path (USER rows of an erased person, in the caller's tenant); the history stays insert-only otherwise. `SettingsStore.eraseUser` is optional.
- 3c9bb25: UNIT setting scopes below ENTITY (PR-042; LawDocsComply PR-LDC-17; R1-D-95). A key opts in with `unit_override` in `settings-tree.yaml` (`SettingDef.unitOverride`; TENANT, ENTITY or USER keys only; off for every platform key). Reads resolve ENTITY → each of `ctx.unitIds` outermost first → USER, so the innermost unit wins; writes at UNIT need the key's change role and the unit in the caller's own chain, stay tighten-only against the outer units, and go to the change history. Migration `config/0005` admits `UNIT` in the tier checks (a UNIT row belongs to one tenant). At most 8 units of 1 to 64 of `[A-Za-z0-9_-]`.

### Patch Changes

- Updated dependencies [3c9bb25]
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.11.0

### Minor Changes

- 1dda4b2: Approval expiry from a product setting (OWNER-QUESTIONS #106; LawDocsComply PR-LDC-19; R1-D-89): the new registered key `mc.expiry_hours.{action}` (TENANT tier, 1 to 168 hours, tighten-only, R4) is read by `settingsApprovalPolicy` as `TenantApprovalPolicy.expiryHours`, and `ApprovalsEngine` uses it only to shorten the action's platform expiry, clamped to [1 hour, the platform period]; it never lengthens it. `expiryHoursFor(risk, financial, tenantHours?)` and `APPROVAL_MIN_EXPIRY_HOURS` are exported.

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.10.1

### Patch Changes

- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/crypto@1.5.5

## 1.10.0

### Minor Changes

- c8b8f88: `SettingsService.history(ctx, key, scope, { limit?, cursor? })` lists each change of a setting at one scope, newest first and paged (1 to 100, default 50): who, when, the old and new value, the version and the approval request id, each linked to its `settings.setting.change` ledger entry. Migration `config/0003_setting_change.sql` adds the insert-only `config.setting_change` table under forced RLS (TENANT, ENTITY and USER rows follow `app.tenant_id`; PLATFORM, PLAN and BRAND rows a platform context; the actor is the context's own), written by `SettingsService` in the same transaction as the value and the ledger entry; history is kept from this migration on. A USER scope's history is its owner's alone; TENANT and ENTITY need a role that may change the key, `ORG_OWNER`, `ORG_ADMIN` or `ORG_AUDITOR_RO`; the platform tiers a platform role in a platform context. `SettingsStore` gains the optional `appendChange` and `history`, implemented by `PgSettingsStore` and `MemorySettingsStore` (PR-LDC-17 in part; R1-D-82).

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/contracts@1.19.0
  - @infrabyx/crypto@1.5.4

## 1.9.2

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/contracts@1.18.0
  - @infrabyx/crypto@1.5.3

## 1.9.1

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/crypto@1.5.2

## 1.9.0

### Minor Changes

- b3edda2: `SettingsService.setInitial(tx, key, value)`: a new tenant's initial tenant-tier value inside `TenantBootstrap`'s transaction, with `set`'s validation, tighten check and ledger entry; refused outside a tenant's creation and for settings under maker-checker (R1-D-67).

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/contracts@1.16.0
  - @infrabyx/crypto@1.5.1

## 1.8.0

### Minor Changes

- fdd1f1a: `int.bureau.cibil.enabled` and `int.aa_fiu.setu.enabled` (default false): the switches of the `cibil` and `setu-aa` adapters (owner answer #97; R1-D-61).
- ed143e3: Two settings keys for the Digio mandate adapter and NeSL DDE, both off by default (owner answer #100; R1-D-62): `int.payments.digio_mandate.enabled` and `int.estamp.nesl_dde.enabled`.

## 1.7.0

### Minor Changes

- 2a95100: The DEVICE_ATTESTATION reference adapter `native` (Udofin PR-UDF-028; owner answer #99; R1-D-59). Exported from `@infrabyx/connectors/device-attestation`:

  - **Play Integrity:** `decodeIntegrityToken` with a C-24 token, the binding, package, signing certificate, licence, device level and age checked, and each token used once.
  - **App Attest:** verified locally with C-27; a key registers once.

  Both halves are off behind `int.device_attestation.play_integrity.enabled` and `int.device_attestation.app_attest.enabled` (`config`). `testing`: `startPlayIntegrityStub`, `nativeDeviceEvidence`, and `DeviceEvidence`, the minter the contract cases now take, so they run on `native` and on the fake. Exit map and port matrix: `DEVICE_ATTESTATION`.

### Patch Changes

- Updated dependencies [2a95100]
  - @infrabyx/crypto@1.5.0

## 1.6.0

### Minor Changes

- 1b99d7a: The CAPTCHA and DEVICE_ATTESTATION ports (Udofin PR-UDF-029 and PR-UDF-028; ADR-0004; R1-D-50). `contracts`: `CaptchaPort` (`verify` returns a verdict: `invalid`, `expired`, `duplicate`, `action_mismatch`, `hostname_mismatch`) and `DeviceAttestationPort` (Play Integrity, App Attest registration and assertions, bound to a nonce or the DPoP key), both catalogued in `R1_PORTS`. `connectors` (`@infrabyx/connectors/captcha`): `TurnstileCaptcha` (reference) and `HCaptchaCaptcha` (alternative), which send only the token and the secret, and `CaptchaGate`, which asks for a token only while `int.captcha.under_attack` is on and then fails closed with 429 IPB-SEC-019. `config`: `int.captcha.under_attack`, `int.captcha.turnstile.enabled`, `int.captcha.hcaptcha.enabled` (both adapters off by default). `testing`: `FakeCaptcha`, `startCaptchaStub`, `captchaContractCases`, `FakeDeviceAttestation`, `deviceAttestationContractCases`. The device-attestation vendor adapters wait for the owner (OWNER-QUESTIONS #99).
- 1e721cd: `int.kyc.idfy.enabled` (PLATFORM, default false, R4): the IDfy KYC adapter stays off until the owner's IDfy sandbox exists (R1-D-45).
- 854e309: The `livekit` VIDEO_MEET reference adapter (`@infrabyx/connectors/video-meet`; owner answer #88, R1-D-53): a self-hosted LiveKit server called over its HTTP server API with C-26 tokens, the room's policy (India only, no anonymised origin, the official from the official network) enforced before a token is issued, webhooks verified and read back, and recordings moved from the egress disk to the room's STORAGE target with one locked single-part write each before the disk copy is removed. Off behind `int.video_meet.livekit.enabled` (`config`); the egress path is `unproven` until a deployment runs the egress worker. `testing`: the `livekit` test image and `videoMeetContractCases({ signWebhook })`. Compose: the `video` profile.

### Patch Changes

- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
- Updated dependencies [854e309]
  - @infrabyx/contracts@1.15.0
  - @infrabyx/crypto@1.4.0

## 1.5.2

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0
  - @infrabyx/crypto@1.3.1

## 1.5.1

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0

## 1.5.0

### Minor Changes

- 63c5ad2: Saved table views and column layouts (Finbyx PR-FBX-09; IPB-07-13; R1-D-32). Migration `config/0002` adds `config.saved_view` and `config.table_layout` under forced RLS (personal views and layouts are their owner's alone). `SavedViews` (`@infrabyx/config/views`) lists, saves, updates (with the version read), removes and resolves the default view, and keeps the column chooser state; views are personal or shared with a team, tenant roles or the tenant, following `ux.tables.saved_views_shared`, with roles and tenant views and the tenant default for ORG_ADMIN or ORG_OWNER; filter values search would refuse are refused; every change is ledgered. Run `infrabyx-migrate`.

### Patch Changes

- Updated dependencies [63c5ad2]
  - @infrabyx/contracts@1.12.0
  - @infrabyx/crypto@1.2.7

## 1.4.1

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/crypto@1.2.6

## 1.4.0

### Minor Changes

- 138ae44: Registers `int.api.idempotency_ttl_hours` (default 24, never below 24; IPB-10 §10.7) for the inbound idempotency store (R1-D-27).

### Patch Changes

- Updated dependencies [138ae44]
  - @infrabyx/contracts@1.10.0
  - @infrabyx/crypto@1.2.5

## 1.3.2

### Patch Changes

- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/crypto@1.2.4

## 1.3.1

### Patch Changes

- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/crypto@1.2.3

## 1.3.0

### Minor Changes

- 94b706e: Registers `int.kyc.digio.enabled` (default false; PLT_SUPER_ADMIN, maker-checker R4): the Digio KYC adapter stays off until the owner's credentials exist (R1-D-24).

## 1.2.0

### Minor Changes

- f5622c9: Registers the retention of customer sign-in state (owner answer #86, R1-D-23): `int.identity.customer.retention.challenge_hours` (default 24), `guard_grace_seconds` (default 0) and `device_unused_days` (default 365). Each is PLATFORM tier, set by PLT_SECURITY_OFFICER under maker-checker R4.

### Patch Changes

- Updated dependencies [f5622c9]
  - @infrabyx/contracts@1.7.0
  - @infrabyx/crypto@1.2.2

## 1.1.1

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/crypto@1.2.1

## 1.1.0

### Minor Changes

- 849b8f9: Customer sign-in settings (R1-D-19): `int.identity.customer.otp.*` (code lifetime, tries per code, sends per window, resend interval, back-off and lockout, IPB-02 `auth.otp`), `int.identity.customer.session.*` (idle and absolute lifetime) and `int.identity.customer.dpop.*` (proof `iat` window), PLATFORM tier, tighten only.

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0

## 1.0.6

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0

## 1.0.5

### Patch Changes

- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/crypto@1.0.3

## 1.0.4

### Patch Changes

- 1c869a8: `envVar` clones a schema that already carries metadata, so a shared schema (`ProductCode`, `AppEnv`) declared twice keeps each declaration's own (`required`, example, description); before, the later one replaced the earlier, which made the seed CLI's optional refusal-gate `APP_PRODUCT` required (PR-FBX-04 note).

## 1.0.3

### Patch Changes

- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/crypto@1.0.2

## 1.0.2

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/config/…`); before, they exited 0 without running (PR-UDF-005).

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0
  - @infrabyx/crypto@1.0.1

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/contracts@1.0.0
  - @infrabyx/crypto@1.0.0

## 0.5.1

### Patch Changes

- b3934f9: PL6 session 4a: registers `hello.greeting.max_length` (TENANT, default 280, ceiling 2000), the setting of the reference app's `hello` module (`apps/reference/api`), so the template reads it through `SettingsService` like every product setting. Products that do not keep the hello module ignore it.

## 0.5.0

### Minor Changes

- de53086: Owner answer #40 (PL4-D-13): governed, tighten-only TENANT keys `vidhi.qa.min_reviews` (20), `vidhi.qa.precision_floor` (0.8) and `vidhi.qa.recall_floor` (0.8), changed by `ORG_OWNER` through R2 maker-checker. A tenant may only raise them; the registry minimum is the platform floor (235 keys in the registry).
- 1fecf45: Owner answer #53 (PL5-D-11): `cms.media.reencode_enabled` now defaults to `true` (AVIF and WebP renditions and PNG favicons through the MEDIA port).
- 275d4ba: Settings `trust.request.ack_hours` (24, may only be lowered) and `trust.request.fulfil_days` (`{ default: 10, regulator_deadline: 3 }`) from IPB-08 §08.5, read by the trust request SLA.
- 934355c: PL5 session 1 (PL5-D-02): 165 website keys (400 in the registry) from IPB-04 (`web.*`, `cms.*`, `brand.*`, the launch `mkt.*` keys, `fb.*`), IPB-05 (`pol.*`), IPB-06 (`a11y.*`), IPB-08 (`trust.*` for the mirror and the Trust Centre) and IPB-13 (`res.*` and the off-by-default blocks), plus `eco.v12.emit_enabled` (false). Launch defaults: no tag manager and no analytics adapter (OWN-09), form payloads never stored, Investors off; GPC, self-hosted fonts and the Claims Register are locked on; the contrast minimums, the Lighthouse floor (95) and the consent-cookie lifetime are tighten-only.

### Patch Changes

- b0dc390: Setting notes for `cms.soft_delete.restore_days` (content is purged 90 days after soft delete, OWNER-QUESTIONS #48) and `cms.media.reencode_enabled` (off: `sharp` failed the licence check, #43 and #53).
- b7de3c6: PL5 session 7: `validateEnv` and `loadAndValidate` give an absent optional variable its schema default (`envVar(z.enum([...]).default("a"), …)`), as its type already promised; before, the value was left out.
- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
  - @infrabyx/contracts@0.5.0
  - @infrabyx/crypto@0.4.1

## 0.4.0

### Minor Changes

- 200b25a: The `ai.*` and `vidhi.*` settings keys of IPB-03 §03.5 (232 keys in the registry), with content capture locked off, plus `trust.privacy.cross_border_ai_allowed` (default false) and the token caps used while model prices are unset (PL4-D-02).

  New settings field `mc_deactivate` (bool keys only): switching an explicit `true` to `false` needs maker-checker at that class, while every other change applies at once. The four `ai.kill.*` keys use it with `tighten: true`, so a kill switch turns on immediately, needs an R2 checker to turn off, and a lower tier can never switch off a higher one (IPB-03-48).

### Patch Changes

- f6e9a88: `ai.obs.run_retention_days`: the note now records the owner's approval of the 180-day run deletion (PL4-D-05).
- Updated dependencies [2b07109]
- Updated dependencies [f6e9a88]
- Updated dependencies [200b25a]
- Updated dependencies [9af583a]
- Updated dependencies [288ae44]
- Updated dependencies [b205b1d]
- Updated dependencies [183c532]
- Updated dependencies [f6e9a88]
  - @infrabyx/contracts@0.4.0
  - @infrabyx/crypto@0.4.0

## 0.3.0

### Minor Changes

- 50093e9: Settings `int.esign.provider` (`leegality` | `digio` | `memory`) and `int.esign.expire_in_days`
  (1–90, default 10), both PLATFORM tier and R4 (PL3-D-23).
- 2725b6c: PL3 session 1: settings for RULES (`rules.*`), PUSH (`int.push.*`), NOTIFY dedupe, workflow timers,
  export (`eng.export.*`) and the tighten-only maker-checker tenant keys `mc.*` (new tighten mode
  `subset`); exact `kill.msg.email|sms|whatsapp|push|inapp` switches; `FlagService.boot()` persists or
  loads the flag snapshot at startup, and `onAlert` raises `ops.flags.provider_unreachable`
  (throttled) whenever flags are served without the provider (PL3-D-13).
- dd7a98b: A maker-checker setting change carries the checker diff (`{ before, after }` at the target scope)
  in its approval request (IPB-07-15, @IPB-07-AT-06).
- 53697f5: `FlagService`: the `ops.flags.provider_unreachable` alert escalates when a provider outage passes
  1 hour and again at 12 hours (`ALERT_ESCALATIONS`; alert fields `outageS` and `escalation`), once
  each per outage, dated from the last provider contact so a restart does not reset it. The IPB-01
  24-hour snapshot limit is unchanged (OWNER-QUESTIONS #20, PL3-D-17).

### Patch Changes

- Updated dependencies [50093e9]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [2725b6c]
- Updated dependencies [1ed0659]
- Updated dependencies [53697f5]
- Updated dependencies [dd7a98b]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [50093e9]
- Updated dependencies [3951517]
  - @infrabyx/contracts@0.3.0
  - @infrabyx/crypto@0.3.0

## 0.2.0

### Minor Changes

- efd00ab: PL2 session 1: settings keys for the thirteen PL2 ports (IPB-01 §01.4.4.2; 156 keys in the
  registry), the provider_routing loader `loadRoutingFile` and the `infrabyx-routing check` CLI
  (IPB-01-20), including the IPB-DEV-04 gate-B check against `sandbox-status.json`.
- 13c7379: Settings `mkt.meta.enabled` (default false, OWN-08), `int.sms.low_balance_credits` (default 500) and `int.whatsapp.rate_card` (deployment configuration only) for the messaging adapters (PL2-D-64).

### Patch Changes

- 0c4535d: Env guard `payments-live-key`: a live Razorpay key (`rzp_live_`) in any variable refuses to start outside prod and dr (P-03).
- Updated dependencies [5482043]
- Updated dependencies [2969424]
- Updated dependencies [858a76a]
- Updated dependencies [9ac878e]
- Updated dependencies [ded1ae2]
- Updated dependencies [9c774b9]
- Updated dependencies [9ac878e]
- Updated dependencies [9ac878e]
- Updated dependencies [858a76a]
- Updated dependencies [7a36249]
- Updated dependencies [7a36249]
- Updated dependencies [13c7379]
- Updated dependencies [13c7379]
- Updated dependencies [0c4535d]
  - @infrabyx/crypto@0.2.0
  - @infrabyx/contracts@0.2.0

## 0.1.0

### Minor Changes

- 542194d: PL1 config: typed environment schema helpers and boot loader with the IPB-11 guard table and supabase-guard (exit 78, names only, never values), secret:// resolution through the SECRETS port, schema-driven redaction and the `infrabyx-env example [--check]` generator; the settings registry generated from `settings-tree.yaml` with typed reads, scope precedence, tighten-only and locked enforcement, ledgered writes and maker-checker routing; the flag registry (`kill.*`, IPB-12 `fut.*`) with snapshot fallback and kill-switch safe state; migration `config/0001_init.sql`.

  Audience: developer · Reg: none · Notice class: standard

### Patch Changes

- c2cf60a: PL0 toolchain baseline: pnpm 9 lockfile, Turborepo pipeline, ESLint 10 flat config with the IPB
  rules `ipb/vendor-import`, `ipb/schema-boundary` and `ipb/no-process-env` (placeholders),
  Vitest, Prettier, Renovate per IPB-01 §01.4.1.2, SHA-pinned CI and release workflows, and the
  `ipb:check` structural checks. Released with the seven PL1 packages at 0.1.0 (PL1-D-02 / D-06); the fifteen later-phase packages stay unpublished scaffolds until their own phase.

  Audience: internal · Reg: none · Notice class: standard

- Updated dependencies [c2cf60a]
- Updated dependencies [a17086c]
- Updated dependencies [8f44a2c]
  - @infrabyx/contracts@0.1.0
  - @infrabyx/crypto@0.1.0
