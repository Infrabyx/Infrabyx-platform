# @infrabyx/notify

## 1.28.1

### Patch Changes

- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [1891651]
- Updated dependencies [65b0e32]
- Updated dependencies [27af0f4]
- Updated dependencies [a158c8f]
- Updated dependencies [c35652a]
- Updated dependencies [a158c8f]
- Updated dependencies [368f6a6]
- Updated dependencies [7d499ec]
- Updated dependencies [1891651]
- Updated dependencies [27af0f4]
- Updated dependencies [27af0f4]
- Updated dependencies [c637577]
- Updated dependencies [acedfdc]
- Updated dependencies [368f6a6]
- Updated dependencies [667fd17]
  - @infrabyx/contracts@1.126.0
  - @infrabyx/tenancy@1.68.0
  - @infrabyx/config@1.62.0
  - @infrabyx/crypto@1.33.0

## 1.28.0

### Minor Changes

- ec2d968: PR-UDF-179: a daily job deletes messages (`MessageCleanup`) and sent envelopes of every outbox (`OutboxCleanup`) that are older than the product's days. Off: it needs the setting `trust.cleanup.decisions` and the same decision in code. A year at least; the first run counts only; the product names what has to stay. `LEGAL_HOLD_RESOURCES` has two more: `notify.notification` and `outbox`. Migrations `tenancy/0066`, `notify/0017` and `notify/0018`. R1-D-806; guide §7qz.
- 1087435: LDC-97: an error of an identity adapter never holds the query of a call, nor the sentence of Zitadel's answer. New `NotifyService.enqueueSecretTo` with the option `fieldCrypto`: a letter with a secret in the caller's transaction, sealed until it is settled. Migration `notify/0016`. R1-D-799; guide §7qt.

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
  - @infrabyx/tenancy@1.67.0
  - @infrabyx/crypto@1.32.1

## 1.27.0

### Minor Changes

- c2a132f: **`notify` (PR-EQ-1011):** `mayDeliver` asks the product just before a delivery leaves; `NotificationRequest.channel` sends on one named channel; `TenantTemplateStore` takes a legal review by language (`review`), and `TemplateRegistrations` keeps the SMS and WhatsApp texts with their state. Migration `notify/0015` also repairs the WhatsApp choices of an organisation, which the database refused with an error since `notify/0004`.

  **`vidhi` (PR-OH-51):** `Notebooks.setSourceState` puts a source aside or takes it out, and what used it is old; `setPeople`, `writers` and `access` say who reads and who adds; `orders: "refuse"` refuses a paper with orders to the AI (`hasOrders` in `ai`). The people given for a single source (`addSource`, `acl`) now count; before, the list was stored and never used. Migration `vidhi/0007`. R1-D-793; guide §7qs.

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/tenancy@1.66.0
  - @infrabyx/config@1.60.0
  - @infrabyx/crypto@1.32.0

## 1.26.3

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.26.2

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1
  - @infrabyx/tenancy@1.64.1

## 1.26.1

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/tenancy@1.64.0
  - @infrabyx/config@1.58.2

## 1.26.0

### Minor Changes

- f361519: **Every product changes on the same day:** `principal_hash` of `MarketingConsentUpdated` is now the hash with the group consent key, `addressHash` of `@infrabyx/crypto`, in place of a plain SHA-256 (PR-018, question #381; R1-D-702; guide §7pw). A receiver that still compares with the plain hash finds nobody and loses the withdrawal. `EcoMarketingConsentUpdated` asks for 64 lower-case hex characters. `contact_hash` of `LeadCaptured` is the same keyed hash (question #393; R1-D-720), and `EcoLeadCaptured` refuses the old form with `sha256:` before it. What NOTIFY gives to `onConsentChanged` now passes that schema: `consent_id` is a `cns_` id, and `brand_pack_id` is null where there is none. `SubscriptionPaymentFailed` may carry `dunning_stage`, an open code; `NONE` (`DUNNING_OVER`) says that no reminder is open (PR-078). Two keys are longer, as the owner answered #388 (R1-D-704): `status` in the key of `ControlEvidenceCollected`, and `dunning_stage`, where it is given, in the key of `SubscriptionPaymentFailed`.

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2
  - @infrabyx/tenancy@1.63.2

## 1.25.2

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.25.1

### Patch Changes

- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [0f013ab]
  - @infrabyx/contracts@1.118.0
  - @infrabyx/tenancy@1.63.0
  - @infrabyx/crypto@1.30.0
  - @infrabyx/config@1.57.0

## 1.25.0

### Minor Changes

- d9345d5: One message with a secret of the product's own, such as the link of a letter to sign, to an account by its id: `NotifyService.sendSecretTo` keeps neither the secret nor the address. `ContactVerification.startForAccount` and `confirmForAccount` send a code to the same account (PR-LD-65, R1-D-743; guide §7pa).

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
  - @infrabyx/contracts@1.117.0
  - @infrabyx/tenancy@1.62.0
  - @infrabyx/crypto@1.29.0
  - @infrabyx/config@1.56.0

## 1.24.1

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/config@1.55.0
  - @infrabyx/contracts@1.116.0
  - @infrabyx/tenancy@1.61.0
  - @infrabyx/crypto@1.28.0

## 1.24.0

### Minor Changes

- a00a144: `otherConsentKeys` and `moveToConsentKey`: the group's consent key can be changed without losing a block or a refusal that was kept under the old one (PR-OH-49, R1-D-725; guide §7ol).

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
  - @infrabyx/tenancy@1.60.1

## 1.23.0

### Minor Changes

- 5bab80e: A notice to a customer account whose person is signed out, by the account's id (PR-LD-56; R1-D-708). `customerContacts({ identity, accountOf? })` is the `contacts` of a `NotifyService`: the login of the account, or the email it verified, goes to the channel and is never given to the product. Nothing for an account that is closed, switched off, being erased or another tenant's. New: `SealedAddress`, `SealedContactResolver`, `NotifyContacts`; `ContactResolver.resolve` also gets the tenant of the notification. `accountLogin` answers nothing, and no error, for an account that Keycloak no longer has.

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [6c79074]
- Updated dependencies [282f5f2]
- Updated dependencies [6cae50e]
- Updated dependencies [34fefd7]
- Updated dependencies [b5977d6]
  - @infrabyx/contracts@1.114.0
  - @infrabyx/config@1.53.0
  - @infrabyx/tenancy@1.60.0
  - @infrabyx/crypto@1.26.0

## 1.22.1

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1
  - @infrabyx/tenancy@1.59.2

## 1.22.0

### Minor Changes

- c9c43f9: `NotifyService` takes `notices`: the product's words and link for any notice, the platform's own included, for a tenant's own emails and the titles. `emailTemplates.recipientName` turns `{{recipient_name}}` on, read from the new optional `name` of `ContactResolver` (PR-LDC-91, R1-D-690).

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2
  - @infrabyx/tenancy@1.59.1

## 1.21.0

### Minor Changes

- e302f37: `NotifySettings` names `explain`, so that a wrapper does not drop it (PR-LDC-89, R1-D-679).

### Patch Changes

- Updated dependencies [6483813]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.20.1

### Patch Changes

- 1f91abd: A migration says what an erased workspace leaves in the tables of this package. Off until the owner's yes (PR-LD-20, R1-D-674).
- Updated dependencies [33512bd]
- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/tenancy@1.58.0
  - @infrabyx/config@1.52.0
  - @infrabyx/crypto@1.24.2

## 1.20.0

### Minor Changes

- 807403f: The message class `staff.key_added` offers `removed_at` (PR-EQ-057).

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [228ab8b]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/tenancy@1.57.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.19.3

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/tenancy@1.56.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0

## 1.19.2

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/config@1.49.0
  - @infrabyx/tenancy@1.55.0

## 1.19.1

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
- Updated dependencies [0cef664]
- Updated dependencies [7d4254e]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/tenancy@1.54.0
  - @infrabyx/config@1.48.0
  - @infrabyx/crypto@1.22.19

## 1.19.0

### Minor Changes

- 687f5d7: `notifyOtpSender` takes `factorNoticeClasses`, the notices about a customer's second factors (R1-D-636). Guide §7mt.

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18

## 1.18.0

### Minor Changes

- ed1c740: A setting that cannot be read refuses or takes the stricter side; before, it counted as not set (R1-D-631). Guide §7mq.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/tenancy@1.53.0
  - @infrabyx/crypto@1.22.17

## 1.17.3

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0

## 1.17.2

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0
  - @infrabyx/tenancy@1.51.1

## 1.17.1

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0

## 1.17.0

### Minor Changes

- ca48272: A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16
  - @infrabyx/tenancy@1.50.3

## 1.16.7

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15

## 1.16.6

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/crypto@1.22.14
  - @infrabyx/tenancy@1.50.1

## 1.16.5

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/crypto@1.22.13

## 1.16.4

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12
  - @infrabyx/tenancy@1.49.1

## 1.16.3

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.16.2

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10
  - @infrabyx/tenancy@1.48.1

## 1.16.1

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/tenancy@1.48.0

## 1.16.0

### Minor Changes

- 3238634: `ExportServiceOptions.personalWorkspace`: the only member of a workspace made for one person may make a full export without a second `ORG_OWNER`, by passing their own MFA step-up (at most 300 seconds old) to `request`. Off until a product gives the function; the platform checks the membership itself (PR-LD-21, R1-D-599; guide §7ls). The person is told by e-mail: `personalWorkspace.tell`, `notifySoleMemberExport` and the class `export.sole_member`.

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9
  - @infrabyx/tenancy@1.47.1

## 1.15.2

### Patch Changes

- 0ac1a9a: The text of an e-mail reply is read faster when it has millions of very short lines; the result is the same (R1-D-623).
- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0

## 1.15.1

### Patch Changes

- dd72da9: Security: an HTML reply is turned into text in one pass, so a crafted reply can no longer hold up the process, and a very long line no longer ends in an error. The text is the same as before. No setting, migration or call changes. R1-D-622.

## 1.15.0

### Minor Changes

- cc44c63: `TenantTemplateStore` keeps a draft of a tenant's template: `saveDraft`, `draft`, `drafts`, `discardDraft`, `proposeDraft`. A variable may be the whole address of a link (`href="{{name}}"`), checked against `emailTemplates.linkHosts` at every delivery. `<img src="{{brand_logo}}" alt="…">` carries the brand's logo from `emailTemplates.logo`. A class's SMS template takes `by_locale`: one DLT template and variable order for each language. Migration `notify` 0012. PR-EQ-040; R1-D-590; guide §7lk.

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.14.4

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7
  - @infrabyx/tenancy@1.45.2

## 1.14.3

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0
  - @infrabyx/tenancy@1.45.1

## 1.14.2

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.14.1

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5
  - @infrabyx/tenancy@1.44.1

## 1.14.0

### Minor Changes

- 1b24281: An approval level may name the legal entity whose officer decides it (`entityRef`), up to ten levels, and a delayed approval may run in its approver's name (`runDelayedAs: "approver"` with `approverNow`); both off until a product names them. Migrations `tenancy` 0046 and 0047. An executor's `ConflictError` in a timer's run is now retried and reported. PR-OH-22, PR-OH-24; R1-D-582, R1-D-583; guide §7ld.

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4

## 1.13.1

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3
  - @infrabyx/tenancy@1.43.2

## 1.13.0

### Minor Changes

- e40a59c: Security (R1-D-592; guide §7lm): the checks of text that people outside the product write read it as a browser does.

  - `notify`: a tenant's own HTML email. A template that uses unusual spaces or character references to hide something is refused when it is proposed, and an active one stops its delivery. The person who proposed it and the organisation's administrators are told, in the Work Inbox or, without one, in the app (migration `notify` 0011).
  - `brand`: the SVG logo cleaner drops styles that load a file through an escape, a split word or `image-set`.
  - `testing`: `markupCorpusCases("html" | "svg")`, for every field of yours that takes such text. `cms` runs it and needed no change.
  - `contracts`: `ResolvedTemplate.source`, optional. `hlp`: the entry `hlp.notify.template_refused`.

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2
  - @infrabyx/tenancy@1.43.1

## 1.12.0

### Minor Changes

- 5b2c685: Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.11.0

### Minor Changes

- 860c06b: `approval.requested` when a request or its next level opens (`notifyApprovalNotifier(…, { requested: true })`, `approvalNotices`, `ApprovalsEngine.checkersNow`; PR-OH-22 (1) of 23 Dec); `BreakGlass.review`, the end and review of a grant on `BreakGlassUse`, and `BreakGlassTenantApproval.requests` (migration `tenancy` 0044; PR-OH-23 of 23 Dec). R1-D-565; guide §7kw.
- 5908443: `ContactVerification` proves a mobile number or email address for staff and customers (PR-EQ-012); `SecretHandover` takes a tenant's client secret straight into SECRETS (PR-EQ-025 (3)); `notifyOtpSender` gains `purposeClasses` and `recipientRef`. Migration `connectors` 0018. R1-D-556; guide §7kn.
- c6de14b: A customer can add a second login to the account and remove one again (PR-EQ-013): `startLoginLink`, `confirmLoginLink`, `startLoginUnlink`, `confirmLoginUnlink`, `secondLogin`; `CustomerOtpSender.notice` and `noticeClasses`. Off until `int.identity.customer.second_login.enabled`. Migration `connectors` 0019 must run before this version starts: every customer sign-in reads its table. R1-D-557; guide §7ko.
- 860c06b: A refused setting change is recorded (`settings.setting.refused`, `recordRefusal`; PR-UDF-143); `digestEntries` reads what an in-app digest carried (migration 0010; PR-FBX-1005 (b)); `NotificationPreferences` has a table layout with groups (PR-FBX-1006). R1-D-564; guide §7kv.
- 551b4f4: Time-limited elevation for platform staff (PR-EQ-028): `StaffElevation` (request, approve, decline, end, open, list), `assertHardwarePasskey`, `KernelContext.elevationGrantId`, the kernel's check on every transaction with the options `requireStaffElevation` and `elevatedActions` (off by default), the event `StaffElevationGranted` and the mandatory notice class `staff.elevation` (migration 0043). R1-D-560; guide §7kr.

### Patch Changes

- Updated dependencies [860c06b]
- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [a8b1a9b]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [860c06b]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [cf611ea]
- Updated dependencies [551b4f4]
  - @infrabyx/tenancy@1.42.0
  - @infrabyx/contracts@1.89.0
  - @infrabyx/config@1.35.0
  - @infrabyx/crypto@1.22.0

## 1.10.4

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6
  - @infrabyx/tenancy@1.41.4

## 1.10.3

### Patch Changes

- 3904728: `dispatchDue` takes `channels` and `refPrefixes`, so that another dispatcher can take the rest (Finbyx PR-FBX-1005 (a); R1-D-550; guide §7ki).
- Updated dependencies [3904728]
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5
  - @infrabyx/tenancy@1.41.3

## 1.10.2

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4
  - @infrabyx/tenancy@1.41.2

## 1.10.1

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5
  - @infrabyx/tenancy@1.41.1

## 1.10.0

### Minor Changes

- 189d97c: Queue and approval defects from OperationsHub (PR-OH-16 and PR-OH-22 (2), (4) of 23 Dec; R1-D-543; guide §7kc). **Two migrations: `tenancy/0040`, `notify/0009`. Run them before the new code.**

  - `notify`: a worker claims a delivery before it sends it, so two workers never send one message twice; an in-app message is stored once per delivery; each digest entry goes into one digest. The ledger has a new action, `notify.delivery.claim`.
  - `notify`: `setPreferences` no longer counts a channel that is switched off (`kill.msg.<channel>`) as one that still reaches the person for a mandatory class.
  - `tenancy`: a request with levels can need up to 15 checkers (five levels of three), as the engine already allowed; the table's check stopped at 3.

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.9.5

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0

## 1.9.4

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/tenancy@1.39.10

## 1.9.3

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2
  - @infrabyx/tenancy@1.39.9

## 1.9.2

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0
  - @infrabyx/tenancy@1.39.8

## 1.9.1

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.9.0

### Minor Changes

- ae1f30e: Notifications for PR-FBX-15 (plan §6.4, owner question #312; R1-D-511). Three catalogue classes: `approval.decided` (maker-checker, urgent, to the maker, `outcome` `approved`, `rejected` or `returned`), `settings.change_scheduled` and `settings.change_effective` (transactional, digest-first). New on `NotifyService`: `unreadCount(ctx)`, `markRead(ctx, ids)` (1 to 100 ids) and `markAllRead(ctx)`, on the caller's own in-app list only, ledgered as `notify.inapp.read`. New: `ApprovalNotifier.decided(tx, record, outcome)`, `notifySettingsNotifier(notify, members)` for the config version observer, and `isActionItemClass`. In-app stays on for action items (maker-checker classes): a preference turning it off is refused with `IPB-NTF-001`. See guide §7ji.

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0
  - @infrabyx/tenancy@1.39.6

## 1.8.25

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/tenancy@1.39.5

## 1.8.24

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9

## 1.8.23

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8
  - @infrabyx/tenancy@1.39.3

## 1.8.22

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7
  - @infrabyx/tenancy@1.39.2

## 1.8.21

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/config@1.28.0
  - @infrabyx/crypto@1.20.6
  - @infrabyx/tenancy@1.39.1

## 1.8.20

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.8.19

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4
  - @infrabyx/tenancy@1.38.2

## 1.8.18

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3
  - @infrabyx/tenancy@1.38.1

## 1.8.17

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0

## 1.8.16

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2
  - @infrabyx/tenancy@1.37.6

## 1.8.15

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1
  - @infrabyx/tenancy@1.37.5

## 1.8.14

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2
  - @infrabyx/tenancy@1.37.4

## 1.8.13

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1
  - @infrabyx/tenancy@1.37.3

## 1.8.12

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0
  - @infrabyx/tenancy@1.37.2

## 1.8.11

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1
  - @infrabyx/tenancy@1.37.1

## 1.8.10

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/tenancy@1.37.0
  - @infrabyx/config@1.26.2

## 1.8.9

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3
  - @infrabyx/tenancy@1.36.3

## 1.8.8

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2
  - @infrabyx/tenancy@1.36.2

## 1.8.7

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1
  - @infrabyx/tenancy@1.36.1

## 1.8.6

### Patch Changes

- 71610a8: Security (R1-D-429): the e-mail pattern now reads a long value in linear time; the addresses found and the values accepted are unchanged.
- Updated dependencies [591cfb0]
- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/tenancy@1.36.0
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/config@1.25.5

## 1.8.5

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.8.4

### Patch Changes

- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3

## 1.8.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3
  - @infrabyx/tenancy@1.34.2

## 1.8.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2
  - @infrabyx/tenancy@1.34.1

## 1.8.1

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.8.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0
  - @infrabyx/tenancy@1.33.0

## 1.7.8

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0

## 1.7.7

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12
  - @infrabyx/tenancy@1.31.4

## 1.7.6

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3

## 1.7.5

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11
  - @infrabyx/tenancy@1.31.2

## 1.7.4

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10
  - @infrabyx/tenancy@1.31.1

## 1.7.3

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.7.2

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8
  - @infrabyx/tenancy@1.30.4

## 1.7.1

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7
  - @infrabyx/tenancy@1.30.3

## 1.7.0

### Minor Changes

- 4e319d1: PR-UDF-088 (R1-D-296; guide §7fc). **Behaviour change, fixing a defect:** NOTIFY no longer cuts an SMS variable to 30 characters or the list to 10 variables. It refuses with the new `IPB-NTF-008` (422; `meta.reason` `sms_var_too_long` or `sms_too_many_vars`, naming the variable and its length, never the value) at `send`, `enqueue` and `notifyStaff` when an SMS delivery is planned, in `previewTemplate`, and at delivery. `contracts` exports the limits `SMS_VAR_MAX_LENGTH` (30) and `SMS_MAX_VARS` (10), which the `SmsMessage` schema uses; `notify` re-exports them with `smsVars`. A product whose SMS values can pass 30 characters must split them across DLT variables or use another channel.

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6

## 1.6.16

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5
  - @infrabyx/tenancy@1.30.1

## 1.6.15

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0

## 1.6.14

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4
  - @infrabyx/tenancy@1.29.1

## 1.6.13

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0

## 1.6.12

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.6.11

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0

## 1.6.10

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.6.9

### Patch Changes

- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.6.8

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2
  - @infrabyx/tenancy@1.24.1

## 1.6.7

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.6.6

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
  - @infrabyx/tenancy@1.23.1

## 1.6.5

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [beca045]
- Updated dependencies [5b1257d]
- Updated dependencies [199c930]
- Updated dependencies [27057c2]
- Updated dependencies [a107b8d]
- Updated dependencies [a702fdc]
- Updated dependencies [f3293a2]
  - @infrabyx/contracts@1.45.0
  - @infrabyx/crypto@1.13.0
  - @infrabyx/tenancy@1.23.0
  - @infrabyx/config@1.23.1

## 1.6.4

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0
  - @infrabyx/tenancy@1.22.2

## 1.6.3

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3
  - @infrabyx/tenancy@1.22.1

## 1.6.2

### Patch Changes

- 2cb5b3f: `notifyStaff` (and `enqueueStaff`) answer `recipients` sorted by principal id on the first call and on every replay of the same idempotency key, and `deliveryReceipt` lists its recipients in the same order (R1-D-234). Before, a replay returned the recipients in delivery-id order, and ULIDs made in the same millisecond are not ordered, so a replay could list the same people in a different order. Who is notified, and how many times, is unchanged.
- Updated dependencies [206b3c1]
- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/tenancy@1.22.0
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/config@1.22.2

## 1.6.1

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2
  - @infrabyx/tenancy@1.21.4

## 1.6.0

### Minor Changes

- 053e16a: Borrower email with byte-identical attachments and a delivery receipt, and the verified email (Udofin PR-UDF-055; R1-D-224). `contracts`: `NotificationRequest.attachments` (`NotificationAttachment`: STORAGE key, SHA-256, file name, PDF, PNG or JPEG; at most 10), `DeliveryRecord.vendorRef` and `DeliveryRecord.attachments` (the receipt), `EmailMessage.files` (`EmailAttachment`: verified bytes, sent unchanged, only to an adapter with `attachments: "native"`), `EMAIL_ATTACHMENT_LIMITS`, `EMAIL_ATTACHMENT_MEDIA_TYPES`, `emailAttachmentTypeOf`, `attachmentExtensionFits`; optional `CustomerIdentityPort.startEmailVerification`, `confirmEmailVerification` and `verifiedEmail` (`VerifiedCustomerEmail`). `config`: the settings `ntf.email.attachments.enabled` (tenant), `ntf.email.attachments.confidential` and `int.identity.customer.email_capture.enabled` (platform), all off. `notify`: attachments read from STORAGE at send and checked (class, type, SHA-256, 10 MiB) before the adapter; the receipt in `deliveryStatus`; migration `0008_email_attachments` (two nullable columns; expand-only). `connectors`: `ses` and `brevo` take `files` and check each SHA-256 again; the verified-email capture in the customer IDENTITY adapters (`emailCapture` option, `readCustomerEmailCapture`, `CustomerAuthStore.saveVerifiedEmail` and `verifiedEmail`, optional); migration `0015_customer_verified_email` (expand-only). `testing`: the SES and Brevo stubs record each attachment's SHA-256. Everything is off by default; nothing existing changes. Apply `notify/0008` and `connectors/0015` before turning either feature on.
- 48810fd: Staff and RE-administrator notifications by role (Udofin PR-UDF-052; R1-D-222). `contracts`: a staff class (`NotificationClass.audience: "staff"`, `subject_variables`; in-app and email only, declared variables, never marketing; `STAFF_CHANNELS`), `StaffRole`, `StaffNotificationRequest`, `StaffSendResult`, `DeliveryReceipt`, the optional `NotifyPort.notifyStaff` and `deliveryReceipt`, and the error `IPB-NTF-007`. `notify`: `notifyStaff` and `enqueueStaff` find the active holders of the roles (or of an `FN:` function) in the context's tenant at send time and send a staff class whose variables carry no personal data and whose subject carries only references; nobody holding the roles is a recorded `no_recipients` outcome; `deliveryReceipt` gives each recipient's delivery states; `lintEmailTemplate` takes `subjectVariables` (`lintOptionsFor`), and `lintStaffTitles` checks staff titles at start. `send` and `enqueue` refuse a staff class; nothing existing changes otherwise. No migration, no setting.

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/config@1.22.0
  - @infrabyx/crypto@1.9.1
  - @infrabyx/tenancy@1.21.3

## 1.5.3

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0
  - @infrabyx/tenancy@1.21.2

## 1.5.2

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1
  - @infrabyx/tenancy@1.21.1

## 1.5.1

### Patch Changes

- Updated dependencies [82dc7ef]
- Updated dependencies [1cdbf0f]
- Updated dependencies [2f9d3f8]
- Updated dependencies [b0e0b72]
- Updated dependencies [1cdbf0f]
- Updated dependencies [9e626ef]
- Updated dependencies [aac1c2c]
- Updated dependencies [62dc1eb]
- Updated dependencies [d58d5f0]
- Updated dependencies [dbaecff]
- Updated dependencies [80a843a]
- Updated dependencies [1cdbf0f]
- Updated dependencies [ff2a74b]
- Updated dependencies [d35f7e9]
  - @infrabyx/contracts@1.37.0
  - @infrabyx/tenancy@1.21.0
  - @infrabyx/crypto@1.7.0
  - @infrabyx/config@1.20.0

## 1.5.0

### Minor Changes

- 955cc67: TallyPrime agent key notices (owner answer #139 (1); R1-D-186). `TallyAgentService.sendKeyNotices(ctx)` tells the tenant's administrators on day 80 and again on day 85 of an agent's key, once each, through the new platform notification class `accounting.agent_key_expiring` (mandatory, in-app and email); `TallyAgentView.keyNoticeDay`; `TALLY_AGENT_KEY_NOTICE_DAYS` and `TALLY_AGENT_KEY_NOTICE_CLASS`. From day 90 the gateway's 403 says how to re-enrol (`keyExpiredDetail`). Migration `connectors/0009` (expand-only): `tally_agent.key_notice_day`. Help entry `hlp.notify.accounting.agent_key_expiring`.

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/tenancy@1.20.7

## 1.4.2

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1
  - @infrabyx/tenancy@1.20.6

## 1.4.1

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/tenancy@1.20.5

## 1.4.0

### Minor Changes

- 34f5e49: Inbound mail replies (PR-LDC-50, R1-D-177; migration `notify/0007`): a notification sent with `reply: { threadRef }` gives each email delivery a `reply+<token>@<ntf.reply.domain>` address whose token is stored only as its SHA-256, bound to the thread, the recipient and the address hash (30 days by default, 50 replies). `receiveReplies(messages)` takes what an EMAIL adapter's `verifyInbound` returned and accepts a reply only with a live token, its recipient as the sole `From`, the adapter's DMARC verdict (or, with no enforceable policy, aligned DKIM and strictly aligned SPF), a bounded parse (postal-mime 4.2.1: 10 MiB, 200 parts, depth 10, 64 KiB of headers, 998-octet lines, a charset allow-list) and attachments quarantined and scanned; the text has its quoted history removed. One `notify.reply` row, one ledger entry and one `NotificationReplyReceived` event per accepted reply; everything else is dropped and counted, its body never stored. `getReply(ctx, id)` reads a reply. Products wire `replies: { storage, av }` and map `notify.reply` and `notify.reply_token` in their export maps.

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18

## 1.3.13

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17

## 1.3.12

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16
  - @infrabyx/tenancy@1.20.2

## 1.3.11

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15
  - @infrabyx/tenancy@1.20.1

## 1.3.10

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
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0
  - @infrabyx/tenancy@1.20.0
  - @infrabyx/config@1.15.0
  - @infrabyx/crypto@1.5.14

## 1.3.9

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/tenancy@1.19.0
  - @infrabyx/config@1.14.0
  - @infrabyx/crypto@1.5.13

## 1.3.8

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12
  - @infrabyx/tenancy@1.18.2

## 1.3.7

### Patch Changes

- 0aa0f1d: Register `notify.outbox` for the outbox relay (`notify` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/config@1.13.3
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.3.6

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10

## 1.3.5

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9

## 1.3.4

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0
  - @infrabyx/tenancy@1.16.1

## 1.3.3

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/tenancy@1.16.0
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8

## 1.3.2

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.3.1

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1

## 1.3.0

### Minor Changes

- 1dda4b2: Tenant notification templates (LawDocsComply PR-LDC-27; R1-plan M58; R1-D-90). `TenantTemplateStore` keeps versioned tenant overrides per class, channel and locale in `notify.tenant_template` (migration `notify/0004`, expand-only, forced RLS) behind wave 2's `TemplateResolver`: pass `store.resolver.resolve` as `templates`. An email override is a subject, a required plain-text part and an optional HTML part with `{{var}}` placeholders, linted by `lintEmailTemplate` (the class's variable whitelist, `templateVariables`; field limits; a strict HTML allow-list with no script, style, iframe, form or embedded content, no event handlers, https, mailto and tel links only, no remote images and no variables in attributes) and rendered by `renderEmailTemplate` with every HTML value escaped; security classes keep the catalogue's email. SMS and WhatsApp overrides only select a template the product's `TemplateRegistry` has registered for the tenant (DLT template with its sender and entity ids; an approved WhatsApp template by name and language), never free text, and a selection no longer registered fails the delivery closed. Every change is the R3 maker-checker request `notify.template.change` (`requestChange`, tenant owner, admin or maker; `registerApprovals`, tenant checkers only), whose executor checks the content digest and the base version, supersedes the previous version and ledgers `notify.template.activate` in the approving transaction; `history`, `get` and `resolvedOf` read the versions. `NotifyService.previewTemplate(ctx, class, channel, locale, vars)` returns the message delivery would hand the port, built by the same code. The email channel sends tenant content as `EmailMessage.content` and refuses an adapter without the `content` capability. Catalogue classes may declare `variables`; the platform classes now do where their variables are known, and the catalogue lint checks them against the SMS and WhatsApp template variables.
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

- 1dda4b2: NOTIFY tags each email `notify_class` with an SES-safe value (the class id with `.` as `-`) in place of `ipb_class`, which the `ses` adapter refused (reserved prefix, dotted value), so emails through `ses` no longer fail with `IPB-PORT-001`.
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.2.3

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5

## 1.2.2

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/tenancy@1.12.0
  - @infrabyx/contracts@1.19.0
  - @infrabyx/config@1.10.0
  - @infrabyx/crypto@1.5.4

## 1.2.1

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.2.0

### Minor Changes

- 714ad01: Per-tenant templates (`templates` option; `null` fails closed) and delivery reports routed by vendor reference (`routeEmailEvents`, `routeSmsReports`, `routeWhatsappEvents`) through the dispatcher's ledgered service reader; migration `notify/0003` (PR-FBX-33, PR-LDC-15; R1-D-69).

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2
  - @infrabyx/tenancy@1.10.1

## 1.1.14

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/config@1.9.0
  - @infrabyx/tenancy@1.10.0
  - @infrabyx/contracts@1.16.0
  - @infrabyx/crypto@1.5.1

## 1.1.13

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0
  - @infrabyx/tenancy@1.9.2

## 1.1.12

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0
  - @infrabyx/tenancy@1.9.1

## 1.1.11

### Patch Changes

- af2ae98: SMS and WhatsApp template values in the template's order (Udofin PR-UDF-025; R1-D-54). The stored variables lost their order in `jsonb`, so a positional DLT template could receive them shuffled. `templates.sms.vars` and `templates.whatsapp.vars` (optional) name the order; a missing named variable fails the delivery instead of sending; without a list, names sort naturally (`v1`, `v2`, … `v10`).
- Updated dependencies [7910610]
- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
- Updated dependencies [1e721cd]
- Updated dependencies [854e309]
- Updated dependencies [854e309]
- Updated dependencies [0da0398]
- Updated dependencies [05c3122]
  - @infrabyx/tenancy@1.9.0
  - @infrabyx/contracts@1.15.0
  - @infrabyx/config@1.6.0
  - @infrabyx/crypto@1.4.0

## 1.1.10

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [e41c3bd]
- Updated dependencies [92706c4]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0
  - @infrabyx/tenancy@1.8.0
  - @infrabyx/config@1.5.2
  - @infrabyx/crypto@1.3.1

## 1.1.9

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/config@1.5.1
  - @infrabyx/tenancy@1.7.2

## 1.1.8

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.1.7

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/tenancy@1.7.0
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6

## 1.1.6

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/crypto@1.2.5

## 1.1.5

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.1.4

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.1.3

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0
  - @infrabyx/tenancy@1.3.5

## 1.1.2

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/tenancy@1.3.4
  - @infrabyx/crypto@1.2.2

## 1.1.1

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1
  - @infrabyx/tenancy@1.3.3

## 1.1.0

### Minor Changes

- 849b8f9: One-time sign-in codes (R1-D-19): `NotifyService.sendOneTimeCode` sends at once on a `security` class, records and ledgers the delivery with `[redacted]` in place of the code and never stores the address; `notifyOtpSender` is the `CustomerOtpSender` the IDENTITY customer adapters call.

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/tenancy@1.3.2

## 1.0.8

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/config@1.0.6
  - @infrabyx/tenancy@1.3.1

## 1.0.7

### Patch Changes

- Updated dependencies [b6058d3]
- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/tenancy@1.3.0
  - @infrabyx/config@1.0.5
  - @infrabyx/crypto@1.0.3

## 1.0.6

### Patch Changes

- Updated dependencies [1c869a8]
  - @infrabyx/config@1.0.4
  - @infrabyx/tenancy@1.2.1

## 1.0.5

### Patch Changes

- Updated dependencies [75e9ea4]
- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/tenancy@1.2.0
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.0.4

### Patch Changes

- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3

## 1.0.3

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/notify/…`); before, they exited 0 without running (PR-UDF-005).
- Updated dependencies [8a2587e]
- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2
  - @infrabyx/tenancy@1.1.2

## 1.0.2

### Patch Changes

- Updated dependencies [53a973c]
  - @infrabyx/tenancy@1.1.1

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0
  - @infrabyx/tenancy@1.1.0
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
  - @infrabyx/tenancy@1.0.0

## 0.3.1

### Patch Changes

- Updated dependencies [9d8cd8c]
- Updated dependencies [b3934f9]
  - @infrabyx/tenancy@0.6.0
  - @infrabyx/config@0.5.1

## 0.3.0

### Minor Changes

- b7de3c6: PL5 session 7: the platform catalogue's help keys move from `ntf.*` to the help-key form `hlp.notify.*` (for example `hlp.notify.security.login_alert`), registered in the platform help registry. Message keys (`title_key`) and the `ntf.*` settings keys are unchanged. A product that links to the old help keys should use the new ones.

### Patch Changes

- Updated dependencies [de53086]
- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [b0dc390]
- Updated dependencies [b0dc390]
- Updated dependencies [275d4ba]
- Updated dependencies [934355c]
- Updated dependencies [686d24b]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
- Updated dependencies [b7de3c6]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
  - @infrabyx/config@0.5.0
  - @infrabyx/contracts@0.5.0
  - @infrabyx/tenancy@0.5.0
  - @infrabyx/crypto@0.4.1

## 0.2.0

### Minor Changes

- 9af583a: Platform notification class `vidhi.digest` (in-app by default, e-mail optional) for "What Vidhi did today" (PL4-D-11).
- 183c532: Platform notification classes `vidhi.schedule.skipped` (in-app) and `vidhi.schedule.paused` (mandatory, in-app and e-mail) for scheduled Vidhi runs (PL4-D-09).

### Patch Changes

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
- Updated dependencies [183c532]
- Updated dependencies [200b25a]
- Updated dependencies [b205b1d]
  - @infrabyx/contracts@0.4.0
  - @infrabyx/config@0.4.0
  - @infrabyx/crypto@0.4.0
  - @infrabyx/tenancy@0.4.0

## 0.1.0

### Minor Changes

- 1ed0659: First release (publishable, PL1-D-20): `NotifyService` (NOTIFY_PORT) with the notification
  catalogue and `infrabyx-notify-lint`, routing, quiet hours and digest, `kill.msg.*`, resend classes
  with held deliveries, the platform suppression list (C-23) with an R2 lift, marketing consent and
  one-click unsubscribe, sealed push tokens (`PgPushTokenStore`), delivery reports and
  `notifyApprovalNotifier`. Migration `notify/0001_init.sql` (PL3-D-20).
- 3951517: Owner answers #22 and #23 (PL3-D-21), migration `notify/0002_service_readers.sql`: the dispatcher
  and the unsubscribe link read as the service readers `SVC_NOTIFY_DISPATCH` and
  `SVC_NOTIFY_UNSUBSCRIBE`; collection and recovery classes go only inside the contact window
  (08:00–21:00 in the recipient's zone, never bypassed), which a product may narrow through the
  `contactWindow` hook and never widen; the mandatory class `inbox.escalated`.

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
- Updated dependencies [3951517]
- Updated dependencies [dd7a98b]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [53697f5]
- Updated dependencies [dd7a98b]
  - @infrabyx/config@0.3.0
  - @infrabyx/contracts@0.3.0
  - @infrabyx/crypto@0.3.0
  - @infrabyx/tenancy@0.3.0
