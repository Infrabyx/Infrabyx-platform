# @infrabyx/connectors

## 1.90.0

### Minor Changes

- 368f6a6: PR-OH-55: `VaultSecrets` takes `auth: { kind: "token-provider", token: async () => … }`, as `VaultTransit` does. The token is asked for at each call, so a renewed one needs no new start. Both adapters refuse an empty token before anything is sent, and never show what the provider threw. R1-D-819; guide §7re.
- acedfdc: PR-OH-58 (Keycloak, off until the realm's specification asks for it): `passkeyProof` makes the token say `hwk` after a sign-in with a passkey alone; `accountsWithoutEmail` and `provisionNamedUser` for people without a mail address; the list of known passwords is in `policy/keycloak/`. Repaired for every realm at the next `applyRealm`: a browser is asked for a passkey that it can find again (`required`, where `Yes` was sent). R1-D-830; guide §7ro.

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

## 1.89.0

### Minor Changes

- 9d0fc4d: PR-EQ-1007 (2): `verifyWebhook` of Cashfree and Razorpay answers `payment.disputed` when a bank asks a payment back, with `dispute` (id, state, last day, code of the reason). Before it was `other`. A message alone: the port has no call to answer it. `FakePayments.dispute()` makes one in your tests. R1-D-804; guide §7qy.
- 9e8c673: Two people release `kill.payouts`; one still turns it on. `FlagAdmin.set` answers `pending` for the release and needs `approvals` and the action `FLAG_RELEASE_ACTION`. The record of a payout is kept 10 years. Migrations `config/0019`, `connectors/0035`. R1-D-803; guide §7qx.
- 30d4421: Bank payouts through Cashfree, step 1: `CashfreePayouts` of `@infrabyx/connectors/payouts`, off (`int.payouts.cashfree.enabled`) and never tried. New: `PAYOUT_ACTION`, `payoutApprovalPayload`, `PgPayoutRecordStore`, `startCashfreePayoutsStub`. `PAYOUTS` is REGULATED by default. Migration `connectors/0032`. R1-D-782; guide §7qg.
- bb31c37: Bank payouts, step 3, off: `PayoutComparison` compares the payouts with the bank's statement each day, and every difference waits for a person. Migration `connectors/0034`. R1-D-784; guide §7qi.
- 6353dd0: Bank payouts, step 2, off: limits with ceilings that are zero until the owner names them, a receiver whose name the bank confirmed, a day's wait after a changed account, and a stop that one person presses and two release (`PayoutStop`). Migration `connectors/0033`. R1-D-783; guide §7qh.
- d9a6d7b: For a product that keeps the record of its sign-ins for longer (PR-UDF-181): "sign out everywhere", the removal of a device, a new sign-in with the same browser and the erasure of an account no longer delete that record. It is locked in `connectors.customer_sign_in_locked`, seen by nobody, opened by `LockedSignInRecords` for a legal hold or an authority's written order, and deleted by `CustomerSignInRetention` when its days are over. Without the longer time nothing changes. Migration `connectors/0037` (one new, empty table). R1-D-817; guide §7rd.
- 755a3a6: PR-UDF-181: a product can keep the record that a sign-in code was asked for up to 400 days (`int.identity.customer.retention.challenge_hours`, now at most 9600; default 24 as before). Above 720 hours `CustomerSignInRetention` takes out what the check of the code needed, so only the record stays. The new setting `int.identity.customer.retention.signed_out_record_days` (0 to 400, default 0) keeps the record of a signed-out browser apart from the days in which it counts as known. A legal hold keeps such a record (`connectors.customer_otp_challenge` in `LEGAL_HOLD_RESOURCES`). Migration `connectors/0036` (two indexes). R1-D-816; guide §7rc.
- c9d80cc: PR-LD-74: `LeegalityEsign`, `DigioEsign` and `FakeEsign` take `signedFileClass`, the STORAGE class of the signed files and their certificates: `REGULATED` (as before, when it is not given) or `CONFIDENTIAL`. No lock and no period is set by the adapter. New in `contracts`: `SIGNED_FILE_CLASSES`, `SignedFileClass`, `signedFileClass`. R1-D-801; guide §7qv.

### Patch Changes

- 1087435: LDC-97: an error of an identity adapter never holds the query of a call, nor the sentence of Zitadel's answer. New `NotifyService.enqueueSecretTo` with the option `fieldCrypto`: a letter with a secret in the caller's transaction, sealed until it is settled. Migration `notify/0016`. R1-D-799; guide §7qt.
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

## 1.88.0

### Minor Changes

- 4b267dd: Small requests of Finbyx and Equator. DLT templates of SMS take the tags of TRAI's direction of 18 November 2025 (PR-FBX-1018); the payment fake has numbers that no two processes share, takes back a payment after a restart and settles a day (PR-EQ-1004, PR-EQ-1007 (1)); WhatsApp and push have recording fakes, and all four give the receipt a provider would send (PR-EQ-1009). R1-D-789; guide §7qn.
- f8f79a2: Two ways to Claude (PR-OH-52): `anthropic_direct` (US or GLOBAL, public and internal data only; off), and `bedrock_claude_in` for profiles that begin with `in.`, which starts only when the account keeps no data in both Indian regions. A monthly limit for each caller, prices with their day, the cost of cached tokens and batches, `effort`, and a refusal or a cut-off answer as results of their own. **Changed for Bedrock:** only a model id with its maker or an `in.` profile is accepted, no ARN, and the role needs two more read permissions. Migration `ai/0008`; three settings. A notebook no longer keeps an output that was refused or cut off. R1-D-787; guide §7ql.
- 1ab1591: **`contracts`:** the port `VOICE_AGENT` for a call that an AI holds (PR-EQ-1008; ADR-0025), with `FakeVoiceAgent` and `voiceAgentContractCases` and no provider; `latestFxRates` and `fxUnitRate` for the FX port (PR-EQ-1006); `borrowerStep` on `PledgeRecord` and `LienRecord` while the borrower's code is awaited (PR-UDF-1005 (2)). **`connectors`:** `@infrabyx/connectors/dispatch` with `ByHandDispatch`: a person prints and posts a letter and writes down its number, the news and the scans (PR-EQ-1010). **`config`:** `int.dispatch.by_hand.enabled`, off. **`crypto`:** `DocumentAddresses` gives a short-lived address for a text or PDF that is no stored object, for one client (PR-FBX-2002). R1-D-794; guide §7qr.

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

## 1.87.0

### Minor Changes

- a7119b7: An open payment order can be closed (`cancelOrder`; Cashfree, off; Razorpay has no such call). An erasure can leave the sign-in alone when another account uses it (`signInInUse`). A product's own people may change licences (`productPeople`), and a withdrawal counts from its day. The host of the message schemas is `registry.infrabyx.com` (`SCHEMA_REGISTRY`). Migration `tenancy/0064`. R1-D-778 to R1-D-781; guide §7qd to §7qf.

### Patch Changes

- 91f05bf: Security: two different names without Latin letters no longer count as a match in the check of a bank account or a PAN. R1-D-786; guide §7qk.
- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.86.0

### Minor Changes

- f440c6b: CKYC search and download under the registry's version 2.0 through Digio (`digio-ckyc`; `ckycDownloadStart`, `ckycDownloadFinish`), and Cashfree as a second provider for account aggregators (`cashfree-aa`). Both off and never tried. Two new settings, no migration. R1-D-776, R1-D-777; guide §7qb, §7qc.

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1
  - @infrabyx/tenancy@1.64.1

## 1.85.0

### Minor Changes

- db381ac: The way to another of our products in both directions, off until it is built (PR-LD-68; R1-D-771; guide §7px): `HttpProductChannel` and `ProductChannelReceiver` in `connectors/egress`, `PartnerMtlsClient.get`, `ProductChannelStandIn` in `fakes` and `testing`, and `OutboxRelay({ growingPauses: true })` with pauses for 72 hours (migration `tenancy/0061`). `LEGAL_EVENTS` holds the shapes of `AgreementExecuted`, `CourtOrderRecorded`, `SigningRequestCompleted` and `StampInstrumentVerified`.

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/tenancy@1.64.0
  - @infrabyx/config@1.58.2

## 1.84.1

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2
  - @infrabyx/tenancy@1.63.2

## 1.84.0

### Minor Changes

- 4c007b3: The vendor of a service chosen in the settings (`int.connections.<service>`, two people), `@infrabyx/connectors/connections`, and the page "Connections" (R1-D-760, R1-D-761; guide §7pq). While nobody has chosen, nothing is different.
- 4c007b3: `ExperianBureau`, `EquifaxBureau`, `CrifBureau` and `creditBureaus`: the frame of a credit bureau, whose interface the lender brings as a `BureauDialect`. All off. The record of a pull now names its `bureau` (R1-D-759; guide §7ps).
- 4c007b3: The KYC router takes the workspace's choice (`chosen`, `takenBy`). An answer of a vendor that is not JSON is refused without its text, in every adapter. `CashfreeKyc`: a second check of a PAN, a face and a photo, off (`int.kyc.cashfree.enabled`) and unproven (R1-D-758; guide §7pr).
- b92377b: `amountInWords` and `numberInWords` (`@infrabyx/contracts/amount-words`), and `tallyFile`, a file of vouchers that a person imports into TallyPrime (R1-D-763, R1-D-764; guide §7pt, §7pu). It posts nothing.

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.83.0

### Minor Changes

- dadf398: A caller from outside with a token bound to its key or its certificate, off: `applyKeycloakBoundClient`, `BoundGuard`, `BoundAsker`, and `rights` in `ProductLinks`. Migration `tenancy/0059` (PR-FBX-940, PR-FBX-94, R1-D-753; guide §7pk).
- f52f546: - More clean-ups ask for a legal hold: `IdempotencyExpiry`, the log of outbound calls, statement analysis, four KYC stores and three records of customer sign-ins (`legalHoldCheck`); an incident has an `owner` (PR-FBX-919, PR-FBX-922, R1-D-748; guide §7pf).
- dadf398: `odt` as a render format, off: `SofficeOdtConverter` runs LibreOffice in a worker of the product (PR-UDF-094, R1-D-755; guide §7pm).
- dadf398: A new port FILE_ENCRYPTION with the adapter `openpgp`, off: a file that only one counterparty can open. The product installs `openpgp` 6.3.2 itself (PR-FBX-114, R1-D-757, ADR-0023; guide §7po).
- dadf398: A tenant's own encryption key for its sealed fields, off: `TenantKeys`, and `tenantKeyStatus`, `startKeyImport` and `finishKeyImport` in the KMS port; `RightsRequests` takes the tenant's key as `cryptoIn`. Migration `tenancy/0060` (PR-FBX-917, R1-D-754; guide §7pl).

### Patch Changes

- 37ec4c9: Security: the check of a Word template (`validateTemplate`, and before every render) reads the whole file with a strict XML reader and also checks the filled document. Run `validateTemplate` over your stored templates once after the update (guide §7fi; R1-D-766).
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

## 1.82.0

### Minor Changes

- 464c90e: - One manifest can name parts of a module, each with its own licence: `parts`, `attachableParts` (PR-UDF-1003, R1-D-746; guide §7pd).
  - An order names its currency, and an adapter says which ones it takes; Razorpay and Cashfree take INR only, as before (PR-EQ-1001, R1-D-747; guide §7pe).
  - Two new ports without an adapter: ESCROW and FX, with stand-ins and contract cases (PR-EQ-1002, PR-EQ-1003, ADR-0022; guide §7pe).
- d9345d5: One message with a secret of the product's own, such as the link of a letter to sign, to an account by its id: `NotifyService.sendSecretTo` keeps neither the secret nor the address. `ContactVerification.startForAccount` and `confirmForAccount` send a code to the same account (PR-LD-65, R1-D-743; guide §7pa).
- 464c90e: A signed request between Infrabyx products by RFC 9421 with Ed25519, the key in the KMS: `signHttpRequest`, `HttpSignatureVerifier`, `kmsHttpSigner`. `ProductWebhookSender` sends one message to another product as a signed Standard Webhook over mutual TLS and says when to try again. `TenantMapEntry` reads an entry of the tenant map (PR-OH-50, PR-FBX-C01, R1-D-744; guide §7pb).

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

## 1.81.0

### Minor Changes

- e20f497: One product signs in at another and asks about one company (PR-OH-48 part 2, R1-D-738; guide §7ow): `MachineAsker`, `MachineGuard`, `applyKeycloakMachineClient`, `ProductLinks`, `FakeMachineIssuer`. Off (`int.machine_links.enabled`), and for Finbyx and `directory.professional:read` alone. Migration `tenancy/0058`.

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

## 1.80.0

### Minor Changes

- a00a144: ESIGN: `downloadSignedSoFar` gives the file with the signatures it has now, before everybody has signed, and `SignatureRecord.inFile` says which signature in the file is whose, with the file's length and SHA-256 right after it (PR-LD-59; R1-D-716; guide §7of). `padesSignatureRevisions` of `@infrabyx/crypto` reads the same from any signed PDF. Not proven with a provider yet.
- f0e17b9: A bucket class `TRANSIENT` for regulated files that are needed for 1 to 30 days, and `TransientFiles` (`@infrabyx/connectors/transient`), which notes why a file may lie there, asks for a legal hold before every removal, copies a held file to `REGULATED` first and ends the life of the others (PR-UDF-169; R1-D-717; guide §7og). Off: it takes no file before the owner's decision for a product. Migration `connectors/0031`.
- 62cef3b: `TenantProvisionedData` takes an optional `second_admin_email`, with the same checks as `first_admin_email` (R1-D-737; guide §7z).

### Patch Changes

- 46631e1: Security: `@temporalio/*` 1.28.0, whose native part holds rustls 0.23.48 (PR-LD-64, R1-D-731; guide §7or).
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

## 1.79.0

### Minor Changes

- 5bab80e: A notice to a customer account whose person is signed out, by the account's id (PR-LD-56; R1-D-708). `customerContacts({ identity, accountOf? })` is the `contacts` of a `NotifyService`: the login of the account, or the email it verified, goes to the channel and is never given to the product. Nothing for an account that is closed, switched off, being erased or another tenant's. New: `SealedAddress`, `SealedContactResolver`, `NotifyContacts`; `ContactResolver.resolve` also gets the tenant of the notification. `accountLogin` answers nothing, and no error, for an account that Keycloak no longer has.
- 5bab80e: Two optional calls about the address of an account (PR-LDC-93; R1-D-707). `IdentityPort.changeEmail(user, email)` moves an account to an address that the person proved; refused for another tenant, an address in use and an account that a linked provider or a directory keeps. It needs `emailAsUsername: true` in the realm. `IdentityPort.tenantOf(email)` names the tenant of an address, for the server alone. Keycloak has both, Zitadel `tenantOf`.

### Patch Changes

- 604adab: `@infrabyx/connectors/docgen` no longer needs `lodash` (PR-OH-47, R1-D-713). A part of `docxtemplater` 3.71.1 asked for it without listing it, so a service whose image holds only listed packages stopped at its start with "Cannot find module 'lodash'". The adapter now reads the tags of a letter itself; nothing changes in what it accepts or renders. If you added `lodash` for this, you can take it out.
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

## 1.78.0

### Minor Changes

- 5e8b2ee: Only `AUDIT` and `REGULATED` need a bucket with a lock. `health()` of the S3 adapter no longer asks for one on the other classes, a write with a retention date to a bucket without a lock is refused with `IPB-STOR-004`, and a web snapshot with `retainUntil` goes to `REGULATED` when no class is named (PR-085, R1-D-694).
- 1af0cef: A lender's S3 bucket can be reached with a role of the lender in place of an access key (PR-UDF-166 (2), question #385 (a); R1-D-699): `S3StorageTargetOptions.role: { arn, externalId, sessionName }`, with `newStorageTargetExternalId()` for the external id. `credentials` is optional now, and a target has exactly one of the two. `testWrite` refuses a role that opens without the external id. New dependency: `@aws-sdk/client-sts` 3.1152.0. The adapter stays off and unproven until a lender's account is used.

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1
  - @infrabyx/tenancy@1.59.2

## 1.77.0

### Minor Changes

- 243f4eb: Keycloak: `provisionUser` stores a proved address, `findUser` finds an account by its address inside one tenant, and `resetFactors` takes the lost factors of another person away after the product's own approval by two people. Zitadel: the first two (PR-LDC-92, R1-D-687).
- 062db17: The GRC adapter, its stand-in, the stub and the contract cases take a KRI breach, a loss event and a risk snapshot, each with its key and a receipt (PR-UDF-163, R1-D-688).
- c9c43f9: A storage target can read a file back, checked (`openRead`, `readStorageTarget`), and the S3 target takes a file larger than 256 MB in parts (`putParts`, `describe().maxPartsBytes`). Its `credentials` may have an end. `crypto` has `Sha256Stream`. The new port methods are optional (PR-UDF-166, R1-D-693).

### Patch Changes

- d567c1a: Security: a directory update that changes roles and switches a person off no longer leaves the Keycloak account on. Zitadel's lists of users, roles and sessions are brought up to date before they decide anything (R1-D-695).
- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2
  - @infrabyx/tenancy@1.59.1

## 1.76.0

### Minor Changes

- 6483813: `RefundApprovals` may answer `covers`, which a refund with a sealed approval needs (PR-FBX-1015, R1-D-678).
- e302f37: `openResetsOf`: the open requests to reset a second factor for up to 1,000 accounts at once (PR-LD-53, R1-D-684).
- 18e32f8: After a new sign-in the older session is no longer answered from memory (PR-LD-52, R1-D-681).
- e302f37: `hidesFile` in `upload`: the whole check for another file in a picture (PR-LDC-88, R1-D-680).

### Patch Changes

- Updated dependencies [6483813]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.75.0

### Minor Changes

- 33512bd: `accountErasure`, `unusedAccountErasure` and `unusedAccounts` of the customer sign-in: handlers that erase one account (Keycloak, ZITADEL and the fake), or accounts nobody ever signed in to (Keycloak and the fake). On ZITADEL an erasure ends as `incomplete`: its event store keeps the phone number or address. Off until the owner's yes. Migration `connectors/0027`. A session that the platform could not note is ended at the provider (PR-LD-17, R1-D-672).
- 2db5ac6: `objectErasure`: a handler that erases stored files by their keys, for `Erasures` of `@infrabyx/tenancy`. Off until the owner's yes. `S3Storage.previewErasure`, and `only` and `notAfter` for `eraseObject`. `eraseObject` ends uploads in parts under the key too, so its role needs `s3:ListBucketMultipartUploads` and `s3:AbortMultipartUpload`. Migration `connectors/0028` (PR-LD-24, R1-D-673).
- f52be71: `@infrabyx/connectors/intake`: `IntakeStore` takes in a tenant's own files, sealed, with a dry run and a deletion by two people. Off until the owner's yes. Migration `connectors/0030` (PR-FBX-104, R1-D-675).
- 1f91abd: `workspaceErasure`: a handler that erases a whole workspace: files, search entries, customers' accounts, the product's own places, and every table. Off until the owner's yes. `S3Storage.erasableKeys`. Migration `connectors/0029` (PR-LD-20, R1-D-674).

### Patch Changes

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

## 1.74.0

### Minor Changes

- 807403f: `accountLogin`: a person's own first login, read with their claims, on Keycloak and ZITADEL (PR-LD-48).
- b4b7170: The PDF adapter `pdf-bundle`: `bundle`, `merge` and `stamp` (PR-EQ-063). `renderHtmlBytes` of the Gotenberg adapter (PR-OH-45).

  `watermark` of `pdf-mark` reads content packed with LZW or run lengths too, closes text and layers that a page left open, and is no longer lost where programs read a page's content in different ways. Of a file with layers, and of one that programs may read in more ways than one, it writes every object that the document reaches again, so such a copy is about twice as long; later marks add little more. A page is refused (`malformed`) only where a letter, a pattern or a soft mask leaves a layer open.

  The reader of `pdf-text` now finds what a file for old and new programs keeps only in its cross-reference stream.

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

## 1.73.0

### Minor Changes

- 5d59a4a: A customer's sign-in by passkey counts as two factors (`mfa: true`). `CustomerSignInRetention` deletes requests to reset the second factors 90 days after their end, and closing the account deletes them at once (migration `connectors/0025`). The staff realm accepts the one-time code of the step beside the present one; apply your staff realm again (R1-D-659).
- d9d7594: `S3Storage.eraseObject`, off until the option `erasure` is given (PR-EQ-060, R1-D-658). It removes every version and marker in both regions, and nothing while any of them is locked.
- 5d59a4a: `CustomerFactorDesk` and `factorResetByPlatform`: two people of the platform confirm a reset of the second factors for somebody alone in an organisation, after an identity check and with a wait of 72 hours. Migration `connectors/0026` (R1-D-661).
- 5a95d3c: The ledger no longer gets a hash of an address, a login or a visitor (PR-EQ-064, R1-D-656). `ContactVerification`, customer sign-in and `PgIdempotencyStore` take `hasher` and keep such hashes under the tenant's key. `PgIdempotencyStore` binds the request's hash to the idempotency key in every case. Give it in two deployments (guide §7nb). A second login moves to the current key at the next sign-in with it. A change of the first login that cannot be finished is taken back in every case. `vendorEventId` of Brevo and MSG91 has a new form without the address.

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

## 1.72.0

### Minor Changes

- ce769e5: `VaultTransit` can log in with the Kubernetes service account, as `VaultSecrets` does (one shared login, renewed before it ends), and `AwsKms` takes `replicaRegion`, which gives tenant and sealed-store keys a replica and alias in the recovery region; `scheduleKeyDeletion` now schedules every copy of a multi-Region key (PR-FBX-110, R1-D-654).

### Patch Changes

- 09a31b7: `signOut` and `revokeDevice` end every live session on the device's key, a second tab's included (PR-FBX-1013, R1-D-652). Nothing to change in a product.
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

## 1.71.0

### Minor Changes

- 0cef664: Razorpay (PR-OH-41, PR-OH-43, R1-D-645, R1-D-646): hosted payment pages behind `paymentPages`, off by default and refused with a live key; settlement entries, and lines behind `settlementLines`; `findRefund`. **`subscription.charged`, `subscription.pending` and `subscription.halted` no longer arrive as `mandate.updated`.** Mended: an earlier refund with the same key is looked for among all refunds of the payment, not the first ten; a refund refused for a used reference is answered or unknown, never "not made"; an answer without its list is an error, never "none"; `reconcile` no longer stops at 1,000 entries in silence.
- d30125e: `releaseUpload` checks and keeps TIFF, HEIC, text, CSV, e-mails, recordings and ZIPs, with every file inside scanned and checked like one of its own (`scanInside`; PR-EQ-055, R1-D-638). Changed on today's evidence routes (`keepOriginalAsEvidence`): a picture that names a place is stored only after the person has seen it (`place_not_shown`, `placeShown`), and one that hides a ZIP or a PDF is refused. A re-encoded copy reports `place_removed`. A photo that holds the letters `<svg` by chance is no longer refused.
- 7d4254e: New PDF adapter `pdf-pictures` (`PdfPictures`): pages drawn as pictures for a viewer, or a PDF of such pictures, with some pages, places blacked out and a mark across the page (`drawPages`, `pdf`, `extractPages`, `redact`, `watermark`; PR-LD-29, R1-D-643). It needs the optional packages `@hyzyla/pdfium` and `sharp`.
- 0cef664: The Keycloak adapter lists the staff of a tenant with their platform roles, `staffMembers` (PR-LDC-83, R1-D-640).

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

## 1.70.0

### Minor Changes

- 687f5d7: A second factor and passkeys for customers on Keycloak (PR-LD-12, PR-LD-28), off by default: `factors` in `applyCustomerRealm`, `factorSite`, `factors`, `mayConfirmFactorReset` and `secondLoginOf` on the adapter, migrations `0022` and `0023`. `assertCustomerStepUp` also accepts a fresh factor. `mfa` in the customer claims is the platform's own: what the identity provider writes there no longer passes through. `applyCustomerRealm` switches Keycloak's own `account` and `account-console` clients off in every customer realm. The in-memory store returns the newest session of a key, as PostgreSQL does. Guide §7mt.
- 6547968: `signOut(claims)` ends one session and keeps only the thumbprint of its key for up to 30 days, so that the next code to the same browser is not counted among strangers (PR-OH-40, R1-D-637). Migration `connectors/0024`. Removing a device, signing out everywhere, closing the account and a security revocation forget it at once. `CustomerSignInRetention` deletes what is due and answers one number more, `keys`.

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18

## 1.69.0

### Minor Changes

- ed1c740: The codes of a sign-in, a login change, a second login and an e-mail address are counted for each address over all workspaces too (R1-D-629). The store must serve `tnt_platform`, or no code is sent. An identity setting that is not a number is refused. Guide §7mo.
- b67b921: A step-up through a customer's own provider (PR-LDC-86), all off by default: `freshSignIn` on a connection, `brokerSecondFactor` (the realm's own code or passkey after the provider, by level) and `apiClient.requirePushedRequests` in `applyRealm`. Zitadel refuses `freshSignIn`. Guide §7ms.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/tenancy@1.53.0
  - @infrabyx/crypto@1.22.17

## 1.68.2

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0

## 1.68.1

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0
  - @infrabyx/tenancy@1.51.1

## 1.68.0

### Minor Changes

- 11d5633: Security (PR-LD-30): a try at a one-time code counts as a wrong one in the transaction that admits it, so that many tries at the same moment no longer all pass the back-off. It holds for contact verification and for every code of customer sign-in (sign-in, step-up, login change, second login, e-mail). A right code takes the count back, and so does an identity provider that does not answer (new optional `CustomerAuthStore.unanswered`).

  `ContactVerification` also counts the codes to one address over all workspaces, in the platform's own tenant: the `context` function you give `PgCustomerAuthStore` is now called with `PLATFORM_TENANT_ID` too and must answer for the tenant it is given. No migration. R1-D-626; guide §7ml.

## 1.67.1

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0

## 1.67.0

### Minor Changes

- ca48272: A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16
  - @infrabyx/tenancy@1.50.3

## 1.66.0

### Minor Changes

- c7b9e2b: `TesseractOcr` in `@infrabyx/connectors/ocr` reads the text in pictures and scans, in English and Hindi, inside the product, with limits of time and memory for each page (PR-OH-39 with PR-LD-09). A page that could not be read is `UNREADABLE`, never an empty one. It needs four optional packages, and is off until `ai.ocr.tesseract.enabled` is set. Guide §7mi.

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15

## 1.65.1

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/crypto@1.22.14
  - @infrabyx/tenancy@1.50.1

## 1.65.0

### Minor Changes

- f83bfb0: `EndpointLimits`, `endpointLimits` of `createEgress` and `ipAllowed` (Operations Hub PR-OH-33). `SettingsService.scheduleApproved` schedules a value that a product's own approval decided (Finbyx PR-FBX-103); a key with `minNoticeDays` no longer changes at once through `set`; a `date` setting refuses a day that does not exist (PR-FBX-107). `TenantSelfServeCreated` and `TenantBootstrap.openSelfServe` (LawDocs PR-LD-16).
- f83bfb0: `PdfMarker` (PDF port, adapter `pdf-mark`; PR-UDF-139): `watermark` puts a line of text at the foot of every page and keeps a PDF/A a PDF/A; `toPdfA` converts through Gotenberg (`GotenbergDocgen.convertPdf`). `@infrabyx/export` gives the fonts (`pdfMarkPlan`). No new dependency. Guide §7md; R1-D-611.

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/crypto@1.22.13

## 1.64.1

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12
  - @infrabyx/tenancy@1.49.1

## 1.64.0

### Minor Changes

- 2155455: SEARCH, VECTOR, OCR, TRANSLATE and CRM_MARKETING are defined, each with a fake and contract cases (PR-LD-08, PR-LD-09, PR-OH-32). `PgSearch` in `@infrabyx/connectors/search` is full text on PostgreSQL for one tenant at a time, in every Indian script, with access lists and removal in the caller's transaction. Migration `connectors` 0021. Guide §7lw.

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.63.2

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10
  - @infrabyx/tenancy@1.48.1

## 1.63.1

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/tenancy@1.48.0

## 1.63.0

### Minor Changes

- 3238634: `PdfPort.extractText` places text as the page draws it: `cm`, `q`, `Q` and form matrices are followed, and a move backwards separates two texts. `order: "position"` gives the text sorted by its place. A ToUnicode table that contradicts the glyph names is not believed and the page is `needsOcr`. ASCII85 and ASCIIHex streams are read. The upload check of a PDF runs in a worker of its own with a memory limit (640 MiB), a time limit (10 s) and two files at once (`pdfCheck`, `checkPdfIsolated`). (PR-LD-26, R1-D-597; guide §7lq).

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9
  - @infrabyx/tenancy@1.47.1

## 1.62.2

### Patch Changes

- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0

## 1.62.1

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.62.0

### Minor Changes

- abf3942: Customer sign-in codes: the limits per account are divided by who asks. A part is kept for a device that signed in to the account before, and `startChallenge` takes `source` (from `clientLimitKey`), so that one source can use only a part of the rest. The account's totals stay those of IPB-02; a device the account does not know now locks after seven wrong codes instead of ten. No migration (PR-LD-18, R1-D-598; guide §7lr).

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7
  - @infrabyx/tenancy@1.45.2

## 1.61.1

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0
  - @infrabyx/tenancy@1.45.1

## 1.61.0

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
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.60.2

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5
  - @infrabyx/tenancy@1.44.1

## 1.60.1

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4

## 1.60.0

### Minor Changes

- 9b562f4: `holdsNoRecord`: adding a second login may close an account that has that login when nobody ever signed in to it and it holds no record (owner answer #340 (2); migration `connectors` 0020). Off until a product gives the function. R1-D-581; guide §7lc.

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3
  - @infrabyx/tenancy@1.43.2

## 1.59.1

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2
  - @infrabyx/tenancy@1.43.1

## 1.59.0

### Minor Changes

- 5b2c685: Security: break-glass asks both people for a hardware passkey and tells the DPO with the approval; **`BreakGlass.request` and `approve` take the verified claims as their second argument, and `outbox` is required**. `staffAccessReadiness` and `warnStaffAccess` warn before anybody is locked out. `StaffKeys` announces a new key on a platform staff account (`StaffKeyAdded`, IDENTITY `passkeysOf`, migration `tenancy` 0045), and an elevation shows its approver when the asker's keys were added. Removing a stored `true` of an `mcDeactivate` setting needs a checker when it would switch the setting off (migration `config` 0011; load the settings rules again). R1-D-575, R1-D-578, R1-D-579; guide §7lb.

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.58.0

### Minor Changes

- 5908443: `ContactVerification` proves a mobile number or email address for staff and customers (PR-EQ-012); `SecretHandover` takes a tenant's client secret straight into SECRETS (PR-EQ-025 (3)); `notifyOtpSender` gains `purposeClasses` and `recipientRef`. Migration `connectors` 0018. R1-D-556; guide §7kn.
- c6de14b: A customer can add a second login to the account and remove one again (PR-EQ-013): `startLoginLink`, `confirmLoginLink`, `startLoginUnlink`, `confirmLoginUnlink`, `secondLogin`; `CustomerOtpSender.notice` and `noticeClasses`. Off until `int.identity.customer.second_login.enabled`. Migration `connectors` 0019 must run before this version starts: every customer sign-in reads its table. R1-D-557; guide §7ko.
- f04db8d: `KycPort.digilockerAttributes`: only the DigiLocker attributes asked for, and no file unless asked (Equator PR-EQ-021; R1-D-566; guide §7kx).
- f04db8d: IDENTITY (Keycloak): `KeycloakRealmSpec.pages` puts Keycloak's own pages in the product's name, look and languages (theme `infrabyx` in the customer image), and `hardwarePasskeys` gives a staff realm the `aal3` level that staff elevation asks for. `KeycloakLoginDriver` answers passkey pages (PR-EQ-031). R1-D-567; guide §7ky.
- 3b36958: A person's own factors, sessions and sign-in history on Keycloak: `listFactors`, `removeFactor`, `listSessions`, `revokeSession`, `signInHistory` (PR-EQ-007, PR-EQ-015). R1-D-555; guide §7km.
- e602cba: PAYMENTS: an optional order expiry (`OrderSpec.expiresAt`), and a checkout page only on a host the adapter publishes (`AdapterDescriptor.checkoutHosts`, `assertCheckoutUrl`); a late capture is still reported. `FakePayments` in `fakes`; the gateway stubs keep an expiry (PR-UDF-120). R1-D-561; guide §7ks.
- 3b36958: `assertRecentSignIn` with shared contract cases (PR-OH-25), staff and product claims behind `staffClaims` and `extraClaims` (PR-OH-14), and `displayNamesOf` for a tenant's people (PR-FBX-108). R1-D-554; guide §7kl.
- ff3ad79: KYC `amlScreen`: `AML_LIST_CODES`, the date of each list that answered (`screened`) and `amlCoverage`; `AmlRescreen` screens customers again when they are due; the fake plays near matches and a missing list (PR-EQ-024). R1-D-570; guide §7la.
- 909c96f: A sealed store (PR-EQ-027): `SealedStore`, a product schema that only its own database role and pool reach, with every read and write logged by purpose; `SealedFieldCrypto` and `sealedStoreKeyId`, the tenant's own key for it, with no fall-back; `KmsPort.createSealedStoreKey?` on AWS KMS, Vault Transit and `LocalKms`; `tenancy.register_sealed_store` (migration 0042); the `sealed-store` rule in the RLS lint. Opt-in. R1-D-559; guide §7kq.
- cf611ea: DPoP proofs on a server (`createDpopKey`, `createDpopProof`, `sealDpopKey`, `openDpopKey`; PR-EQ-011); the EMAIL adapter `mailpit` for the local stack, off until the new setting `int.email.mailpit.enabled` is on, and the fakes `RecordingSms` and `RecordingEmail` (PR-EQ-014); `ldJson` (PR-EQ-017). R1-D-563; guide §7ku.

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

## 1.57.0

### Minor Changes

- bf4e9d4: `CustomerIdentityPort.signOutEverywhere(tenantId, userId)` signs a customer out of every device and keeps the account (Equator PR-EQ-013; R1-D-552; guide §7kj).

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6
  - @infrabyx/tenancy@1.41.4

## 1.56.3

### Patch Changes

- Updated dependencies [3904728]
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5
  - @infrabyx/tenancy@1.41.3

## 1.56.2

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4
  - @infrabyx/tenancy@1.41.2

## 1.56.1

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5
  - @infrabyx/tenancy@1.41.1

## 1.56.0

### Minor Changes

- a4db9c6: Security: tenant sign-in providers (EquatorCl PR-EQ-025, PR-EQ-027 (4); R1-D-544; guide §7ka).

  - `upsertIdentityProvider` (Keycloak) hides the provider on the realm's own sign-in page, which named every tenant's provider to any visitor. **Save each existing provider once more to hide it.** `kc_idp_hint` works as before.
  - Both adapters refuse a provider address that is not a public host, or that resolves to a private address, before the identity service reads it. The Keycloak adapter checks the addresses inside the imported document too.
  - `VerifiedClaims.auth_time`: when the person signed in. Count a step-up's age from it, not from `iat`, which a silent renewal also refreshes.

- 8dc439d: Which provider a person came through, a factor for a newly granted role, and three seed defects (EquatorCl PR-EQ-025 (1), PR-EQ-029; R1-D-545; guide §7kd).

  - `VerifiedClaims.idp`: the alias of the tenant's identity provider a session came through, set by the Keycloak adapter once it has checked it.
  - `IdentityPort.requireSecondFactor(user, roles)`: call it after a role grant the identity provider does not see. It asks for a factor at the person's next sign-in when a role is on the floor and none is set up.
  - **The platform seed no longer takes away roles a product granted:** it adds a persona's missing role and removes none. Your own seed modules get the same with `addTo` on `upsert`.
  - `infrabyx-seed credentials` works in a git worktree, and excludes the file from git before it writes anything.

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.55.7

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0

## 1.55.6

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/tenancy@1.39.10

## 1.55.5

### Patch Changes

- 55ac215: `bullmq` 6.7.14 (was 6.3.17), which pins `semver` 7.8.6 and so clears GHSA-rfgr-cjwv-66j6 (moderate) from what `connectors` installs (FinbyxCl PR-FBX-1004, R1-D-534). It also brings `cron-parser` 5.10.7 and `msgpackr` 2.1.4. The QUEUE port and its settings are unchanged. Remove any local `semver@>=7.0.0 <7.8.6` override.

## 1.55.4

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2
  - @infrabyx/tenancy@1.39.9

## 1.55.3

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0
  - @infrabyx/tenancy@1.39.8

## 1.55.2

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.55.1

### Patch Changes

- c8acb8c: `@cerbos/http` 0.30.1 to 0.30.3 for the AUTHZ adapter `cerbos` (with `@cerbos/api` 0.11.3 and `@bufbuild/protobuf` 2.17.0), carried from Renovate #540 (R1-D-518). No API change.

## 1.55.0

### Minor Changes

- ae1f30e: ZeptoMail settings for the EMAIL adapter `smtp` (owner question #313; R1-D-513). New: `ZEPTOMAIL_IN` (Zoho ZeptoMail's India data centre: `smtp.zeptomail.in`, 587, STARTTLS, residency `IN`); `smtpRelayOptions(settings, { prefix, env })`, which builds the host, port, TLS mode and the two SECRETS paths from the `int.email.smtp.*` settings; and the option `tenantSender(tenantId)`, so each tenant mails from its own verified domain (`int.email.sender.*`), refused with `sender_domain_mismatch` when the address is off that domain. `smtp` stays unproven in `sandbox-status.json` until the owner's ZeptoMail test account exists. See guide §7jk.

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0
  - @infrabyx/tenancy@1.39.6

## 1.54.0

### Minor Changes

- 1e0a398: PR-FBX-998 (R1-D-507): the EMAIL alternative `smtp` (`SmtpEmail`), for a mail provider's SMTP submission service. TLS required: `tls: "implicit"` (465) or `"starttls"` (587; the server must offer STARTTLS, nothing but EHLO goes before it, and plaintext after its reply is refused); TLS 1.2 or later, the certificate checked against `host`. Credentials from SECRETS (`usernamePath`, `passwordPath`), read on every connection; AUTH PLAIN or LOGIN inside TLS only. The host must resolve to public addresses only. Rendered content (`content`) with attachments; a template message, `sendRaw`, `getStatus`, `verifyWebhook`, `verifyDomain` and `suppress` are refused as unsupported. 4xx is `IPB-PORT-002`, 5xx `IPB-PORT-001` with `definite: true`. Off (`enabled`, from `int.email.smtp.enabled`) and listed as unproven in `sandbox-status.json` until the owner picks a relay. See guide §7jf.

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/tenancy@1.39.5

## 1.53.3

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9

## 1.53.2

### Patch Changes

- 2780955: The upload check's PDF RunLength decoder no longer builds a JavaScript number array. The checker tries every stream
  with it, so a blank scanned page (megabytes of 0xFF once inflated) cost about 250 MB and half the check's time, and
  on a loaded CI runner its test passed 10 seconds. It now measures the output in one pass and fills one byte array in a
  second: the same results, about 45 % less time on that page and less memory. A new test decodes literals and runs
  of both lengths exactly.

## 1.53.1

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8
  - @infrabyx/tenancy@1.39.3

## 1.53.0

### Minor Changes

- a0cdf6d: The signed-in person's display name for the account menu (FinbyxCl PR-FBX-989; R1-D-492). The IDENTITY port gains
  an optional `displayNameOf({ sub, tid })`: given the request's own verified claims, it reads the user's display
  name and nothing else, and refuses with IPB-IDN-001 (`tenant_mismatch`) when the user is not in the session's
  tenant. Keycloak reads the user once; Zitadel reads the profile and the tenant metadata; both are in the adapters'
  contract tests. `@infrabyx/ui` adds `initialsOf(name)` ("Asha Kumar" → "AK", whole graphemes for Devanagari) in
  `@infrabyx/ui/i18n`, and `AccountMenu`'s `initials` now defaults to the initials of `name`.

  What to change: in your `/auth/me` (or the shell's loader), call `identity.displayNameOf?.(req.verifiedClaims)`
  and pass the name to `AccountMenu`; drop the person-icon fallback once it is there. No migration, setting or
  environment variable.

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7
  - @infrabyx/tenancy@1.39.2

## 1.52.0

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
  - @infrabyx/config@1.28.0
  - @infrabyx/crypto@1.20.6
  - @infrabyx/tenancy@1.39.1

## 1.51.0

### Minor Changes

- 4da8649: Named product roles with their workspaces (PR-FBX-945; R1-D-463, R1-D-468, owner question #294). `@infrabyx/contracts`: `defineProductRoles` declares a product's roles (label, workspaces, an `ORG_MEMBER`, `ORG_MAKER` or `ORG_CHECKER` floor, `mfa`, required on a checker floor; help key `hlp.<prefix>.role.<role>`), with `assertProductRoleFloors` and `missingProductRoleFloors` (a product role without its floor role is refused `IPB-UX-011`), `productRoleMfaFloor`, `workspacesForRoles`, `catalogueWorkspaces` and `isCatalogueRole`. `@infrabyx/tenancy`: `PgKernelOptions.productRoles` makes every `mutate` and `read` refuse a context holding a declared product role without its floor. `@infrabyx/ui`: `navForRoles` shows a catalogue workspace only to the roles that open it, held with their floor. `@infrabyx/connectors`: `KeycloakRealmSpec` and `KeycloakIdentityOptions` take `productRoleCatalogue` (roles created with their labels, every `mfa` role on the MFA floor; `realmMfaFloor`); Zitadel's `applyInstance` creates the catalogue's project roles (`zitadelProjectRoles`). `@infrabyx/seed`: `seedAdapters.productRoleCatalogue` makes the persona check refuse an undeclared role or one whose floor is not the persona's platform role. No migration, setting or environment variable.

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.50.0

### Minor Changes

- 6faf8d1: The AA_FIU port carries the AA's identity, the signed consent artefact and signature results as evidence (PR-FBX-92; R1-D-462, owner question #291). `@infrabyx/contracts`: a shared `SignatureCheck` (`VERIFIED`, `NOT_VERIFIED` or `FAILED`, by `PLATFORM`, `PROVIDER` or `NONE`, with `alg`, `keyId`, `checkedAt` and `reason`), `signatureNotVerified`, `CompactJws`, `isCompactJwsShape`, `AA_ID_REGEX`, `aaIdFromHandle` and `AaConsentEvidence`; optional `aaId`, `artefactJws` and `artefactSignature` on `AaConsent` and `fipSignature` on `FiPayload`. `@infrabyx/fakes`: the fake AA fills them with a synthetic artefact and NOT_VERIFIED results, with options and `sendArtefact` for other results; `fakeConsentArtefactJws`. `@infrabyx/connectors`: `setu-aa` fills `aaId` from the handle's suffix (kept in an optional `aaId` on `SetuConsentRecord`) and NOT_VERIFIED results; no artefact yet. `@infrabyx/testing`: contract cases for the shapes, for no result VERIFIED by the platform and for a malformed or oversize artefact never returned. No signature is verified: RS256 is not an approved algorithm.

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4
  - @infrabyx/tenancy@1.38.2

## 1.49.0

### Minor Changes

- 6f47464: The pledgee's daily statement (PR-FBX-928; R1-D-452, R1-D-460): optional `PledgeDepPort.pledgeeStatement({ pledgeeAccount, asOf })` and `LienRtaPort.lieneeStatement({ lieneeRef, asOf })` list every pledge (`CONFIRMED`, `CLOSURE_REQUESTED`, `INVOCATION_REQUESTED`) or lien (`MARKED`, `REVOCATION_REQUESTED`, `INVOCATION_REQUESTED`) in force in that name at the end of `asOf` in India, one entry per pledge and ISIN or lien and scheme, with the provider's own `statementRef`; ids and units only. A date after today in India, or more than 10,000 entries (`STATEMENT_MAX_ENTRIES`), is refused `unsupported`, never cut short. `PledgeeStatementSchema`, `LieneeStatementSchema` and `indiaDate` are exported. The fakes implement both; `cdsl-las`, `nsdl-epledge`, `mf-central`, `cams` and `kfintech` speak stub-shaped statement paths (off and unproven); the stubs and contract cases in `@infrabyx/testing` cover both.

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3
  - @infrabyx/tenancy@1.38.1

## 1.48.3

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0

## 1.48.2

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2
  - @infrabyx/tenancy@1.37.6

## 1.48.1

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1
  - @infrabyx/tenancy@1.37.5

## 1.48.0

### Minor Changes

- 489d9ae: A DPoP test device (`@infrabyx/crypto/dpop-test`, `dpopTestDevice`, re-exported by `@infrabyx/testing`): a throwaway P-256 key that makes RFC 9449 proofs with `ath`, for products' sign-in, refresh and API tests. `FakeCustomerIdentity` in `@infrabyx/connectors/identity`: a customer IdP held in memory for dev and test stacks, under the unchanged `CustomerIdentityBase` rules, with opaque tokens and `lastCode`; refused in prod, dr and pre-prod (PR-FBX-906; R1-D-454).

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2
  - @infrabyx/tenancy@1.37.4

## 1.47.1

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1
  - @infrabyx/tenancy@1.37.3

## 1.47.0

### Minor Changes

- 8764b18: The `STORAGE_TARGET` port (PR-FBX-904; R1-D-441, R1-D-442, ADR-0020). `contracts`: `StorageTargetPort` (`describe`, `verifyResidency`, `testWrite`, `put` with a SHA-256 and write-once or a COMPLIANCE lock, `head`, `list`, `retentionInfo`), `STORAGE_TARGET_PURPOSES`, `prepareStorageTargetPut` and the refusal labels; catalogue entry `STORAGE_TARGET`. `fakes`: `FakeStorageTarget` and its fixtures. `testing`: `storageTargetContractCases`. `connectors` (`./storage-target`): `SftpStorageTarget` (`target-sftp`, the reference, through the FILE_TRANSFER SFTP client) and `S3StorageTarget` (`target-s3`, a tenant's bucket in India), both off and unproven. `config`: `int.storage_target.sftp.enabled`, `int.storage_target.sftp.allow_hosts`, `int.storage_target.s3.enabled`.

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0
  - @infrabyx/tenancy@1.37.2

## 1.46.2

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1
  - @infrabyx/tenancy@1.37.1

## 1.46.1

### Patch Changes

- 8be519b: Batch 58 (PR-FBX-901; R1-D-438). `testing`: `KeycloakLoginDriver`, which drives Keycloak's login pages as a browser
  would (authorisation code flow with PKCE S256, password, forced password change, TOTP enrolment, OTP login) and returns
  the code and its verifier, with `totp` (RFC 6238), `keycloakPageKind` and `keycloakTotpSecret`. Tests only.
  `connectors`: the IDENTITY contract leg uses it from `@infrabyx/testing` instead of its own copy.

## 1.46.0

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
  - @infrabyx/tenancy@1.37.0
  - @infrabyx/config@1.26.2

## 1.45.1

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3
  - @infrabyx/tenancy@1.36.3

## 1.45.0

### Minor Changes

- 1dfa3be: The pledge, lien and price-feed ports (PR-FBX-909; R1-D-430, R1-D-433, ADR-0019). `contracts`: `PledgeDepPort`, `LienRtaPort` and `PriceFeedPort` with Part 7.3's states (`PLEDGE_TRANSITIONS`, `LIEN_TRANSITIONS`), request schemas, refusal helpers and `priceSnapshotAge`; catalogue entries `PLEDGE_DEP`, `LIEN_RTA`, `PRICE_FEED`; `collateralPersonalDataProblems` takes the identifier fields to skip. `fakes`: `FakePledgeDepository`, `FakeLienRta`, `FakePriceFeed` and their fixtures. `testing`: `pledgeDepContractCases`, `lienRtaContractCases`, `priceFeedContractCases`, `collateralSamples` and the stubs `startPledgeDepStub`, `startLienRtaStub`, `startPriceFileStub`. `connectors`: stub-shaped adapters `cdsl-las`, `nsdl-epledge` (`./pledge-dep`), `mf-central`, `cams`, `kfintech` (`./lien-rta`), `nse-bhavcopy`, `amfi-nav`, `bond-valuer` (`./price-feed`), all off and unproven. `config`: their `enabled` and `host` settings, off and empty.

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2
  - @infrabyx/tenancy@1.36.2

## 1.44.1

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1
  - @infrabyx/tenancy@1.36.1

## 1.44.0

### Minor Changes

- 6777f9d: KMS signing (OWNER-KMS-SIGN-01; R1-D-427): `AwsKms` and `VaultTransit` gain `pinSigningKey`, refuse a message over 1 MiB, and fail closed with `IPB-PORT-001` and `meta.reason` `key_unknown`, `not_a_signing_key` or `key_version_unknown` (or `IPB-KMS-001` when the KMS will not use the key now). `VaultTransit` signs, verifies and answers the public key of a pinned `<name>:v<n>` only, so a signature made before a rotation still verifies. Both run the new `kmsSigningContractCases` (LocalStack, OpenBao).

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

## 1.43.0

### Minor Changes

- b7c2ea6: Rules: the time limit bounds the engine's own work (PR-FBX-900; R1-D-412). `compiled()` takes a match result `{ rows, workMs }` and `{ reportsWork: true }`; the `zen` adapter reports ZEN's own evaluation time, so a wait for a pool thread or an event-loop stall no longer makes a valid decision `UNDETERMINED`. A real overrun, an error and a hung engine (past `waitCeilingMs`, ten budgets, at least 1 s) stay `UNDETERMINED`. `json-rules` and `memory` are timed as before.

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.42.3

### Patch Changes

- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3

## 1.42.2

### Patch Changes

- 436b854: `assertMfaForRoles` and the Keycloak enrolment action read SMS exclusion through `smsExcludedBy`, so `mfaFloor({ smsExcludeOps: true })` applies to every `OPS_*` role (PR-OH-20).
- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3
  - @infrabyx/tenancy@1.34.2

## 1.42.1

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2
  - @infrabyx/tenancy@1.34.1

## 1.42.0

### Minor Changes

- 3a935df: IDENTITY: the `uid` claim. Keycloak maps the admin-only `user_id` attribute to `uid` (`KEYCLOAK_UID_CLAIM_MAPPER`, added by `applyRealm` to existing realms) and `provisionUser({ userId })` sets it; Zitadel reads `user_id` metadata (PR-EQ-010; R1-D-378; guide §7gr).

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.41.0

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

## 1.40.7

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0

## 1.40.6

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12
  - @infrabyx/tenancy@1.31.4

## 1.40.5

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3

## 1.40.4

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11
  - @infrabyx/tenancy@1.31.2

## 1.40.3

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10
  - @infrabyx/tenancy@1.31.1

## 1.40.2

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.40.1

### Patch Changes

- 9023cd8: A clean pnpm install reports no `@emnapi` peer issue (LDC-70; R1-D-327): `@napi-rs/wasm-runtime` is pinned at 1.2.5, the version whose peer range accepts the `@emnapi/*` 2.0.0-alpha.6 that `@gorules/zen-engine-wasm32-wasip1` pins, so the rules engine's copy resolves to it as well. Guide §7fq.

## 1.40.0

### Minor Changes

- 30c9dcd: `refuseZstdInNextProxy(request, options?)` in `@infrabyx/connectors/content-coding` (PR-UDF-089; R1-D-320): for a Next.js 16 proxy (formerly middleware) or any Fetch-style handler, the 415 RFC 9457 problem `Response` (`IPB-SEC-010`, or your prefix's, `reason: content_encoding`) when the request's `Content-Encoding` names zstd, or `undefined` to carry on. Call it first, on every path your proxy matches, health probes included; it never reads the body. Next 16 strips `Accept-Encoding` from proxy responses, so behind Next the 415 arrives without it (guide §7fk).

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8
  - @infrabyx/tenancy@1.30.4

## 1.39.0

### Minor Changes

- cae50fe: DOCGEN `DocxtemplaterDocgen` (adapter `docxtemplater`, regulatory templates item (c), R1-D-314). It fills a product's tagged `.docx` templates in-process from the product's template store, and its `pdf` and `pdfa` go through Gotenberg's LibreOffice route (new `GotenbergDocgen.convertDocx`).

  - **Templates:** `{field}` and loops only. Raw-XML tags, inverted sections, dotted names and other syntax are refused.
  - **Data:** every field must be bound, else `binding_missing` naming the fields. A loop takes an array of objects and a field takes text, a number or a boolean, else `data_invalid`. Values are escaped, and lookups read own properties only.
  - **Template safety:** macros, ActiveX, OLE embeddings, altChunk, external relationships other than https hyperlinks, and INCLUDETEXT, INCLUDEPICTURE, DDE, LINK, IMPORT and DATABASE fields are refused `template_unsafe` by `validateTemplate` and before every render. A template whose bytes are not its referenced SHA-256 is refused `template_changed`.
  - **New dependencies:** `docxtemplater` 3.71.1 (MIT) and `pizzip` 3.3.0 (MIT).
  - **`testing`:** `docgenTemplateContractCases` and `DOCGEN_HOSTILE_TEMPLATES`.

## 1.38.1

### Patch Changes

- f01c693: Remove a promoted file's quarantined copy once the promotion is verified (owner answer #216, R1-D-309, R1-D-310). `writeScanned` now reads the promoted copy back and refuses `IPB-SEC-015` (`promotion_unverified`) unless its SHA-256 equals the scanned one, keeping both copies. `CibilBureau` and `SetuAccountAggregator` take an optional `removal` (`kernel`, `audit`, `context`): the quarantined copy is then deleted and the ledger entry `connectors.scanned_write.quarantine_removed` (reason `promoted_clean_copy_removed`) written in one transaction; a failed delete rolls back and refuses `quarantine_not_removed`. INFECTED and ERROR copies are never deleted. Without `removal` the copy is kept and the adapter warns at start-up outside local and test. `testing`: `quarantineRemovalHarness` and the removal cases in `bureauScannedWriteContractCases` / `aaScannedWriteContractCases`. The Setu stub's random consent ids no longer draw an all-digit last group (a random failure of the approval-link case); that case stays tested through `nextConsentId`.

## 1.38.0

### Minor Changes

- bdd282a: PR-FBX-57 (R1-D-302, R1-D-304; guide §7ff): the BUREAU (`cibil`) and ACCOUNT_AGGREGATOR (`setu-aa`) adapters now quarantine every report and FI payload they store, scan it through FILE_SCAN and promote it to REGULATED only when CLEAN (`writeScanned` in `@infrabyx/connectors/core`). The clean object carries its scan as tags (`ipb-scan-verdict`, `ipb-scan-engine`, `ipb-scanned-at`, `ipb-scan-sha256`) and the ref carries the scan record. EICAR is refused `IPB-SEC-011` (kept in quarantine); a scanner outage `IPB-SEC-015` (retry later).

  **Action for products: pass your FILE_SCAN adapter as `scan` to `CibilBureau` and `SetuAccountAggregator`, or their pulls and fetches refuse.** `scan` is optional in 1.x so construction does not fail, but without it every completed pull and every fetch with a payload refuses `IPB-SEC-015` (reason `scan_required`) and stores nothing, in every environment. Pass `appEnv` too: outside `local` and `test` an adapter built without `scan` emits one warning at start-up (`warn` to route it to your logger). `scan` becomes required at construction in 2.0.0.

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7
  - @infrabyx/tenancy@1.30.3

## 1.37.0

### Minor Changes

- c45aaa0: LDC-65 (R1-D-299; guide §7fe): `LocalFileSecrets` (adapter `local-file`, `@infrabyx/connectors/secrets`), a SECRETS adapter backed by a 0600 JSON file (default `.infrabyx/local-secrets.json`) or by memory, for a product's local stack and tests, so `seed:credentials` runs without Vault. Refused in every `APP_ENV` but `local` and `test`, and listed unproven (off by the new `int.secrets.local_file.enabled`) so the routing check refuses it in staging and above. `config` registers the setting.

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6

## 1.36.0

### Minor Changes

- 4db3acb: Refuse zstd content codings while the runtime's bundled zstd 1.5.7 is affected by CVE-2026-124851 (LDC-68; R1-D-294; guide §7fb). New `@infrabyx/connectors/content-coding`: `refuseZstdBodies` (and `refuseZstdBodiesWith`) answers a `Content-Encoding: zstd` request 415 `IPB-SEC-010` before any body parser or guard, while gzip, deflate and br pass; `refuseZstdFetch` never offers zstd and refuses a zstd response unread. `createEgress`, the OpenFGA and Cerbos adapters, the OH consent ledger and Vidhi's MCP client no longer offer zstd, and `createEgress` refuses a zstd answer with `IPB-SEC-010` without retrying. Whole-object assertions on the headers an injected fetch receives gain `accept-encoding: gzip, deflate, br`.

## 1.35.0

### Minor Changes

- f4f525b: PR-FBX-56 (R1-D-292): the IPB-02-44 upload pipeline after the AV scan. `releaseUpload` (`@infrabyx/connectors/upload`) takes the bytes, the declared type and the file's CLEAN scan, checks the route's allow-list, size limit and the bytes' own type, then re-encodes raster images through MEDIA (with `raster.keepOriginalAsEvidence`, the original is the record and a re-encoded viewing copy sits beside it, both hashed), sanitises or rasterises SVG (refused by default), checks PDFs for JavaScript, launch and other active names in the body and inside object streams (refused, or flattened by an injected flattener and checked again), and refuses Office files with macros, ActiveX or as legacy OLE unless the route allows macros; it answers the bytes to store or an `IPB-SEC-010` to `-015` refusal. `contracts` gains `UploadRoute`, `UploadRelease` and the refusal codes; `testing` gains `uploadCorpus` and `uploadCorpusContractCases` (`@IPB-02-AT-16`). Every presigned STORAGE download but `PUBLIC_ASSETS` now signs `Content-Disposition: attachment` (`presignAttachment`).

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5
  - @infrabyx/tenancy@1.30.1

## 1.34.0

### Minor Changes

- ed4c7f6: DEV-LOCAL-01 (R1-D-290): `KeycloakIdentity.applyRealm` sets an existing realm's API client redirect URIs, web origins and (when given) post-logout redirect URIs to exactly the spec's on every run, and creates a client the spec names that is missing. `KeycloakRealmSpec.apiClient` gains `postLogoutRedirectUris` and `webOrigins` (default `+` as before). With the new `localOnly` (loopback hosts only, exact web origins; `pnpm dev:up`) or the opt-in `strictRedirects`, `realmRedirectProblem` refuses wildcards, fragments, user info, plain HTTP off loopback and duplicates before any call (`IPB-PORT-001`, `meta.reason` `redirect_uri_invalid`, never the URI); without them a spec is applied as given, as before.

## 1.33.1

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0

## 1.33.0

### Minor Changes

- 95acbf9: A return URL on the ESP's hosted signing page (Udofin PR-UDF-086; R1-D-287). `contracts`: `Signer.returnUrl`, an optional `returnUrl` on `aadhaarEsign` and `dscSign`, `returnUrlProblem` and `ESIGN_RETURN_URL_MAX` (https with a host; no query string, fragment or `@`; at most 2,048 characters). `connectors`: Digio passes it in the hosted page's own `redirect_url` parameter, Leegality per invitee at creation (a different session return URL is refused `return_url_fixed`); an invalid one is refused `IPB-PORT-001` `return_url_invalid` before any vendor call. `fakes`: `FakeEsign` checks and records it (`returnUrlOf`). `testing`: tests only.

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4
  - @infrabyx/tenancy@1.29.1

## 1.32.4

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0

## 1.32.3

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.32.2

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0

## 1.32.1

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.32.0

### Minor Changes

- 4fbcf73: R1-D-276. `s3`/`minio` STORAGE: `IPB-KMS-001` (`storage_key_unavailable`) and the read/write outage errors (`IPB-PORT-002`, `IPB-STOR-002`) no longer carry the SDK error as `cause`, whose message can quote a KMS key ARN, a bucket or an object key; `meta.name` and `meta.status` stay. `clamav`: a file whose named key the scanner may not use is now `ERROR` with reason `storage_key_unavailable` (was `unavailable`); still quarantined. Behaviour visible: a product matching that reason should accept the new label.

### Patch Changes

- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.31.0

### Minor Changes

- f669e55: Udofin PR-UDF-078 (R1-D-268; IPB-DEV-04 gate B): `sandbox-status.json` lists every adapter this package publishes. Sixteen are added under `adapters`, each `unproven`: `nsdl-esign`, `nesl-dde`, `shcil-estamp`, `digio-estamp` and `manual-paper` (beside `leegality` and `digio`), and `digio-mandate`, `idfy-kyc`, `cibil`, `setu-aa`, `http-statement`, `generic-grc`, `sftp`, `tallyprime`, `native`, `turnstile` and `hcaptcha`; each names `offBy`, the settings (off by default) that keep it off, until its port-contract issue is opened. A new `hermetic` map lists the 29 self-hosted, in-process and composite adapters (with port and kind); the routing check does not read it. Behaviour visible: `infrabyx-routing check --sandbox-status` now refuses those sixteen in staging, pre-prod, prod and dr (`IPB-PORT-005`); keep them in dev and test routing files. A unit test fails when an adapter is published without an entry. No code path, setting or migration changes.
- 847e164: Udofin PR-UDF-080 (R1-D-269), **behaviour visible:** `S3Storage.get` (`s3` and `minio`) now throws `IPB-STOR-005` (500, `meta.reason: "hash_mismatch"`, fixed detail, no key, bucket, hash or cause) where it threw `IPB-PORT-002` (503) for bytes that do not match the SHA-256 recorded in the object's metadata; the SDK's response checksum mismatch (`Checksum mismatch`), which surfaced as a generic `IPB-PORT-002` read failure, is now `IPB-STOR-005` too. An outage stays `IPB-PORT-002`; neither returns bytes. The router's breaker does not count `IPB-STOR-005`, so a read of a tampered object is not failed over to the replica. `pdf-text` `extractText` passes the integrity failure on as `IPB-STOR-005` `hash_mismatch` (was `IPB-PORT-002` `unavailable`), and `clamav` answers `ERROR` `hash_mismatch` for it (was `unavailable`). Catch the new code, do not retry it, and alert on it as a possible tamper (guide §7ep).

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2
  - @infrabyx/tenancy@1.24.1

## 1.30.0

### Minor Changes

- 78cc372: Finbyx PR-FBX-53 (R1-D-266): the QUEUE adapters (`bullmq`, `pg-boss`) check names with the platform rule from `@infrabyx/contracts/ports` (`assertQueueName`, `assertQueueJob`), so a product's fixture can apply exactly the same rule. The rule is unchanged (lower case; a queue name has no `.` and at most 63 characters, a job name at most 100); refusals now also carry `meta.reason` (`queue_name`, `job_name`, `job_data`). `checkQueue` and `checkJob` stay exported.

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.29.0

### Minor Changes

- 0b912b6: `@infrabyx/connectors/file-transfer`: the FILE_TRANSFER reference adapter `sftp` (Udofin PR-UDF-071, Finbyx's BureauSubmitter its second user; R1-D-254, ADR-0014; C-29 on the owner's instruction, R1-D-249), `SftpFileTransfer` over `ssh2` 1.17.0 (MIT, new runtime dependency; no native addon is built). One connection per call to the product's configured target (`SftpTarget`: host, port, username, pinned `hostKeySha256`, `clientKeySecret`). Before the network: `int.file_transfer.sftp.enabled` (off by default), the target on the India-hosted allow-list `int.file_transfer.sftp.allow_hosts` (`SftpAllowList`, residency `IN`), the path rule and the class. Then: the host resolved once with every answer public (`isPublicAddress`) and the socket to the checked address; the client key from SECRETS checked as one unencrypted OpenSSH `ssh-ed25519` key; public-key authentication only; the host key `ssh-ed25519` and pinned by SHA-256 fingerprint (no trust on first use); fixed algorithms `SFTP_ALGORITHMS` (curve25519-sha256, AES-256-GCM and ChaCha20-Poly1305, no compression) and a fixed identification string; `put` by exclusive create (WRITE | CREAT | EXCL, never TRUNC), a partial file removed on failure; `get` capped before and while reading; a call deadline, a handshake timeout and the AbortSignal; fixed refusal labels only. Health makes no connection unless `healthProbe` is set. Router table entries (`noFailover`), the exit entry (`sftp` → `fake-file-transfer`) and the `FILE_TRANSFER` contract leg. Off and unproven; no migration.
- fcded7e: `leegality` and `digio` `downloadSigned(envelopeId, { keyRef })` write the signed PDF to REGULATED under the tenant's named STORAGE key (Udofin PR-UDF-074; R1-D-260). A malformed reference is refused `IPB-PORT-003` `key_ref_invalid` before the ESP is called; STORAGE's refusals (`key_ref_unknown`, `key_ref_prefix_conflict`, `IPB-KMS-001` `storage_key_unavailable`, …) fail the download unchanged, with nothing written and no retry under the class key. Without `keyRef` nothing changes (a `tenantKeyRefPrefixes` entry for `tenant/<tenant>/esign/` still applies). `nsdl-esign` still refuses `downloadSigned` `unsupported`.
- 6cdb714: `S3Storage.keyRefStatuses(tenantId, keyRef, { bucketClasses, compartment?, describeKey? })` (Udofin PR-UDF-076; R1-D-261): each class by `keyRefStatus`'s checks; with `describeKey`, one read-only KMS `DescribeKey` per distinct key id the classes resolve to, `AccessDeniedException` answering `storage_key_not_described` (a missing, unshared or unusable key stays `storage_key_unavailable`), and any other KMS failure throwing `IPB-PORT-002` for the whole call, without the key id. A malformed class list, compartment or tenant is refused `IPB-PORT-003`; a class without a bucket `IPB-PORT-001`. `keyRefStatus` is unchanged. `minio` declares `keyRefStatuses` `unsupported` (after the same format checks).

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

## 1.28.0

### Minor Changes

- e7854b7: `PartnerMtlsClient` (`@infrabyx/connectors/egress`; Udofin PR-UDF-069; R1-D-250): one outbound call to a configured partner over mutual TLS. Built with the partner's exact `hosts`, `clientCertificateRef` and `clientKeyRef` (SECRETS references, resolved with `resolveSecret`, which `secretsResolver` from `@infrabyx/config` fits), an optional `serverCa` (otherwise Node's bundled roots) and limits. `request({ method, url, body, idempotencyKey, contentType?, accept?, headers?, signal?, timeoutMs?, maxResponseBytes? })`: `POST` or `PUT` only, a non-empty body (1 MiB by default), a required `Idempotency-Key` (`IPB-API-010` when missing or ill-formed), https on port 443 to one of the hosts with no user-info or IP literal; DNS once, every answer public, the socket pinned to the checked address, SNI and the server certificate verified against the host name, TLS 1.2 or later; a 3xx is refused (`redirect`), never followed; the answer is capped (1 MiB by default, `IPB-SEC-013`) and must be identity-encoded; one deadline (15 s by default) and the caller's `AbortSignal` (`IPB-PORT-002`, `timeout` or `aborted`, with `meta.maybeSent`). The certificate and key are checked with `checkClientCredential` and kept only in a TLS secure context for `credentialTtlMs` (5 minutes by default, never past notAfter); `checkCredentials()` resolves them without calling the partner and answers the dates and `x5tS256`; `forgetCredentials()` drops the cache. Refusals are `IPB-SEC-018`, `IPB-PORT-001`, `IPB-PORT-002` or `IPB-PORT-005` with a fixed `meta.reason`, never the URL's path or query, a header value, the body or the key. Only P-256 client keys and SECRETS-held keys (not KMS-held) for now (owner question #180). The public-address check, host-name rule and DNS pin of the `governed` adapter move unchanged to `egress/guard.ts` and are exported (`allAddressesPublic`, `checkPublicHostName`, `pinnedLookup`); `isPublicAddress` is exported as before. No setting or migration.
- a48347d: ESIGN signer certificates (Udofin PR-UDF-070; R1-D-251). `leegality` and `digio` fill each signature record's `signerCertificate` from the signed PDF's own signatures (`signerCertificatesFromPdf`): the k-th bound signature is the k-th signer to sign (envelope order when sequential, the ESP's signing times when parallel), and only when that mapping is certain (one bound signature per signer, distinct times); otherwise it stays unset. `nsdl-esign` has no records yet (#177). All three refuse `createMultiDocumentEnvelope` and `downloadSignedDocuments` with `unsupported` (their descriptor capabilities say so) until a vendor's multi-document support is verified. New helpers `withSignerCertificate` and `NO_MULTI_DOCUMENT`.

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

## 1.27.0

### Minor Changes

- 450df6a: A customer step-up for sensitive borrower actions (Udofin PR-UDF-056; R1-D-244). `CustomerIdentityBase.startStepUp` and `confirmStepUp` (Keycloak and Zitadel customer adapters): a fresh one-time code to the account's registered login, made by the platform (salted SHA-256 only), sent through NOTIFY, bound to the key of the active device session and guarded like a sign-in code; on success the device's `step_up_at` and `step_up_acr` are recorded and ledgered (`identity.customer.device.step_up`). `verifyRequest` answers `acr` (`otp`) and `auth_time` (the later of the device's sign-in and its last step-up) and takes `fresh: true` to read the device past the 15 s cache. New `assertCustomerStepUp(claims, policy, now?)` (refuses with `IPB-SEC-001` in the step-up form: `meta.step_up`, `customer`, `required_acr`, `max_age`, nothing else) and `customerStepUpChallenge(e)` (the RFC 9470 401 with `WWW-Authenticate: DPoP error="insufficient_user_authentication", acr_values=..., max_age=...`); `stepUpChallenge` ignores a customer refusal. New optional `CustomerAuthStore.recordStepUp` (`PgCustomerAuthStore`, `MemoryCustomerAuthStore`), `activeDevice(..., { fresh })`, `DeviceRecord.stepUpAt`/`stepUpAcr`, `CUSTOMER_STEP_UP_ACTION`, `CUSTOMER_AUTH_TIME_SKEW_SECONDS`. Migration `0017_customer_device_step_up` (expand-only: two nullable columns on `connectors.customer_device`); apply it before upgrading. No IdP or Keycloak extension change.
- 179ac80: PR-UDF-054 (E8; R1-D-245): four new adapters, all off by default and `unproven` until their sandbox legs run. None buys anything and none adds cryptography.

  - **ESTAMP `shcil-estamp`** (`ShcilEstamp`, `int.estamp.shcil.enabled`): records an e-stamp certificate the RE bought through its own SHCIL channel and checks it with SHCIL's read-back (only the number, State and issue date are sent), `verify` reads it back, `attach` links one document. Vendor shapes are stub-shaped, to confirm against the sandbox.
  - **ESTAMP `digio-estamp`** (`DigioEstamp`, `int.estamp.digio.enabled`): the second stamping adapter; reads back a stamp Digio already issued to the RE, by Digio's id; never orders or affixes a stamp from prepaid inventory. Stub-shaped.
  - **ESTAMP `manual-paper`** (`ManualStampPaper`, `int.estamp.manual_paper.enabled`): records physical stamp paper or franking the RE holds (State, article, duty, serial, vendor's or agent's licence, stamped document hash checked against STORAGE, scanned certificate's document id); no network call at all.
  - The three share `RecordingEstamp` (`record.ts`): `purchase` refused `purchase_not_permitted`, `quoteDuty` and `handleWebhook` `unsupported`, `covers` false; one record per idempotency key; a certificate number once per State and channel (`certificate_reused`); the issuer's record compared (`certificate_mismatch`, `certificate_not_found`, `certificate_not_usable`); the purchaser's name never kept or sent. Products persist records through a `StampRecordStore` (`MemoryStampRecordStore` for tests; a product table needs a unique index on State, channel and number) and write them in their kernel mutation.
  - **ESIGN `nsdl-esign`** (`NsdlEsign`, `int.esign.nsdl.enabled`): a shell for NSDL eSign under the CCA eSign API. Envelopes are validated and kept locally (Aadhaar OTP and biometric only, never downgraded; the document checked against its SHA-256); `buildEsignRequestXml` builds the unsigned request; the ASP request signature (RSA XML-DSig) is refused `unsupported` (`step: asp_request_signature`) because it is not an approved cryptography item, and `downloadSigned`, `verifySignature`, `handleWebhook`, `dscSign` and `cancel` are `unsupported`. No network call; health is down.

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

## 1.26.0

### Minor Changes

- 5c6298c: `PdfTextExtractor.extractText` passes a disabled or revoked named tenant key through as its own refusal (Udofin PR-UDF-067; R1-D-241). When the STORAGE read fails with `IPB-KMS-001` `storage_key_unavailable` (PR-UDF-058: the object's named key is disabled, deleted or no longer granted), the extractor now throws `IPB-KMS-001` (port `PDF`, adapter `pdf-text`) with `meta: { reason: "storage_key_unavailable" }` and nothing else (no key reference, vendor error name or cause), instead of `IPB-PORT-002` `unavailable`. Every other read failure, including an `IPB-KMS-001` with another reason, stays `IPB-PORT-002` `unavailable`; the parse refusals (`IPB-SEC-010`, `-013`, `-015`, `-011`) are unchanged. Minor, not patch: callers see a new code for this case, so one that treated every `IPB-PORT-002` as a retryable outage should handle `IPB-KMS-001` as "the key owner must restore the grant" instead.
- f0edee3: Named tenant key status (Udofin PR-UDF-068; R1-D-239). `contracts`: optional `StoragePort.keyRefStatus(tenantId, keyRef, { bucketClass, compartment?, describeKey? })` answering `{ status: "resolves", keyState? }` or `{ status: "refused", reason, keyState? }` with a write's refusal label or `storage_key_unavailable`, never a key id; `STORAGE_KEY_STATES`, `STORAGE_KEY_UNAVAILABLE`, `isValidStorageTenantId` and `storageKeyRefStatusRefusal`. `connectors`: `S3Storage.keyRefStatus` runs the write's own checks and, with `describeKey`, one read-only KMS `DescribeKey` (a key that is not `Enabled`, or that the role may not describe, answers `storage_key_unavailable`); `MinioStorage` declares it `unsupported`. `fakes`: `MemoryStorage.keyRefStatus` and a `keyStates` option. `testing`: a STORAGE built-in contract case. Read-only, not ledgered; no setting, no migration.
- 2d2729b: Named tenant keys in QUARANTINE (Udofin PR-UDF-066; R1-D-240). `contracts`: `NAMED_KEY_CLASSES` now includes `QUARANTINE`, so a lender's upload can be written under the lender's key (by `keyRef` or a prefix map) before its scan; `AUDIT`, `GENERAL` and `PUBLIC_ASSETS` still refuse a reference. New `promotedObjectMeta(from, to)` carries the reference into the clean write after the scan, so the copy is under that reference's key at the clean location or refused, never under the clean class's key. `connectors`: the `s3` adapter applies the same separation rules in `QUARANTINE`; the AV adapter's workload needs `kms:Decrypt` on each such key, and a read it may not decrypt keeps the file quarantined (`ERROR`). `testing`: a STORAGE built-in contract case for the upload and its promotion. No setting, no migration, no IAM change.

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3
  - @infrabyx/tenancy@1.22.1

## 1.25.0

### Minor Changes

- dbb08e6: The verified email is deleted at account closure or on the borrower's erasure request (owner answer #161 (3); R1-D-235). Migration `0016_customer_verified_email_delete` (expand-only): DELETE on `connectors.customer_verified_email` for `app_rw` only, and a trigger that lets a row go only inside the kernel action `identity.customer.verified_email.delete`. New optional `CustomerAuthStore.deleteVerifiedEmail` (`PgCustomerAuthStore` and `MemoryCustomerAuthStore`; ledgered with the reason, never the address; a repeat is a ledgered no-op), `VerifiedEmailDeletionReason`, `VERIFIED_EMAIL_DELETE_ACTION`, `VERIFIED_EMAIL_ERASURE_REF`. `retireLogin` deletes the row (reason `account_closed`) before the IdP frees the login; `eraseVerifiedEmail` deletes it on erasure (reason `erasure_request`, with the request reference). A store that can save an address but not delete it makes both refuse with IPB-PORT-001 `unsupported`. Apply `connectors/0016` before upgrading.

### Patch Changes

- Updated dependencies [206b3c1]
- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/tenancy@1.22.0
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/config@1.22.2

## 1.24.1

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2
  - @infrabyx/tenancy@1.21.4

## 1.24.0

### Minor Changes

- 053e16a: Borrower email with byte-identical attachments and a delivery receipt, and the verified email (Udofin PR-UDF-055; R1-D-224). `contracts`: `NotificationRequest.attachments` (`NotificationAttachment`: STORAGE key, SHA-256, file name, PDF, PNG or JPEG; at most 10), `DeliveryRecord.vendorRef` and `DeliveryRecord.attachments` (the receipt), `EmailMessage.files` (`EmailAttachment`: verified bytes, sent unchanged, only to an adapter with `attachments: "native"`), `EMAIL_ATTACHMENT_LIMITS`, `EMAIL_ATTACHMENT_MEDIA_TYPES`, `emailAttachmentTypeOf`, `attachmentExtensionFits`; optional `CustomerIdentityPort.startEmailVerification`, `confirmEmailVerification` and `verifiedEmail` (`VerifiedCustomerEmail`). `config`: the settings `ntf.email.attachments.enabled` (tenant), `ntf.email.attachments.confidential` and `int.identity.customer.email_capture.enabled` (platform), all off. `notify`: attachments read from STORAGE at send and checked (class, type, SHA-256, 10 MiB) before the adapter; the receipt in `deliveryStatus`; migration `0008_email_attachments` (two nullable columns; expand-only). `connectors`: `ses` and `brevo` take `files` and check each SHA-256 again; the verified-email capture in the customer IDENTITY adapters (`emailCapture` option, `readCustomerEmailCapture`, `CustomerAuthStore.saveVerifiedEmail` and `verifiedEmail`, optional); migration `0015_customer_verified_email` (expand-only). `testing`: the SES and Brevo stubs record each attachment's SHA-256. Everything is off by default; nothing existing changes. Apply `notify/0008` and `connectors/0015` before turning either feature on.
- ce8ca22: Owner answers of 20 Nov 10:50 (R1-D-229), all optional and additive. `contracts/events`: `KfsIssuedData.loan_amount_paise` (the KFS "Loan amount", integer paise, distinct from the net disbursed amount; PR-UDF-051); `ExecutionPackManifest.disbursement_clause { document_id, page_or_clause_ref, amount_stated_paise }`, whose document must be in the pack (PR-UDF-053); `SecurityIncidentNotifiedData.cert_in_category` (`CERT_IN_INCIDENT_CATEGORIES`, CERT-In Directions Annexure I) and `cert_in_report_by` (at most `detected_at` + 6 h), with `certInReportBy(noticedAt)` and `CERT_IN_REPORT_WINDOW_MS`, carried by `securityIncidentClockCopy` (PR-FBX-51, #159 (a)). `connectors`: a `tenantNamedKmsKeyIds` value may be `{ keyId, bucketKey?: boolean }` (`NamedKmsKey`); `bucketKey: false` writes and presigned uploads under that reference with S3 Bucket Keys off (a KMS request per object operation); the string form is unchanged, Bucket Keys on (PR-UDF-058, #165 (3)). `fakes`: `FakeLender` sends the KFS loan amount and the manifest's disbursement clause. `testing`: two lender contract cases for them; the GRC incident case sends the CERT-In fields.
- b135555: No-cache presigned downloads (Udofin PR-UDF-060; R1-D-230). `connectors`: a presigned `get` of a `REGULATED` or `CONFIDENTIAL` object (compartments included), on `s3` and `minio`, signs the response overrides `response-cache-control=no-store, private` and `response-expires=Thu, 01 Jan 1970 00:00:00 GMT`, so the store answers with `Cache-Control: no-store, private` and a past `Expires` and devices and webviews keep no copy; the overrides follow the bucket the URL reads from and cannot be dropped by a caller. Other classes and upload URLs are unchanged. S3 has no `Pragma` override: `Cache-Control: no-store` supersedes it for HTTP/1.1 clients. `contracts`: `NO_CACHE_PRESIGN_CLASSES`, `PRESIGN_NO_CACHE` and `presignNoCache`. `fakes`: `MemoryStorage` adds the same parameters to its download URLs. `testing`: a STORAGE contract case checks the URL and, on HTTP stores, the headers returned. No setting, no migration.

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

## 1.23.0

### Minor Changes

- 3b57c29: The GRC port and the §6.15 GRC events (Finbyx PR-FBX-51; R1-D-220; ADR-0013). `contracts/events` adds the v1 data schemas `ControlTestResultPublishedData`, `ComplianceIssueRaisedData`, `ReturnStatusUpdatedData`, `PolicyAttestedData` and `SecurityIncidentNotifiedData` with their type constants (`in.infrabyx.grc.<Event>.v1`) and enums, `GRC_EVENTS` (type, schema, idempotency fields, direction, regulated; with `EvidenceSubmitted` and `ObligationPublished`), `grcIdempotencyKey`, `grcPersonalDataProblems` (every schema refuses an Aadhaar-like number or a PAN anywhere in the data), `GRC_MASKED_ID`, `RETURN_PERIOD` and `securityIncidentClockCopy` (the OH13 copy). `contracts/ports` adds `GrcPort` on the Ecosystem Spec §9.2 generic connector contract: `listObligations({ updatedSince?, cursor?, limit? }, call?)` → `{ items: GrcObligation[], nextCursor? }` and `publishControlTestResult`, `submitEvidence`, `raiseIssue`, `notifyIncident`, `updateReturnStatus`, `recordPolicyAttestation` (the event data, `call?`) → `GrcReceipt`, with `GRC_POST_METHODS`, `GRC_REFUSALS`, `grcRefusal`, `assertGrcClass`, `prepareGrcPost`, `prepareGrcObligationQuery` and the catalogue entry (tier 2, `int.grc.`, in `R1_PORTS`). Every POST is keyed (the caller's key, else the event's own); the same key and body answer the same receipt, another body is `IPB-PORT-004`; incident updates are taken in `update_seq` order (`out_of_order`); a call above CONFIDENTIAL and any personal data are `IPB-PORT-003`. `config` registers `int.grc.generic.enabled` (false) and `int.grc.generic.host` (empty). `connectors` adds `@infrabyx/connectors/grc`: `GenericGrc` (`generic-grc`), the §9.2 REST contract to one configured host with a bearer token from SECRETS, stub-shaped where §9.2 is silent, off and unproven; its router method table and exit entry. `fakes` adds `FakeGrc`, `GrcFixtures` and `grcFakeFixtures`; `testing` adds `grcContractCases`, `grcSamples`, `grcObligations` and `startGrcStub`. No migration; nothing existing changes.
- 4d509e6: STORAGE puts under a named tenant key (Udofin PR-UDF-058; R1-D-227), so a vault keeps each lender's files under that lender's own KMS key. `contracts/ports`: optional `ObjectMeta.keyRef` and `PresignOptions.keyRef` (a reference such as `lender:<id>`, never a key id), `isValidStorageKeyRef`, `NAMED_KEY_CLASSES` (`CONFIDENTIAL`, `REGULATED`), `STORAGE_KEY_REF_META`, `STORAGE_KEY_REF_REFUSALS` and `resolveStorageKeyRef`. `connectors`: `S3StorageOptions.tenantNamedKmsKeyIds` and `tenantKeyRefPrefixes`; a named write is encrypted under the resolved key, records the reference (`get` returns `meta.keyRef`), and is refused (never sent under the class key) for an unknown, malformed, misplaced, shared or changed reference or for a tenant with its own CMK; a disabled or revoked named key reads as `IPB-KMS-001` `storage_key_unavailable` (failures of objects under platform keys are unchanged); `minio` refuses a reference as `unsupported`. `fakes`: `MemoryStorage(now, { keyRefs, keyRefPrefixes })` records the reference (none known by default). `testing`: a built-in STORAGE contract case for named keys; a STORAGE adapter outside the platform either configures `lender:contract` and `lender:contract-b` for tenant `tnt_contract` in `REGULATED` in its contract leg or declares `put.keyRef` unsupported. Writes without a reference are unchanged.

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0
  - @infrabyx/tenancy@1.21.2

## 1.22.1

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1
  - @infrabyx/tenancy@1.21.1

## 1.22.0

### Minor Changes

- 82dc7ef: The AA consent's FIU check, approval link and product reference (Udofin PR-UDF-050; R1-D-204). `contracts`: `AaConsentRequest.fiuId?` (the FIU the consent is for, `AA_FIU_ID_REGEX`) and `AaConsentRequest.consentArtefact?` (the product's own `{ kind, id }`, R1-D-203; `consentRef` is unchanged, the required `cpr_` string); `AaConsent.fiuId?` (the FIU the AA reports) and `AaConsent.approvalUrl?` (the AA's customer approval page, only while PENDING); `aaFiuMismatch`, `AA_FIU_MISMATCH` (`fiu_mismatch`), `aaApprovalUrlAllowed` (`https:`, no user information, an exact listed host, and no 12-digit run or Aadhaar-like number once every RFC 9562 UUID is set aside, so an id whose last group is all digits is accepted; owner answer #154), `RFC9562_UUID`, `isRfc9562Uuid` and `AA_APPROVAL_URL_REFUSED` (`approval_url_not_allowed`). When a request names a FIU, a consent the AA reports for another FIU, or for none, is refused `IPB-PORT-001` `fiu_mismatch` (definite) before anything is kept or returned, and so is every later read-back (`consentStatus`, `revoke`, `fetch`, `handleWebhook`); a request without `fiuId` is compared with nothing, as before. `connectors` (`SetuAccountAggregator`): reads the FIU from the consent read-back's `detail.FIU.id`, keeps the asked FIU in `SetuConsentRecord.fiuId`, answers Setu's link as `approvalUrl` while PENDING only after `aaApprovalUrlAllowed` against the new `approvalHosts` option (default Setu's two hosts), reads the consent back before keeping its record so a refused one leaves none, and deprecates `approvalUrl(consentId)`. `fakes` (`FakeAccountAggregator({ fiuId?, approvalHost? })`) reports its own FIU (`fake-fiu`) and a letters-only link while PENDING, with `reportFiu` and `consentsKept` test hooks; `AccountAggregatorFixtures` gains optional `fiuId` and `reportFiu`. `testing` adds the AA contract cases (calls with and without a consent artefact, the FIU refusals, the link only while PENDING, an Aadhaar-like sweep) and the Setu stub's `fiuId`, `reportFiu`, `linkBase` and `nextConsentId` hooks (its ids are any random UUID, an all-digit last group included).
- 2f9d3f8: Aadhaar OTP e-KYC for a notified reporting entity (Udofin PR-UDF-041; R1-D-194). `KycPort.aadhaarOtpRequest({ uid, uidKind, consent }, call)` returns `{ txn, expiresAt }` with the evidence and `aadhaarOtpVerify({ txn, otp }, call)` returns `{ ekyc, signatureValid, uidLast4 }` with the evidence; both optional on the interface, provided by `FakeKyc`, `DigioKyc`, `IdfyKyc` and `kycMethodRouter` (the new `aadhaar_otp` method). Every call is refused `not_configured` before any vendor call unless the adapter is built with `notifiedEntity: true`. `contracts` adds `AadhaarOtpRequest`, `AadhaarOtpVerify`, `AADHAAR_UID_KINDS`, `AADHAAR_OTP_REFUSALS` (`uid_invalid`, `mobile_not_linked`, `otp_invalid`, `otp_expired`, `not_configured`) and `aadhaarUidValid` (12-digit Aadhaar number with first digit 2 to 9, or 16-digit VID, each with the Verhoeff check; grouped forms refused). The e-KYC response is written to the adapter's STORAGE; one that carries a full number is refused `ekyc_holds_number`. `aadhaarOtpVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer, the same key with another code or transaction is `IPB-PORT-004`. `connectors` adds `AadhaarOtpVerifyStore`, `PgAadhaarOtpVerifyStore`, `MemoryAadhaarOtpVerifyStore` and the migration `0011_kyc_aadhaar_otp_verify.sql` (`connectors.kyc_aadhaar_otp_verify`, forced RLS); `IdfyKyc` gains `currentTenant`. `fakes` adds `FAKE_AADHAAR_OTP`, `syntheticUid`, `AadhaarOtpFixtures` and `KycFixtures.aadhaarOtp`; `testing` adds five contract cases and the Digio and IDfy stubs' Aadhaar OTP.
- 9e626ef: Bank account checks by mode, keyed retries and the penny-drop funding statement (Udofin PR-UDF-043; R1-D-196). `BankAccountCheck` gains an optional `mode` (`"pennyless"` or `"penny_drop"`, `BANK_ACCOUNT_MODES`) and `BankAccountResult` an optional `mode` (the mode used; always set by the platform's adapters and the fake). An adapter that cannot honour the mode asked refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`BANK_ACCOUNT_MODE_UNSUPPORTED`) before any vendor call, never falling back to another mode; omitted, the adapter's configured mode is used and reported. `bankAccountVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer with no vendor call, and the same key with another account, IFSC, name or mode is `IPB-PORT-004`; a keyed penny drop whose first call did not finish is never sent again (`pending_unresolved`). The status set is unchanged (`BANK_ACCOUNT_STATUSES`). `contracts` adds `KYC_ADAPTER_FUNDING` and `kycAdapterFunding(adapter)`: per adapter, who funds a penny drop (`provider`, `tenant` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until verified. `DigioKyc` and `IdfyKyc` now provide pennyless bank account checks (stub-shaped, adapters off) and refuse a penny drop `mode_unsupported`; `connectors` adds `BankAccountVerifyStore`, `PgBankAccountVerifyStore`, `MemoryBankAccountVerifyStore`, `keyedBankAccountVerify` and the migration `0012_kyc_bank_account_verify.sql` (`connectors.kyc_bank_account_verify`, forced RLS); `kycMethodRouter` moves a check past an adapter that refuses `mode_unsupported`, but not a keyed check or a penny drop past an unavailable one; the router's breaker no longer counts `mode_unsupported`. `FakeKyc` honours both modes (options `bankAccountModes`, `bankAccountMode`) and counts `bankAccountVendorCalls`; `fakes` adds `KycFixtures.bankAccount` (`BankAccountFixtures`); `testing` adds four contract cases and the Digio and IDfy stubs' bank accounts.
- aac1c2c: A product's own consent artefact beside the bureau consent receipt (Udofin PR-UDF-049; R1-D-203, owner answer #153). `BureauPullRequest.consentRef` is unchanged (the required `cpr_<ULID>` string), so no caller or adapter outside the platform needs a change. New optional `BureauPullRequest.consentArtefact: { kind, id }`, the product's own purpose-consent artefact for the same pull, and `BureauReport.consentArtefact?`, echoed only when the request carried one (an answer to a pull without it is exactly as before). `contracts` adds `ports/consent-ref`: `ConsentReceiptRef` (the `cpr_` string), `ConsentArtefact` (strict `{ kind, id }`: `kind` one to four dot-separated `[a-z][a-z0-9_]*` segments, 3 to 64 characters, `cpr` and `cns` reserved; `id` 3 to 128 characters of `[A-Za-z0-9._-]`, not a platform `cpr_`/`cns_` id; neither may hold a standalone run of 10 or more digits, an Aadhaar-like number (`findAadhaarLike`) or a standalone PAN-shaped run; each refusal a fixed label from `CONSENT_ARTEFACT_REFUSALS`), `consentArtefactProblem`, `consentInForce` (the artefact as `<kind>:<id>` when present, else `consentRef`) and `consentEcho`. The platform checks an artefact's shape only; the product asserts the consent behind it. Neither is sent to the CIC. `fakes` (`FakeCreditBureau`) and `connectors` (`CibilBureau`, whose pull record keeps `consentArtefact?` beside `consentRef`) accept and echo both; `testing` adds contract cases for calls with and without an artefact and the refusals, `contractConsentArtefact` and `malformedConsentArtefacts`.
- d58d5f0: DigiLocker start, document evidence and idempotent pulls (Udofin PR-UDF-040; R1-D-193). `KycPort.startDigilocker({ docTypes, returnUrl }, call)` returns `{ consentSession, signInUrl, expiresAt }` with the evidence; optional on the interface, provided by `FakeKyc`, `DigioKyc` and `kycMethodRouter`, refused `unsupported` by `IdfyKyc`. The return address must pass `digilockerReturnUrlAllowed` (`https:`, no user information, no 12-digit run, a host on the adapter's `digilockerReturnHosts`), else `return_url_not_allowed`. `DigilockerDocument` gains `evidence` and `signatureValid` (`null` when the vendor does not report it). `digilockerPull` is idempotent on `call.idempotencyKey` for 24 hours: a retry returns the stored documents instead of `consent_used`, the same key with another session or other types is `IPB-PORT-004`. `connectors` adds `DigilockerPullStore`, `PgDigilockerPullStore` and `MemoryDigilockerPullStore` and the migration `0010_kyc_digilocker_pull.sql` (`connectors.kyc_digilocker_pull`, forced RLS); the Digio stub gains the start and `completeDigilocker`; `kycContractCases` gains three cases and `KycFixtures.digilockerReturnUrl`.
- dbaecff: V-CIP webhooks verified without a vendor call (Udofin PR-UDF-046; R1-D-199). `KycPort.verifyWebhook(rawBody, headers, meta?) → { eventId, vcipId, receivedAt }` (`KycWebhookReceipt`), optional on the interface, checks a webhook's size, signature, window and replay only, with no vendor call and no read-back, so a product answers 401 to an unverified event, records `eventId` in its module inbox, acknowledges within 2 s and reads the session back with `vcipStatus` from its queue (IPB-10-27). `handleWebhook` keeps its signature and, where `verifyWebhook` exists, is `verifyWebhook` and then `vcipStatus`. `contracts` adds `verifyKycWebhookWith` (the order: the body's size, at most `KYC_WEBHOOK_MAX_BODY_BYTES` (64 KiB) before anything is read; the Standard Webhooks headers; the signature and `KYC_WEBHOOK_TOLERANCE_SECONDS` (300) window; the replay claim on the delivery's id and timestamp; then the session id), `KYC_WEBHOOK_REFUSALS` (`body_too_large`, `signature_invalid`, `timestamp_stale`, `event_replayed`; `IPB-API-018`, definite), `kycWebhookRefused`, `KYC_WEBHOOK_MALFORMED` (`IPB-PORT-001` for a verified event naming no session) and `KycWebhookReplayStore`. `crypto` adds `verifyStandardWebhook` (C-13: HMAC-SHA-256 over `<id>.<timestamp>.<body>` as IPB-10-21 defines it, constant time, ±5 minutes, `whsec_` secrets, rotation, `v1` only) and `signStandardWebhookForTest`; no new algorithm. `FakeKyc` verifies Standard Webhooks (`FAKE_KYC_WEBHOOK`, `signFakeKycWebhook`, option `webhook: { secrets, replay }`, `vcipStatusVendorCalls`), and its `handleWebhook` now refuses an unsigned event. `KycFixtures.webhook` (optional) drives two new contract cases. `connectors` adds `standardWebhookKycVerifier` for an adapter whose provider signs with Standard Webhooks; `DigioKyc` and `IdfyKyc` refuse `verifyWebhook` `unsupported`; `kycMethodRouter` routes it under `vcip`. **Products: `FakeKyc.handleWebhook` and `verifyWebhook` now refuse an unsigned delivery, so a test that posts an event to the fake must sign it with `signFakeKycWebhook(body)` (from `@infrabyx/fakes` or `@infrabyx/testing`) and pass the headers it returns.** C-13 covers Standard Webhooks v1 by the owner's approval (R1-D-210); RFC 9421 is not approved.
- 80a843a: Liveness by mode, applied thresholds, keyed retries and the template retention statement (Udofin PR-UDF-044; R1-D-197). `LivenessCheck` gains an optional `mode` (`"passive"`, `"active_gesture"` or `"active_voice"`, `LIVENESS_MODES`) and `ScoreResult` an optional `threshold` (the threshold the adapter applied, for liveness and face match) and `mode` (the liveness mode used); the platform's adapters and the fake always set them. An adapter that cannot honour the mode refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`KYC_MODE_UNSUPPORTED`, which `BANK_ACCOUNT_MODE_UNSUPPORTED` now equals) before any vendor call, never falling back; omitted, the configured mode is used and reported. `livenessCheck` and `faceMatch` are idempotent on `call.idempotencyKey` for 24 hours, a key scoped to its method: a retry gets the first answer with no vendor call, and the same key with other frames, another mode or other images is `IPB-PORT-004`. `score` is a finite number from 0 to 1 (`kycScoreValid`): an adapter normalises a vendor score on its known scale and refuses any other `IPB-PORT-003` with `meta.reason: "score_out_of_range"` (`KYC_SCORE_OUT_OF_RANGE`), never clamping. `contracts` adds `KYC_ADAPTER_RETENTION` and `kycAdapterRetention(adapter)`: per adapter, whether the vendor keeps a face template or embedding beyond the call (`none`, `kept` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until a written vendor statement. `IdfyKyc` honours `passive` liveness only (its photo liveness), reports its thresholds (now checked to be from 0 to 1), reads scores on the scale `IDFY_SCORE_SCALE` (1, or the option `scoreScale: 100`) and refuses one off it instead of guessing the scale and clamping; `DigioKyc` has no liveness or face-match path and still refuses both `unsupported`. `connectors` adds `KycScoreCheckStore`, `PgKycScoreCheckStore`, `MemoryKycScoreCheckStore`, `keyedScoreCheck`, `livenessMode`, `scoreOnScale` and the migration `0013_kyc_score_check.sql` (`connectors.kyc_score_check`, forced RLS; no image, template, embedding or storage reference in clear); `kycMethodRouter` moves any call past `mode_unsupported` and keeps a keyed liveness check or face match with an unavailable adapter. `FakeKyc` honours every liveness mode (options `livenessModes`, `livenessMode`, `livenessThreshold`, `faceMatchThreshold`), counts `livenessVendorCalls` and `faceMatchVendorCalls`, and `offScaleNext()` makes its next score off the scale; `fakes` adds `KycFixtures.scores` (`ScoreFixtures`); `testing` adds seven contract cases and the IDfy stub's `livenessChecks`, `faceMatches` and `scoreOnce`.
- ff2a74b: The STATEMENT_ANALYSIS port, its adapters and its fake (Udofin PR-UDF-048; R1-D-202; ADR-0012). `contracts` adds `StatementAnalysisPort`: `analyse({ subjectRef, inputs: [{ fiType, storageKey, sha256 }], reportPrefix }, call?) → StatementAnalysis` (`analysisId` `sta_<ULID>`, `state` `COMPLETED`, `PENDING` or `FAILED`, `report?: { storageKey, sha256 }`, `failureReason?`, `adapter`, `method`, `vendorRef`, `checkedAt`), `status(analysisId, call?)` and `handleWebhook(rawBody, headers, meta?)`, with `StatementAnalysisRequest` (strict; STORAGE references and SHA-256s only, up to 24 inputs in the report prefix's tenant, no Aadhaar-like subject reference; every field REGULATED), `StatementAnalysisResult`, `statementAnalysisResultOnly`, `STATEMENT_ANALYSIS_FAILURES`, `STATEMENT_ANALYSIS_REFUSALS`, `assertStatementAnalysisClass`, `statementInputFormat`, the catalogue entry (tier 2, `int.statement_analysis.`, in `R1_PORTS`), the `sta` id prefix and `PORT_DEFAULT_DATA_CLASS.STATEMENT_ANALYSIS = "REGULATED"`. `config` registers `int.statement_analysis.platform.enabled`, `int.statement_analysis.http.enabled` (both false) and `int.statement_analysis.http.host` (empty). `connectors` adds `@infrabyx/connectors/statement-analysis`: `PlatformStatementAnalyser` (`platform-statement`, the reference: in-platform, no vendor or egress, a checksum-summary report and nothing from a statement's content) and `HttpStatementAnalyser` (`http-statement`, a vendor-neutral HTTP alternative, every vendor shape stub-shaped), both off and refusing `handleWebhook` `unsupported`; `StatementAnalysisStore`, `PgStatementAnalysisStore`, `MemoryStatementAnalysisStore` and the migration `0014_statement_analysis.sql` (`connectors.statement_analysis`, forced RLS, hashes and references only, 24 hours); keyed retries answer the same analysis with one analyser call and the key with another request is `IPB-PORT-004`; an input outside the REGULATED class, or a call class other than REGULATED, is `IPB-PORT-003` before any analyser call, and the router's method table refuses an instance that cannot carry REGULATED. `fakes` adds `FakeStatementAnalysis` (its webhook signed with the approved C-22 profile under a development key), `signFakeStatementAnalysisNotification`, `fakeStatementAnalysisWebhookKeys` and `StatementAnalysisFixtures`; `testing` adds `statementAnalysisContractCases`, `statementAnalysisFakeFixtures`, `contractStatement`, `startStatementAnalysisStub` and the ESLint plugin's port default. Run `infrabyx-migrate` for `connectors/0014` if you wire the adapters' PostgreSQL store.
- d35f7e9: The RE-hosted V-CIP launcher and its signed hand-off (Udofin PR-UDF-045; R1-D-198). `KycPort.launchVcip({ context, jws }, call) → { vcipId, launchUrl, expiresAt }` (`VcipLaunch`, with the evidence), optional on the interface, lets an LSP hand a customer to an RE's V-CIP without hosting any V-CIP component. `contracts` adds `VcipHandoffContext` (tenant, RE, LSP, customer reference, journey id, issued-at, expires-at, nonce: ids and times only, strict, at most `VCIP_HANDOFF_MAX_LIFETIME_SECONDS` (900) from issue to expiry, no field with a 12-digit run or an Aadhaar-like number), `LaunchVcip`, `VCIP_HANDOFF_REFUSALS` (`handoff_invalid`, `handoff_replayed`, `handoff_expired`), `vcipHandoffFailure`, `vcipHandoffTimeRefusal`, `vcipLaunchUrlAllowed` (`https:`, the adapter's exact hosts, no user information, no number) and `VCIP_LAUNCH_URL_REFUSED`. The LSP signs the context with the existing `signRegulatedMessage`; the adapter verifies it with `verifyRegulatedMessage` and its replay store before any vendor call (nothing new in cryptography), and refuses `IPB-PORT-001` with a fixed label, definite. `vcipStatus(vcipId, call?)` takes an optional `PortCall` and reads under its tenant. `VcipManifest` gains `reasonCode` (`VCIP_REASON_CODES`) and `liveness.mode` (`LIVENESS_MODES`); the free-text `reason` stays, deprecated, never to be shown. `VcipSession` gains an optional `vcipId` to start a launched session. `FakeKyc` implements the launcher (`FAKE_VCIP_HANDOFF`, `signFakeVcipHandoff`, `fakeVcipHandoffKeys`, `fakeVcipHandoffContext`, `vcipLaunchVendorCalls`); `KycFixtures.vcipLaunch` (optional) drives three new contract cases. `VcipConductor` takes hand-offs (`handoff: { reId, issuers, replay, launchBaseUrl, launchHosts? }`), schedules the session the RE's official starts with `startVcip({ …, vcipId })`, expires it with its hand-off (`launch_expired`), takes a `reasonCode` on `complete` and `drop`, a liveness `mode` on `assess`, and a `PortCall` or tenant on `vcipStatus`. `DigioKyc` and `IdfyKyc` refuse `launchVcip` `unsupported`; `kycMethodRouter` routes it under `vcip` and never moves a launch past an unavailable adapter.

### Patch Changes

- 1cdbf0f: Aadhaar offline verification names its form (Udofin PR-UDF-039; R1-D-190). `AadhaarOfflineCheck.kind` (`AADHAAR_OFFLINE_KINDS`: `xml_zip`, the default, or `secure_qr`): the ZIP needs its share code, a Secure QR is refused with one; `AadhaarOfflineResult.kind` echoes it. The contract states the stored-object SHA-256 check before any parse or vendor call (`hash_mismatch`) and that no field carries more than the last four digits. Digio refuses `secure_qr` as `unsupported` until its path is checked against UIDAI's Secure QR specification; the fake verifies both forms. `kycContractCases` gains the case.
- b0e0b72: One no-Aadhaar rule, its scanner and a test-database sweep (Udofin PR-UDF-042; R1-D-195). `contracts` adds the subpath `@infrabyx/contracts/aadhaar`: `findAadhaarLike(text, { letters? })` returns `{ kind: "AADHAAR" | "VID", start, end, masked }` for each 12-digit Aadhaar number (first digit 2 to 9, Verhoeff) and 16-digit VID (Verhoeff), plain or grouped in fours, bounded by a non-digit (a letter or `+` is a boundary; `letters: "join"` makes a letter part of the run), masked to the last four digits; also `holdsAadhaarLike` and `AADHAAR_LIKE_KINDS`. `verhoeffValid` moves there and is re-exported unchanged from the root and `./search-refusal`. `testing` adds `startPostgres({ beforeDrop(admin) })` (run by `end()` before the drop; a throwing hook still drops the database, then `end()` rejects with its error), the `infrabyx-aadhaar-scan` bin (exit 1 on a find, 0 on none, 2 on a usage error; masked output only), and `scanTextForAadhaar`, `scanPathsForAadhaar` and `scanDatabaseForAadhaar` (also as `@infrabyx/testing/aadhaar-scan`). `ai`'s scrubber uses the shared rule for its AADHAAR detector: a 16-digit VID is now tokenised as `AADHAAR`, and twelve digits right after a `+` are no longer missed; `verhoeffValid` keeps its behaviour. `connectors`' e-KYC check (`holdsAadhaarNumber`) uses the shared rule with `letters: "join"` and now also refuses a grouped number.
- 7d70042: Keycloak IDENTITY (CVE-2026-114938, CRITICAL; owner answer #143, R1-D-192): no code change in the adapters. Run the platform's Keycloak customer image as built from this release: its entrypoint turns the HotSpot Base64 intrinsic off (`-XX:-UseBASE64Intrinsics`) on every start and every node, and its build fails without it. On the stock Keycloak image, or with your own entrypoint, make `JAVA_OPTS_APPEND` end with `-XX:-UseBASE64Intrinsics` on every node and check your own scans (product guide §7cp).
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

## 1.21.0

### Minor Changes

- 955cc67: TallyPrime agent key notices (owner answer #139 (1); R1-D-186). `TallyAgentService.sendKeyNotices(ctx)` tells the tenant's administrators on day 80 and again on day 85 of an agent's key, once each, through the new platform notification class `accounting.agent_key_expiring` (mandatory, in-app and email); `TallyAgentView.keyNoticeDay`; `TALLY_AGENT_KEY_NOTICE_DAYS` and `TALLY_AGENT_KEY_NOTICE_CLASS`. From day 90 the gateway's 403 says how to re-enrol (`keyExpiredDetail`). Migration `connectors/0009` (expand-only): `tally_agent.key_notice_day`. Help entry `hlp.notify.accounting.agent_key_expiring`.

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/tenancy@1.20.7

## 1.20.0

### Minor Changes

- 3a33260: PR-FBX-49 (R1-D-182): the realm half of the product MFA floor. `KeycloakRealmSpec.mfaFloor` marks every floor role (product roles included) for MFA, and `applyRealm` now adds missing roles and markers to a realm that already exists (never removes one); a floor role the realm lacks fails `ipbRealm`. `KeycloakIdentityOptions.mfaFloor` gives the enrolment action to users who get a floor role on creation or through a sync, never an SMS action for an SMS-excluded role (`KEYCLOAK_NON_SMS_ENROLMENT_ACTIONS`), and `requireMfaEnrolment()` flags existing holders without a factor. Zitadel: the login policy's second factors (TOTP and U2F) are part of `ZITADEL_IPB_SETTINGS` and read back by `readSettings`, and `zitadelClaims` keeps Zitadel's RFC 8176 `amr` values (adding `webauthn` for `user`) instead of collapsing them to `mfa`, so an SMS-excluded role is no longer refused on Zitadel after TOTP or a security key.
- a6929eb: Owner answer #136 (4) (R1-D-184): how a TallyPrime agent keeps its key, and a 90-day key life. `AgentEnrolRequest.keyProtection` (`dpapi` or `file`; omitted by older agents, read as `file`), `TALLY_AGENT_KEY_MAX_DAYS` (90), `TALLY_AGENT_KEY_WARN_DAYS` (80), `TALLY_KEY_PROTECTIONS`; `TallyAgentView` gains `keyProtection`, `keyExpiresAt`, `rotationDue` and `warnings` (`key_unencrypted`, `key_expired`). `connectors`: migration `connectors/0008` (`tally_agent.key_protection`, set once with the key); the enrolment records the protection and, for `file`, a warning in its ledger entry; from day 90 the gateway refuses the agent's requests until it is enrolled again. The agent (1.1.0, built from source) keeps its key under Windows DPAPI for its service account through Windows PowerShell 5.1, with the key on standard input only; the mode-0600 file is the fallback elsewhere. Runbook `docs/runbooks/tally-agent.md`.

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1
  - @infrabyx/tenancy@1.20.6

## 1.19.0

### Minor Changes

- 3e69471: The TallyPrime adapter of the ACCOUNTING sink (PR-FBX-46, R1-D-178), at `@infrabyx/connectors/accounting`: `TallyAccountingSink` (`tallyprime`), `TallyAgentService` (enrolment under R3 maker-checker, one-time codes, revocation) and `TallyAgentGateway` (the framework-free agent API). Migration `connectors/0007` (`tally_agent`, `tally_journal`, `tally_read`, role `svc_tally_poll`). Off until a tenant sets `int.accounting.tally.enabled`; unproven until a TallyPrime sandbox company exists.

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/tenancy@1.20.5

## 1.18.0

### Minor Changes

- 34f5e49: Inbound mail replies (PR-LDC-50, R1-D-177): `SesEmail.verifyInbound` takes SES email receiving's signed `Received` notifications from a separate SNS topic (`inbound.topicArn`), with the message inline (SNS action) or read from the configured inbound S3 bucket in India (S3 action, capped at 10 MiB), and the SPF, aligned-DKIM and DMARC verdicts from the signed receipt only. `ses` and `brevo` send a message's own `replyTo` in place of the brand's. Brevo offers no inbound route (no payload signature or receiving-side verdict); the exit runbook records it.

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18

## 1.17.0

### Minor Changes

- 6bb68c1: The `governed` EGRESS adapter (`@infrabyx/connectors/egress`; IPB-04 §04.4.4, IPB-02-43): https on 443 only, the allow-list, every resolved address public (IANA special-purpose ranges refused), the connection pinned to the checked address, each redirect re-checked (at most 5), one deadline, capped body and decoding, a fixed User-Agent and no cookies; off behind `int.egress.governed.enabled`. `PlatformWebSnapshot` (`@infrabyx/connectors/web-snapshot`; PR-LDC-40, R1-D-176): fetch, store with SHA-256, AV scan and record one public page, with its ledger entry in the same transaction; served only as a download. Migration `connectors/0006` (`connectors.web_snapshot`): run `infrabyx-migrate`.

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17

## 1.16.4

### Patch Changes

- 32097cb: Rule engines accept dated parameters (PR-LDC-57, R1-D-175): a parameter with a `schedule` has no default, so compiling without a bound value is refused (`RuleCompileError` `parameter`) instead of compiling on a guess. Setting-backed parameters are unchanged.
- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16
  - @infrabyx/tenancy@1.20.2

## 1.16.3

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15
  - @infrabyx/tenancy@1.20.1

## 1.16.2

### Patch Changes

- bb9f524: The Zitadel customer adapter no longer fails a new account's first code under load (R1-D-171, R1-D-172). Zitadel's session API checks the user against its user projection without bringing it up to date (`GetUserByID(ctx, false, ...)`, zitadel v4.19.5), so `POST /v2/sessions` could answer 404 for an account created a moment earlier. The adapter now reads a new account by id before its first session, which updates the projection. On a 404 it reads the account once more and retries once. A second refusal is still `IPB-PORT-002`. No API, setting or migration change.

## 1.16.1

### Patch Changes

- 07cdac1: Security (R1-D-166, R1-D-167): `ZitadelCustomerIdentity` no longer resolves a login to an account whose login was just retired or moved while Zitadel's user search still lists it. A search hit is used only after `GET /v2/users/{id}` shows that account active under the login's username, an account not yet in the search is found by its own id, and a lookup Zitadel cannot confirm fails instead of guessing. New optional `fetchImpl` option (tests only), as on `ZitadelIdentity`. No change for Keycloak or for callers.

## 1.16.0

### Minor Changes

- 1089dc7: `@infrabyx/connectors/av`: the `clamav` AV adapter (clamd `INSTREAM` over TCP, in-cluster addresses only, fail-closed verdicts, stale signatures refused), off behind `int.av.clamav.enabled`; AV in the exit runbook (PR-LDC-41). Its health answer reports signature-database freshness (`signatures_at`, `signature_age_hours`, `max_signature_age_hours`, `signatures_fresh`) and is `degraded` when stale.
- 1089dc7: `assertMfaForRoles(claims, floor?, { stepUp? })` takes a product floor, refuses SMS-only sessions for excluded roles and can answer in RFC 9470 step-up form (`stepUpChallenge`); `assertStepUpReachable` is the boot check for step-up routes (PR-LDC-55). Unchanged without a floor.
- 1089dc7: `@infrabyx/connectors/pdf`: the `pdf-text` adapter (`PdfTextExtractor`, PR-LDC-39), a bounded PDF text parser with no dependency (cross-reference tables and streams, object streams, FlateDecode, ToUnicode), run in a worker thread with heap, stack and time limits; refuses unscanned, infected, changed and encrypted files and anything over a limit.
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

## 1.15.0

### Minor Changes

- 15be78b: `@infrabyx/connectors/av`: the `clamav` AV adapter (clamd `INSTREAM` over TCP, in-cluster addresses only, fail-closed verdicts, stale signatures refused), off behind `int.av.clamav.enabled`; AV in the exit runbook (PR-LDC-41). Its health answer reports signature-database freshness (`signatures_at`, `signature_age_hours`, `max_signature_age_hours`, `signatures_fresh`) and is `degraded` when stale.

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

## 1.14.5

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12
  - @infrabyx/tenancy@1.18.2

## 1.14.4

### Patch Changes

- 26c3035: Keycloak 26.8.2: `applyRealm` (workforce and customer realms) makes the built-in `kc-admin-api` client scope a default scope of the admin service account's client, so its token passes the Admin REST API's new audience check; a realm on an earlier version is unchanged (`grantAdminApiScope`).

## 1.14.3

### Patch Changes

- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/config@1.13.3
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.14.2

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10

## 1.14.1

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9

## 1.14.0

### Minor Changes

- d3888de: The Gotenberg DOCGEN adapter (OWNER-QUESTIONS #120, R1-D-100; R1-plan M71): `GotenbergDocgen` (`@infrabyx/connectors/docgen`) renders `renderHtml` requests to PDF or PDF/A (PDF/A-2b with PDF/UA) through an in-cluster Gotenberg's Chromium route, so Hindi, Punjabi and other Indic text is shaped with the Noto fonts in its image (`fonts-noto-core`); the PDF goes to the tenant's STORAGE under the request's output prefix with its SHA-256 and page count. It sends one `index.html` and nothing else, fails on console exceptions, talks HTTPS to its configured host only, and is off behind the new setting `int.docgen.gotenberg.enabled` (PLATFORM, default false, R4). The template methods are declared unsupported. `@infrabyx/testing` adds `docgenHtmlContractCases` and the pinned `gotenberg` test image (8.39.0); `port-contract` gains a DOCGEN leg; `PORT_EXIT` has the DOCGEN entry. With `renderPdf` from `@infrabyx/export`, vernacular KFS and notices render for every product.

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0
  - @infrabyx/tenancy@1.16.1

## 1.13.0

### Minor Changes

- 67be297: The detached JWS in `X-Infrabyx-JWS` (Ecosystem Spec v1.4 §3.6, PR-043, OWNER-QUESTIONS #116; R1-plan M61). `@infrabyx/contracts/events`: `REGULATED_JWS_HEADER` and `regulatedJwsFromHeaders(headers)` (a Fetch `Headers` or a Node header record): exactly one header, any case, one compact detached JWS of at most 1,024 octets; a missing, repeated, comma-joined, over-long or malformed value is refused with its reason. The Operations Hub provisioning adapter adds `deliveryHeaders(event)` (a fresh JWS per delivery, so a retry has a new `jti`) and `receiveHttp(body, headers)`, which refuses a bad header as `signature-invalid` (`IPB-API-018`) before verifying or storing anything and keeps the header value byte for byte as the proof. `receive(event, jws)` and `signForDelivery` are unchanged. A product that already sends and reads `X-Infrabyx-JWS` removes nothing (minor rather than patch, because two methods are added).

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/tenancy@1.16.0
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8

## 1.12.2

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.12.1

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1

## 1.12.0

### Minor Changes

- 1dda4b2: EMAIL (R1-plan M58; R1-D-90): `ses` and `brevo` send `EmailMessage.content` (a tenant's rendered subject, plain text and optional HTML) in place of the vendor template, as SES simple content and as Brevo's `subject`, `textContent` and `htmlContent` (a text-only message gets its text escaped as the HTML body), and declare the capability `content: "native"`.

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.11.0

### Minor Changes

- b8c1f2c: RULES engines (R1-plan M55; R1-D-88): rule parameters are constants bound at compile time (`compile(body, parameters?)`, defaults otherwise); a row compares an input with a parameter as with a literal on `zen`, `json-rules` and `memory`, and a parameter is never an input. ZEN warms each compiled decision once, so its first evaluation does not pay its lazy set-up inside the time budget (PR-LDC-25).

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5

## 1.10.0

### Minor Changes

- c8b8f88: `cibil` maps each account's EMI to `Tradeline.emiPaise` (`cibilEmiPaise`; absent, empty, zero or malformed is `null`). `nesl-dde` maps each signed executant's evidence to `DdeRecord.signers` (`neslSigners`, failing closed on a partial trail) and registers a not-stampable document with NeSL's reason code in place of a stamp reference (`neslNonStampable`, `mapNeslNotStampable`); a key replayed with another stamping is refused. All vendor shapes stub-shaped `[VERIFY]`; both adapters stay off and `unproven` (PR-FBX-35; R1-D-84).
- c8b8f88: Tenant SSO brokers on `KeycloakIdentity` and `ZitadelIdentity` (PR-LDC-09; R1-D-78), linking only on both: a brokered login reaches only an account the product provisioned in the broker's tenant, and never creates one. Keycloak: realm identity providers built from Keycloak's own `import-config` of the discovery or metadata URL, PKCE S256, signatures validated, `trustEmail` off, owner tenant, verified domains and source URL in `KEYCLOAK_BROKER_KEYS`, and the first-login flow `ipb-broker-link-only` (`KEYCLOAK_BROKER_LINK_FLOW`: detect the existing account, then re-authentication; no account creation, no profile review), which `applyRealm` creates and restores with the new `identityBrokers` realm option, with an `idp` access-token claim and the admin grant `manage-identity-providers`; a session whose broker belongs to another tenant than its account is refused (`IPB-IDN-001` `idp_tenant`). Zitadel: organisation generic OIDC or SAML IdPs with linking only (no account creation), on the login policy while enabled, routed by organisation metadata `ipb.idp.<alias>`; a user's token is refused while the account is linked to another tenant's broker (`idp_tenant`). Both: the client secret resolved through the new `resolveSecret` option (a SECRETS resolver) and never returned; an alias owned by another tenant or configured by hand is refused (`IPB-PORT-004` `alias_taken`), as is a domain already routed (`domain_taken`); discovery maps a verified email domain to its enabled broker (capability `discoverIdentityProvider: emulated`). `applyRealm` takes a `fetchImpl` test option.
- c8b8f88: Keycloak breached-password check without a third-party call (PR-LDC-04; R1-D-83): `KeycloakRealmSpec.passwordBlacklist` adds Keycloak's `passwordBlacklist(<file>)` policy to the IPB floor (`length(12) and notUsername and notEmail and passwordHistory(5)`), and `KEYCLOAK_PASSWORD_BLACKLIST` (`ipb-common-passwords.txt`) names the list the Keycloak customer image (`infra/keycloak/customer-otp`) now carries: the 10,000 most common passwords of 12 or more characters from SecLists (MIT). `keycloakPasswordPolicy(file?)` returns the policy string and refuses a name that is not a plain file name. Off unless the realm names a list, because Keycloak refuses a realm whose list it does not hold; set `passwordBlacklist: KEYCLOAK_PASSWORD_BLACKLIST` on realms served by the customer image.
- c8b8f88: `refreshSession` on `KeycloakIdentity` and `ZitadelIdentity` (PR-LDC-03; R1-D-77). Keycloak refreshes under the realm's rotation (`revokeRefreshToken`, `refreshTokenMaxReuse` 0): a token Keycloak reports as reused (`Stale token`, `Maximum allowed refresh token reuse exceeded`) has its session revoked in the revocation store, then ended at Keycloak. Zitadel rotates every token but reports a spent one only as invalid, so the adapter detects reuse from a `RefreshTokenLedger` of SHA-256 hashes (`MemoryRefreshTokenLedger` by default; option `refreshLedger`; capability `refreshSession.reuseDetection: emulated`), then revokes the session (or the user, when the tokens carry no `sid`) and refuses the family's later tokens. Refresh tokens are never logged or put in an error. `oauthError`, `unverifiedJwtPayload` and `refreshRefused` helpers; a `fetchImpl` test option on both adapters.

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

## 1.9.0

### Minor Changes

- 9c368c7: CEL string functions in every RULES engine: `s.startsWith(x)`, `s.endsWith(x)`, `s.contains(x)` (a string literal or another string input) and `s.matches("re")`, an unanchored search whose pattern is a literal in a linear-time subset checked when the draft is compiled (`cel_pattern`; at most 256 characters; no back-references, look-around, possessive or nested quantifiers); `zen` and `json-rules` search with `re2js` 2.8.8. String inputs must be well-formed UTF-16 and at most 4 096 characters; `evaluateCel` refuses a `matches` outside the subset (PR-LDC-13; R1-D-71).
- 9c368c7: The Operations Hub provisioning adapter's request half and failure path (Ecosystem Spec v1.3; PR-LDC-11, M38; R1-D-70): `request()` writes `ProvisioningRequested` to the product's outbox, idempotent on the request id; `signForDelivery()` signs it at delivery; `receive()` and `drain()` take `ProvisioningFailed` once per request (one outcome per request), refuse personal data in `detail`, and hand it to `onFailed` with the 30-day purge deadline.

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.8.1

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2
  - @infrabyx/tenancy@1.10.1

## 1.8.0

### Minor Changes

- b3edda2: `DigioMandates` takes the approvals engine's verifier (`approvals`) and the tenant (`tenantId`), both required, and has the engine consume each call's approval before Digio is called to register or cancel a mandate (R1-D-66). A retry that reads the first mandate back consumes nothing.
- b3edda2: `OperationsHubProvisioning` (`@infrabyx/connectors/provisioning`; PR-LDC-11, R1-D-68): verifies the signed `TenantProvisioned`, stores it in the product's Ecosystem inbox and creates the tenant once per provisioning request through `TenantBootstrap.provision`, with the product's hook in the creation transaction.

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

## 1.7.0

### Minor Changes

- fdd1f1a: The first BUREAU and AA_FIU adapters (owner answer #97; R1-D-61), built against stubs and off until the owner's sandboxes exist:

  - **`cibil`** (TransUnion CIBIL) from `@infrabyx/connectors/bureau`: CIBIL pulls only, the raw report in the tenant's REGULATED STORAGE by its SHA-256, a normalised summary in integer paise with no PAN, and `pending` pulls completed by read-back. Off behind `int.bureau.cibil.enabled`.
  - **`setu-aa`** (Setu FIU) from `@infrabyx/connectors/aa-fiu`: ReBIT consent requests, fetches only under an ACTIVE consent within its range and FI types, payloads in REGULATED STORAGE with their schema version and hash, masked accounts only, and `approvalUrl` for the customer's approval page. Off behind `int.aa_fiu.setu.enabled`.

  Both read every event back from the vendor. The exit map lists both ports, with the second vendor pending.

- ed143e3: The Digio mandate adapter and NeSL DDE, against stubs and off (owner answer #100; R1-D-62):

  - **`digio-mandate`** (`@infrabyx/connectors/payments`: `DigioMandates`, `MemoryMandateKeyStore`): PAYMENTS' `MandateLifecycle` for eNACH and UPI AutoPay. Every registration and cancellation runs `assertMoneyCall`; amounts are integer paise checked back exactly; each idempotency key is claimed before Digio is called; callbacks are read back. Off behind `int.payments.digio_mandate.enabled`.
  - **`nesl-dde`** (`@infrabyx/connectors/estamp`: `NeslDde`, `MemoryDdeRecordStore`): ESTAMP's Digital Document Execution methods only; stamp duty is not bought here. Off behind `int.estamp.nesl_dde.enabled`.

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0
  - @infrabyx/tenancy@1.9.2

## 1.6.0

### Minor Changes

- 2a95100: The DEVICE_ATTESTATION reference adapter `native` (Udofin PR-UDF-028; owner answer #99; R1-D-59). Exported from `@infrabyx/connectors/device-attestation`:

  - **Play Integrity:** `decodeIntegrityToken` with a C-24 token, the binding, package, signing certificate, licence, device level and age checked, and each token used once.
  - **App Attest:** verified locally with C-27; a key registers once.

  Both halves are off behind `int.device_attestation.play_integrity.enabled` and `int.device_attestation.app_attest.enabled` (`config`). `testing`: `startPlayIntegrityStub`, `nativeDeviceEvidence`, and `DeviceEvidence`, the minter the contract cases now take, so they run on `native` and on the fake. Exit map and port matrix: `DEVICE_ATTESTATION`.

### Patch Changes

- 3073ca6: `@temporalio/*` 1.25.0 (security update, R1-D-60): `core-bridge` now ships Rust `zip` 9.0.5, which fixes CVE-2026-115905, -115907, -115908 and -115909. Products drop any override of their own that raised Temporal, and the matching waivers.
- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0
  - @infrabyx/tenancy@1.9.1

## 1.5.0

### Minor Changes

- 1b99d7a: The CAPTCHA and DEVICE_ATTESTATION ports (Udofin PR-UDF-029 and PR-UDF-028; ADR-0004; R1-D-50). `contracts`: `CaptchaPort` (`verify` returns a verdict: `invalid`, `expired`, `duplicate`, `action_mismatch`, `hostname_mismatch`) and `DeviceAttestationPort` (Play Integrity, App Attest registration and assertions, bound to a nonce or the DPoP key), both catalogued in `R1_PORTS`. `connectors` (`@infrabyx/connectors/captcha`): `TurnstileCaptcha` (reference) and `HCaptchaCaptcha` (alternative), which send only the token and the secret, and `CaptchaGate`, which asks for a token only while `int.captcha.under_attack` is on and then fails closed with 429 IPB-SEC-019. `config`: `int.captcha.under_attack`, `int.captcha.turnstile.enabled`, `int.captcha.hcaptcha.enabled` (both adapters off by default). `testing`: `FakeCaptcha`, `startCaptchaStub`, `captchaContractCases`, `FakeDeviceAttestation`, `deviceAttestationContractCases`. The device-attestation vendor adapters wait for the owner (OWNER-QUESTIONS #99).
- c83e9e0: Changing and retiring a customer's login (Udofin PR-UDF-034; R1-D-51). `CustomerIdentityPort` gains optional `startLoginChange`, `confirmLoginChange` and `retireLogin`. `KeycloakCustomerIdentity` and `ZitadelCustomerIdentity` implement them: a change needs one code to each login, from the same device key, and keeps the account's id, devices and subject; retiring forgets the devices, disables the account and frees the login for a new account. Zitadel accounts are now found by username, so a changed or recycled login maps to the right account. `CustomerAuthStore.recordAccountEvent` (optional) ledgers both events by the account's hash; `PgCustomerAuthStore` implements it.
- 1e721cd: The IDfy KYC adapter on a stub (owner answer #91; R1-plan M25; R1-D-45). `idfy-kyc` provides PAN verification, face match and photo liveness, the methods the Digio reference lacks, over the egress client with no SDK; images are read from STORAGE and checked against their SHA-256 before they leave, and nothing the vendor returns is stored. Its request and result shapes are stub-shaped until the owner's IDfy sandbox exists (`mapIdfyPan`, `mapIdfyScore`), so it stays off behind `int.kyc.idfy.enabled` and `unproven`. `kycMethodRouter` routes each KYC method to the first adapter in its order that provides it (Digio first, IDfy second; Finbyx PR-FBX-24) and moves on only when an adapter is off, unavailable or lacks the method, never on an answer about the customer. `PORT_EXIT` names `idfy-kyc` as KYC's exit target.
- 854e309: The `livekit` VIDEO_MEET reference adapter (`@infrabyx/connectors/video-meet`; owner answer #88, R1-D-53): a self-hosted LiveKit server called over its HTTP server API with C-26 tokens, the room's policy (India only, no anonymised origin, the official from the official network) enforced before a token is issued, webhooks verified and read back, and recordings moved from the egress disk to the room's STORAGE target with one locked single-part write each before the disk copy is removed. Off behind `int.video_meet.livekit.enabled` (`config`); the egress path is `unproven` until a deployment runs the egress worker. `testing`: the `livekit` test image and `videoMeetContractCases({ signWebhook })`. Compose: the `video` profile.
- 3d8dfd6: `RedisReplayStore.fromUrl(url, { prefix, password, timeoutMs })` opens the platform's own Redis or Valkey connection for the DPoP replay store, so a product needs no Redis client of its own (Udofin PR-UDF-032; IPB-01-14; R1-D-47). `redis://` or `rediss://` (TLS) only; commands are not queued while disconnected and time out (2 s), so a claim during an outage throws and sign-in fails closed. `close()` ends the connection.
- 0a33a67: V-CIP through our own VIDEO_MEET room (R1-plan M24; owner answer #90 (b); R1-D-55). `VcipConductor` in `@infrabyx/connectors/kyc` starts the recording in the tenant's room, sends only frames and the document photo to a KYC scorer for liveness and face match, takes the decision only from the session's official, refuses an approval without passed checks, a geo-tag in India and a recording the provider does not keep, and keeps every artefact in the tenant's STORAGE by hash. `MemoryVcipStore` for tests. Off behind the product's `kyc.vcip.enabled`.

### Patch Changes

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

## 1.4.0

### Minor Changes

- 4a87754: Per-object retention that is only ever extended (Finbyx PR-FBX-27; IPB-01-29; R1-D-42). `StoragePort.extendRetention(key, retainUntil)` (S3 `PutObjectRetention` in COMPLIANCE mode; an earlier or equal date, or an object without retention, is refused with `IPB-STOR-003`) and `retentionOf(key)`, on the `s3` and `minio` adapters and `MemoryStorage`, with a shared contract case. `assertImmutable` now also checks the stored SHA-256 checksum against the hash recorded at write, from a HEAD with checksum mode, so no decrypt permission is needed. `putWithRetention` stays one single-part write with the lock mode, the date and a SHA-256 checksum.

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

## 1.3.6

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/config@1.5.1
  - @infrabyx/tenancy@1.7.2

## 1.3.5

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.3.4

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/tenancy@1.7.0
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6

## 1.3.3

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/crypto@1.2.5

## 1.3.2

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.3.1

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.3.0

### Minor Changes

- 94b706e: `@infrabyx/connectors/kyc`: `DigioKyc` (`digio-kyc`), the KYC reference adapter for DigiLocker and Aadhaar Offline e-KYC (owner answer #87, R1-D-24). It is off behind `int.kyc.digio.enabled` and `unproven` (#147) until the owner's Digio account exists. Every other KYC method, V-CIP included (#90), is `unsupported`.

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0
  - @infrabyx/tenancy@1.3.5

## 1.2.0

### Minor Changes

- f5622c9: Retention of customer sign-in state (owner answer #86, R1-D-23). `CustomerSignInRetention` is a scheduled per-tenant job (`sweep(tenantSweep)`). It deletes a challenge 24 hours after it expired, a guard row once its lockout window has ended, and a device 12 months after its last use, each period a setting and each deletion ledgered. Unbinding a device (`revokeDevice`) or closing the account (`forgetDevices`) now deletes devices at once. Migration `connectors/0005` grants `app_rw` delete on the three tables, with restrictive policies that keep floors below the settings.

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

- 849b8f9: Customer sign-in on the IDENTITY port (owner answer #84 (b), R1-D-19): `KeycloakCustomerIdentity` with `applyCustomerRealm` (needs the `ipb-customer-otp` extension image, `infra/keycloak/customer-otp`; DPoP-bound tokens) and `ZitadelCustomerIdentity` with `applyCustomerOrg` (session API with `returnCode`; platform binding); the `auth.otp` guard, challenges and devices in `PgCustomerAuthStore` (migration `connectors/0004`, forced RLS, ledgered); `RedisReplayStore` for DPoP `jti`s. The egress client can now read a redirect without following it (`redirect: "manual"`).

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/tenancy@1.3.2

## 1.0.10

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/config@1.0.6
  - @infrabyx/tenancy@1.3.1

## 1.0.9

### Patch Changes

- 3a58947: Keycloak `applyRealm` gives each `amr` reference the realm profile's session lifetime as its maximum age instead of 0, so `otp` stays in the token when the code is exchanged after the TOTP step's second and after a refresh; the API no longer refuses MFA roles at random with `IPB-SEC-001`. Re-applying a realm updates the platform's own references (R1-D-16).

## 1.0.8

### Patch Changes

- Updated dependencies [b6058d3]
- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/tenancy@1.3.0
  - @infrabyx/config@1.0.5
  - @infrabyx/crypto@1.0.3

## 1.0.7

### Patch Changes

- Updated dependencies [1c869a8]
  - @infrabyx/config@1.0.4
  - @infrabyx/tenancy@1.2.1

## 1.0.6

### Patch Changes

- Updated dependencies [75e9ea4]
- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/tenancy@1.2.0
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.0.5

### Patch Changes

- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3

## 1.0.4

### Patch Changes

- 900b070: The `openfga` AUTHZ adapter calls OpenFGA's HTTP API directly and no longer depends on `@openfga/sdk`, whose 0.9.7 pinned `axios` 1.19.0 with seven high advisories; products can drop their `axios` override (PR-FBX-05). Behaviour is unchanged: the same check, contextual tuples, model id, 3-second timeout and deny-on-failure.

## 1.0.3

### Patch Changes

- Updated dependencies [8a2587e]
- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2
  - @infrabyx/tenancy@1.1.2

## 1.0.2

### Patch Changes

- 53a973c: Telemetry scrubber (PR-UDF-007, IPB-02-23): masks a bank account number under `account_number` and the other usual spellings of the IPB-02 masked fields (`accountNumber`, `bank_account_no`, `aadhaar_number`, `pan_no`, `card_number`, `phone`, `mobile_number`, `email_address`, `passport_number`, and keys ending in one of them such as `borrower_pan`); redacts one-time codes and card security codes under any key that contains `otp`, `totp`, `mpin`, `cvv`, `cvc` or `passcode`; and in free text redacts a code written next to its label (`otp=123456`, "OTP is 123456", "123456 is your OTP", `"otp":"123456"`), masks account numbers of 9 to 18 digits named as one ("A/c no. 1234 5678 901") and any other run of 9 to 11 digits, mobile numbers written as `98765 43210`, and passport numbers.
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

## 0.5.0

### Minor Changes

- 60db887: PL6 session 6a: `@infrabyx/connectors/exit` exports `PORT_EXIT`, the exit metadata of every port the package builds adapters for (IPB-01 §01.4.13): the reference primary, the alternative an exit moves to, the data-move method, the data volume class and the lock-in residue with its mitigation. `pnpm exit-runbook` turns it, the port catalogue's RTO tiers, a routing file and the drill records into `docs/exit/EXIT_RUNBOOK.md`.
- cb669ac: PL6 session 4c: `MinioStorage.ensureBuckets()` creates the class buckets that are missing on a local MinIO, with Object Lock (and so versioning) as `health` requires. `pnpm dev:up` calls it; deployed buckets still come from the OpenTofu modules.

### Patch Changes

- cb669ac: PL6 session 4c: `KeycloakIdentity` writes a display name Keycloak's person-name validator accepts (its prohibited characters removed) as the first name and keeps the display name whole in the `display_name` attribute, so a persona such as "Tenant auditor (RO)" provisions; `getUser` prefers that attribute. A 4xx from the admin API now names the field and validation message in the port error's detail. `ipbRealm` deduplicates the realm roles when `productRoles` repeats a platform role.
- Updated dependencies [9d8cd8c]
- Updated dependencies [b3934f9]
  - @infrabyx/tenancy@0.6.0
  - @infrabyx/config@0.5.1

## 0.4.0

### Minor Changes

- 1fecf45: Owner answer #53 (PL5-D-11): `@infrabyx/connectors/media` with the MEDIA reference adapter `SharpMedia` (libvips through `sharp`, under the owner's licence exception for the unmodified `@img/sharp-libvips-*` binaries) and the alternative `PassthroughMedia` (uploads served as uploaded). `sharp` 0.35.5 is an optional peer dependency: install it in the product to re-encode; without it the adapter reports `IPB-PORT-001` (`not_installed`). The package now ships a `NOTICE` naming libvips and its licence.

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

## 0.3.0

### Minor Changes

- ca72d67: `@infrabyx/connectors/ai` (PL4 session 3, PL4-D-04): LLM and EMBEDDING adapters on stubs, all `unproven`:

  - `bedrock_claude_in` (reference; Bedrock Converse and InvokeModel in ap-south-1 through `@aws-sdk/client-bedrock-runtime`; #63);
  - `gemini_vertex_asia_south1` (alternative; Vertex REST with an injected access token, no Google SDK; #64);
  - `self_hosted_vllm` (the SELF route for SECRET data; #65).

  Each adapter checks its region at boot, refuses cross-region inference profiles, maps 429/5xx/timeouts to retryable errors for the gateway, never logs bodies, and emulates streaming.

- f6e9a88: `googleServiceAccountToken` (C-24, PL4-C-01): exchanges a service-account assertion at Google's token endpoint and caches the access token until 5 minutes before expiry, with one shared exchange for concurrent callers. `fcm` uses it, and `vertexServiceAccountToken` gives `gemini_vertex_asia_south1` a cloud-platform token from a service-account key read through SECRETS. An injected workload-identity token provider still works for both.
- bfa324d: IMAGE_GEN adapters in `@infrabyx/connectors/ai` (PL4 session 5, PL4-D-07): `GeminiImagen` (`gemini_imagen`, Vertex AI asia-south1, PNG only, no people; #69) and `FluxSelfHosted` (`flux_self_hosted`, OpenAI-compatible images endpoint on our own host; #70), both `unproven`. `VertexBase` is shared with the Gemini adapters.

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

## 0.2.0

### Minor Changes

- 50093e9: ESIGN adapters (new subpath `@infrabyx/connectors/esign`): `leegality` (interim reference; the
  webhook `mac` checked with C-25) and `digio` (alternative; callbacks carry the C-19 URL token).
  Both read the PDF by reference with its SHA-256 checked, refuse any method they cannot provide as
  asked (no downgrade), return only the status read back from the vendor after a webhook, write the
  signed PDF to STORAGE, and stay `unproven` until their sandbox legs (#55, #56). `ESIGN` joins the
  port-contract matrix.
- 1ed0659: PUSH adapters (new subpath `@infrabyx/connectors/push`): `expo` (reference, Expo push API v2,
  `sendTopic` unsupported) and `fcm` (alternative, FCM HTTP v1, C-24 service-account assertion or a
  workload-identity access token, cached until 5 minutes before expiry; `receipts` unsupported).
  Both refuse anything beyond title, deep link and INTERNAL data (`IPB-NTF-006`), remove tokens the
  vendor reports unregistered, and stay `unproven` until their sandbox legs (#50, #51).
- 53697f5: RULES engine adapters (new subpath `@infrabyx/connectors/rules`): `zen` (reference,
  `@gorules/zen-engine` 2.1.7), `json-rules` (alternative, `json-rules-engine` 7.3.1) and the memory
  CEL row walk, all compiling the platform decision table through one CEL subset parsed and checked
  by `@marcbachmann/cel-js` 8.0.0; strict input checks, `UNDETERMINED` on any engine error or timeout,
  canary health, and `evaluateCel` (PL3-D-18).
- dd7a98b: `@infrabyx/connectors/workflow`: `TemporalTimers` (a `TimerEngine` over the WORKFLOW port), the
  `ipbTimer` workflow (`TIMER_WORKFLOWS_PATH`) and `timerActivities` for `@infrabyx/workflow` timers
  (PL3-D-19).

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

## 0.1.1

### Patch Changes

- 995639f: Fix `@infrabyx/connectors/workflow` and `./workflow/worker` failing to load in plain Node ESM
  ("The requested module '@temporalio/proto' does not provide an export named 'temporal'"). The
  CommonJS package is now imported through its default export. No API change.

## 0.1.0

### Minor Changes

- 2969424: AUTHZ adapters `cerbos` (Cerbos PDP over HTTP, Admin API policy loading, query plans) and
  `openfga` (contextual-tuple model, no stored tuples), with the platform policy pack in `policy/`:
  the PL1 role floor, maker ≠ checker, agents never decide, product-scoped operations staff. Deny by
  default; PDP failure denies with IPB-AUTHZ-001; allow-only cache of at most 5 s.
- 858a76a: First release:

  - the provider_routing runtime: router, circuit breaker, health registry, HTTPS egress client,
    idempotency store with pending records and vendor lookup, and inbound-webhook helpers;
  - the `connectors` schema migration;
  - the OBSERVABILITY `otel` adapter, with the IPB-02-23 scrubber and two exporter profiles;
  - the FEATURE_FLAG `unleash` adapter (with registry sync) and the `config-db` alternative.

- 2969424: IDENTITY adapters `keycloak` (Keycloak 26.x, realm as code, Admin API SCIM) and `zitadel`
  (Zitadel v4, settings and ES256 web key as code), with a shared ES256 token verifier, claim mapping,
  the `assertMfaForRoles` API guard (IPB-SEC-001) and a revocation store: `PgRevocationStore` on the
  new migration `0002_session_revocation` refuses revoked sessions and users on every replica within
  60 s. Impersonation (`issueToken` with an actor) is unsupported on both adapters.
- 9ac878e: KMS adapters `aws-kms` (encryption context per C-14, DIGEST signing, tenant CMKs with rotation,
  30-day deletion only) and `vault-transit` (associated data, version-aware verification). Both fail
  decryption closed with IPB-KMS-001.
- 9ac878e: SECRETS adapters `aws-sm` (AWS Secrets Manager with the platform CMK, CloudTrail audit) and `vault`
  (Vault/OpenBao KV v2, dynamic database leases), plus `CachedSecrets` (15-minute cache, not-ready on
  a failed refresh, never older than 24 h). AWS SDK clients 3.1152.0, loaded on demand.
- 9c774b9: STORAGE adapters `s3` and `minio` (Object Lock compliance, write-once retention, soft delete,
  SSE-KMS with class or tenant keys, presigned URLs bound to method and content type, SHA-256
  verified replication); QUEUE adapters `bullmq` (Redis or Valkey) and `pg-boss` (new migration
  `0003_pgboss`, no DDL at runtime) with dead-letter queues and replay; WORKFLOW adapters `temporal`
  and `temporal-cloud` with the C-16 payload codec, encrypted failures, the 32 KB reference path and
  a worker helper at `@infrabyx/connectors/workflow/worker`.
- 7a36249: KMS adapters refuse `generateDataKey` without a valid C-14 context (IPB-PORT-003) and use the registered `health` context for canaries (PL2-D-50).
- 13c7379: EMAIL adapters `ses` (SES v2 in ap-south-1, configuration set per brand, SNS events verified per C-13 with a timestamp window) and `brevo` (GLOBAL with a DPA reference, idempotencyKey and tag lookup, DKIM-checked failover target, shared-secret webhooks with Brevo's source ranges); SMS adapters `msg91` (Flow API v5, CRQID, bearer delivery reports, balance health) and `gupshup-sms` (Enterprise GatewayAPI as a POST form, rendered DLT text, URL-token delivery reports) with a shared DLT registry that refuses unregistered templates and headers before any request; WHATSAPP adapters `gupshup` (BSP API) and `meta-cloud` (Graph API v26.0, `X-Hub-Signature-256`, verify-token handshake) with the 24-hour window check, marketing templates off while `mkt.meta.enabled` is false, and a configuration rate card. New subpath exports `@infrabyx/connectors/email`, `/sms` and `/whatsapp`. `@aws-sdk/client-sesv2` 3.1152.0 (PL2-D-64).
- 0c4535d: PAYMENTS adapters `razorpay` (reference) and `cashfree` (alternative), test mode only, on the approved locked list P-01 to P-18 (PL2-D-66): live credentials refused outside prod/dr, exact integer paise, references derived from the idempotency key with vendor lookup, refunds gated by an approved R3 request and read against the PA's refund list, `kill.payments`, raw-body webhook signatures, read-only reconciliation. Router: `noFailover` method specs and `router.portFor(port, adapter)` so refunds, mandates and captures stay with their PA (P-08). Subpath `@infrabyx/connectors/payments`; P-18 manifests in `marketplace/`.

### Patch Changes

- 543c70d: Owner conditions for the Gupshup URL secret (PL2-D-65): an `ipb_token` shorter than 32 random bytes is refused; the telemetry scrubber redacts credential-named query parameters (`ipb_token`, tokens, secrets, keys, signatures, passwords); Gupshup SMS reports and WhatsApp events are passed on only after `confirmStatus` confirms them and are withheld (with `onWithheld`) without it.
- 2f29ec8: STORAGE: MinIO-server contract leg (presigned-URL expiry, method, content-type and signature
  enforcement; SSE-S3). `minio` stays unproven and refused outside dev and test (PL2-D-61).
- d7cb4fd: Ship `sandbox-status.json` in the package, so products can run `infrabyx-routing check --sandbox-status node_modules/@infrabyx/connectors/sandbox-status.json` and keep unproven adapters out of staging and above (IPB-DEV-04 gate B). Each unproven adapter now names its open `port-contract` issue (PL2-D-67).
- 5482043: WORKFLOW: the personal-data check on workflow ids, names and task queues now looks at whole tokens (split on `.` `_` `:` `-`), so a phone number or PAN used as an id part is still refused while a ULID or hex id that merely contains a PAN-shaped or long digit run is accepted (about 1 % of ULID ids were refused before).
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
- Updated dependencies [7a36249]
- Updated dependencies [13c7379]
- Updated dependencies [13c7379]
- Updated dependencies [13c7379]
- Updated dependencies [0c4535d]
- Updated dependencies [0c4535d]
- Updated dependencies [858a76a]
  - @infrabyx/crypto@0.2.0
  - @infrabyx/config@0.2.0
  - @infrabyx/contracts@0.2.0
  - @infrabyx/tenancy@0.2.0
