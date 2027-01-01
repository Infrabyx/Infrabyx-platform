# @infrabyx/tenancy

## 1.68.0

### Minor Changes

- 1891651: PR-FBX-2004: an outside reader (`app_external`) may run `tenancy.branch_allowed`, and the kernel takes the branches from the grant. A grant can open the audit ledger for its period and branches (`auditTrail`, off). New kinds `co_lender_or_investor_auditor` and `provider_assurance`. An empty list of branches is refused now, and what a grant covers cannot be changed after the request. Migrations `tenancy/0070`, `tenancy/0071`, `audit/0017`: take both packages together. R1-D-823; guide §7rj.
- 27af0f4: PR-124: `HubSilence` tells the product's own staff when the Operations Hub has not answered for some days (setting `int.hub.silence_days`, 1 to 30, 7 at first). It changes no licence and tells no client. Off until a product runs it. Migration `tenancy/0072`. R1-D-836; guide §7rv.
- 368f6a6: PR-OH-57: `EntitlementChanged` takes an optional, signed `state: "OVER"`: the licence is over from that version on, without an end date. `HubLicences` answers `REVOKED` for it, and `HubLicence` has `over`. New option `leftOutMeter: "zero"`, and `tenancy.entitlement_limit_kept` in SQL: a meter that a newer version leaves out counts as 0. Without either nothing changes. Migration `tenancy/0067`. R1-D-819; guide §7rf.
- 7d499ec: PR-UDF-1006: `DLG_EVENTS`, the six messages about a loss guarantee (Ecosystem Specification 6.11). Schemas only: nothing is sent. PR-OH-59: `HubLicences.mayIn(tx, module, use)` always says yes to reading, an export and the export of an exit, whatever the licence says; `LICENCE_NEVER_TAKES` names the three. R1-D-829; guide §7rn.
- 27af0f4: PR-OH-61: `TenantBootstrap.ensurePlatform` writes the line of `tnt_platform` once, with its ledger entry, in every environment. Only the seeds wrote it, and they never run in production, so a membership of the platform's staff and every approval there failed on a foreign key. Safe at each start; gives nobody a role. No migration. R1-D-834; guide §7rt.
- 667fd17: PR-UDF-180, off: (a) people of the product's own staff ask for and approve the erasure of a workspace that has left (`Erasures` option `leftWorkspace`, `left` in the request, `tenancy.erasure_names_left_role`), only with the client's written yes and a complete exit; (b) who approved comes into the closed workspace for the start alone (`Erasures.letIn`, `Erasures.visit`). New stop `exit` and new notice `checker_signed_in`. `LegalHolds.placeByStaff` and `listByStaff`: the platform's staff records a legal hold in a workspace whose people are gone; `LegalHold` has `placedVia`. `lockErasures(tx, tenantId)` takes the lock of another workspace, from the platform alone. Migrations `tenancy/0068` and `tenancy/0069`. R1-D-822; guide §7ri.

### Patch Changes

- c35652a: PR-UDF-178: `LedgerCuts` ends the oldest part of the audit ledger, off. Whole days go up to a signed anchor, after eight years at least; two people of the platform's staff decide, and any legal hold stops it, also in PostgreSQL: of `LegalHolds`, of `consent` and of `trust`. `verify` compares what went with what the ledger says. `AuditService.verify`, the anchors and the restore drill begin at the last cut; `verifyAgainstAnchor` takes the anchor to begin from. `beginsAfter` says where the ledger begins. `retiredAnchorKeyIds` names the anchor keys of before. `@infrabyx/audit` now depends on `@infrabyx/tenancy`. Migrations `audit/0018`, `consent/0011`, `trust/0006`. R1-D-826; guide §7rl.
- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [65b0e32]
- Updated dependencies [27af0f4]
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
  - @infrabyx/config@1.62.0
  - @infrabyx/crypto@1.33.0

## 1.67.0

### Minor Changes

- ec2d968: PR-UDF-179: a daily job deletes messages (`MessageCleanup`) and sent envelopes of every outbox (`OutboxCleanup`) that are older than the product's days. Off: it needs the setting `trust.cleanup.decisions` and the same decision in code. A year at least; the first run counts only; the product names what has to stay. `LEGAL_HOLD_RESOURCES` has two more: `notify.notification` and `outbox`. Migrations `tenancy/0066`, `notify/0017` and `notify/0018`. R1-D-806; guide §7qz.
- bdb4928: PR-LD-75: files that a person deleted already and whose period is over. `ErasureOptions.periodOver` and `periodOver: true` in a request let two people of the platform's own staff ask and approve in place of the workspace's. Off: it needs the option and a decision of its own in the platform setting. The message, 72 hours, 30 days, the holds and the owner's right to cancel stay. Migration `tenancy/0065`. R1-D-802; guide §7qw.

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [9e8c673]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [6353dd0]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0
  - @infrabyx/config@1.61.0
  - @infrabyx/crypto@1.32.1

## 1.66.0

### Minor Changes

- 67e0c35: The OpenAPI document of a product from its Zod schemas (PR-FBX-47): `@infrabyx/contracts/openapi` has the contract of a route, the OpenAPI 3.1 document made from a set of them, the drift check against the committed file, the scope check, the check of a request with the place of each error, and the answer of `/v1/meta`. `@infrabyx/tenancy/nest` puts a handler on its contract (`@Contract`, `@ContractInput`), finds handlers without one and serves `/v1/openapi.json` and `/v1/meta`. Nothing changes for a product that does not use it. R1-D-790; guide §7qo.

### Patch Changes

- 5f40da2: Points that waited for counsel or a chartered accountant are decided by the owner and marked `[OWNER-DECIDED 30 Dec 2026, on research]`. Comments, notes and source texts only; no behaviour changes and nothing is switched on. R1-D-792.
- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/config@1.60.0
  - @infrabyx/crypto@1.32.0

## 1.65.0

### Minor Changes

- a7119b7: An open payment order can be closed (`cancelOrder`; Cashfree, off; Razorpay has no such call). An erasure can leave the sign-in alone when another account uses it (`signInInUse`). A product's own people may change licences (`productPeople`), and a withdrawal counts from its day. The host of the message schemas is `registry.infrabyx.com` (`SCHEMA_REGISTRY`). Migration `tenancy/0064`. R1-D-778 to R1-D-781; guide §7qd to §7qf.

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.64.1

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1

## 1.64.0

### Minor Changes

- db381ac: A licence that comes from the Operations Hub, its limits as numbers, and one trial for each workspace, off until it is built (PR-LD-69; R1-D-772; guide §7py): `HubLicences`, `signEntitlement`, `verifyEntitlementJws`, `METERS`. Migration `tenancy/0062`.
- db381ac: The way to another of our products in both directions, off until it is built (PR-LD-68; R1-D-771; guide §7px): `HttpProductChannel` and `ProductChannelReceiver` in `connectors/egress`, `PartnerMtlsClient.get`, `ProductChannelStandIn` in `fakes` and `testing`, and `OutboxRelay({ growingPauses: true })` with pauses for 72 hours (migration `tenancy/0061`). `LEGAL_EVENTS` holds the shapes of `AgreementExecuted`, `CourtOrderRecorded`, `SigningRequestCompleted` and `StampInstrumentVerified`.
- db381ac: An account that stays closed for up to eight years and never opens by the passing of time, off without `staysClosed` (PR-UDF-172; R1-D-774; guide §7qa). It turns no deletion on. Migration `tenancy/0063`.

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/config@1.58.2

## 1.63.2

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2

## 1.63.1

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/crypto@1.30.1

## 1.63.0

### Minor Changes

- dadf398: A caller from outside with a token bound to its key or its certificate, off: `applyKeycloakBoundClient`, `BoundGuard`, `BoundAsker`, and `rights` in `ProductLinks`. Migration `tenancy/0059` (PR-FBX-940, PR-FBX-94, R1-D-753; guide §7pk).
- f52f546: - More clean-ups ask for a legal hold: `IdempotencyExpiry`, the log of outbound calls, statement analysis, four KYC stores and three records of customer sign-ins (`legalHoldCheck`); an incident has an `owner` (PR-FBX-919, PR-FBX-922, R1-D-748; guide §7pf).
- dadf398: A tenant's own encryption key for its sealed fields, off: `TenantKeys`, and `tenantKeyStatus`, `startKeyImport` and `finishKeyImport` in the KMS port; `RightsRequests` takes the tenant's key as `cryptoIn`. Migration `tenancy/0060` (PR-FBX-917, R1-D-754; guide §7pl).

### Patch Changes

- 0f013ab: The masking rules are a module, so an app that bundles `@infrabyx/tenancy` finds them in an image too (PR-LD-72). The kit's stylesheet carries every rule that React Aria writes into the page for the date pickers; a strict policy needs no exception (LDC-96; guide §7ir; R1-D-768).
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
  - @infrabyx/config@1.57.0

## 1.62.0

### Minor Changes

- d9345d5: `ApprovalsEngine` takes `decisionCheck`, a product's own check at the moment of a decision (LDC-95, R1-D-740; guide §7ox). It can refuse and never allow more; it reads only.

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
  - @infrabyx/contracts@1.117.0
  - @infrabyx/crypto@1.29.0
  - @infrabyx/config@1.56.0

## 1.61.0

### Minor Changes

- e9049b0: `LegalHolds`, `FileLocks` and `keepingCheck`: one register of legal holds, and the fixed lock of files as a choice of two people. Off until used; migration `tenancy/0057` (common part C3, R1-D-726; guide §7om).
- e20f497: One product signs in at another and asks about one company (PR-OH-48 part 2, R1-D-738; guide §7ow): `MachineAsker`, `MachineGuard`, `applyKeycloakMachineClient`, `ProductLinks`, `FakeMachineIssuer`. Off (`int.machine_links.enabled`), and for Finbyx and `directory.professional:read` alone. Migration `tenancy/0058`.

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/config@1.55.0
  - @infrabyx/contracts@1.116.0
  - @infrabyx/crypto@1.28.0

## 1.60.1

### Patch Changes

- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
- Updated dependencies [62cef3b]
- Updated dependencies [786f7d8]
  - @infrabyx/contracts@1.115.0
  - @infrabyx/crypto@1.27.0
  - @infrabyx/config@1.54.0

## 1.60.0

### Minor Changes

- 6cae50e: A product can name roles of its own that may ask for and approve the erasure of one account (PR-UDF-170, R1-D-711): `tenancy.erasure_names_role(role, asks, approves, why)` in a migration of the product. Two different people, a role held before the request and a fresh sign-in stay. Lists of accounts, files and workspaces know no such role. Nothing changes for a product that names none, and no erasure is turned on. Migration `tenancy/0056`.
- 34fefd7: A job of the platform for a whole tenant sees the rows of every branch (PR-FBX-117, R1-D-721). `exportWorkerContext`, `TenantSweep.tenantContext` and `timerContext` had no branch, so the database hid every row of a table that is scoped by branch: an archive ended without those rows, a sweep found nothing, and a timer's handler took its record for gone, all without an error. An export that a mapped table is hidden from by branch now fails with `IPB-EXP-003` and the reason `export_rows_hidden`. **Before you install it:** a sweep that found nothing until now will find its backlog; look at what it does first. An archive made before is not complete and must be made again.

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [6c79074]
- Updated dependencies [282f5f2]
- Updated dependencies [b5977d6]
  - @infrabyx/contracts@1.114.0
  - @infrabyx/config@1.53.0
  - @infrabyx/crypto@1.26.0

## 1.59.2

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1

## 1.59.1

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2

## 1.59.0

### Minor Changes

- 6483813: The digest of a sealed approval payload is taken with a random part that is sealed with it, so a value in it cannot be found by trying. New: `ApprovalsEngine.covers(ctx, id, payload)`. Upgrade `cms`, `registers`, `workflow` and `connectors` with it (PR-FBX-1015, R1-D-678).

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.58.0

### Minor Changes

- 33512bd: An erasure goes on after a batch that only looked at things that stay. Functions `tenancy.erasure_started`, `tenancy.erasure_in_batch` and `tenancy.erasure_targets` for the rules of other schemas. Migration `tenancy/0053` (R1-D-672).
- cb115e1: `Erasures`, `ErasureRegister` and `ErasureRestore`: what every erasure shares, switched off (R1-D-667; migration `tenancy/0052`). `assertFreshSignIn`. Guide §7nf.
- 2db5ac6: `Erasures.start` asks the handler's `ready` first, so nothing goes while the purge could not be finished (PR-LD-24, R1-D-673).
- f52be71: `tenancy.approval_was_used` lets a guard of another module ask whether people approved exactly this. `joinsAmbient` is exported. Migration `tenancy/0055` (PR-FBX-104, R1-D-675).
- 1f91abd: `workspaceTables`, `erasure_covers` and the closing of a workspace, for `Erasures`. Off until the owner's yes. **Run the migrations before the new version starts:** the kernel asks in every transaction whether the workspace is closed. `TenantSweep` has `includeClosed` and `withClosed`. A lapsed licence of a closed workspace is left out of `recordLapses`. Migration `tenancy/0054` (PR-LD-20, R1-D-674).

### Patch Changes

- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/config@1.52.0
  - @infrabyx/crypto@1.24.2

## 1.57.0

### Minor Changes

- 228ab8b: `infrabyx-migrate` works for a database owner without superuser, as on Amazon RDS, and emergency access, staff elevation and licence lapses work there too (migration `tenancy/0051`). `asOrdinaryOwner` for tests. Guide §7ng.

### Patch Changes

- 2315067: `TenantSweep` always runs for `tnt_platform`, also without a row for it (PR-LD-45).
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.56.0

### Minor Changes

- 5d59a4a: `assertPlatformPerson`, `platformPersonIn` and `isSamePlatformPerson`: the platform's own people at work in a tenant (R1-D-660, R1-D-661).
- 5a95d3c: `idempotent()` takes `hasher` and then stores the request's hash under the tenant's key (PR-OH-44, R1-D-656). Rows from before still answer their replays.

### Patch Changes

- e51ce78: `PgKernel` listens to the errors of the pool it is given (PR-UDF-159, R1-D-657).
- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0

## 1.55.0

### Minor Changes

- b7c5246: `ApprovalsEngine.openForChecker` gives the person who may decide a request its values, and writes each reading in the ledger (PR-FBX-115, R1-D-651). `infrabyx-rls-lint` knows `audit.row_changes`.

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/config@1.49.0

## 1.54.0

### Minor Changes

- 0cef664: `StaffRegister` keeps the platform's list of its own staff from the staff realm, for `StaffKeys`, `staffAccessReadiness` and the notices (PR-LDC-83, R1-D-640). Opt-in: run it only where the realm decides who your staff are. An approval policy can say `peopleOnly`: agents and services cannot decide then (PR-UDF-147, R1-D-642).

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
- Updated dependencies [7d4254e]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/config@1.48.0
  - @infrabyx/crypto@1.22.19

## 1.53.1

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/crypto@1.22.18

## 1.53.0

### Minor Changes

- ed1c740: An approval whose stored list of checkers names none of its possible roles is refused; before, every default role could approve (R1-D-630). Guide §7mp.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/crypto@1.22.17

## 1.52.0

### Minor Changes

- 8814f69: PR-EQ-056: a delayed action of the platform's own tenant is carried out by the timer. An action that was approved in platform scope runs in platform scope, for that one run; the timer itself gets no scope and no role. `ApprovalsEngine.executeDue` is new. Migration `tenancy` 0050 records the scope of each decision; an action approved before it is run by a person, as until now. R1-D-628; guide §7mn.

## 1.51.1

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0

## 1.51.0

### Minor Changes

- 1ffc49c: Security (PR-LD-33): an approval request whose payload was altered in the database is neither approved nor run. The payload is compared with `payload_digest` when it is approved and again before the executor, also when it is not sealed; the refusal is `ApprovalAlteredError` (409) with a ledger entry. Migration `tenancy` 0049 keeps what was asked, by whom, the checkers and the delay as they were made. Nothing to change in a product, unless it updates these columns itself. R1-D-625; guide §7mk.

## 1.50.3

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16

## 1.50.2

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/crypto@1.22.15

## 1.50.1

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/crypto@1.22.14

## 1.50.0

### Minor Changes

- f83bfb0: `EndpointLimits`, `endpointLimits` of `createEgress` and `ipAllowed` (Operations Hub PR-OH-33). `SettingsService.scheduleApproved` schedules a value that a product's own approval decided (Finbyx PR-FBX-103); a key with `minNoticeDays` no longer changes at once through `set`; a `date` setting refuses a day that does not exist (PR-FBX-107). `TenantSelfServeCreated` and `TenantBootstrap.openSelfServe` (LawDocs PR-LD-16).

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/crypto@1.22.13

## 1.49.1

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12

## 1.49.0

### Minor Changes

- 2155455: `RecordNumbers`: readable numbers for records, such as `LD-DOC-2026-000123`, unique in the product and never given again (PR-LD-06). Guide §7lv.

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.48.1

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10

## 1.48.0

### Minor Changes

- d6fc8e3: `ui`: a zero in a stacked column draws and links nothing, the end labels of a line chart no longer overlap, and `ValidatedForm` takes `encType` (PR-FBX-109, PR-OH-36). `tenancy`: field encryption takes the seeds' tenants on the `local` KMS adapter (PR-OH-28). `export`: `readXlsx` reports formulas and merged ranges (PR-OH-31). Guide §7lt.

## 1.47.1

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9

## 1.47.0

### Minor Changes

- f90e14a: `LegalEntities` adds and renames a tenant's legal entity with its ledger entry in the same transaction (PR-EQ-049). `EmptyState` takes a `title` (PR-EQ-050); `FileDrop` shows and announces the chosen file's name before it is sent (PR-EQ-051). The Keycloak customer image's theme: the language field's spoken name contains what it shows and the field is hidden with one language, one focus line around the box, no bar on the card, and `--kc-error-text` for a product that keeps red out of text (PR-EQ-052; rebuild the image). R1-D-595; guide §7lp.

## 1.46.0

### Minor Changes

- cc44c63: `@infrabyx/tenancy/client-address` gives `clientAddress` and `clientLimitKey` without loading the PostgreSQL driver. The names at `@infrabyx/tenancy` stay. PR-EQ-045; guide §7ln.

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.45.2

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7

## 1.45.1

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0

## 1.45.0

### Minor Changes

- 5cc34c4: A transaction opened inside another no longer waits for the same pool (LDC-84). Guide §7mb; R1-D-609. No migration.

  Before, as many simultaneous requests as the pool is wide, each reading a setting inside its own transaction, waited for each other for ever and froze the process. `PgKernel` now takes nested connections from a bounded reserve (`connections: { nestedMax, connectTimeoutMs }`). No service changes.

  A wait for a connection ends after 30 seconds, or the pool's own limit, with `IPB-DB-003`, the metric `db_pool_problem_total` and a log line. New: `@infrabyx/contracts/db-pool` and `nestedTransactionContractCases` in `@infrabyx/testing`.

- 80b1db0: Security (owner answer #347). Guide §7lo; R1-D-594. Migrations `config` 0012 and `tenancy` 0048.

  `SettingsService` and the database guard: for a key where only switching off needs a checker, `false` needs one whenever the setting is on at that moment, stored or by default. A version that is due and another role's value count as well, and `setInitial` refuses such a `false`.

  `StaffKeys`: a passkey added to a staff account and removed again between two reads is announced too, from Keycloak's own events (`passkeyEventsOf`; `applyRealm` turns them on in a staff realm). New warning `key_events_off`.

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.44.1

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5

## 1.44.0

### Minor Changes

- 1b24281: An approval level may name the legal entity whose officer decides it (`entityRef`), up to ten levels, and a delayed approval may run in its approver's name (`runDelayedAs: "approver"` with `approverNow`); both off until a product names them. Migrations `tenancy` 0046 and 0047. An executor's `ConflictError` in a timer's run is now retried and reported. PR-OH-22, PR-OH-24; R1-D-582, R1-D-583; guide §7ld.

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4

## 1.43.2

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3

## 1.43.1

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2

## 1.43.0

### Minor Changes

- 5b2c685: Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.42.0

### Minor Changes

- 860c06b: `approval.requested` when a request or its next level opens (`notifyApprovalNotifier(…, { requested: true })`, `approvalNotices`, `ApprovalsEngine.checkersNow`; PR-OH-22 (1) of 23 Dec); `BreakGlass.review`, the end and review of a grant on `BreakGlassUse`, and `BreakGlassTenantApproval.requests` (migration `tenancy` 0044; PR-OH-23 of 23 Dec). R1-D-565; guide §7kw.
- a8b1a9b: `IdempotencyExpiry` takes `retainDays` (default 0, as before): expired keys are kept that many days as a log (PR-FBX-23). R1-D-562; guide §7kt.
- 909c96f: A sealed store (PR-EQ-027): `SealedStore`, a product schema that only its own database role and pool reach, with every read and write logged by purpose; `SealedFieldCrypto` and `sealedStoreKeyId`, the tenant's own key for it, with no fall-back; `KmsPort.createSealedStoreKey?` on AWS KMS, Vault Transit and `LocalKms`; `tenancy.register_sealed_store` (migration 0042); the `sealed-store` rule in the RLS lint. Opt-in. R1-D-559; guide §7kq.
- 551b4f4: Time-limited elevation for platform staff (PR-EQ-028): `StaffElevation` (request, approve, decline, end, open, list), `assertHardwarePasskey`, `KernelContext.elevationGrantId`, the kernel's check on every transaction with the options `requireStaffElevation` and `elevatedActions` (off by default), the event `StaffElevationGranted` and the mandatory notice class `staff.elevation` (migration 0043). R1-D-560; guide §7kr.

### Patch Changes

- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [860c06b]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [cf611ea]
- Updated dependencies [551b4f4]
  - @infrabyx/contracts@1.89.0
  - @infrabyx/config@1.35.0
  - @infrabyx/crypto@1.22.0

## 1.41.4

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6

## 1.41.3

### Patch Changes

- 3904728: A gap that fills releases the break behind it; `setPosition` locks the position and refuses to go back. Migration `tenancy` 0041: an index on open breaks (Udofin PR-UDF-142; R1-D-550; guide §7ki).
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5

## 1.41.2

### Patch Changes

- f6cb4a5: **Security:** a guard in the database on settings (Equator PR-EQ-030; R1-D-548; guide §7kg).

  - Migration `config` 0010: once you load your rules, PostgreSQL refuses a value for a locked setting, and a value for a setting under maker-checker that names no approved request, whatever statement writes it. A scheduled or active version is held to the same rules. Until then nothing changes.
  - `infrabyx-migrate --settings <module>` loads the rules from your `settingsRegistry` after the migrations. `syncSettingGuard` and `settingGuardStatus` in `@infrabyx/config/settings` do the same from code and compare the stored rules with your registry.
  - `SettingsService.activateDue` activates the other due values when one fails, and then throws. It withdraws a scheduled value that no checker approved if its setting needs a checker by then. Before, it took effect. Until it is withdrawn, reads no longer count it.

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4

## 1.41.1

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5

## 1.41.0

### Minor Changes

- 189d97c: Queue and approval defects from OperationsHub (PR-OH-16 and PR-OH-22 (2), (4) of 23 Dec; R1-D-543; guide §7kc). **Two migrations: `tenancy/0040`, `notify/0009`. Run them before the new code.**

  - `notify`: a worker claims a delivery before it sends it, so two workers never send one message twice; an in-app message is stored once per delivery; each digest entry goes into one digest. The ledger has a new action, `notify.delivery.claim`.
  - `notify`: `setPreferences` no longer counts a channel that is switched off (`kill.msg.<channel>`) as one that still reaches the person for a mandatory class.
  - `tenancy`: a request with levels can need up to 15 checkers (five levels of three), as the engine already allowed; the table's check stopped at 3.

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.40.0

### Minor Changes

- e5e8f9d: Security: the client's address behind trusted proxies, for a rate-limit key (EquatorCl PR-EQ-016, R1-D-539, R1-D-541; guide §7jz). The first entry of `X-Forwarded-For` is the client's own text, so a limit keyed on it can be avoided with a new value for each request.

  - `tenancy`: `clientLimitKey({ forwardedFor, peer }, trust)`, with `trust` a count of proxies or their networks. IPv6 is limited per /64, IPv4 per address, and an IPv4-mapped address counts as IPv4. `null` means no trusted proxy names the client: use one shared key and log a warning. `clientAddress` returns the full address, for audit.
  - `testing`: `clientAddressContractCases` proves on your own wiring that nothing the client sends changes the key.
  - The scaffold's public site keys its form limit this way, without the User-Agent. `APP_TRUSTED_PROXIES` defaults to 1 below staging and must be set from staging upwards; 0 uses the socket's address.

## 1.39.10

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3

## 1.39.9

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2

## 1.39.8

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0

## 1.39.7

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/crypto@1.21.1

## 1.39.6

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0

## 1.39.5

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0

## 1.39.4

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/crypto@1.20.9

## 1.39.3

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8

## 1.39.2

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7

## 1.39.1

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/config@1.28.0
  - @infrabyx/crypto@1.20.6

## 1.39.0

### Minor Changes

- 4da8649: Named product roles with their workspaces (PR-FBX-945; R1-D-463, R1-D-468, owner question #294). `@infrabyx/contracts`: `defineProductRoles` declares a product's roles (label, workspaces, an `ORG_MEMBER`, `ORG_MAKER` or `ORG_CHECKER` floor, `mfa`, required on a checker floor; help key `hlp.<prefix>.role.<role>`), with `assertProductRoleFloors` and `missingProductRoleFloors` (a product role without its floor role is refused `IPB-UX-011`), `productRoleMfaFloor`, `workspacesForRoles`, `catalogueWorkspaces` and `isCatalogueRole`. `@infrabyx/tenancy`: `PgKernelOptions.productRoles` makes every `mutate` and `read` refuse a context holding a declared product role without its floor. `@infrabyx/ui`: `navForRoles` shows a catalogue workspace only to the roles that open it, held with their floor. `@infrabyx/connectors`: `KeycloakRealmSpec` and `KeycloakIdentityOptions` take `productRoleCatalogue` (roles created with their labels, every `mfa` role on the MFA floor; `realmMfaFloor`); Zitadel's `applyInstance` creates the catalogue's project roles (`zitadelProjectRoles`). `@infrabyx/seed`: `seedAdapters.productRoleCatalogue` makes the persona check refuse an undeclared role or one whose floor is not the persona's platform role. No migration, setting or environment variable.

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.38.2

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4

## 1.38.1

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3

## 1.38.0

### Minor Changes

- 67bca17: PR-FBX-920 (R1-D-459): `EntityEcosystemIds` keeps a legal entity's ecosystem id (`re_` + ULID, or `lnd_` + ULID with `lender_type` NON_RE_SOCIETY; Ecosystem Spec §3.2, §6.24) for a CloudEvent's `reid`. It is set by an R3 `tenancy.entity_reid.set` request and executed when a different ORG_OWNER or ORG_ADMIN approves. A correction supersedes the current row, and rows are never deleted. Read it with `of`, `reidOf`, `all` and `ofIn`. Migration `tenancy/0039` (expand-only: one table).

## 1.37.6

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2

## 1.37.5

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1

## 1.37.4

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2

## 1.37.3

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1

## 1.37.2

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0

## 1.37.1

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1

## 1.37.0

### Minor Changes

- ebb5977: Batch 63 (PR-FBX-91, PR-FBX-90; R1-D-436). `workflow`: checklists and obligations scoped by legal entity
  (`legal_entity_id`, `tenancy.entity_allowed` RLS) and an idempotent `ChecklistService.start`; migration 0009.
  `tenancy`: `tenancy.entity_allowed` (0037), the feed key's epochs (0038) and `FeedPseudonyms`
  (`ps_<epoch>_<HMAC>` pseudonyms under a KMS-held key, R3 rotation and BYOK). `contracts`: optional `KmsPort.mac` and
  `createTenantMacKey`, `KMS_MAC_MAX_BYTES`. `connectors`, `crypto`: the MAC operations on AWS KMS, Vault Transit and
  LocalKms. `testing`: `kmsMacContractCases`.

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/config@1.26.2

## 1.36.3

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3

## 1.36.2

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2

## 1.36.1

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1

## 1.36.0

### Minor Changes

- 591cfb0: A declared attribute on a function assignment (PR-FBX-82; R1-D-421; migration 0036): `FunctionPolicy.attributes` declares the attributes a function's assignment may carry (for example `HEAD` on `FN:ALCO_MEMBER`), each optionally `unique` per tenant or entity; `requestAssign` and `assignIn` take `attribute`; `FunctionAssignment.attribute`; and `holdersIn(tx, fn, entityRef?)` reads a function's active holders in the caller's transaction. Migration 0036 adds `attribute` and `attribute_unique` (written once) and a partial unique index.

### Patch Changes

- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/config@1.25.5

## 1.35.0

### Minor Changes

- b7c2ea6: Officer functions (PR-FBX-77, 78, 79; R1-D-413). `PLATFORM_FUNCTIONS` adds `FN:WHOLE_TIME_DIRECTOR` and `FN:MD_CEO`, which `TenantFunctions` holds under `OFFICER_POLICY` unless the product passes its own policy. `TenantFunctions.assignIn` and `revokeIn` assign and end a function inside a product's own approved maker-checker executor, with the same checks and ledger entries, and with backfill dates. Migration 0035 allows one active assignment per person, function **and entity**, so one person may hold a per-entity function for two legal entities.

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.34.3

### Patch Changes

- 842d745: `EcosystemInbox` ledgers a subject's break and repositioning under `inboxSubjectResourceId(source, subject)` (`sha256:` and the SHA-256 of the JSON array `[source, subject]`), which the audit ledger's `resource_id` CHECK accepts; the old `${source}#${subject}` was refused, so `sweep` threw and no gap became a reconciliation break (Udofin PR-UDF-131; guide §7gw).

## 1.34.2

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3

## 1.34.1

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2

## 1.34.0

### Minor Changes

- 3a935df: `contextFromClaims` makes `principal.id` the token's `uid` (the `tenancy.user` id) when present and keeps `sub` in `principal.subject`; new `principalUserId(tx)` finds the caller's user by IdP subject for tokens without `uid` (PR-EQ-010; R1-D-378; guide §7gr).

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.33.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0

## 1.32.0

### Minor Changes

- a95c492: `SupportAccess.refuse(ctx, id, reason?)` keeps the tenant's reason (1 to 500 characters on one line) on the grant as `refusalReason` and in the `security.support_access.refuse` entry, and `BreakGlassTenantApproval.decided(ctx, { limit? })` lists the scoped grants the tenant has decided on (approved, expired, refused, revoked), newest first; migration tenancy/0034 (PR-FBX-73; R1-D-355).

## 1.31.4

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12

## 1.31.3

### Patch Changes

- 42557f7: `rateLimitError` sets `meta.retryAfterSeconds`, so `toProblem` gives `retry_after_seconds` and `problemHeaders` gives `Retry-After` on every 429 from `RateLimiter.consume`; `meta.retry_after` is kept with the same value (PR-UDF-102; R1-D-348).

## 1.31.2

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11

## 1.31.1

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10

## 1.31.0

### Minor Changes

- 8393ebf: `PLATFORM_MIGRATION_PACKAGES` includes `@infrabyx/registers` (R1-D-335), now published at 1.0.0: `infrabyx-migrate` applies `registers/0001_init.sql` and `0002_sealed.sql` when the package is installed, and skips it otherwise.

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.30.4

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8

## 1.30.3

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7

## 1.30.2

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/crypto@1.15.6

## 1.30.1

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5

## 1.30.0

### Minor Changes

- 591ff53: An unsigned partner original in the inbox (Udofin PR-UDF-085; R1-D-288). `EcosystemInbox.receive(ctx, mapped, { original })` without a `jws` keeps the original after the same checks, REGULATED, written once and with the JWS's reader roles; `ReceiveResult.originalSigned` and `InboxEvent.originalSigned` (`false` for unsigned, `null` with no original) and `originalRecordOf` (`{ original, signed }`) say which, and nothing claims a signature for it. Migration `tenancy/0033` drops 0029's original-with-JWS check; existing rows are untouched.

## 1.29.1

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4

## 1.29.0

### Minor Changes

- c07aefe: Two tenant approvers for a scoped `read` break-glass grant (owner addition (A) to #203; R1-D-286): `PgKernelOptions.breakGlassTenantApproversForRead` (1, the default, or 2). With 2 a `read` grant needs two different ORG_OWNER/ORG_ADMIN approvers, as `read_write` does, enforced by the kernel at use; `BreakGlassTenantApproval` takes the kernel's value. Migration `tenancy/0032` loosens two checks of 0031 so a `read` row may hold a second approver, and lets a second manager complete an earlier single `read` approval without lengthening it.

## 1.28.0

### Minor Changes

- fc9e98c: R1-D-284 (Finbyx PR-FBX-55). A scoped break-glass grant under the tenant's own control: migration `tenancy/0031` adds `tenancy.breakglass_tenant_approval` (forced RLS; a trigger lets only the acting tenant manager write a decision) and the definer `tenancy.breakglass_tenant_pending()`; `BreakGlassTenantApproval` (`pending`, `approve`, `refuse`, `revoke`, `status`) lets the tenant's ORG_OWNER or ORG_ADMIN approve a scoped grant (two different managers for `read_write`), at most for the grant's duration, refuse it or revoke at once, ledgered in the tenant. The kernel always refuses a scoped grant its tenant refused or revoked, and with the new `PgKernelOptions.requireTenantApprovedBreakGlass` (default false) any scoped grant without a live tenant approval: `IPB-SEC-005`, `meta.refusal` `tenant_approval`, ledgered in the tenant, not recorded as a use. Unscoped break-glass is unchanged. `SupportGrant.tenantApproved` is new. `@infrabyx/contracts`: the internal events `BreakGlassTenantApproved` and `BreakGlassTenantRevoked`. Product step: run `infrabyx-migrate` (0031), add the tenant's page and set the option (guide §7ev).

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.27.0

### Minor Changes

- 061f0d4: R1-D-283 (owner answer #201 (1), PR-UDF-083). The partner's original signed body is `REGULATED`, the class of the mapped `envelope` whose lender data it carries: migration `tenancy/0030` replaces `tenancy.add_ecosystem_inbox_original(...)` so new inboxes tag `<schema>.eco_inbox.original` `dataclass:REGULATED`, and retags the column of every inbox where tenancy 0029's `dataclass:INTERNAL` stands (a class a product set itself is left). A comment change only: the column, checks, trigger, grants and readers are 0029's. Product step: run `infrabyx-migrate` (0030); export, masking and AI-routing rules that read column classes now treat `original` as `envelope` (guide §7eu).

## 1.26.0

### Minor Changes

- 613e0e0: R1-D-280 (PR-UDF-084). An inbox's JWS can be narrowed to named roles: migration `tenancy/0028` adds `tenancy.restrict_ecosystem_inbox_jws('<schema>', array[<roles>])` (run from the product's own migration; app_rw and app_ro then select every column of `<schema>.eco_inbox` but `jws`), `tenancy.refresh_ecosystem_inbox_jws_grants()`, the registry `tenancy.eco_inbox_jws_reader` and the definers `tenancy.eco_inbox_jws(...)` and `tenancy.eco_inbox_jws_readable(...)` (allow-listed in the RLS lint). The kernel now sets `app.roles` from the verified context (well-formed role names only). `EcosystemInbox` reads `jws` only through the definer, so `receive`, `drain`, `sweep` and `list` behave as before on an inbox that is not restricted; new `jwsOf(ctx, source, eventId)` refuses a non-reader with `IPB-UX-011` (`INBOX_JWS_REFUSED`). Product step: run `infrabyx-migrate` (0028) before deploying this version, as `EcosystemInbox` calls the new functions; nothing is restricted until your migration asks for it (guide §7et).
- 90ffc18: R1-D-281 (PR-UDF-083). The inbox can keep a partner's original signed body beside the mapped event: migration `tenancy/0029` adds the nullable, write-once `<schema>.eco_inbox.original jsonb` (a JSON object of at most 262,144 octets, only with a JWS) to every inbox, `tenancy.add_ecosystem_inbox_original(...)`, and the definer `tenancy.eco_inbox_original(...)` (allow-listed in the RLS lint); a restricted inbox keeps `original` to the JWS's reader roles. `EcosystemInbox.receive(ctx, mapped, { jws, original })` refuses an original that is not an envelope, is too long or differs from the mapped event outside `data` (IPB-API-018, `meta.reason` `original-malformed`, `original-too-long`, `original-mismatch`), verifies the JWS over the original and stores both. `ReceiveResult` gains `original` (null without one), `InboxEvent` an optional `original`; new `originalOf(ctx, source, eventId)`, `INBOX_ORIGINAL_MAX_OCTETS` and `jsonbTextOctets`. Product step: run `infrabyx-migrate` (0029) before deploying this version, as `EcosystemInbox` writes and reads the new column (guide §7eu).

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.25.0

### Minor Changes

- a37e9fe: Finbyx PR-FBX-54 (R1-D-273): a scoped branch read inside a mutation. An approval executor gets a fourth argument, `kernel` (`ApprovalExecutorKernel`), whose `scopedBranchRead({ branchIds, reason }, fn)` runs `fn` read-only inside the executing transaction (a read unit as the read role, `transaction_read_only`, always rolled back) under the executor's context with its branch scope set to exactly the named branches (`allBranches` false, no current branch); it is bound to that one execution and refused once the executor returns. A capability named in the new `PgKernelOptions.scopedBranchReadCapabilities` is issued once by `kernel.scopedBranchReadCapability(name)` for the same call outside an executor (`cap.scopedBranchRead(tx, opts, fn)`); an ordinary request's `Tx` has no way in, and only a mutation transaction the kernel opened (or a joined call on one) is accepted. Every named branch (1 to 1000 distinct ids) must be granted to the caller: the new `PgKernelOptions.branchGrants(tx)` returns every branch the principal holds a grant on, closed ones included; without it the context's own `allBranches` or `branchIds` are the grants. The reason (1 to 500 characters, no control character) is required. Each read is ledgered `security.branch_scope.read` in the mutation's own transaction (it commits or rolls back with the mutation and does not count as the mutation's own ledger entry), naming the branches, the reason and the approval request (its business id) or the capability. A refusal is `IPB-SEC-005` with a fixed `meta.refusal` (`principal`, `branch_ids`, `reason`, `grants`, `ungranted`), ledgered `security.branch_scope.read_refused` after the transaction ends. Agents, support access, break-glass, service readers, external principals, impersonation and platform scope are refused. Writes inside are refused by PostgreSQL; units, nested scoped reads and any other statement on the mutation's transaction are refused while the read is open; the refusal of product code setting `app.*` is unchanged. Works inside `kernel.ambient` (the read takes its turn). New exports: `SCOPED_BRANCH_READ_ACTION`, `SCOPED_BRANCH_READ_REFUSED_ACTION`, `SCOPED_BRANCH_READ_REFUSALS`, `MAX_SCOPED_BRANCH_READ_REASON`, `BRANCH_ID_PATTERN`, `MAX_BRANCH_IDS` and the types `ScopedBranchReadOptions`, `ScopedBranchReadCapability`, `BranchGrantSource`, `ApprovalExecutorKernel`. No migration, setting or environment variable.

### Patch Changes

- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.24.1

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2

## 1.24.0

### Minor Changes

- cb859aa: Finbyx PR-FBX-53 (R1-D-266): the outbox relay keeps going past a row it cannot deliver. Each row's delivery is its own unit: a failure is counted on that row (`attempts`) and the rest of the batch is delivered and marked dispatched in the same commit; after `maxAttempts` failed attempts (new option, 1 to 100, default 5, `DEFAULT_OUTBOX_MAX_ATTEMPTS`) the row is parked in `tenancy.outbox_parked` (migration `tenancy/0027`, expand-only) with a fixed reason (`queue_refused`, `queue_unavailable`, `delivery_failed`; `OUTBOX_PARK_REASONS`, `outboxFailureReason`) and its attempt count, ledgered as `<schema>.outbox.park`, and skipped by every later pass. The batch's `<schema>.outbox.dispatch` entry gains `failed` and `parked` counts when a row failed. New `onFailure` option for the operational log. `OutboxParking` lists a tenant's parked rows and `requeue(ctx, schema, eventId)` hands one back with a fresh attempt budget: a ledgered mutation (`tenancy.outbox.requeue`) by a person holding `ORG_OWNER` or `ORG_ADMIN` (option `requeueRoles`). `outboxEventJob(event)` builds the QUEUE job (`eventJobName(type)` as the name, the full type in the data). Apply `tenancy/0027` before deploying the new relay.

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.23.1

### Patch Changes

- Updated dependencies [2769b78]
- Updated dependencies [5aba118]
- Updated dependencies [2a0ea72]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/config@1.24.0
  - @infrabyx/contracts@1.46.0
  - @infrabyx/crypto@1.14.0

## 1.23.0

### Minor Changes

- a107b8d: `EcosystemInbox.receive` verifies a regulated message's detached JWS and keeps it beside the event (Udofin PR-UDF-073; R1-D-257). With the new `regulated: { keys, replay }` option, `receive(ctx, envelope, { jws })` checks the `X-Infrabyx-JWS` value against the envelope's limits (compact detached, at most 1,024 octets), verifies it with `verifyRegulatedMessage`, and stores it in the new nullable `eco_inbox.jws` column; a failure is IPB-API-018 (`signature-invalid`) and nothing is stored. Handlers and `list` get `event.jws`; `receive` answers the stored JWS (the first one for a duplicate). Migration `tenancy/0026` adds the column to every existing inbox and to new ones, with a CHECK on its length and form and a trigger that refuses any later change (written once). Run `infrabyx-migrate`; pass the header value to `receive` instead of verifying it yourself first.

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
  - @infrabyx/config@1.23.1

## 1.22.2

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0

## 1.22.1

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3

## 1.22.0

### Minor Changes

- 206b3c1: `PgKernel.ambient` (Udofin PR-UDF-062; R1-D-237): a `mutate` by another principal of the ambient call's tenant now joins in a savepoint with its own `app.*` settings and ledger entries, and the settings of the call it was made from come back on every path; with `joinReads` its reads join the same way. Another tenant's `mutate` or `read` runs in its own transaction, as if no ambient mutation were open. Concurrent joined calls are queued and run one at a time in order instead of being refused; a call made inside a running joined call runs at once, and the ambient callback's own statements wait while a joined call runs. Still refused: another principal when it or the ambient call carries a break-glass grant or support access, an external principal or service reader, another scope, and a role other than the app role. No migration, setting or type change.

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/config@1.22.2

## 1.21.4

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2

## 1.21.3

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/config@1.22.0
  - @infrabyx/crypto@1.9.1

## 1.21.2

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0

## 1.21.1

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1

## 1.21.0

### Minor Changes

- 1cdbf0f: Reads joined to an ambient mutation (Udofin PR-UDF-037; R1-D-188). `PgKernel.ambient(ctx, fn, { joinReads: true })` (`AmbientOptions`) makes each `read` inside `fn` for the same tenant, principal, scope and grant run on the ambient transaction, so it sees that transaction's uncommitted writes: read-only, as the read role, with its own `app.*` settings, in a savepoint that is always rolled back, and one at a time with the joined mutations. Snapshot, support, external and platform service reads, and reads for another tenant or principal, keep their own transaction. Without `joinReads` nothing changes.
- 62dc1eb: The approvals a signed-in checker may check, paged (Udofin PR-UDF-047; R1-D-200). `ApprovalsEngine.listCheckable(ctx, { cursor?, limit? }) → { items: CheckableApproval[], nextCursor }` lists the tenant's pending, unexpired requests that the principal may decide now: never their own (maker ≠ checker), never one they have decided, and only where `decide`'s own rule lets them (the action's checker roles after the tenant's `mc.checker_roles` narrowing and its checker functions, and for a levelled request the open level's roles). An agent gets an empty list. `CheckableApproval` carries `id`, `action`, `summary`, `riskClass`, `makerId`, `createdAt`, `expiresAt`, `currentLevel`, `requiredCheckers` and `approvals`; never the payload, its digest or data class, or the diff. Oldest first, keyset pages on `(created_at, id)`, `limit` 1 to `CHECKABLE_MAX_LIMIT` (100, default `CHECKABLE_DEFAULT_LIMIT` 25), an opaque base64url `nextCursor`; a bad cursor or limit is refused with a `RangeError` before any read. Read through the kernel, so RLS keeps it to the tenant. `decide` now takes its checker rule from the same private function the list uses; who may check, the levels and every decision path are unchanged. Migration `tenancy/0025` adds a partial keyset index on pending, unexpired requests, built concurrently (run `infrabyx-migrate`; no column, policy or grant changes, export map unchanged).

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
  - @infrabyx/config@1.20.0

## 1.20.7

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2

## 1.20.6

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1

## 1.20.5

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0

## 1.20.4

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/crypto@1.5.18

## 1.20.3

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/crypto@1.5.17

## 1.20.2

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16

## 1.20.1

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15

## 1.20.0

### Minor Changes

- 1089dc7: Ordered approval levels (#125, PR-LDC-38; migration `tenancy/0023`): decided in order, tighten-only, a different person at every level, any rejection ends the request, the delay from the last level. `ApprovalRecord` gains `levels`, `currentLevel` and `currentLevelApprovals`.
- 1089dc7: `ApprovalsEngine.cancelIn(tx, id, reason)`: cancel inside the caller's transaction with `cancel`'s rules, a required reason and never an agent; `cancel` takes an optional reason; `ApprovalRecord.cancelReason`. Migration `tenancy/0022` adds the nullable `cancel_reason` column (PR-LDC-37).
- 1089dc7: The shared rate limiter (PR-LDC-54; migration `tenancy/0024`): `RateLimiter.hit` and `consume` count per tenant, bucket, keyed-hashed key and fixed window in PostgreSQL (no ledger row per hit; the `svc_rate_limit` role may only count), `rateLimitError` (429 `IPB-SEC-019`) and `rateLimitHeaders`; `RateLimitSweep` deletes only fully expired windows with one ledger entry per run (owner answer #129).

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
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0
  - @infrabyx/config@1.15.0
  - @infrabyx/crypto@1.5.14

## 1.19.0

### Minor Changes

- 15be78b: `ApprovalsEngine.cancelIn(tx, id, reason)`: cancel inside the caller's transaction with `cancel`'s rules, a required reason and never an agent; `cancel` takes an optional reason; `ApprovalRecord.cancelReason`. Migration `tenancy/0022` adds the nullable `cancel_reason` column (PR-LDC-37).

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/config@1.14.0
  - @infrabyx/crypto@1.5.13

## 1.18.2

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12

## 1.18.1

### Patch Changes

- 0aa0f1d: Register `tenancy.outbox` for the outbox relay (`tenancy` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/config@1.13.3
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.18.0

### Minor Changes

- 496180e: Wave 11: module lifecycle and tenant entitlements (Finbyx PR-FBX-43; OWNER-QUESTIONS #123; R1-D-107; R1-plan M76).

  - **`tenancy`:** `tenancy/0020` and `TenantEntitlements`. A licence change is a request and an approval by two different people, both ledgered: requested by PLT_SUPER_ADMIN or PLT_FINANCE, approved by a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER (never the requester, a tenant user, a support role or an impersonation); R3 outside production, R4 (60-minute delay) in production; applied once. Versions and notices are insert-only and written only on the platform's approved path. The tenant is told of every grant, revocation and lapse (`onNotice`, `forTenant`); a lapsed or revoked licence refuses writes (`assertWritableIn`, `tenancy.entitlement_status(sku)`) and keeps every record readable. `recordLapses` is the daily sweep.
  - **`contracts`:** the platform role `PLT_FINANCE`; `@infrabyx/contracts/module-lifecycle` (the Spec §11.1 lifecycle and edges, `AttachableModule`, `EntitlementChangeInput`, `entitlementStatusOn`, the guard codes); the `ModuleAttached`, `ModuleDetached` and `LegalHoldChanged` schemas (Spec §6.14, §6.16); id prefixes `lic` and `lcn`.

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10

## 1.17.0

### Minor Changes

- e86dedf: Wave 10 (R1-plan M72 to M74).

  - **`audit`: retire an empty capture table (OWNER-QUESTIONS #122, R1-D-102; Finbyx PR-FBX-39).** `audit/0008` adds `audit.retire_capture(regclass)`: for `app_migrate` only, only inside a migration applied by the platform runner, refused unless the registered table has no rows. It writes the retirement into the capture chain (`audit.capture_retirement`, itself captured, action `audit.capture.retire`), keeps every capture row, ends the registration, and lets the drop guard admit the drop of that one table in the same transaction only; the commit fails if the table is not dropped. Every other drop is still refused. Use: `select audit.retire_capture('<schema>.<table>'); drop table <schema>.<table>;` in one migration. Install `audit/0008` as the database owner, as `audit/0003`.
  - **`tenancy`: one tenant-id rule (Finbyx PR-FBX-40, R1-D-103).** `tenancy/0019` refuses a tenant id other than `tnt_` followed by 1 to 60 lower-case letters and digits, or a ULID; it first checks the existing tenants and stops, naming them, if one breaks the rule. The migration runner sets `ipb.migration` to the file it applies, for that file's transaction.
  - **`contracts`:** `TENANT_ID_REGEX`, `TENANT_ID_PATTERN`, `isTenantId`; every id they admit fits every port's storage prefix. Three new ports, interfaces only (R1-D-104): DISPATCH (`DispatchPort`, ADR-0008, Finbyx PR-FBX-41), COURT_DATA (`CourtDataPort`, ADR-0009, PR-FBX-42) and ODR (`OdrPort`, ADR-0010, PR-FBX-44; Ecosystem Spec 8.9), with catalogue rows.
  - **`testing`:** `FakeDispatch`, `FakeCourtData`, `FakeOdr`, `equatorOdrStub()` (with the group-company disclosure) and the three contract suites.
  - **`workflow`:** timer ids follow the tenant-id rule.

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/contracts@1.24.0
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9

## 1.16.1

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0

## 1.16.0

### Minor Changes

- 67be297: Sandbox changes in production are R4 (OWNER-QUESTIONS #118, R1-D-96): `TenantSandbox` takes the deployment's `appEnv`; a change to a tenant of a production deployment (`prod`, `dr`, `pre-prod`), or when `appEnv` is not given, is raised at R4, so it can be applied only 60 minutes after its approval, in either direction; in any other environment it stays R3 (one approver, no delay). `sandboxChangeRisk(appEnv)` is exported.

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8

## 1.15.0

### Minor Changes

- 3c9bb25: Sandbox changes under maker-checker (OWNER-QUESTIONS #115, R1-D-95). Taking a tenant into or out of the sandbox is now `TenantSandbox.request(caller, tenantId, sandbox, reason)` by a PLT_SUPER_ADMIN (an R3 approval request in that tenant), `decide(...)` by a different platform approver (PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER, in a platform context only), then `apply(caller, tenantId, requestId)` by a PLT_SUPER_ADMIN, which uses the approval once and sets the flag in one ledgered `tenancy.tenant.sandbox.set` transaction (the ledger keeps the reason and the request id). `TenantSandbox.set` is refused (`IPB-SEC-005`); `TenantSandbox` takes the `approvals` engine. `ApprovalsEngine.consumeIn(tx, id, action)` uses an approved request once inside the caller's own transaction. A sandbox flag set at tenant creation is unchanged.

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.14.1

### Patch Changes

- bc2c301: Security fix (R1-D-92): no statement can run on a kernel transaction's connection after the transaction has ended. A `tx` used after its `mutate` or `read` returned is refused with `KernelGuardError`; an ambient mutation waits for every joined call still running before it ends, fails when one was, and refuses a joined call that starts after it ended. Before this fix, a joined call left running when its ambient mutation ended (a sibling of a refused call, or one not awaited) could run its next statements on the pooled connection's next transaction, which may belong to another tenant.

## 1.14.0

### Minor Changes

- 1dda4b2: Approval expiry from a product setting (OWNER-QUESTIONS #106; LawDocsComply PR-LDC-19; R1-D-89): the new registered key `mc.expiry_hours.{action}` (TENANT tier, 1 to 168 hours, tighten-only, R4) is read by `settingsApprovalPolicy` as `TenantApprovalPolicy.expiryHours`, and `ApprovalsEngine` uses it only to shorten the action's platform expiry, clamped to [1 hour, the platform period]; it never lengthens it. `expiryHoursFor(risk, financial, tenantHours?)` and `APPROVAL_MIN_EXPIRY_HOURS` are exported.
- 1dda4b2: Sandbox tenants (LawDocsComply PR-LDC-29; R1-plan M60; R1-D-87), failing closed.

  - `contracts`: `KernelContext.sandbox`, set by the kernel only and never trusted from a caller, and
    `isSandboxed(ctx)`, true unless the kernel read the tenant's flag as false; the `sandboxed`
    delivery state.
  - `tenancy`: migration 0018 adds `tenancy.tenant.sandbox` (default false), `tenancy.tenant_sandbox()`
    for the kernel and a trigger that lets only a platform context carrying the action
    `tenancy.tenant.sandbox.set` change it. `PgKernel` reads the flag once per read and mutate
    transaction into `tx.ctx.sandbox`, overwriting whatever the caller passed (absent when there is
    no tenant row). `TenantBootstrap` takes `sandbox`; `TenantSandbox.set` (PLT_SUPER_ADMIN, platform
    context, a reason) changes it, ledgered in the tenant.
  - `notify`: migration 0005 widens the delivery state check. In a sandbox tenant every delivery
    that would leave the platform (email, SMS, WhatsApp, push) is recorded and ledgered as
    `sandboxed` and never handed to an adapter: immediate sends, `dispatchDue`, digests and one-time
    codes alike; in-app messages are still written. A tenant whose flag cannot be read sends nothing.
  - `ai`: in a sandbox tenant the chat and embedding gateways refuse a call whose data class
    (declared, or raised by the scrubber) is above INTERNAL with `IPB-PORT-003`, recorded on the run
    (`sandbox_refused`) and ledgered as the other refusals are; PUBLIC and INTERNAL calls proceed.

  Products: run the migrations (`tenancy` 0018, `notify` 0005). Every tenant that sends notifications
  or calls the AI gateway with data above INTERNAL needs its `tenancy.tenant` row, the platform tenant
  included: without one the kernel cannot read the flag and the ports fail closed.

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.13.0

### Minor Changes

- b8c1f2c: Approvals (R1-D-86): `ActionPolicy.platformCheckerRoles`, so an action can add product roles to its tenant checkers while a platform context keeps its own; `DEFAULT_TENANT_CHECKERS` and `DEFAULT_PLATFORM_CHECKERS` are exported.

### Patch Changes

- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5

## 1.12.0

### Minor Changes

- c8b8f88: External grantee kinds `nhb`, `nabard`, `ifsca`, `roc_inspector`, `rcs_inspector`, `crcs_inspector`, `secretarial_auditor`, `tax_auditor`, `concurrent_auditor` and `cooperative_auditor` (PR-LDC-07), with `tenancy.external_grant`'s kind check widened in `tenancy/0016`. A scoped break-glass (PR-LDC-08 (c)): `BreakGlass.request(ctx, reason, minutes, { tenantId, modules?, access? })` narrows a grant to one tenant, its modules (schemas) and `read` (default) or `read_write`; the kernel refuses another tenant, a platform context, a write under `read` and a statement naming another module (`IPB-SEC-005`), and ledgers each refusal (`security.breakglass.scope_refused`) in the tenant touched through the new `PgKernelOptions.audit`, without which a scoped grant is refused. No scope keeps IPB-02-06's behaviour. `BreakGlassGrant.scope` and `BreakGlassUse.scope` show it (R1-D-75).
- c8b8f88: Tenant-consented support access, a grant separate from break-glass (PR-LDC-08 (a), (b), PR-LDC-20; owner answer #104; R1-D-76): `SupportAccess` (`request` by a `PLT_SUPPORT` principal in the tenant; `consent` by the tenant's ORG_OWNER or ORG_ADMIN; `approve` by a second, different one for `read_write`; `refuse`, `revoke` at once; `list`; `reads`, every read made under a grant), `SupportReads.read` (each read ledgered as `platform.support_read` and recorded for the tenant) and `supportContext(tenantId, principalId)`, onto which a product maps its own support role. Grants list modules, are read-only by default and last at most 24 hours (`tenancy/0017`: `tenancy.support_grant`, `tenancy.support_read`, `tenancy.support_read_record`). The kernel refuses a support principal without a live grant in the tenant (`IPB-TRUST-003`), any read outside `SupportReads`, any write under a read grant and any module outside the grant (`IPB-SEC-005`, ledgered as `security.support_access.scope_refused`), and any `PLT_SUPPORT` context with another role, a platform context, impersonation or break-glass.

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/contracts@1.19.0
  - @infrabyx/config@1.10.0
  - @infrabyx/crypto@1.5.4

## 1.11.0

### Minor Changes

- 9c368c7: `fieldCryptoForTenant(kms, tenantId, opts?)` returns a `TenantFieldCrypto`, a FieldCrypto bound to one validated tenant id (`tnt_` and a ULID) with the tenant key-id convention of the KMS adapter (`tenantFieldKeyId`: LocalKms `local:tenant:<id>`, AWS KMS `alias/ipb/tenant/<id>`, Vault Transit `tenant-<id>`); calls for another tenant and unknown adapters are refused (PR-LDC-16; R1-D-73).
- 9c368c7: `EcosystemInbox.receive` takes `exclusiveWith`: event types sharing a business key of which only the first stored is processed, as Ecosystem Spec v1.3 requires for one provisioning request (R1-D-70).

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/contracts@1.18.0
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.10.1

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2

## 1.10.0

### Minor Changes

- b3edda2: `TenantBootstrap` (PR-LDC-12, R1-D-67): creates a tenant for a provisional id with its initial settings, the product's first rows and its first ledger entry in one transaction; idempotent per id; `bootstrap` refused in prod, dr and pre-prod, `provision` for the Operations Hub adapter in every environment.
- b3edda2: `ApprovalsEngine.consumeMandateApproval` and `mandateVerifier` (R1-D-66): an approved `payments.mandate.change` request at R3 or above is consumed once, under the row lock and with a ledger entry, only for the same tenant, operation, mandate and amount; the action is registered by the engine and never executed on approval or by hand.

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/config@1.9.0
  - @infrabyx/contracts@1.16.0
  - @infrabyx/crypto@1.5.1

## 1.9.2

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0

## 1.9.1

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0

## 1.9.0

### Minor Changes

- 7910610: Ambient mutations and principal-bound idempotency keys (Udofin PR-UDF-033; Finbyx PR-FBX-21; IPB-10-07; R1-D-48). `PgKernel.ambient(ctx, fn, opts)` opens a mutation that every `mutate` on the same kernel joins in a kernel savepoint with its own settings and ledger check, so `idempotent()` covers handlers whose services open their own mutations; a joined call must be the same tenant, principal, scope and grant, and joined calls run one at a time. Migration `tenancy/0015` adds `principal_id` to `tenancy.idempotency_key`: another principal presenting a key gets 409 IPB-PORT-004. `idempotencyRequestHash(method, route, body, { params })` and `IdempotencyKeyInterceptor` hash the route parameters. Run `infrabyx-migrate`.
- 05c3122: Officer functions per legal entity (Finbyx PR-FBX-31; IPB-02-33; R1-D-46). Migrations `tenancy/0013` (`entity_ref`, `register_ref`, `single_holder` and `revoke_request_id` on `tenancy.function_assignment`) and `tenancy/0014` (a unique partial index built concurrently: one active single-holder row per tenant, function and entity). `TenantFunctions` takes `policies` per function (`FunctionPolicy`: `perEntity`, `singleHolder`, `checkedRevocation`, `registerRequired`; `OFFICER_POLICY` sets all four). `requestAssign` takes `entityRef` and `registerRef`; `requestRevoke` raises an R3 `tenancy.function.revoke` request, and `revoke` refuses a function with `checkedRevocation`; `withFunctions` counts a per-entity function only in `ctx.entityId`; `authzAttributes(ctx)` lists each function's entities for AUTHZ. Without a policy a function behaves as before. Run `infrabyx-migrate`.

### Patch Changes

- 0da0398: `infrabyx-migrate` runs a file marked `-- infrabyx:no-transaction` one statement at a time (Udofin PR-UDF-031; R1-D-44). PostgreSQL runs a multi-statement query as one implicit transaction, so a lint-clean `CREATE INDEX CONCURRENTLY` on an existing table failed with "cannot run inside a transaction block". A failure part-way names how many statements ran; the file stays unrecorded and the next run repeats it from the start, so write such files to be re-runnable. `splitStatements(sql)` is exported from `@infrabyx/tenancy/migrate`.
- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
- Updated dependencies [1e721cd]
- Updated dependencies [854e309]
- Updated dependencies [854e309]
  - @infrabyx/contracts@1.15.0
  - @infrabyx/config@1.6.0
  - @infrabyx/crypto@1.4.0

## 1.8.0

### Minor Changes

- e41c3bd: External grants opened from a product's own approvals (Finbyx PR-FBX-22; IPB-08-19; R1-D-40). Migration `tenancy/0012` adds `source`, `source_approval_id`, `pii_level` (none, masked, full) and `export_allowed` to `tenancy.external_grant` (existing grants read as masked, no export), `tenancy.external_grant_source` (one grant per product approval in a tenant), and `tenancy.external_pii_level()` and `tenancy.external_export_allowed()` for a product's policies and export gate. `ExternalGrants.fromApproved(tx, …)` opens an active grant in the transaction of the product's executor with its approval id, maker and checker (different people), the mapped grantee kind and at most 90 days; `revokeFromApproved` revokes it at once. Run `infrabyx-migrate`.
- 92706c4: Kernel-owned nested units (Finbyx PR-FBX-30; IPB-02-51; R1-D-41). A mutation's `tx.unit(fn)` opens a savepoint the kernel names, runs `fn`, and releases it, or rolls back to it when `fn` throws and returns `{ ok: false, error }`, so one failed item of a batch rolls back alone (with its ledger entries and outbox rows) and the transaction carries on. A rolled-back unit's ledger entry no longer counts for the commit check. Callers still cannot issue `SAVEPOINT` or `RELEASE` themselves; read transactions have no units; at most 100,000 units per transaction.
- d66ffad: Named tenant functions under maker-checker (Finbyx PR-FBX-20; IPB-02-33; R1-D-39). Migration `tenancy/0011` adds `tenancy.function_assignment`. `TenantFunctions` assigns `FN:CRO`, `FN:CCO`, `FN:COMPLIANCE_OFFICER` and a product's own functions through an approved R3 `tenancy.function.assign` request (an ORG_OWNER or ORG_ADMIN asks, a different one approves, never the assignee), revokes at once with a reason, and `withFunctions(ctx)` adds the person's active functions to the session's roles (dropping any a token claimed). `ApprovalsEngine` honours an action's `checkerFunctions` and the tenant's `FN:` entries in `mc.checker_roles.<action>` (tighten-only; `checkerFunctionsFor`), and `ApprovalWorkflow` sends inbox items to the function holders. `contracts`: `FUNCTION_ROLE_REGEX`, `PLATFORM_FUNCTIONS`, `isFunctionRole`, and `FN:` roles in `RoleSchema`. Run `infrabyx-migrate`.

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0
  - @infrabyx/config@1.5.2
  - @infrabyx/crypto@1.3.1

## 1.7.2

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/config@1.5.1

## 1.7.1

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/crypto@1.2.7

## 1.7.0

### Minor Changes

- 2e3a2d3: Break-glass visible to the tenant (Finbyx PR-FBX-10 item 3; R1-D-28). The kernel records each use of a break-glass grant in the tenant it touches (migration `tenancy/0009`, `tenancy.breakglass_use`, readable by the tenant, written only by definer functions). `BreakGlassTenantNotices` lists the uses and raises `BreakGlassUsed` once per grant for the product to notify.
- 3f20011: External read access (Finbyx PR-FBX-10 item 5; R1-D-29). Migration `tenancy/0010` adds the SELECT-only, switch-only `app_external` role, the `tenancy.external_grant` table and `tenancy.external_allows()` for products' restrictive policies. `ExternalGrants` requests, approves (a second ORG_OWNER or ORG_ADMIN), revokes and lists grants; `ExternalReads` is the one way an external grantee reads, with a ledger entry per read; `externalContext` builds its context. rls-lint gains the `external-read` rule.

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6

## 1.6.0

### Minor Changes

- 138ae44: Inbound idempotency (IPB-10-07; Finbyx PR-FBX-10 item 4; R1-D-27). `idempotent(tx, request, work, { audit })` claims the client's `Idempotency-Key` inside the change's transaction: identical replays return the stored response; another body is 409 IPB-PORT-004; a key still running is 409 IPB-API-011. `IdempotencyKeyInterceptor` (`@infrabyx/tenancy/nest`) requires the UUIDv7 key on POST and PATCH and sets the replay headers. `IdempotencyExpiry` purges expired keys per tenant. Migration `tenancy/0008` adds `tenancy.idempotency_key`.

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/crypto@1.2.5

## 1.5.0

### Minor Changes

- 2b307e0: The branch context (R1-D-26). The kernel checks and sets `app.branch_id`, `app.branch_ids` and `app.branch_scope` for each transaction. Migration `tenancy/0007` adds `tenancy.branch_allowed(branch_id)` for branch-level RLS policies; it denies by default.

### Patch Changes

- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.4.0

### Minor Changes

- cd25633: The kernel sets `app.action` and `app.reason` (`MutateOptions.reason`, 1 to 500 characters) for each mutation, so the statutory capture records why a change was made (R1-D-25).

### Patch Changes

- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.3.5

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0

## 1.3.4

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/crypto@1.2.2

## 1.3.3

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1

## 1.3.2

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0

## 1.3.1

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/config@1.0.6

## 1.3.0

### Minor Changes

- b6058d3: The Ecosystem inbox (Spec §3.5; G2): migration `0006` adds `tenancy.create_ecosystem_inbox('<schema>')`, and `EcosystemInbox` stores each event before processing, de-duplicates by `(source, id)` and business key, processes in `seq` order per subject, parks gaps for 15 minutes, replays them through the product's callback and turns a gap still open into a reconciliation break. Every write is ledgered.

### Patch Changes

- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/config@1.0.5
  - @infrabyx/crypto@1.0.3

## 1.2.1

### Patch Changes

- Updated dependencies [1c869a8]
  - @infrabyx/config@1.0.4

## 1.2.0

### Minor Changes

- 75e9ea4: `TenantSweep` and migration `0005` (PR-UDF-013): list the tenants as `SVC_TENANT_SWEEP` (only `id` and `status`; the read is ledgered in each tenant) and run a scheduled job once per tenant in that tenant's context, as the job's own service principal, reporting each tenant's failure without stopping the others.

### Patch Changes

- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.1.3

### Patch Changes

- c0ce8ff: `infrabyx-migrate` names each platform package with migrations that it skipped as not installed, and `--require-all` refuses instead (IPB-MOD-001) before connecting; `platformSources` takes `{ missing: "error" }`, an `onSkipped` callback and several directories to resolve from (PR-FBX-06).
- 2724cd6: Security (PR-UDF-016): migration `0004` makes every `svc_*` service role switch-only for `app_rw` and `app_ro` (INHERIT FALSE, SET TRUE), makes both NOINHERIT, and revokes `svc_outbox_relay` from `app_ro`, so the read-only role can no longer append to the audit ledger or update outbox tables. Run `infrabyx-migrate`.

## 1.1.2

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/tenancy/…`); before, they exited 0 without running (PR-UDF-005).
- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2

## 1.1.1

### Patch Changes

- 53a973c: Mask rule `passport` (IPB-02-22: last 3 characters shown, ledgered reveal), used by the telemetry scrubber (PR-UDF-007).

## 1.1.0

### Minor Changes

- 588b509: `OutboxRelay` relays registered module outboxes to the QUEUE as the `SVC_OUTBOX_RELAY` service reader (owner answer #74(e), R1-D-01). Migration `tenancy/0003` creates the `svc_outbox_relay` role with no grant and `tenancy.register_outbox('<schema>')`, which a module migration calls to grant it select of the relayed columns and update of `dispatched_at` and `attempts` on that one `<schema>.outbox`, plus a platform-scope discovery policy. One pass reads the pending rows per tenant (ledgered per tenant, as every service read), then in each tenant's own context delivers the batch, marks it dispatched and writes the batch's ledger entry in the same transaction. The kernel lets that reader mutate only `<schema>.outbox.dispatch` in a tenant context, running as its own database role. Products replace their own relays: run `infrabyx-migrate`, add `select tenancy.register_outbox('<schema>')` to a migration per module, and run `new OutboxRelay({ kernel, audit, deliver })` in the worker.

### Patch Changes

- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0
  - @infrabyx/config@1.0.1
  - @infrabyx/crypto@1.0.1

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/config@1.0.0
  - @infrabyx/contracts@1.0.0
  - @infrabyx/crypto@1.0.0

## 0.6.0

### Minor Changes

- 9d8cd8c: PL6 session 2: `infrabyx-migrate --db-file <path>` reads the database URL from the first line of a file, so the `infrabyx-app` chart's migration job takes it from the secrets CSI mount and the password never appears in arguments or the environment (IPB-02-28). `--db` still works; passing both is refused.

### Patch Changes

- Updated dependencies [b3934f9]
  - @infrabyx/config@0.5.1

## 0.5.0

### Minor Changes

- e8e83cb: `infrabyx-migrate` applies `@infrabyx/brand` migrations after `@infrabyx/vidhi` when the package is installed.

### Patch Changes

- b0dc390: `infrabyx-migrate` applies `@infrabyx/cms` migrations after `@infrabyx/brand`.
- 686d24b: `infrabyx-migrate` applies `@infrabyx/consent` migrations after `@infrabyx/cms`.
- 275d4ba: `infrabyx-migrate` applies `@infrabyx/feedback` and then `@infrabyx/trust` migrations after `@infrabyx/consent`.
- Updated dependencies [de53086]
- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [b0dc390]
- Updated dependencies [275d4ba]
- Updated dependencies [934355c]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
- Updated dependencies [b7de3c6]
  - @infrabyx/config@0.5.0
  - @infrabyx/contracts@0.5.0
  - @infrabyx/crypto@0.4.1

## 0.4.0

### Minor Changes

- 183c532: `memberStatus(tx, userId)`: whether a member of the transaction's tenant is active and the roles they hold now, for background re-checks such as scheduled Vidhi runs (PL4-D-09).

### Patch Changes

- 200b25a: `infrabyx-migrate` applies `@infrabyx/ai` migrations after `export` (PL4-D-03).
- b205b1d: `infrabyx-migrate` applies `@infrabyx/vidhi` migrations after `ai` (PL4 session 6).
- Updated dependencies [2b07109]
- Updated dependencies [200b25a]
- Updated dependencies [f6e9a88]
- Updated dependencies [f6e9a88]
- Updated dependencies [200b25a]
- Updated dependencies [9af583a]
- Updated dependencies [288ae44]
- Updated dependencies [b205b1d]
- Updated dependencies [183c532]
- Updated dependencies [f6e9a88]
  - @infrabyx/contracts@0.4.0
  - @infrabyx/config@0.4.0
  - @infrabyx/crypto@0.4.0

## 0.3.0

### Minor Changes

- 3951517: Cross-tenant service readers (owner answer #22, PL3-D-21): `ServiceReader`, `serviceReaderContext`
  and `serviceReaderRole`. The kernel runs a reader's platform-scope read as its own database role,
  refuses every reader mutation except the `platform.service_read` ledger entry for its own read,
  and `contextFromClaims` refuses a token that claims a reader role. Each read that returns rows is
  ledgered in every tenant it touched. Also `tenantHasRoleHolder` for the rules review assignee.
- dd7a98b: Maker-checker additions (PL3-D-07, PL3-D-08, PL3-D-19), migration `tenancy/0002_approvals_pl3.sql`
  (expand-only): requests expire after 7 days, or 72 hours for R4, R5 and financial R3
  (`expire`, terminal, `IPB-UX-012`, `ApprovalExpired`); `remind` and `escalate` (to `ORG_ADMIN`,
  `ApprovalEscalated`, never decides); the checker `diff` (field names only above INTERNAL); the
  tighten-only tenant policy hook for `mc.checker_roles` and `mc.dual_checker_above`;
  `PLT_SECURITY_OFFICER` may cancel (IPB-02-80); `observers` called inside each transition's
  transaction. Products run `infrabyx-migrate` to apply 0002.
- e268b60: `PgKernel.read(ctx, fn, { snapshot: true })` runs a REPEATABLE READ read-only transaction, and
  `infrabyx-migrate` applies `@infrabyx/export` migrations when the package is installed (PL3-D-22).
- 1ed0659: `infrabyx-migrate` applies `@infrabyx/notify` migrations (after `@infrabyx/workflow`).
- 53697f5: `infrabyx-migrate` applies `@infrabyx/rules` migrations (after `@infrabyx/connectors`) when the
  package is installed.
- dd7a98b: `infrabyx-migrate` applies `@infrabyx/workflow` migrations (after `@infrabyx/rules`).

### Patch Changes

- Updated dependencies [50093e9]
- Updated dependencies [2725b6c]
- Updated dependencies [dd7a98b]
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
- Updated dependencies [53697f5]
- Updated dependencies [3951517]
  - @infrabyx/config@0.3.0
  - @infrabyx/contracts@0.3.0
  - @infrabyx/crypto@0.3.0

## 0.2.0

### Minor Changes

- 7a36249: `FieldCrypto` seals with envelope format v2 under `{ tenant_id, purpose: "field" }` (PL2-D-50), adds `rewrapField` and `formatVersion`; v1 fields stay readable.
- 858a76a: `infrabyx-migrate` applies `@infrabyx/connectors` migrations after seed whenever the package is
  installed, so products keep a single migrate command (PL2-D-34).

### Patch Changes

- Updated dependencies [5482043]
- Updated dependencies [efd00ab]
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
- Updated dependencies [13c7379]
- Updated dependencies [0c4535d]
- Updated dependencies [0c4535d]
  - @infrabyx/crypto@0.2.0
  - @infrabyx/config@0.2.0
  - @infrabyx/contracts@0.2.0

## 0.1.0

### Minor Changes

- 245318b: PL1 tenancy: tenant context from verified claims only, the PostgreSQL transaction kernel (SET LOCAL, app_rw, statement guard, impersonation and agent guards, ledger-required commit), outbox and inbox, the maker-checker engine with risk-class delays and two-checker tenant delete, break-glass and impersonation, field-level envelope encryption and masking rules, `infrabyx-migrate` with checksums, `infrabyx-rls-lint`, Drizzle and NestJS adapters, and migration `tenancy/0001_init.sql`.

  Audience: developer · Reg: none · Notice class: standard

### Patch Changes

- c2cf60a: PL0 toolchain baseline: pnpm 9 lockfile, Turborepo pipeline, ESLint 10 flat config with the IPB
  rules `ipb/vendor-import`, `ipb/schema-boundary` and `ipb/no-process-env` (placeholders),
  Vitest, Prettier, Renovate per IPB-01 §01.4.1.2, SHA-pinned CI and release workflows, and the
  `ipb:check` structural checks. Released with the seven PL1 packages at 0.1.0 (PL1-D-02 / D-06); the fifteen later-phase packages stay unpublished scaffolds until their own phase.

  Audience: internal · Reg: none · Notice class: standard

- Updated dependencies [c2cf60a]
- Updated dependencies [542194d]
- Updated dependencies [a17086c]
- Updated dependencies [8f44a2c]
  - @infrabyx/config@0.1.0
  - @infrabyx/contracts@0.1.0
  - @infrabyx/crypto@0.1.0
