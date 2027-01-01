# @infrabyx/testing

## 1.91.0

### Minor Changes

- 27af0f4: PR-UDF-183: `ApplicationStatusChanged` has the optional field `lsp_application_ref` (version 1.9 of the Specification, PR-133), so that a service provider can tell which of its applications the lender's number belongs to. `FakeLender` sends it, and the lender contract asks for it in the first status of an application: that case is red for a lender until it sends the field. No migration. R1-D-835; guide §7ru.
- 65b0e32: The rest of the fields of Ecosystem Specification v1.8. `ADRReferralCreated` and its borrower's view take `cost_borne_by` and `borrower_share_paise` (PR-UDF-174); `GrievanceUpdated` takes the review of an answer at the lender, and `grievanceReviewProblem` compares it with the time of the message (PR-UDF-171); `amount_due_paise` of `CollateralSaleNoticeGiven` is more than zero (PR-UDF-173; the name is proposed, PR-130). `FakeLender.saleNotice`, and two cases in the contract of a lender. All additive; nothing is sent. R1-D-827; guide §7rg.
- 27af0f4: PR-OH-60: `classifyInput` finds more wordings that give the AI orders, in English, Hindi and Hinglish, also behind signs that nobody sees. A tool in the manifest of a skill takes an optional `args_class`: a waiting call that holds only ids, codes, numbers, dates and hashes is kept at that class, and any other call at the skill's `data_class_max`, sealed as before. `callClass` tells which. More test texts in `INJECTION_CORPUS` and `BENIGN_INPUT_CORPUS`. No migration. R1-D-832; guide §7rq.

### Patch Changes

- 368f6a6: The stand-in for a CKYC provider makes no id that ends in twelve digits. The KYC contract read one as an Aadhaar number and failed by chance.
- d1bd336: The KYC contract no longer reads a SHA-256 as an Aadhaar number. About one digest in forty has twelve digits between two letters, and the contract failed by chance. Every other value is checked as before.
- c35652a: PR-UDF-178: `LedgerCuts` ends the oldest part of the audit ledger, off. Whole days go up to a signed anchor, after eight years at least; two people of the platform's staff decide, and any legal hold stops it, also in PostgreSQL: of `LegalHolds`, of `consent` and of `trust`. `verify` compares what went with what the ledger says. `AuditService.verify`, the anchors and the restore drill begin at the last cut; `verifyAgainstAnchor` takes the anchor to begin from. `beginsAfter` says where the ledger begins. `retiredAnchorKeyIds` names the anchor keys of before. `@infrabyx/audit` now depends on `@infrabyx/tenancy`. Migrations `audit/0018`, `consent/0011`, `trust/0006`. R1-D-826; guide §7rl.
- c35652a: The lender contract makes no reference that can look like an Aadhaar number: about one run in 3,600 failed by chance.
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
  - @infrabyx/fakes@1.44.0
  - @infrabyx/tenancy@1.68.0
  - @infrabyx/audit@1.18.0
  - @infrabyx/config@1.62.0
  - @infrabyx/crypto@1.33.0
  - @infrabyx/seed@1.8.17

## 1.90.0

### Minor Changes

- e2fa310: PR-FBX-2011: `CoolingOffExitRequested` and `CoolingOffExitAnswered` take an optional `disbursement_utr`, the payment the borrower exits from. With it the request's key is `(loan_id, disbursement_utr)`; without it nothing changes. `originationIdempotencyKey` counts it. `FakeLender` answers a request after a returned payout and a new payment once more, and the lender contract has a case for it. R1-D-813; guide §7rb.
- 30d4421: Bank payouts through Cashfree, step 1: `CashfreePayouts` of `@infrabyx/connectors/payouts`, off (`int.payouts.cashfree.enabled`) and never tried. New: `PAYOUT_ACTION`, `payoutApprovalPayload`, `PgPayoutRecordStore`, `startCashfreePayoutsStub`. `PAYOUTS` is REGULATED by default. Migration `connectors/0032`. R1-D-782; guide §7qg.
- 6353dd0: Bank payouts, step 2, off: limits with ceilings that are zero until the owner names them, a receiver whose name the bank confirmed, a day's wait after a changed account, and a stop that one person presses and two release (`PayoutStop`). Migration `connectors/0033`. R1-D-783; guide §7qh.

### Patch Changes

- c9d80cc: PR-LD-74: `LeegalityEsign`, `DigioEsign` and `FakeEsign` take `signedFileClass`, the STORAGE class of the signed files and their certificates: `REGULATED` (as before, when it is not given) or `CONFIDENTIAL`. No lock and no period is set by the adapter. New in `contracts`: `SIGNED_FILE_CLASSES`, `SignedFileClass`, `signedFileClass`. R1-D-801; guide §7qv.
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
  - @infrabyx/fakes@1.43.0
  - @infrabyx/audit@1.17.14
  - @infrabyx/crypto@1.32.1
  - @infrabyx/seed@1.8.16

## 1.89.0

### Minor Changes

- 4b267dd: Small requests of Finbyx and Equator. DLT templates of SMS take the tags of TRAI's direction of 18 November 2025 (PR-FBX-1018); the payment fake has numbers that no two processes share, takes back a payment after a restart and settles a day (PR-EQ-1004, PR-EQ-1007 (1)); WhatsApp and push have recording fakes, and all four give the receipt a provider would send (PR-EQ-1009). R1-D-789; guide §7qn.
- f8f79a2: Two ways to Claude (PR-OH-52): `anthropic_direct` (US or GLOBAL, public and internal data only; off), and `bedrock_claude_in` for profiles that begin with `in.`, which starts only when the account keeps no data in both Indian regions. A monthly limit for each caller, prices with their day, the cost of cached tokens and batches, `effort`, and a refusal or a cut-off answer as results of their own. **Changed for Bedrock:** only a model id with its maker or an `in.` profile is accepted, no ARN, and the role needs two more read permissions. Migration `ai/0008`; three settings. A notebook no longer keeps an output that was refused or cut off. R1-D-787; guide §7ql.
- 1ab1591: **`contracts`:** the port `VOICE_AGENT` for a call that an AI holds (PR-EQ-1008; ADR-0025), with `FakeVoiceAgent` and `voiceAgentContractCases` and no provider; `latestFxRates` and `fxUnitRate` for the FX port (PR-EQ-1006); `borrowerStep` on `PledgeRecord` and `LienRecord` while the borrower's code is awaited (PR-UDF-1005 (2)). **`connectors`:** `@infrabyx/connectors/dispatch` with `ByHandDispatch`: a person prints and posts a letter and writes down its number, the news and the scans (PR-EQ-1010). **`config`:** `int.dispatch.by_hand.enabled`, off. **`crypto`:** `DocumentAddresses` gives a short-lived address for a text or PDF that is no stored object, for one client (PR-FBX-2002). R1-D-794; guide §7qr.

### Patch Changes

- 5f40da2: Points that waited for counsel or a chartered accountant are decided by the owner and marked `[OWNER-DECIDED 30 Dec 2026, on research]`. Comments, notes and source texts only; no behaviour changes and nothing is switched on. R1-D-792.
- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [4b267dd]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/tenancy@1.66.0
  - @infrabyx/config@1.60.0
  - @infrabyx/fakes@1.42.0
  - @infrabyx/crypto@1.32.0
  - @infrabyx/audit@1.17.13
  - @infrabyx/seed@1.8.15

## 1.88.0

### Minor Changes

- a7119b7: An open payment order can be closed (`cancelOrder`; Cashfree, off; Razorpay has no such call). An erasure can leave the sign-in alone when another account uses it (`signInInUse`). A product's own people may change licences (`productPeople`), and a withdrawal counts from its day. The host of the message schemas is `registry.infrabyx.com` (`SCHEMA_REGISTRY`). Migration `tenancy/0064`. R1-D-778 to R1-D-781; guide §7qd to §7qf.

### Patch Changes

- 669d4c8: `TEST_IMAGES.keycloak` is Keycloak 26.8.4-2. Rebuild your Keycloak image and drop four waivers (guide §7pv; R1-D-767).
- Updated dependencies [91f05bf]
- Updated dependencies [a7119b7]
  - @infrabyx/fakes@1.41.0
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/audit@1.17.12
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2
  - @infrabyx/seed@1.8.14

## 1.87.0

### Minor Changes

- f440c6b: CKYC search and download under the registry's version 2.0 through Digio (`digio-ckyc`; `ckycDownloadStart`, `ckycDownloadFinish`), and Cashfree as a second provider for account aggregators (`cashfree-aa`). Both off and never tried. Two new settings, no migration. R1-D-776, R1-D-777; guide §7qb, §7qc.

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/fakes@1.40.0
  - @infrabyx/audit@1.17.11
  - @infrabyx/crypto@1.31.1
  - @infrabyx/seed@1.8.13
  - @infrabyx/tenancy@1.64.1

## 1.86.0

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
  - @infrabyx/fakes@1.39.0
  - @infrabyx/audit@1.17.10
  - @infrabyx/config@1.58.2
  - @infrabyx/seed@1.8.12

## 1.85.1

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/audit@1.17.9
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2
  - @infrabyx/fakes@1.38.1
  - @infrabyx/seed@1.8.11
  - @infrabyx/tenancy@1.63.2

## 1.85.0

### Minor Changes

- 4c007b3: `ExperianBureau`, `EquifaxBureau`, `CrifBureau` and `creditBureaus`: the frame of a credit bureau, whose interface the lender brings as a `BureauDialect`. All off. The record of a pull now names its `bureau` (R1-D-759; guide §7ps).
- 4c007b3: The KYC router takes the workspace's choice (`chosen`, `takenBy`). An answer of a vendor that is not JSON is refused without its text, in every adapter. `CashfreeKyc`: a second check of a PAN, a face and a photo, off (`int.kyc.cashfree.enabled`) and unproven (R1-D-758; guide §7pr).

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/fakes@1.38.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/audit@1.17.8
  - @infrabyx/seed@1.8.10
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.84.0

### Minor Changes

- dadf398: A new port FILE_ENCRYPTION with the adapter `openpgp`, off: a file that only one counterparty can open. The product installs `openpgp` 6.3.2 itself (PR-FBX-114, R1-D-757, ADR-0023; guide §7po).
- f52f546: A new port without an adapter: SECURITY_REFERENCE, the codes at the exchanges and corporate actions (PR-FBX-930, PR-FBX-931, R1-D-751, ADR-0023; guide §7pi).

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
  - @infrabyx/fakes@1.37.0
  - @infrabyx/crypto@1.30.0
  - @infrabyx/config@1.57.0
  - @infrabyx/audit@1.17.7
  - @infrabyx/seed@1.8.9

## 1.83.0

### Minor Changes

- 464c90e: - One manifest can name parts of a module, each with its own licence: `parts`, `attachableParts` (PR-UDF-1003, R1-D-746; guide §7pd).
  - An order names its currency, and an adapter says which ones it takes; Razorpay and Cashfree take INR only, as before (PR-EQ-1001, R1-D-747; guide §7pe).
  - Two new ports without an adapter: ESCROW and FX, with stand-ins and contract cases (PR-EQ-1002, PR-EQ-1003, ADR-0022; guide §7pe).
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
  - @infrabyx/fakes@1.36.0
  - @infrabyx/tenancy@1.62.0
  - @infrabyx/crypto@1.29.0
  - @infrabyx/config@1.56.0
  - @infrabyx/audit@1.17.6
  - @infrabyx/seed@1.8.8

## 1.82.0

### Minor Changes

- e20f497: One product signs in at another and asks about one company (PR-OH-48 part 2, R1-D-738; guide §7ow): `MachineAsker`, `MachineGuard`, `applyKeycloakMachineClient`, `ProductLinks`, `FakeMachineIssuer`. Off (`int.machine_links.enabled`), and for Finbyx and `directory.professional:read` alone. Migration `tenancy/0058`.
- 3eb1631: `infrabyx-restore-drill` (`@infrabyx/testing/restore-drill`): copy a database and files elsewhere, or look at a restored backup, and compare tables, schema, ledger and files with the time taken. `infrabyx-crowd` (`@infrabyx/testing/crowd`): many visitors at once, measured (common part C2, R1-D-728; guide §7oq).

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
  - @infrabyx/fakes@1.35.0
  - @infrabyx/audit@1.17.5
  - @infrabyx/seed@1.8.7

## 1.81.0

### Minor Changes

- a00a144: ESIGN: `downloadSignedSoFar` gives the file with the signatures it has now, before everybody has signed, and `SignatureRecord.inFile` says which signature in the file is whose, with the file's length and SHA-256 right after it (PR-LD-59; R1-D-716; guide §7of). `padesSignatureRevisions` of `@infrabyx/crypto` reads the same from any signed PDF. Not proven with a provider yet.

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
  - @infrabyx/fakes@1.34.0
  - @infrabyx/config@1.54.0
  - @infrabyx/audit@1.17.4
  - @infrabyx/seed@1.8.6
  - @infrabyx/tenancy@1.60.1

## 1.80.0

### Minor Changes

- bf37f1e: `LoanTransferred` and `ServicerChanged` are signed messages, and the new `ChargePosted` tells the LSP of a charge that the lender posts later (PR-073, question #379; R1-D-701; guide §7ww). **Finbyx and Udofin change on the same day:** `isRegulatedMessage` now answers true for the two transfer messages, so an unsigned one is refused. `ChargePosted` is signed, has the key (`charge_id`, `version`), and moves no money; nothing sends it until a lender uses it. `LoanCharge` has an optional `charge_id`. The mock lender sends the new message when a test asks, and the lender's contract cases check it.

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
  - @infrabyx/fakes@1.33.0
  - @infrabyx/config@1.53.0
  - @infrabyx/tenancy@1.60.0
  - @infrabyx/crypto@1.26.0
  - @infrabyx/audit@1.17.3
  - @infrabyx/seed@1.8.5

## 1.79.0

### Minor Changes

- 5e8b2ee: `ADRInvitationAnswered`, the borrower's signed answer to an invitation to conciliate, with `adrInvitationAnswerAgain`, and the optional `answer_by` of a referral. A borrower's product on an older release refuses a referral with `answer_by`, so update it first (PR-086, R1-D-694).
- f46818f: `REQUEST_EVENTS`: what a borrower asks of the lender through an LSP and the lender's signed answers, by version 1.6 of the Ecosystem Specification (service requests, the revocation of a mandate, completed due diligence, requests under the data protection law, and the borrower's reply to a complaint). `FakeLender` takes and answers them.

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/fakes@1.32.0
  - @infrabyx/audit@1.17.2
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1
  - @infrabyx/seed@1.8.4
  - @infrabyx/tenancy@1.59.2

## 1.78.0

### Minor Changes

- 062db17: The GRC adapter, its stand-in, the stub and the contract cases take a KRI breach, a loss event and a risk snapshot, each with its key and a receipt (PR-UDF-163, R1-D-688).
- c9c43f9: A storage target can read a file back, checked (`openRead`, `readStorageTarget`), and the S3 target takes a file larger than 256 MB in parts (`putParts`, `describe().maxPartsBytes`). Its `credentials` may have an end. `crypto` has `Sha256Stream`. The new port methods are optional (PR-UDF-166, R1-D-693).

### Patch Changes

- 6858655: The STORAGE_TARGET contract makes its 17 MiB of test data many times faster, so the case for a file in parts no longer comes near its time limit on a busy machine. The bytes and the checks are the same.
- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/fakes@1.31.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/audit@1.17.1
  - @infrabyx/config@1.52.2
  - @infrabyx/seed@1.8.3
  - @infrabyx/tenancy@1.59.1

## 1.77.2

### Patch Changes

- 5cc3dc0: The ids that the statement analysis and GRC stubs make up can no longer read as an Aadhaar VID, which failed a test about once in 2,000 runs.
- Updated dependencies [6483813]
- Updated dependencies [e302f37]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/audit@1.17.0
  - @infrabyx/seed@1.8.2
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3
  - @infrabyx/fakes@1.30.1

## 1.77.1

### Patch Changes

- Updated dependencies [33512bd]
- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [2db5ac6]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/tenancy@1.58.0
  - @infrabyx/config@1.52.0
  - @infrabyx/fakes@1.30.0
  - @infrabyx/audit@1.16.0
  - @infrabyx/seed@1.8.1
  - @infrabyx/crypto@1.24.2

## 1.77.0

### Minor Changes

- 228ab8b: `startPostgres({ owner: "ordinary" })` and `IPB_TEST_PG_OWNER` run the migrations as an owner without superuser. Guide §7ng.
- b4b7170: Contract cases for joined files and for a PDF that is not kept.

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [2315067]
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [228ab8b]
- Updated dependencies [228ab8b]
- Updated dependencies [b4b7170]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/seed@1.8.0
  - @infrabyx/tenancy@1.57.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/audit@1.15.2
  - @infrabyx/fakes@1.29.0
  - @infrabyx/crypto@1.24.1

## 1.76.2

### Patch Changes

- e51ce78: `fakeCertificateNo` of `@infrabyx/fakes` is passed on, as every fake is (PR-UDF-149, R1-D-657).
- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
- Updated dependencies [5a95d3c]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/fakes@1.28.0
  - @infrabyx/tenancy@1.56.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0
  - @infrabyx/audit@1.15.1
  - @infrabyx/seed@1.7.12

## 1.76.1

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/audit@1.15.0
  - @infrabyx/config@1.49.0
  - @infrabyx/tenancy@1.55.0
  - @infrabyx/fakes@1.27.1
  - @infrabyx/seed@1.7.11

## 1.76.0

### Minor Changes

- 0cef664: The Razorpay stub has payment links, settlements with their entries, pages of ten as the vendor has, and refuses a used refund reference (PR-OH-41, PR-OH-43).
- d30125e: The upload corpus has hostile and clean files for ZIP, e-mail, text, recordings, TIFF, HEIC and places, one for every limit (PR-EQ-055, R1-D-638). A route runs the ones whose type it accepts.

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
- Updated dependencies [0cef664]
- Updated dependencies [7d4254e]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/fakes@1.27.0
  - @infrabyx/tenancy@1.54.0
  - @infrabyx/config@1.48.0
  - @infrabyx/audit@1.14.55
  - @infrabyx/crypto@1.22.19
  - @infrabyx/seed@1.7.10

## 1.75.1

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/audit@1.14.54
  - @infrabyx/fakes@1.26.3
  - @infrabyx/seed@1.7.9
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18

## 1.75.0

### Minor Changes

- b67b921: `KeycloakLoginDriver.login` can push the request first (RFC 9126) and takes up to sixteen steps. Guide §7ms.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/tenancy@1.53.0
  - @infrabyx/fakes@1.26.2
  - @infrabyx/audit@1.14.53
  - @infrabyx/seed@1.7.8
  - @infrabyx/crypto@1.22.17

## 1.74.3

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0
  - @infrabyx/audit@1.14.52
  - @infrabyx/seed@1.7.7

## 1.74.2

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0
  - @infrabyx/audit@1.14.52
  - @infrabyx/fakes@1.26.1
  - @infrabyx/seed@1.7.6
  - @infrabyx/tenancy@1.51.1

## 1.74.1

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0
  - @infrabyx/audit@1.14.51
  - @infrabyx/seed@1.7.5

## 1.74.0

### Minor Changes

- ca48272: A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/fakes@1.26.0
  - @infrabyx/audit@1.14.51
  - @infrabyx/crypto@1.22.16
  - @infrabyx/seed@1.7.4
  - @infrabyx/tenancy@1.50.3

## 1.73.5

### Patch Changes

- c7b9e2b: `TesseractOcr` in `@infrabyx/connectors/ocr` reads the text in pictures and scans, in English and Hindi, inside the product, with limits of time and memory for each page (PR-OH-39 with PR-LD-09). A page that could not be read is `UNREADABLE`, never an empty one. It needs four optional packages, and is off until `ai.ocr.tesseract.enabled` is set. Guide §7mi.
- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/audit@1.14.50
  - @infrabyx/fakes@1.25.4
  - @infrabyx/seed@1.7.3
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15

## 1.73.4

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/audit@1.14.49
  - @infrabyx/crypto@1.22.14
  - @infrabyx/fakes@1.25.3
  - @infrabyx/seed@1.7.2
  - @infrabyx/tenancy@1.50.1

## 1.73.3

### Patch Changes

- f83bfb0: `startPostgres().end()` waits up to two seconds for connections that are still closing before it drops the database. A pool of the test's own says it has ended a moment too early, and the forced drop then failed a run whose tests had all passed ("terminating connection due to administrator command"). A connection that a test forgot is still cut, after those two seconds.
- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/audit@1.14.48
  - @infrabyx/fakes@1.25.2
  - @infrabyx/seed@1.7.1
  - @infrabyx/crypto@1.22.13

## 1.73.2

### Patch Changes

- Updated dependencies [479bc70]
  - @infrabyx/seed@1.7.0

## 1.73.1

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/audit@1.14.47
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12
  - @infrabyx/fakes@1.25.1
  - @infrabyx/seed@1.6.20
  - @infrabyx/tenancy@1.49.1

## 1.73.0

### Minor Changes

- 2155455: SEARCH, VECTOR, OCR, TRANSLATE and CRM_MARKETING are defined, each with a fake and contract cases (PR-LD-08, PR-LD-09, PR-OH-32). `PgSearch` in `@infrabyx/connectors/search` is full text on PostgreSQL for one tenant at a time, in every Indian script, with access lists and removal in the caller's transaction. Migration `connectors` 0021. Guide §7lw.

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/fakes@1.25.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/audit@1.14.46
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11
  - @infrabyx/seed@1.6.19

## 1.72.0

### Minor Changes

- 2472e9e: Data schemas for the seven dispute events of Specification §6.9, with a basis that must hold up and strict views for a borrower's product; the fake lender and two contract cases for them (PR-UDF-144). One published list of complaint codes: `GRIEVANCE_CODES` (PR-UDF-145). Guide §7lu.

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/fakes@1.24.0
  - @infrabyx/audit@1.14.45
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10
  - @infrabyx/seed@1.6.18
  - @infrabyx/tenancy@1.48.1

## 1.71.6

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/tenancy@1.48.0
  - @infrabyx/audit@1.14.44
  - @infrabyx/seed@1.6.17

## 1.71.5

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/audit@1.14.44
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9
  - @infrabyx/fakes@1.23.10
  - @infrabyx/seed@1.6.16
  - @infrabyx/tenancy@1.47.1

## 1.71.4

### Patch Changes

- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0
  - @infrabyx/audit@1.14.43
  - @infrabyx/seed@1.6.15

## 1.71.3

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/audit@1.14.43
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8
  - @infrabyx/fakes@1.23.9
  - @infrabyx/seed@1.6.14

## 1.71.2

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/audit@1.14.42
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7
  - @infrabyx/fakes@1.23.8
  - @infrabyx/seed@1.6.13
  - @infrabyx/tenancy@1.45.2

## 1.71.1

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0
  - @infrabyx/audit@1.14.41
  - @infrabyx/fakes@1.23.7
  - @infrabyx/seed@1.6.12
  - @infrabyx/tenancy@1.45.1

## 1.71.0

### Minor Changes

- 5cc34c4: A transaction opened inside another no longer waits for the same pool (LDC-84). Guide §7mb; R1-D-609. No migration.

  Before, as many simultaneous requests as the pool is wide, each reading a setting inside its own transaction, waited for each other for ever and froze the process. `PgKernel` now takes nested connections from a bounded reserve (`connections: { nestedMax, connectTimeoutMs }`). No service changes.

  A wait for a connection ends after 30 seconds, or the pool's own limit, with `IPB-DB-003`, the metric `db_pool_problem_total` and a log line. New: `@infrabyx/contracts/db-pool` and `nestedTransactionContractCases` in `@infrabyx/testing`.

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/audit@1.14.40
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6
  - @infrabyx/fakes@1.23.6
  - @infrabyx/seed@1.6.11

## 1.70.3

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/audit@1.14.39
  - @infrabyx/crypto@1.22.5
  - @infrabyx/fakes@1.23.5
  - @infrabyx/seed@1.6.10
  - @infrabyx/tenancy@1.44.1

## 1.70.2

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/audit@1.14.38
  - @infrabyx/seed@1.6.9
  - @infrabyx/crypto@1.22.4
  - @infrabyx/fakes@1.23.4

## 1.70.1

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/audit@1.14.37
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3
  - @infrabyx/fakes@1.23.3
  - @infrabyx/seed@1.6.8
  - @infrabyx/tenancy@1.43.2

## 1.70.0

### Minor Changes

- e40a59c: Security (R1-D-592; guide §7lm): the checks of text that people outside the product write read it as a browser does.

  - `notify`: a tenant's own HTML email. A template that uses unusual spaces or character references to hide something is refused when it is proposed, and an active one stops its delivery. The person who proposed it and the organisation's administrators are told, in the Work Inbox or, without one, in the app (migration `notify` 0011).
  - `brand`: the SVG logo cleaner drops styles that load a file through an escape, a split word or `image-set`.
  - `testing`: `markupCorpusCases("html" | "svg")`, for every field of yours that takes such text. `cms` runs it and needed no change.
  - `contracts`: `ResolvedTemplate.source`, optional. `hlp`: the entry `hlp.notify.template_refused`.

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/audit@1.14.36
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2
  - @infrabyx/fakes@1.23.2
  - @infrabyx/seed@1.6.7
  - @infrabyx/tenancy@1.43.1

## 1.69.1

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/audit@1.14.35
  - @infrabyx/seed@1.6.6
  - @infrabyx/fakes@1.23.1
  - @infrabyx/crypto@1.22.1

## 1.69.0

### Minor Changes

- ff3ad79: COMPANY_DATA: optional `gstinLookup`, `verifyBusinessPan` (name match only), `lookupUdyam` and `lookupLei`, with the fake, contract cases and a struck-off company; no adapter (PR-EQ-023). R1-D-569; guide §7kz.
- f04db8d: `KycPort.digilockerAttributes`: only the DigiLocker attributes asked for, and no file unless asked (Equator PR-EQ-021; R1-D-566; guide §7kx).
- f04db8d: IDENTITY (Keycloak): `KeycloakRealmSpec.pages` puts Keycloak's own pages in the product's name, look and languages (theme `infrabyx` in the customer image), and `hardwarePasskeys` gives a staff realm the `aal3` level that staff elevation asks for. `KeycloakLoginDriver` answers passkey pages (PR-EQ-031). R1-D-567; guide §7ky.
- 081e3ab: The lender's events on a booked loan (PR-UDF-113, 118, 119, 122, 124, 125, 126, 135, 137, 138): `LOAN_EVENTS` with 17 schemas (schedules, dues, DPD, asset class, closure, payments, mandates, transfers, fraud reports, collections, interest certificates), `loanEventIdempotencyKey`, `loanEventSubject`, `RE_SERVICING_DOCUMENT_TYPES`; `NOCIssued` may carry `lsp_application_ref`. `FakeLender.loanEvent`, `loanOutbox`, `interestCertificate`, `takeLoanEvent`; `lspLoanEvent` and three contract cases. R1-D-558; guide §7kp.
- e602cba: PAYMENTS: an optional order expiry (`OrderSpec.expiresAt`), and a checkout page only on a host the adapter publishes (`AdapterDescriptor.checkoutHosts`, `assertCheckoutUrl`); a late capture is still reported. `FakePayments` in `fakes`; the gateway stubs keep an expiry (PR-UDF-120). R1-D-561; guide §7ks.
- 3b36958: `assertRecentSignIn` with shared contract cases (PR-OH-25), staff and product claims behind `staffClaims` and `extraClaims` (PR-OH-14), and `displayNamesOf` for a tenant's people (PR-FBX-108). R1-D-554; guide §7kl.
- ff3ad79: KYC `amlScreen`: `AML_LIST_CODES`, the date of each list that answered (`screened`) and `amlCoverage`; `AmlRescreen` screens customers again when they are due; the fake plays near matches and a missing list (PR-EQ-024). R1-D-570; guide §7la.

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
  - @infrabyx/fakes@1.23.0
  - @infrabyx/config@1.35.0
  - @infrabyx/crypto@1.22.0
  - @infrabyx/audit@1.14.34
  - @infrabyx/seed@1.6.5

## 1.68.3

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/audit@1.14.33
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6
  - @infrabyx/fakes@1.22.14
  - @infrabyx/seed@1.6.4
  - @infrabyx/tenancy@1.41.4

## 1.68.2

### Patch Changes

- Updated dependencies [3904728]
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5
  - @infrabyx/tenancy@1.41.3
  - @infrabyx/audit@1.14.32
  - @infrabyx/fakes@1.22.13
  - @infrabyx/seed@1.6.3

## 1.68.1

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4
  - @infrabyx/tenancy@1.41.2
  - @infrabyx/audit@1.14.31
  - @infrabyx/fakes@1.22.12
  - @infrabyx/seed@1.6.2

## 1.68.0

### Minor Changes

- 40ca52d: The clean-up jobs skip records your product holds (OperationsHub PR-OH-24 of 23 Dec, second part; R1-D-547; guide §7kf).

  - New optional `legalHoldCheck` on `ConsentPurge`, `CmsPurge`, `FeedbackSweep`, `TrustSweep`, `RunRetention` and `ExportService`. The job asks it just before each delete, in the same transaction, and keeps what it names. If it fails, nothing of that batch is deleted and the job fails.
  - `@infrabyx/contracts/legal-hold`: the `LegalHoldCheck` type and the list of record kinds.
  - `legalHoldCheckContractCases` in `testing`: run them against your own function.
  - Without the function every job deletes what it did before. No migration or setting. (`CmsPurge` no longer fails when another sweep has just taken everything that was due.)

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/audit@1.14.30
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5
  - @infrabyx/fakes@1.22.11
  - @infrabyx/seed@1.6.1
  - @infrabyx/tenancy@1.41.1

## 1.67.1

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/seed@1.6.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/audit@1.14.29
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4
  - @infrabyx/fakes@1.22.10

## 1.67.0

### Minor Changes

- e5e8f9d: Security: the client's address behind trusted proxies, for a rate-limit key (EquatorCl PR-EQ-016, R1-D-539, R1-D-541; guide §7jz). The first entry of `X-Forwarded-For` is the client's own text, so a limit keyed on it can be avoided with a new value for each request.

  - `tenancy`: `clientLimitKey({ forwardedFor, peer }, trust)`, with `trust` a count of proxies or their networks. IPv6 is limited per /64, IPv4 per address, and an IPv4-mapped address counts as IPv4. `null` means no trusted proxy names the client: use one shared key and log a warning. `clientAddress` returns the full address, for audit.
  - `testing`: `clientAddressContractCases` proves on your own wiring that nothing the client sends changes the key.
  - The scaffold's public site keys its form limit this way, without the User-Agent. `APP_TRUSTED_PROXIES` defaults to 1 below staging and must be set from staging upwards; 0 uses the socket's address.

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0
  - @infrabyx/audit@1.14.28
  - @infrabyx/seed@1.5.11

## 1.66.3

### Patch Changes

- a4ef7cd: Two defects from the products' request lists (R1-D-538).

  - `ui`: a required radio `OptionCardGroup` is now a `radiogroup`, so its `aria-required` is allowed and axe finds nothing (FinbyxCl PR-FBX-990). Turn `required` back on where you left it off.
  - `testing`: `nextProxyZstdContractCases` takes a proxy typed with `NextRequest`, from what `toRequest` returns (EquatorCl PR-EQ-002). `c.run(proxy)` type-checks as the guide shows; remove the wrapper. No behaviour change.

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/audit@1.14.28
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/fakes@1.22.9
  - @infrabyx/seed@1.5.10
  - @infrabyx/tenancy@1.39.10

## 1.66.2

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/audit@1.14.27
  - @infrabyx/crypto@1.21.2
  - @infrabyx/fakes@1.22.8
  - @infrabyx/seed@1.5.9
  - @infrabyx/tenancy@1.39.9

## 1.66.1

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0
  - @infrabyx/audit@1.14.26
  - @infrabyx/fakes@1.22.7
  - @infrabyx/seed@1.5.8
  - @infrabyx/tenancy@1.39.8

## 1.66.0

### Minor Changes

- e9ff310: ESLint rule `ipb/no-native-date-input` (R1-D-530): refuses `<input type="date">`, `type="datetime-local"` and a
  `Field` of those types (option `components` names others); use `BusinessDatePicker`. Opt-in: add
  `"ipb/no-native-date-input": "error"` to your config. It is planned to be on by default from the next minor.

## 1.65.7

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/audit@1.14.25
  - @infrabyx/fakes@1.22.6
  - @infrabyx/seed@1.5.7
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.65.6

### Patch Changes

- a711db3: `TEST_IMAGES.keycloak` moves to Keycloak's 26.8.2-5 rebuild (`sha256:8671e6d0…`, pushed 14 Dec 2026), the image the platform's customer IdP and Compose now pin; it clears CVE-2026-136270 and four `sqlite-libs` findings (R1-D-519). See guide §7jm.

## 1.65.5

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0
  - @infrabyx/audit@1.14.24
  - @infrabyx/fakes@1.22.5
  - @infrabyx/seed@1.5.6
  - @infrabyx/tenancy@1.39.6

## 1.65.4

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/audit@1.14.23
  - @infrabyx/fakes@1.22.4
  - @infrabyx/seed@1.5.5
  - @infrabyx/tenancy@1.39.5

## 1.65.3

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/audit@1.14.22
  - @infrabyx/fakes@1.22.3
  - @infrabyx/seed@1.5.4
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9

## 1.65.2

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/audit@1.14.21
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8
  - @infrabyx/fakes@1.22.2
  - @infrabyx/seed@1.5.3
  - @infrabyx/tenancy@1.39.3

## 1.65.1

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/audit@1.14.20
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7
  - @infrabyx/fakes@1.22.1
  - @infrabyx/seed@1.5.2
  - @infrabyx/tenancy@1.39.2

## 1.65.0

### Minor Changes

- 6694cc3: Three lint rules in `@infrabyx/testing/eslint` for the whole-block pattern (PR-FBX-988 R2a; R1-D-483; product guide §7ip): `ipb/no-click-handler-on-static` (a click handler on an element that is not a control and has no widget role), `ipb/no-nested-interactive` (a link, button, control or click handler nested inside another) and `ipb/block-needs-target` (a `ClickableCard`, `Tile` or `ListRow` without `href`, `action`, `onClick` or `disabledReason`). Products turn them on in their ESLint config; nothing changes until they do.

## 1.64.0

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
  - @infrabyx/fakes@1.22.0
  - @infrabyx/config@1.28.0
  - @infrabyx/audit@1.14.19
  - @infrabyx/crypto@1.20.6
  - @infrabyx/seed@1.5.1
  - @infrabyx/tenancy@1.39.1

## 1.63.1

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/seed@1.5.0
  - @infrabyx/audit@1.14.18
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5
  - @infrabyx/fakes@1.21.1

## 1.63.0

### Minor Changes

- 6faf8d1: The AA_FIU port carries the AA's identity, the signed consent artefact and signature results as evidence (PR-FBX-92; R1-D-462, owner question #291). `@infrabyx/contracts`: a shared `SignatureCheck` (`VERIFIED`, `NOT_VERIFIED` or `FAILED`, by `PLATFORM`, `PROVIDER` or `NONE`, with `alg`, `keyId`, `checkedAt` and `reason`), `signatureNotVerified`, `CompactJws`, `isCompactJwsShape`, `AA_ID_REGEX`, `aaIdFromHandle` and `AaConsentEvidence`; optional `aaId`, `artefactJws` and `artefactSignature` on `AaConsent` and `fipSignature` on `FiPayload`. `@infrabyx/fakes`: the fake AA fills them with a synthetic artefact and NOT_VERIFIED results, with options and `sendArtefact` for other results; `fakeConsentArtefactJws`. `@infrabyx/connectors`: `setu-aa` fills `aaId` from the handle's suffix (kept in an optional `aaId` on `SetuConsentRecord`) and NOT_VERIFIED results; no artefact yet. `@infrabyx/testing`: contract cases for the shapes, for no result VERIFIED by the platform and for a malformed or oversize artefact never returned. No signature is verified: RS256 is not an approved algorithm.

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/fakes@1.21.0
  - @infrabyx/audit@1.14.17
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4
  - @infrabyx/seed@1.4.18
  - @infrabyx/tenancy@1.38.2

## 1.62.0

### Minor Changes

- 6f47464: The pledgee's daily statement (PR-FBX-928; R1-D-452, R1-D-460): optional `PledgeDepPort.pledgeeStatement({ pledgeeAccount, asOf })` and `LienRtaPort.lieneeStatement({ lieneeRef, asOf })` list every pledge (`CONFIRMED`, `CLOSURE_REQUESTED`, `INVOCATION_REQUESTED`) or lien (`MARKED`, `REVOCATION_REQUESTED`, `INVOCATION_REQUESTED`) in force in that name at the end of `asOf` in India, one entry per pledge and ISIN or lien and scheme, with the provider's own `statementRef`; ids and units only. A date after today in India, or more than 10,000 entries (`STATEMENT_MAX_ENTRIES`), is refused `unsupported`, never cut short. `PledgeeStatementSchema`, `LieneeStatementSchema` and `indiaDate` are exported. The fakes implement both; `cdsl-las`, `nsdl-epledge`, `mf-central`, `cams` and `kfintech` speak stub-shaped statement paths (off and unproven); the stubs and contract cases in `@infrabyx/testing` cover both.

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/fakes@1.20.0
  - @infrabyx/audit@1.14.16
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3
  - @infrabyx/seed@1.4.17
  - @infrabyx/tenancy@1.38.1

## 1.61.3

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0
  - @infrabyx/audit@1.14.15
  - @infrabyx/seed@1.4.16

## 1.61.2

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/audit@1.14.15
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2
  - @infrabyx/fakes@1.19.4
  - @infrabyx/seed@1.4.15
  - @infrabyx/tenancy@1.37.6

## 1.61.1

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/audit@1.14.14
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1
  - @infrabyx/fakes@1.19.3
  - @infrabyx/seed@1.4.14
  - @infrabyx/tenancy@1.37.5

## 1.61.0

### Minor Changes

- 489d9ae: A DPoP test device (`@infrabyx/crypto/dpop-test`, `dpopTestDevice`, re-exported by `@infrabyx/testing`): a throwaway P-256 key that makes RFC 9449 proofs with `ath`, for products' sign-in, refresh and API tests. `FakeCustomerIdentity` in `@infrabyx/connectors/identity`: a customer IdP held in memory for dev and test stacks, under the unchanged `CustomerIdentityBase` rules, with opaque tokens and `lastCode`; refused in prod, dr and pre-prod (PR-FBX-906; R1-D-454).

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/audit@1.14.13
  - @infrabyx/config@1.27.2
  - @infrabyx/fakes@1.19.2
  - @infrabyx/seed@1.4.13
  - @infrabyx/tenancy@1.37.4

## 1.60.1

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/audit@1.14.12
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1
  - @infrabyx/fakes@1.19.1
  - @infrabyx/seed@1.4.12
  - @infrabyx/tenancy@1.37.3

## 1.60.0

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
  - @infrabyx/fakes@1.19.0
  - @infrabyx/audit@1.14.11
  - @infrabyx/seed@1.4.11
  - @infrabyx/tenancy@1.37.2

## 1.59.1

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/audit@1.14.10
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1
  - @infrabyx/fakes@1.18.3
  - @infrabyx/seed@1.4.10
  - @infrabyx/tenancy@1.37.1

## 1.59.0

### Minor Changes

- 8be519b: Batch 58 (PR-FBX-901; R1-D-438). `testing`: `KeycloakLoginDriver`, which drives Keycloak's login pages as a browser
  would (authorisation code flow with PKCE S256, password, forced password change, TOTP enrolment, OTP login) and returns
  the code and its verifier, with `totp` (RFC 6238), `keycloakPageKind` and `keycloakTotpSecret`. Tests only.
  `connectors`: the IDENTITY contract leg uses it from `@infrabyx/testing` instead of its own copy.

## 1.58.0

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
  - @infrabyx/audit@1.14.9
  - @infrabyx/config@1.26.2
  - @infrabyx/fakes@1.18.2
  - @infrabyx/seed@1.4.9

## 1.57.1

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/audit@1.14.8
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3
  - @infrabyx/fakes@1.18.1
  - @infrabyx/seed@1.4.8
  - @infrabyx/tenancy@1.36.3

## 1.57.0

### Minor Changes

- 1dfa3be: The pledge, lien and price-feed ports (PR-FBX-909; R1-D-430, R1-D-433, ADR-0019). `contracts`: `PledgeDepPort`, `LienRtaPort` and `PriceFeedPort` with Part 7.3's states (`PLEDGE_TRANSITIONS`, `LIEN_TRANSITIONS`), request schemas, refusal helpers and `priceSnapshotAge`; catalogue entries `PLEDGE_DEP`, `LIEN_RTA`, `PRICE_FEED`; `collateralPersonalDataProblems` takes the identifier fields to skip. `fakes`: `FakePledgeDepository`, `FakeLienRta`, `FakePriceFeed` and their fixtures. `testing`: `pledgeDepContractCases`, `lienRtaContractCases`, `priceFeedContractCases`, `collateralSamples` and the stubs `startPledgeDepStub`, `startLienRtaStub`, `startPriceFileStub`. `connectors`: stub-shaped adapters `cdsl-las`, `nsdl-epledge` (`./pledge-dep`), `mf-central`, `cams`, `kfintech` (`./lien-rta`), `nse-bhavcopy`, `amfi-nav`, `bond-valuer` (`./price-feed`), all off and unproven. `config`: their `enabled` and `host` settings, off and empty.

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/fakes@1.18.0
  - @infrabyx/audit@1.14.7
  - @infrabyx/crypto@1.17.2
  - @infrabyx/seed@1.4.7
  - @infrabyx/tenancy@1.36.2

## 1.56.1

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/audit@1.14.6
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1
  - @infrabyx/fakes@1.17.3
  - @infrabyx/seed@1.4.6
  - @infrabyx/tenancy@1.36.1

## 1.56.0

### Minor Changes

- 6777f9d: `kmsSigningContractCases` (OWNER-KMS-SIGN-01; R1-D-427): six cases for a KMS adapter that signs regulated messages: the round trip under the pinned `kid`, tamper, another key, an unknown key and replay, the 1 MiB bound, an approval record through `signRecord`, rotation, and failing closed with `assertSigningKey`; with the synthetic `capitalRatioComputedEvent` and `limitBreachedEvent`.

### Patch Changes

- Updated dependencies [591cfb0]
- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/tenancy@1.36.0
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/audit@1.14.5
  - @infrabyx/seed@1.4.5
  - @infrabyx/config@1.25.5
  - @infrabyx/fakes@1.17.2

## 1.55.0

### Minor Changes

- b1ed598: `CAPITAL_CASES` (PR-FBX-87; R1-D-420): para 48's illustration (the rows sum to 790.3125; the printed 790.315 is Note C at 255.94), the floors of paras 47 and 51, a CAP 18 book with a line of each kind, and 18(2)(iv)(e)'s scheme examples with ECLGS 5.0, compared exactly (1e-9). They run when a `RegcalcCalculator` has the new optional `secErba` or `capitalRiskWeights`.

## 1.54.0

### Minor Changes

- 1fd47d3: ALM mismatch-limit contract cases in `regcalcContractCases` (owner #262 (b); R1-D-417): `ALM_MISMATCH_CASES`, run when a calculator has the new optional `almMismatchLimits`, with `AlmMismatchCaseInput`. One case checks para 39's base worked out from the statement with no setting; the other checks the Board's para 40 limits taken from settings, a blank one not set.

## 1.53.0

### Minor Changes

- b7c2ea6: `exposureMonitorDirections`: EXP-M01 as the Concentration Directions read. A Board setting left blank is `NOT_SET` and listed, never a default; a Base Layer Board's own limits; the infrastructure room only on the infrastructure part (`infrastructureAmount`) and none for an IFC; the Upper Layer's paras 33 to 35 and 39; a whole book in one call. `exposureMonitor` is unchanged. `regcalcContractCases` runs `EXPOSURE_DIRECTIONS_CASES` when the calculator has `exposureMonitorDirections` (PR-FBX-85; R1-D-411).
- 1a2a2c1: A `stdlStatement` contract case in `regcalcContractCases` (PR-FBX-81; R1-D-416): a synthetic DNBS04A whose totals, mismatches and percentages were worked by hand, with `StdlCaseInput` and `STDL_CASE`.

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/audit@1.14.4
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4
  - @infrabyx/fakes@1.17.1
  - @infrabyx/seed@1.4.4

## 1.52.1

### Patch Changes

- ad45b7a: `returnsKernelContractCases`: the consumer rules case expects account RL0031 ("Credit Card") written as account type 10 instead of rejected, from the fixtures regenerated for `@infrabyx/returns-kernel` 1.0.1 (owner question #256 (b), R1-D-408; guide §7ha).

## 1.52.0

### Minor Changes

- fa0d467: `returnsKernelContractCases(adapter)`, `defineReturnsKernelSuite` and `RETURNS_KERNEL_GOLDEN`: the returns kernel's golden outputs (the commercial month-end fan-out and W1 incremental files, the named-fields cases, four consumer files and two checked files) as named contract cases a product runs over what it files with (plan `docs/phases/R1-returns-kernel-plan.md` §3.4; R1-D-406; guide §7gy).

## 1.51.3

### Patch Changes

- b03f254: `TEST_IMAGES.clamav` is `clamav/clamav-debian:1.5.5@sha256:486d0e5f…` (Debian 13, multi-arch), the 7 Dec 2026 rebuild with Debian's OpenSSL 3.5.10 (DSA-6682-1). It replaces `clamav/clamav:1.5.4`. Pinned on 8 Dec 2026 as the owner's recorded exception to the seven-day rule, for this digest only (R1-D-397; guide §7gx).

## 1.51.2

### Patch Changes

- 842d745: `lenderContractCases` scans a message's payload for Aadhaar-like numbers without its detached `jws`, so a random ES256 signature can no longer fail the case at random (Udofin PR-UDF-132; guide §7gw).
- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3
  - @infrabyx/audit@1.14.3
  - @infrabyx/seed@1.4.3

## 1.51.1

### Patch Changes

- Updated dependencies [436b854]
- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/fakes@1.17.0
  - @infrabyx/audit@1.14.3
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3
  - @infrabyx/seed@1.4.2
  - @infrabyx/tenancy@1.34.2

## 1.51.0

### Minor Changes

- 96abda0: `telephonyContractCases` checks keep-until dates and, where the script offers inbound controls, inbound calls: one report per call id, no recording without the disclosure, the caller's number never in the stored key, and unsigned or unconfigured deliveries refused (PR-FBX-74; guide §7go).

### Patch Changes

- Updated dependencies [96abda0]
- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/fakes@1.16.0
  - @infrabyx/audit@1.14.2
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2
  - @infrabyx/seed@1.4.1
  - @infrabyx/tenancy@1.34.1

## 1.50.0

### Minor Changes

- addf38d: `startService(name, { image })` and `IPB_TEST_<NAME>_IMAGE` start a product's own digest-pinned image for a named service (refused unless pinned by digest); `isPinnedImage` and `serviceImage` are exported (PR-FBX-76; guide §7gt).

## 1.49.3

### Patch Changes

- Updated dependencies [d65f5a4]
  - @infrabyx/seed@1.4.0

## 1.49.2

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/seed@1.3.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/audit@1.14.1
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1
  - @infrabyx/fakes@1.15.1

## 1.49.1

### Patch Changes

- 402b708: The IDENTITY test image moves to Keycloak's 26.8.2-3 rebuild (`keycloak/keycloak@sha256:7e66a96e…`, pushed 19 Nov 2026), whose OpenJDK `java-21-openjdk-headless` 1:21.0.13.1.2-1.2.el9 is Red Hat's fix for CVE-2026-114938 (CRITICAL) and CVE-2026-114939 to 114942 (RHSA-2026:100567). Trivy 0.76.0 with the database of 1 Dec 2026 finds no CRITICAL in it (PR-EQ-004; R1-D-375; guide §7gp). The `-XX:-UseBASE64Intrinsics` flag stays on every JVM.

## 1.49.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/audit@1.14.0
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0
  - @infrabyx/fakes@1.15.0
  - @infrabyx/seed@1.2.0
  - @infrabyx/tenancy@1.33.0

## 1.48.0

### Minor Changes

- a95c492: `regcalcContractCases` adds ICAAP-M01's cases (owner answer #235): the post-stress CRARs, Tier 1 ratio, shortfall and reverse stress loss ICAAP reads from ST-M01, and with the new optional `capitalAfterStressTotals` the pre-stress CRAR and Tier 1 ratio, the total loss and the stress capital buffer; `REGCALC_ORACLES.icaap`; the stress methods take `RegcalcStressBase` and `RegcalcReverseStressInput` (R1-D-356).

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0
  - @infrabyx/audit@1.13.10
  - @infrabyx/seed@1.1.6

## 1.47.0

### Minor Changes

- 9d8a307: `regcalcContractCases` takes optional `capitalAfterStress` and `reverseStress` methods: ST-M01's three scenarios and its reverse stress, inputs and stored results (PR-FBX-63; R1-D-352).

## 1.46.0

### Minor Changes

- 04fd7c7: `regcalcContractCases` takes optional `exposureMonitor` and `almModel` methods: EXP-M01's and ALM-M01's worked examples, inputs and stored results (PR-FBX-71; R1-D-351).

## 1.45.0

### Minor Changes

- 443b02c: The origination contract cases verify `DisbursementFailed`'s signature and, when the lender has `returnDisbursement`, check a returned payout names its UTR and the re-payout has a new UTR and its own cooling-off end (PR-053; R1-D-350).

### Patch Changes

- Updated dependencies [443b02c]
- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/fakes@1.14.0
  - @infrabyx/audit@1.13.10
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12
  - @infrabyx/seed@1.1.5
  - @infrabyx/tenancy@1.31.4

## 1.44.0

### Minor Changes

- 42557f7: `regcalcContractCases` takes an optional `ratioBreaches` method: `RATIO_BLANK_TRIGGER_CASE`, a blank trigger on the breach list as `null` and `NOT_SET`, with the workbook's 0 recorded as a model difference (owner #234 (2); R1-D-349).

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3
  - @infrabyx/audit@1.13.9
  - @infrabyx/seed@1.1.4

## 1.43.0

### Minor Changes

- cd63dac: `regcalcContractCases` takes `securitisationPool` and `ratios`: SEC-M01's and RATIO-M01's worked examples, inputs and stored results (PR-FBX-62; R1-D-346).

## 1.42.0

### Minor Changes

- c5e66d6: `regcalcContractCases` takes an optional `shareCure` method: five cases of the CF para 106(1) cure on a working-day calendar, holidays inside the window (`SHARE_CURE_CASES`; PR-FBX-61, R1-D-345).

## 1.41.0

### Minor Changes

- 15de6fb: The origination contract cases take an optional `failDisbursement`: a lender's `DisbursementFailed` validates, counts attempts from 1, names the application, is unsigned until §3.6 lists it, and the retry pays out the same loan (PR-UDF-092, R1-D-344).

### Patch Changes

- Updated dependencies [15de6fb]
- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/fakes@1.13.0
  - @infrabyx/audit@1.13.9
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11
  - @infrabyx/seed@1.1.3
  - @infrabyx/tenancy@1.31.2

## 1.40.3

### Patch Changes

- c915088: `regcalcContractCases`' APP-M01 case expects DNBS13 `Applies` for the worked example's Middle Layer NBFC, as the corrected `app-m01-nbfc` pack 1.0.1 gives (PR-FBX-64; R1-D-343).

## 1.40.2

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/audit@1.13.8
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10
  - @infrabyx/fakes@1.12.6
  - @infrabyx/seed@1.1.2
  - @infrabyx/tenancy@1.31.1

## 1.40.1

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/audit@1.13.7
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9
  - @infrabyx/fakes@1.12.5
  - @infrabyx/seed@1.1.1

## 1.40.0

### Minor Changes

- 94a0bce: `seedPersonaRoleContractCases(product, personaRoles)` (LDC-69; R1-D-325): run them with your own persona roles to prove they are accepted, seeded in order, provisioned and listed by a credentials run, and that other prefixes, platform personas and too many roles are refused. Guide §7fo.
- 30c9dcd: `nextProxyZstdContractCases(fixtures?)` (PR-UDF-089; R1-D-320): run them against your own Next.js 16 `proxy` function to prove the zstd refusal is wired first, health probes included: zstd in any case, in a list or as `x-zstd` gets the 415 problem with the body unread and the path-only `instance`; gzip, deflate, br, identity and no coding are never refused (guide §7fk).

### Patch Changes

- Updated dependencies [fa389d6]
- Updated dependencies [94a0bce]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/seed@1.1.0
  - @infrabyx/audit@1.13.6
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8
  - @infrabyx/fakes@1.12.4
  - @infrabyx/tenancy@1.30.4

## 1.39.0

### Minor Changes

- cae50fe: DOCGEN `DocxtemplaterDocgen` (adapter `docxtemplater`, regulatory templates item (c), R1-D-314). It fills a product's tagged `.docx` templates in-process from the product's template store, and its `pdf` and `pdfa` go through Gotenberg's LibreOffice route (new `GotenbergDocgen.convertDocx`).

  - **Templates:** `{field}` and loops only. Raw-XML tags, inverted sections, dotted names and other syntax are refused.
  - **Data:** every field must be bound, else `binding_missing` naming the fields. A loop takes an array of objects and a field takes text, a number or a boolean, else `data_invalid`. Values are escaped, and lookups read own properties only.
  - **Template safety:** macros, ActiveX, OLE embeddings, altChunk, external relationships other than https hyperlinks, and INCLUDETEXT, INCLUDEPICTURE, DDE, LINK, IMPORT and DATABASE fields are refused `template_unsafe` by `validateTemplate` and before every render. A template whose bytes are not its referenced SHA-256 is refused `template_changed`.
  - **New dependencies:** `docxtemplater` 3.71.1 (MIT) and `pizzip` 3.3.0 (MIT).
  - **`testing`:** `docgenTemplateContractCases` and `DOCGEN_HOSTILE_TEMPLATES`.

## 1.38.0

### Minor Changes

- 602dcfd: `regcalcContractCases(calculator)` and `defineRegcalcSuite` (R1-D-312): the owner's worked examples as named contract cases, with their inputs and stored results (KFS-M01, the RBC Annex illustration, LEND-M01's guarantees, EWS-M01's scores, APP-M01's decisions), for a product or a lender's system to be tested against the same models. A calculator supplies any of `kfsFigures`, `kfsDisclosed`, `dlgMonitor`, `ewsScores` and `applicability`; numbers cross as decimal strings. `REGCALC_ORACLES` and `RBC_ANNEX_LOAN` are exported. No runtime dependency added.

## 1.37.1

### Patch Changes

- f01c693: Remove a promoted file's quarantined copy once the promotion is verified (owner answer #216, R1-D-309, R1-D-310). `writeScanned` now reads the promoted copy back and refuses `IPB-SEC-015` (`promotion_unverified`) unless its SHA-256 equals the scanned one, keeping both copies. `CibilBureau` and `SetuAccountAggregator` take an optional `removal` (`kernel`, `audit`, `context`): the quarantined copy is then deleted and the ledger entry `connectors.scanned_write.quarantine_removed` (reason `promoted_clean_copy_removed`) written in one transaction; a failed delete rolls back and refuses `quarantine_not_removed`. INFECTED and ERROR copies are never deleted. Without `removal` the copy is kept and the adapter warns at start-up outside local and test. `testing`: `quarantineRemovalHarness` and the removal cases in `bureauScannedWriteContractCases` / `aaScannedWriteContractCases`. The Setu stub's random consent ids no longer draw an all-digit last group (a random failure of the approval-link case); that case stays tested through `nextConsentId`.

## 1.37.0

### Minor Changes

- bdd282a: PR-FBX-57 (R1-D-304): `bureauScannedWriteContractCases` and `aaScannedWriteContractCases`: EICAR in the vendor's answer refused `IPB-SEC-011` with nothing promoted, a scanner outage refused `IPB-SEC-015` and then ready on retry, and the scan record verifiable by `assertScannedClean` and on the object. The CIBIL and Setu stubs gain `reportRemarks` and `payloadRemarks` to put text (the EICAR string) in the vendor's answer.

### Patch Changes

- Updated dependencies [bdd282a]
- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/fakes@1.12.3
  - @infrabyx/audit@1.13.5
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7
  - @infrabyx/seed@1.0.68
  - @infrabyx/tenancy@1.30.3

## 1.36.0

### Minor Changes

- 123b8b0: LDC-67 (R1-D-298; guide §7fd): `startPostgres` migrates once per server and migration set into a template database (`tpl_<hash>`, built under the existing lock, marked a template only once complete) and copies it per call with `CREATE DATABASE … TEMPLATE`: the same schema and isolation, about seven times faster per database. On by default on a shared server (`IPB_TEST_PG_URL`); `template: false` migrates the database itself. New `templateDatabaseName` and `TestDatabase.template`.

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/audit@1.13.4
  - @infrabyx/fakes@1.12.2
  - @infrabyx/seed@1.0.67
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6

## 1.35.0

### Minor Changes

- f4f525b: PR-FBX-56 (R1-D-292): the IPB-02-44 upload pipeline after the AV scan. `releaseUpload` (`@infrabyx/connectors/upload`) takes the bytes, the declared type and the file's CLEAN scan, checks the route's allow-list, size limit and the bytes' own type, then re-encodes raster images through MEDIA (with `raster.keepOriginalAsEvidence`, the original is the record and a re-encoded viewing copy sits beside it, both hashed), sanitises or rasterises SVG (refused by default), checks PDFs for JavaScript, launch and other active names in the body and inside object streams (refused, or flattened by an injected flattener and checked again), and refuses Office files with macros, ActiveX or as legacy OLE unless the route allows macros; it answers the bytes to store or an `IPB-SEC-010` to `-015` refusal. `contracts` gains `UploadRoute`, `UploadRelease` and the refusal codes; `testing` gains `uploadCorpus` and `uploadCorpusContractCases` (`@IPB-02-AT-16`). Every presigned STORAGE download but `PUBLIC_ASSETS` now signs `Content-Disposition: attachment` (`presignAttachment`).

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/audit@1.13.3
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5
  - @infrabyx/fakes@1.12.1
  - @infrabyx/seed@1.0.66
  - @infrabyx/tenancy@1.30.1

## 1.34.7

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0
  - @infrabyx/audit@1.13.2
  - @infrabyx/seed@1.0.65

## 1.34.6

### Patch Changes

- 95acbf9: A return URL on the ESP's hosted signing page (Udofin PR-UDF-086; R1-D-287). `contracts`: `Signer.returnUrl`, an optional `returnUrl` on `aadhaarEsign` and `dscSign`, `returnUrlProblem` and `ESIGN_RETURN_URL_MAX` (https with a host; no query string, fragment or `@`; at most 2,048 characters). `connectors`: Digio passes it in the hosted page's own `redirect_url` parameter, Leegality per invitee at creation (a different session return URL is refused `return_url_fixed`); an invalid one is refused `IPB-PORT-001` `return_url_invalid` before any vendor call. `fakes`: `FakeEsign` checks and records it (`returnUrlOf`). `testing`: tests only.
- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/fakes@1.12.0
  - @infrabyx/audit@1.13.2
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4
  - @infrabyx/seed@1.0.64
  - @infrabyx/tenancy@1.29.1

## 1.34.5

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0
  - @infrabyx/audit@1.13.1
  - @infrabyx/seed@1.0.63

## 1.34.4

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/audit@1.13.1
  - @infrabyx/seed@1.0.62
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3
  - @infrabyx/fakes@1.11.3

## 1.34.3

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0
  - @infrabyx/audit@1.13.0
  - @infrabyx/seed@1.0.61

## 1.34.2

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/audit@1.13.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/seed@1.0.60
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2
  - @infrabyx/fakes@1.11.2

## 1.34.1

### Patch Changes

- cbbdb24: `PG_TEST_IMAGE` / `TEST_IMAGES.pgvector` move to `pgvector/pgvector:0.8.7-pg18` (pinned by digest; PostgreSQL 18, pgvector 0.8.7), the same image CI's integration jobs and the Compose stack now use (R1-D-277). Products should run pgvector 0.8.2 or later, as before.
- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/fakes@1.11.1
  - @infrabyx/audit@1.12.3
  - @infrabyx/seed@1.0.59
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.34.0

### Minor Changes

- b131e84: Udofin PR-UDF-079 (R1-D-270): Udofin's three extra no-Aadhaar checks are in the shared detector, **on by default with no switch to turn them off**. **Behaviour change, stricter: your CI may newly fail.** Fix the data or rename the column or label; do not drop the check (a column you must keep is skipped by name with `skip: ["schema.table.column"]`, as before). (1) `sweepDatabaseForAadhaar` / `scanDatabaseForAadhaar` report every column named like a carrier (`isAadhaarCarrierName` from `@infrabyx/contracts/aadhaar`) as a `COLUMN` find from the catalogue, with no row read and whatever it holds (`ctid: ""`, `masked: "(column)"`); not a `boolean` column and not a last-four column (`aadhaar_last_digits`, `aadhaarLast4`). A sweep that read no row now returns its finds instead of rejecting `AadhaarScanEmptyError`, which it still does when it found nothing. (2) The `FIELD` rule for columns and JSON keys uses the wider names: `borrower_aadhaar_ref`, `masked_aadhaar_no`, `kyc_uid_token`, `user_uid`, `uidai_token`, and a last-four column or key holding more than four digits. (3) A carrier name followed by a value in free text is a `LABELLED` find (`masked: "(value withheld)"`, at the label): in `scanTextForAadhaar`, `scanPathsForAadhaar`, the `infrabyx-aadhaar-scan` CLI (`file:line: LABELLED (value withheld)`, exit 1) and the database sweep's text values and JSON strings; masked values (`Aadhaar No. XXXX XXXX dddd`) and numbers that fail Verhoeff count. `allow` and `--letters` do not affect it. Types widened: `AadhaarTextFindKind` (`AADHAAR`, `VID`, `LABELLED`) on `AadhaarTextFind.kind`, and `AadhaarDatabaseFindKind` gains `COLUMN` and `LABELLED`.
- 398d7c7: Udofin PR-UDF-080 (R1-D-269): `storageIntegrityContractCases({ tamper, outage, tenantId? })` (`StorageIntegrityFixture`): STORAGE contract cases that a tampered object is `IPB-STOR-005` `hash_mismatch` (a 500 without a retry hint, no bytes, a fixed detail without the key, tenant, bucket or a hash, and an untouched object still reads) and that a store that cannot be read is `IPB-PORT-002`. Run on `MemoryStorage` (through its new `readError` option, re-exported type `MemoryStorageOptions`) and on the `s3` and `minio` legs; run them against your own STORAGE fixture so it cannot pass what the `s3` adapter refuses.

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
- Updated dependencies [695bc94]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/fakes@1.11.0
  - @infrabyx/audit@1.12.2
  - @infrabyx/config@1.24.2
  - @infrabyx/seed@1.0.58
  - @infrabyx/tenancy@1.24.1

## 1.33.0

### Minor Changes

- 028d5c5: Finbyx PR-FBX-53 (R1-D-266): `queueNameCases()`, the QUEUE contract cases for the platform's name rule (every bad queue name refused `IPB-PORT-003` by `enqueue`, `schedule`, `consume`, `moveToDLQ`, `replay` and `stats`; every bad job name by `enqueue` and `schedule`), with the lists `QUEUE_BAD_QUEUE_NAMES` and `QUEUE_BAD_JOB_NAMES` (a raw CloudEvents type among them). The `bullmq` and `pg-boss` legs run them; run them on your own in-memory QUEUE: `defineContractSuite("QUEUE", () => fixture, queueNameCases())`.

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/audit@1.12.1
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1
  - @infrabyx/fakes@1.10.1
  - @infrabyx/seed@1.0.57

## 1.32.0

### Minor Changes

- 395e075: FILE_TRANSFER contract cases (Udofin PR-UDF-071; R1-D-254, ADR-0014): `fileTransferContractCases(fixtures)` (put and get the same bytes and SHA-256, list with sizes, sorted and capped; `exists` with the first bytes kept; `too_large` past the cap; `not_found`, `not_a_file`; invalid paths, a SECRET or lowered class, no `ifAbsent` and an aborted call refused with nothing written; no refusal carrying a host key, key or address), `expectFileTransferRefusal`, `fileTransferName`, `fileTransferBytes`, and `startSftpServer()` for adapters' hermetic legs (the pinned `TEST_IMAGES.sftp`, `atmoz/sftp` with OpenSSH 10.3p1, with a host key and an authorised client key generated per run). Re-exports `FakeFileTransfer`, `fileTransferFakeFixtures` and their types. The ESLint plugin lists `ssh2` and `ssh2-sftp-client` as vendor libraries (connectors only) and `FILE_TRANSFER` in `PORT_DEFAULTS` (REGULATED).
- f2d6cd1: `esignFakeStorageCases(storage, { keyRef, unknownKeyRef? })`: with `keyRef` (a reference `storage` resolves in tenant `tnt_contract`), three PR-UDF-074 cases run: the signed PDF and chains under the named key, an unknown or malformed reference failing the download with nothing written, and a multi-document download under one key (R1-D-260). Without the option the cases are as before.
- 4935333: A built-in STORAGE contract case for `keyRefStatuses` (Udofin PR-UDF-076; R1-D-261): several classes in one call, each equal to `keyRefStatus`'s answer, the disabled key unavailable in each class with `describeKey`, fixed labels only, and a malformed class list refused `IPB-PORT-003`. A leg configures `lender:contract` and `lender:contract-off` in `REGULATED` and `QUARANTINE` (as for PR-UDF-066); an adapter without per-object keys declares `keyRefStatuses` `unsupported`. An adapter without the optional method (a product's own) passes the case unchecked, so existing suites keep passing.
- b909f64: `docgenStorageContractCases(storage)` (Udofin PR-UDF-077, R1-D-259): DOCGEN cases for an adapter that writes its files, checking that each PDF and PDF/A `renderHtml` output is an object in `storage` under the prefix, starts `%PDF-`, is stored as `application/pdf` and hashes to the returned `sha256`. Run against `FakeDocgen` with files, here with `pdfFixture` and in `@infrabyx/export` with `toPdf`. Re-exports the `FakeDocgenFiles`, `FakeDocgenRenderers`, `FakeDocgenDocument` and `FakeDocgenPdfOptions` types.

### Patch Changes

- Updated dependencies [2769b78]
- Updated dependencies [5aba118]
- Updated dependencies [2a0ea72]
- Updated dependencies [86f3d6e]
- Updated dependencies [25ba32e]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [c4e2d65]
- Updated dependencies [01f9313]
- Updated dependencies [af54ffe]
- Updated dependencies [b909f64]
- Updated dependencies [200a8a4]
  - @infrabyx/config@1.24.0
  - @infrabyx/contracts@1.46.0
  - @infrabyx/crypto@1.14.0
  - @infrabyx/fakes@1.10.0
  - @infrabyx/audit@1.12.0
  - @infrabyx/seed@1.0.56
  - @infrabyx/tenancy@1.23.1

## 1.31.0

### Minor Changes

- aa0e0e8: The lender contract case on `LoanDisbursed` now requires at least one of `application_id` and `lsp_application_ref`, each naming the application submitted (Udofin PR-UDF-061 finding (i); R1-D-256). A lender endpoint that sent neither passed before and is now refused by this case; the event schema itself still accepts it.
- 36ab734: ESIGN contract support for PR-UDF-070 (R1-D-251). The Leegality and Digio stubs return a real PAdES file signed once per signer in signing order by a throwaway CA (`esignStubAuthority()`), with `signerCertificate(documentId, n)` and `pdfMode` (`"pades"` or `"plain"`) hooks; the stub HTTP server sends byte bodies unchanged. `esignFakeCases()` gains signer-certificate and multi-document cases, and `esignFakeStorageCases(storage)` checks `FakeEsign({ storage })`: the signed PDF and chains in STORAGE, the document's hash check, the failure and certificate hooks, and multi-document writes. Re-exports the `FakeEsignOptions` and `FakeEsignSignedObject` types.
- 0598167: The lender contract case on the signed execution pack also checks each stamp certificate's `certificate_document_id` against the rule of R1-D-258 (Udofin PR-UDF-075 (4)): a shared document of the same application and, when the pack lists it, not stamp-required and not itself stamped. A lender endpoint that shared the certificate under another application passed before and fails now.

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [aa0e0e8]
- Updated dependencies [beca045]
- Updated dependencies [5b1257d]
- Updated dependencies [199c930]
- Updated dependencies [27057c2]
- Updated dependencies [2a00cc7]
- Updated dependencies [a107b8d]
- Updated dependencies [a702fdc]
- Updated dependencies [f3293a2]
- Updated dependencies [0598167]
  - @infrabyx/contracts@1.45.0
  - @infrabyx/fakes@1.9.0
  - @infrabyx/crypto@1.13.0
  - @infrabyx/tenancy@1.23.0
  - @infrabyx/audit@1.11.9
  - @infrabyx/config@1.23.1
  - @infrabyx/seed@1.0.55

## 1.30.0

### Minor Changes

- f408dec: AA_FIU to STATEMENT_ANALYSIS by reference (Udofin PR-UDF-065; R1-D-243). New `aaStatementAnalysisJoinCases(fixtures)`: contract cases for a STATEMENT_ANALYSIS adapter fed by an Account Aggregator over the same STORAGE (`FakeAccountAggregator` by default): the AA's FI payloads are REGULATED objects under IPB-01-27 keys whose bytes match their SHA-256, the analysis reads them by reference into a REGULATED report, a payload altered or removed after the fetch is refused (`hash_mismatch`, `input_missing`) before any analyser call, and so are a payload outside the REGULATED class (`residency`), a key outside IPB-01-27 and an AA fetch to a prefix outside it. `accountAggregatorContractCases` now checks that every payload's `storageKey` is an IPB-01-27 key, and, when the fixtures give the new optional `storageOf`, reads each payload back (REGULATED, bytes matching its SHA-256). Re-exports `fakeFiPayload`.
- 15bd11d: The no-Aadhaar sweep closes the gaps Udofin found (PR-UDF-063, R1-D-242). Stricter by default; each looser reading is opt-in.

  - **Behaviour change, `infrabyx-aadhaar-scan`:** it now exits **2** (fail closed) when it reads no file at all (empty directories, only skipped directories, or every file skipped as binary, too large or a symbolic link), and when a file cannot be read (before: 0, or 1 on a read error). Exit statuses: 0 nothing found, 1 a find, 2 nothing proven (usage error, nothing read, read error). New `--help`, and `--allow e164_in,decimal` (repeatable; default none) to let those look-alikes through.
  - **Behaviour change, `scanDatabaseForAadhaar`:** it reads every column of every type (numbers, arrays, `json` as written, `jsonb`, composites, `bytea` as hex and decoded), not only text-like ones, and of every table; it reports a column or JSON field named like an Aadhaar carrier (`aadhaar_number`, `uid_token`, `uid`, ...; `isAadhaarFieldName`) that holds a value as a `FIELD` find (`masked: "(value withheld)"`, `field` the JSON key path), whatever the value. It rejects with `AadhaarScanEmptyError` when it reads no table or no row (`allowEmpty: true` to pass), and with `AadhaarScanLimitError` past `maxRows` (default `AADHAAR_DB_SCAN_MAX_ROWS`, 100 000) rather than pass a partial read. Expect new finds in a suite whose database holds 12-digit numbers in numeric columns or uses a column named `uid`; skip a legitimate column with `skip: ["schema.table.column"]`.
  - New `sweepDatabaseForAadhaar` returns `{ finds, tables, rows }`; `allow` on every scan option.
  - A UUID is blanked only when it stands alone: digits glued to it (a letter or digit next to it, or a four-digit group joined by one space or hyphen) are read as the rule reads them.
  - `TestDatabase.end()` is idempotent: a second call, later or concurrent, returns the first call's promise, so `beforeDrop` and the drop run once.

- b5cfaa1: `TEST_IMAGES.verapdf`: the veraPDF CLI 1.30.3 image pinned by digest (pushed 27 Oct 2026), for PDF/A and PDF/UA validation in integration suites (PR-FBX-52, R1-D-248). It carries a JVM, so `withJvmMitigation("verapdf")` sets the CVE-2026-114938 flag on `JAVA_OPTS` (R1-D-192).
- b51381a: PR-UDF-054 (E8; R1-D-245): `estampRecordContractCases(fixtures)`, the contract cases of ESTAMP's optional `recordCertificate` (declared, REGULATED and IN; once per key, read back, attached to one document, evidence that parses as `PackStampEvidence`; a certificate used once; the shared refusals), with `StampRecordFixtures`, `BoughtStamp` and `fakeStampRecordFixtures()`. Stubs `startShcilEstampStub()` and `startDigioEstampStub()` answer a read-back of a certificate the RE bought (stub-shaped, to confirm against the sandboxes); neither has a purchase route. Additive.

### Patch Changes

- Updated dependencies [674b8db]
- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [373c28c]
- Updated dependencies [461fe2c]
  - @infrabyx/fakes@1.8.0
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0
  - @infrabyx/audit@1.11.8
  - @infrabyx/seed@1.0.54
  - @infrabyx/tenancy@1.22.2

## 1.29.0

### Minor Changes

- f0edee3: Named tenant key status (Udofin PR-UDF-068; R1-D-239). `contracts`: optional `StoragePort.keyRefStatus(tenantId, keyRef, { bucketClass, compartment?, describeKey? })` answering `{ status: "resolves", keyState? }` or `{ status: "refused", reason, keyState? }` with a write's refusal label or `storage_key_unavailable`, never a key id; `STORAGE_KEY_STATES`, `STORAGE_KEY_UNAVAILABLE`, `isValidStorageTenantId` and `storageKeyRefStatusRefusal`. `connectors`: `S3Storage.keyRefStatus` runs the write's own checks and, with `describeKey`, one read-only KMS `DescribeKey` (a key that is not `Enabled`, or that the role may not describe, answers `storage_key_unavailable`); `MinioStorage` declares it `unsupported`. `fakes`: `MemoryStorage.keyRefStatus` and a `keyStates` option. `testing`: a STORAGE built-in contract case. Read-only, not ledgered; no setting, no migration.
- 2d2729b: Named tenant keys in QUARANTINE (Udofin PR-UDF-066; R1-D-240). `contracts`: `NAMED_KEY_CLASSES` now includes `QUARANTINE`, so a lender's upload can be written under the lender's key (by `keyRef` or a prefix map) before its scan; `AUDIT`, `GENERAL` and `PUBLIC_ASSETS` still refuse a reference. New `promotedObjectMeta(from, to)` carries the reference into the clean write after the scan, so the copy is under that reference's key at the clean location or refused, never under the clean class's key. `connectors`: the `s3` adapter applies the same separation rules in `QUARANTINE`; the AV adapter's workload needs `kms:Decrypt` on each such key, and a read it may not decrypt keeps the file quarantined (`ERROR`). `testing`: a STORAGE built-in contract case for the upload and its promotion. No setting, no migration, no IAM change.

### Patch Changes

- 79839c1: `lenderContractCases` reads each message for Aadhaar-like numbers the way the repository sweep does (`scanTextForAadhaar`): UUIDs, such as the envelope `id`, are blanked first (R1-D-247). Before, a random UUID whose middle groups were all digits could read as a grouped twelve-digit number with a valid check digit, so the case failed at random, about once in a few runs of the full journey. Nothing else in the cases changes.
- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/fakes@1.7.0
  - @infrabyx/audit@1.11.7
  - @infrabyx/config@1.22.3
  - @infrabyx/seed@1.0.53
  - @infrabyx/tenancy@1.22.1

## 1.28.0

### Minor Changes

- 4e02974: Lender contract cases for PR-UDF-061 items 12 to 17 (R1-D-236): the envelope `subject` is the aggregate id and `seq` counts per subject from 1, also with two applications interleaved; the signed `ExecutionPackIssued` follows the acceptance, names the accepted KFS and lists the CF para 9(3) set of shared documents; a business-purpose loan's pack declares the wilful-defaulter covenant; the KFS and the sanction letter name their shared file by id and version; `CoolingOffExitAnswered` verifies as a regulated message; a v2 document JWS binds the type, media type, size and application; the retrieval answer's size matches the bytes. The document cases now accept the application first (the pack follows the acceptance). `lspEvent` sets `subject` to the aggregate id and counts `seq` per subject unless `seq` is given.

### Patch Changes

- Updated dependencies [206b3c1]
- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [fe2bcf7]
- Updated dependencies [dbb08e6]
  - @infrabyx/tenancy@1.22.0
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/fakes@1.6.0
  - @infrabyx/audit@1.11.6
  - @infrabyx/seed@1.0.52
  - @infrabyx/config@1.22.2

## 1.27.0

### Minor Changes

- 98c9416: Udofin's `udf_ext` v1 list (PR-UDF-061; R1-D-232), all optional and additive. Products can drop each extension field as they adopt this release (guide §7dn).

  `contracts/events`:

  - **Offers:** `monthly_instalment_paise` (agrees with a `MONTHLY` `monthly_instalment`), `penal_charges_text` and `kfs_url` (`https`).
  - **Product codes:** `PRODUCT_CODE_PATTERN` (`^[A-Z][A-Z0-9_]{1,15}$`, two characters allowed) on `EligibilityCheckRequest` and `ApplicationSubmitted`, beside every code taken before.
  - **`ApplicationSubmitted`:** `offer_ref`, `product_code`, `request`, `economic_profile`, `household.monthly_household_income_paise` and `is_microfinance`, `kyc`, `credit_data_modes` and `consent_purposes` (each naming one of `consents`).
  - **`BorrowerAccepted`:** `lsp_application_ref`, `kfs_version`, `kfs_sha256`, `acknowledged_at` and `device_ref`.
  - **`CoolingOffExitRequested`:** `lsp_application_ref`.
  - **New event `CoolingOffExitAnswered`** (`in.infrabyx.servicing.CoolingOffExitAnswered.v1`, FX → UD, key `(loan_id, exit_ref)`): the exit amount, a payment instruction in words with no link, the lender's reference and the time. It is not signed until the Specification lists it; signing is proposed in PR-047 §5.
  - **`ApplicationStatusChanged`:** `status_text`.
  - **`DecisionMade`:** `reason_texts`.
  - **`KFSIssued`:** `issued_at`, `language`, `document_ref`, `tenor_days`, `cash_flows` (`KfsInstalment`), `charges` (`KfsCharge`, `KFS_CHARGE_PAYEES`, `KFS_CHARGE_RECURRENCES`), `cooling_off_days`, `exit_terms`, `nodal_gro`, `co_lending` and `lsp_recovery_agent` (`KFS_AGENT_ROLES`); the Annex shapes are [VERIFY] against the RBI KFS format.
  - **`SanctionLetterIssued`:** `document_ref`.
  - **`LoanDisbursed`:** `application_id` and `disbursed_at`.

  `fakes`: `FakeLender` sends every field. It refuses an `offer_ref` it never made (`offer_unknown`) and an acceptance of another KFS version, hash or application (`kfs_mismatch`, `application_mismatch`), and answers the first exit request once with `CoolingOffExitAnswered`.

  `testing`: seven lender contract cases.

  No setting, no migration.

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/fakes@1.5.0
  - @infrabyx/audit@1.11.5
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2
  - @infrabyx/seed@1.0.51
  - @infrabyx/tenancy@1.21.4

## 1.26.0

### Minor Changes

- 053e16a: Borrower email with byte-identical attachments and a delivery receipt, and the verified email (Udofin PR-UDF-055; R1-D-224). `contracts`: `NotificationRequest.attachments` (`NotificationAttachment`: STORAGE key, SHA-256, file name, PDF, PNG or JPEG; at most 10), `DeliveryRecord.vendorRef` and `DeliveryRecord.attachments` (the receipt), `EmailMessage.files` (`EmailAttachment`: verified bytes, sent unchanged, only to an adapter with `attachments: "native"`), `EMAIL_ATTACHMENT_LIMITS`, `EMAIL_ATTACHMENT_MEDIA_TYPES`, `emailAttachmentTypeOf`, `attachmentExtensionFits`; optional `CustomerIdentityPort.startEmailVerification`, `confirmEmailVerification` and `verifiedEmail` (`VerifiedCustomerEmail`). `config`: the settings `ntf.email.attachments.enabled` (tenant), `ntf.email.attachments.confidential` and `int.identity.customer.email_capture.enabled` (platform), all off. `notify`: attachments read from STORAGE at send and checked (class, type, SHA-256, 10 MiB) before the adapter; the receipt in `deliveryStatus`; migration `0008_email_attachments` (two nullable columns; expand-only). `connectors`: `ses` and `brevo` take `files` and check each SHA-256 again; the verified-email capture in the customer IDENTITY adapters (`emailCapture` option, `readCustomerEmailCapture`, `CustomerAuthStore.saveVerifiedEmail` and `verifiedEmail`, optional); migration `0015_customer_verified_email` (expand-only). `testing`: the SES and Brevo stubs record each attachment's SHA-256. Everything is off by default; nothing existing changes. Apply `notify/0008` and `connectors/0015` before turning either feature on.
- ce8ca22: Owner answers of 20 Nov 10:50 (R1-D-229), all optional and additive. `contracts/events`: `KfsIssuedData.loan_amount_paise` (the KFS "Loan amount", integer paise, distinct from the net disbursed amount; PR-UDF-051); `ExecutionPackManifest.disbursement_clause { document_id, page_or_clause_ref, amount_stated_paise }`, whose document must be in the pack (PR-UDF-053); `SecurityIncidentNotifiedData.cert_in_category` (`CERT_IN_INCIDENT_CATEGORIES`, CERT-In Directions Annexure I) and `cert_in_report_by` (at most `detected_at` + 6 h), with `certInReportBy(noticedAt)` and `CERT_IN_REPORT_WINDOW_MS`, carried by `securityIncidentClockCopy` (PR-FBX-51, #159 (a)). `connectors`: a `tenantNamedKmsKeyIds` value may be `{ keyId, bucketKey?: boolean }` (`NamedKmsKey`); `bucketKey: false` writes and presigned uploads under that reference with S3 Bucket Keys off (a KMS request per object operation); the string form is unchanged, Bucket Keys on (PR-UDF-058, #165 (3)). `fakes`: `FakeLender` sends the KFS loan amount and the manifest's disbursement clause. `testing`: two lender contract cases for them; the GRC incident case sends the CERT-In fields.
- b135555: No-cache presigned downloads (Udofin PR-UDF-060; R1-D-230). `connectors`: a presigned `get` of a `REGULATED` or `CONFIDENTIAL` object (compartments included), on `s3` and `minio`, signs the response overrides `response-cache-control=no-store, private` and `response-expires=Thu, 01 Jan 1970 00:00:00 GMT`, so the store answers with `Cache-Control: no-store, private` and a past `Expires` and devices and webviews keep no copy; the overrides follow the bucket the URL reads from and cannot be dropped by a caller. Other classes and upload URLs are unchanged. S3 has no `Pragma` override: `Cache-Control: no-store` supersedes it for HTTP/1.1 clients. `contracts`: `NO_CACHE_PRESIGN_CLASSES`, `PRESIGN_NO_CACHE` and `presignNoCache`. `fakes`: `MemoryStorage` adds the same parameters to its download URLs. `testing`: a STORAGE contract case checks the URL and, on HTTP stores, the headers returned. No setting, no migration.
- 1ffb012: Owner's addendum of 20 Nov 13:10 (R1-D-231), all optional and additive. `contracts/events`: the shared offer schema is exported as `OriginationOffer` and takes `monthly_instalment { amount_paise, frequency }` (`INSTALMENT_FREQUENCIES`), `penal_charges` (`PenalCharge`, at most 20: a basis code, exactly one of `rate_bp` or `amount_paise`, a description; `PENAL_CHARGE_BASES`, [VERIFY] against RBI's Penal Charges directions) and `kfs_link { document_id, version? }` (a document reference, never a URL) (PR-UDF-051); each `ExecutionPackManifest.documents[]` item takes `stamp_evidence` (`StampEvidence`: `STAMP_EVIDENCE_MODES` `ESTAMP`, `PAPER`, `FRANKING`, State, certificate number, duty in paise, stamped document SHA-256, optional vendor reference; `STAMP_EVIDENCE_MODE_OF` maps the pack-level `STAMP_MODES`) and `not_stampable` with `not_stampable_reason`, refused with stamp evidence or `stamp_required: true` (PR-UDF-053). `fakes`: `FakeLender`'s offers carry an EMI and a penal charge, its sanctioned offer a KFS link, its loan agreement stamp evidence and its KFS `not_stampable`. `testing`: two lender contract cases for them.

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/config@1.22.0
  - @infrabyx/fakes@1.4.0
  - @infrabyx/audit@1.11.4
  - @infrabyx/crypto@1.9.1
  - @infrabyx/seed@1.0.50
  - @infrabyx/tenancy@1.21.3

## 1.25.0

### Minor Changes

- 5fd012a: Documents by reference, the eSign and eStamp evidence and the lender execution-pack manifest (Udofin PR-UDF-053; R1-D-219). `contracts/events`: `DocumentSharedData` and `DOCUMENT_EVENTS` (Ecosystem Specification §6.13), `DocumentRetrieval` for `GET /v1/documents/{id}` (an India-hosted `https` URL valid at most 15 minutes, `DOCUMENT_URL_MAX_TTL_SECONDS`), `ESignCompletedData` and `EStampCompletedData` (§6.2, signed; added to `ORIGINATION_EVENTS`, so `ORIGINATION_REGULATED` now lists six), and `ExecutionPackManifest` (documents and kinds, execution mode, stamp details, summary-box page, covenant declaration, countersignature rule), shared as a document of type `EXECUTION_PACK_MANIFEST` until the Specification names a carrier (platform request PR-047). `crypto`: `signDocumentJws` and `verifyDocumentJws`, the C-22 detached JWS (`typ: ipb-document+jws`) over `{ document_id, version, sha256 }`. `fakes`: `FakeLender` shares the KFS, sanction letter, loan agreement and manifest after a sanction (`sharedDocuments()`, `getDocument`, `fetchDocument`, `executionPack`) and takes the LSP's signed `ESignCompleted` and `EStampCompleted` (`eSignCompleted`, `eStampCompleted`), verified against the new `lspKeys` option; `outbox()` is unchanged. `testing`: `lspSigner()` and four more `lenderContractCases({ lsp })`. Nothing existing changes meaning.
- 3b57c29: The GRC port and the §6.15 GRC events (Finbyx PR-FBX-51; R1-D-220; ADR-0013). `contracts/events` adds the v1 data schemas `ControlTestResultPublishedData`, `ComplianceIssueRaisedData`, `ReturnStatusUpdatedData`, `PolicyAttestedData` and `SecurityIncidentNotifiedData` with their type constants (`in.infrabyx.grc.<Event>.v1`) and enums, `GRC_EVENTS` (type, schema, idempotency fields, direction, regulated; with `EvidenceSubmitted` and `ObligationPublished`), `grcIdempotencyKey`, `grcPersonalDataProblems` (every schema refuses an Aadhaar-like number or a PAN anywhere in the data), `GRC_MASKED_ID`, `RETURN_PERIOD` and `securityIncidentClockCopy` (the OH13 copy). `contracts/ports` adds `GrcPort` on the Ecosystem Spec §9.2 generic connector contract: `listObligations({ updatedSince?, cursor?, limit? }, call?)` → `{ items: GrcObligation[], nextCursor? }` and `publishControlTestResult`, `submitEvidence`, `raiseIssue`, `notifyIncident`, `updateReturnStatus`, `recordPolicyAttestation` (the event data, `call?`) → `GrcReceipt`, with `GRC_POST_METHODS`, `GRC_REFUSALS`, `grcRefusal`, `assertGrcClass`, `prepareGrcPost`, `prepareGrcObligationQuery` and the catalogue entry (tier 2, `int.grc.`, in `R1_PORTS`). Every POST is keyed (the caller's key, else the event's own); the same key and body answer the same receipt, another body is `IPB-PORT-004`; incident updates are taken in `update_seq` order (`out_of_order`); a call above CONFIDENTIAL and any personal data are `IPB-PORT-003`. `config` registers `int.grc.generic.enabled` (false) and `int.grc.generic.host` (empty). `connectors` adds `@infrabyx/connectors/grc`: `GenericGrc` (`generic-grc`), the §9.2 REST contract to one configured host with a bearer token from SECRETS, stub-shaped where §9.2 is silent, off and unproven; its router method table and exit entry. `fakes` adds `FakeGrc`, `GrcFixtures` and `grcFakeFixtures`; `testing` adds `grcContractCases`, `grcSamples`, `grcObligations` and `startGrcStub`. No migration; nothing existing changes.
- 4d509e6: STORAGE puts under a named tenant key (Udofin PR-UDF-058; R1-D-227), so a vault keeps each lender's files under that lender's own KMS key. `contracts/ports`: optional `ObjectMeta.keyRef` and `PresignOptions.keyRef` (a reference such as `lender:<id>`, never a key id), `isValidStorageKeyRef`, `NAMED_KEY_CLASSES` (`CONFIDENTIAL`, `REGULATED`), `STORAGE_KEY_REF_META`, `STORAGE_KEY_REF_REFUSALS` and `resolveStorageKeyRef`. `connectors`: `S3StorageOptions.tenantNamedKmsKeyIds` and `tenantKeyRefPrefixes`; a named write is encrypted under the resolved key, records the reference (`get` returns `meta.keyRef`), and is refused (never sent under the class key) for an unknown, malformed, misplaced, shared or changed reference or for a tenant with its own CMK; a disabled or revoked named key reads as `IPB-KMS-001` `storage_key_unavailable` (failures of objects under platform keys are unchanged); `minio` refuses a reference as `unsupported`. `fakes`: `MemoryStorage(now, { keyRefs, keyRefPrefixes })` records the reference (none known by default). `testing`: a built-in STORAGE contract case for named keys; a STORAGE adapter outside the platform either configures `lender:contract` and `lender:contract-b` for tenant `tnt_contract` in `REGULATED` in its contract leg or declares `put.keyRef` unsupported. Writes without a reference are unchanged.

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/fakes@1.3.0
  - @infrabyx/config@1.21.0
  - @infrabyx/audit@1.11.3
  - @infrabyx/seed@1.0.49
  - @infrabyx/tenancy@1.21.2

## 1.24.0

### Minor Changes

- 3c4b588: The origination contract of Ecosystem Specification §6.2 and §6.3 and a mock lender (Udofin PR-UDF-051; R1-D-217). `contracts/events`: `EligibilityCheckRequest` and `EligibilityCheckAnswer` for the synchronous `POST /v1/eligibility-checks` (3 s budget, `lender_unavailable` past it), the v1 data schemas of `ApplicationSubmitted`, `ApplicationStatusChanged`, `AdditionalInfoRequested`, `DecisionMade`, `KFSIssued`, `SanctionLetterIssued`, `BorrowerAccepted`, `CoolingOffExitRequested` and `LoanDisbursed`, `ORIGINATION_EVENTS` (type, schema, idempotency fields, direction, regulated), `ORIGINATION_REGULATED` and `originationIdempotencyKey`. `crypto`: `localRegulatedSigner(kid)`, an ES256 signer on an in-memory key for tests and fakes only. `fakes`: `FakeLender`, which answers the calls, emits the journey's envelopes and signs the regulated ones (`keys` to verify), with `script` and `outbox` hooks. `testing`: `lenderContractCases()` and `lspEvent()`. Nothing existing changes.

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/fakes@1.2.0
  - @infrabyx/audit@1.11.2
  - @infrabyx/config@1.20.1
  - @infrabyx/seed@1.0.48
  - @infrabyx/tenancy@1.21.1

## 1.23.0

### Minor Changes

- 82dc7ef: The AA consent's FIU check, approval link and product reference (Udofin PR-UDF-050; R1-D-204). `contracts`: `AaConsentRequest.fiuId?` (the FIU the consent is for, `AA_FIU_ID_REGEX`) and `AaConsentRequest.consentArtefact?` (the product's own `{ kind, id }`, R1-D-203; `consentRef` is unchanged, the required `cpr_` string); `AaConsent.fiuId?` (the FIU the AA reports) and `AaConsent.approvalUrl?` (the AA's customer approval page, only while PENDING); `aaFiuMismatch`, `AA_FIU_MISMATCH` (`fiu_mismatch`), `aaApprovalUrlAllowed` (`https:`, no user information, an exact listed host, and no 12-digit run or Aadhaar-like number once every RFC 9562 UUID is set aside, so an id whose last group is all digits is accepted; owner answer #154), `RFC9562_UUID`, `isRfc9562Uuid` and `AA_APPROVAL_URL_REFUSED` (`approval_url_not_allowed`). When a request names a FIU, a consent the AA reports for another FIU, or for none, is refused `IPB-PORT-001` `fiu_mismatch` (definite) before anything is kept or returned, and so is every later read-back (`consentStatus`, `revoke`, `fetch`, `handleWebhook`); a request without `fiuId` is compared with nothing, as before. `connectors` (`SetuAccountAggregator`): reads the FIU from the consent read-back's `detail.FIU.id`, keeps the asked FIU in `SetuConsentRecord.fiuId`, answers Setu's link as `approvalUrl` while PENDING only after `aaApprovalUrlAllowed` against the new `approvalHosts` option (default Setu's two hosts), reads the consent back before keeping its record so a refused one leaves none, and deprecates `approvalUrl(consentId)`. `fakes` (`FakeAccountAggregator({ fiuId?, approvalHost? })`) reports its own FIU (`fake-fiu`) and a letters-only link while PENDING, with `reportFiu` and `consentsKept` test hooks; `AccountAggregatorFixtures` gains optional `fiuId` and `reportFiu`. `testing` adds the AA contract cases (calls with and without a consent artefact, the FIU refusals, the link only while PENDING, an Aadhaar-like sweep) and the Setu stub's `fiuId`, `reportFiu`, `linkBase` and `nextConsentId` hooks (its ids are any random UUID, an all-digit last group included).
- 1cdbf0f: Aadhaar offline verification names its form (Udofin PR-UDF-039; R1-D-190). `AadhaarOfflineCheck.kind` (`AADHAAR_OFFLINE_KINDS`: `xml_zip`, the default, or `secure_qr`): the ZIP needs its share code, a Secure QR is refused with one; `AadhaarOfflineResult.kind` echoes it. The contract states the stored-object SHA-256 check before any parse or vendor call (`hash_mismatch`) and that no field carries more than the last four digits. Digio refuses `secure_qr` as `unsupported` until its path is checked against UIDAI's Secure QR specification; the fake verifies both forms. `kycContractCases` gains the case.
- 2f9d3f8: Aadhaar OTP e-KYC for a notified reporting entity (Udofin PR-UDF-041; R1-D-194). `KycPort.aadhaarOtpRequest({ uid, uidKind, consent }, call)` returns `{ txn, expiresAt }` with the evidence and `aadhaarOtpVerify({ txn, otp }, call)` returns `{ ekyc, signatureValid, uidLast4 }` with the evidence; both optional on the interface, provided by `FakeKyc`, `DigioKyc`, `IdfyKyc` and `kycMethodRouter` (the new `aadhaar_otp` method). Every call is refused `not_configured` before any vendor call unless the adapter is built with `notifiedEntity: true`. `contracts` adds `AadhaarOtpRequest`, `AadhaarOtpVerify`, `AADHAAR_UID_KINDS`, `AADHAAR_OTP_REFUSALS` (`uid_invalid`, `mobile_not_linked`, `otp_invalid`, `otp_expired`, `not_configured`) and `aadhaarUidValid` (12-digit Aadhaar number with first digit 2 to 9, or 16-digit VID, each with the Verhoeff check; grouped forms refused). The e-KYC response is written to the adapter's STORAGE; one that carries a full number is refused `ekyc_holds_number`. `aadhaarOtpVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer, the same key with another code or transaction is `IPB-PORT-004`. `connectors` adds `AadhaarOtpVerifyStore`, `PgAadhaarOtpVerifyStore`, `MemoryAadhaarOtpVerifyStore` and the migration `0011_kyc_aadhaar_otp_verify.sql` (`connectors.kyc_aadhaar_otp_verify`, forced RLS); `IdfyKyc` gains `currentTenant`. `fakes` adds `FAKE_AADHAAR_OTP`, `syntheticUid`, `AadhaarOtpFixtures` and `KycFixtures.aadhaarOtp`; `testing` adds five contract cases and the Digio and IDfy stubs' Aadhaar OTP.
- b0e0b72: One no-Aadhaar rule, its scanner and a test-database sweep (Udofin PR-UDF-042; R1-D-195). `contracts` adds the subpath `@infrabyx/contracts/aadhaar`: `findAadhaarLike(text, { letters? })` returns `{ kind: "AADHAAR" | "VID", start, end, masked }` for each 12-digit Aadhaar number (first digit 2 to 9, Verhoeff) and 16-digit VID (Verhoeff), plain or grouped in fours, bounded by a non-digit (a letter or `+` is a boundary; `letters: "join"` makes a letter part of the run), masked to the last four digits; also `holdsAadhaarLike` and `AADHAAR_LIKE_KINDS`. `verhoeffValid` moves there and is re-exported unchanged from the root and `./search-refusal`. `testing` adds `startPostgres({ beforeDrop(admin) })` (run by `end()` before the drop; a throwing hook still drops the database, then `end()` rejects with its error), the `infrabyx-aadhaar-scan` bin (exit 1 on a find, 0 on none, 2 on a usage error; masked output only), and `scanTextForAadhaar`, `scanPathsForAadhaar` and `scanDatabaseForAadhaar` (also as `@infrabyx/testing/aadhaar-scan`). `ai`'s scrubber uses the shared rule for its AADHAAR detector: a 16-digit VID is now tokenised as `AADHAAR`, and twelve digits right after a `+` are no longer missed; `verhoeffValid` keeps its behaviour. `connectors`' e-KYC check (`holdsAadhaarNumber`) uses the shared rule with `letters: "join"` and now also refuses a grouped number.
- 9e626ef: Bank account checks by mode, keyed retries and the penny-drop funding statement (Udofin PR-UDF-043; R1-D-196). `BankAccountCheck` gains an optional `mode` (`"pennyless"` or `"penny_drop"`, `BANK_ACCOUNT_MODES`) and `BankAccountResult` an optional `mode` (the mode used; always set by the platform's adapters and the fake). An adapter that cannot honour the mode asked refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`BANK_ACCOUNT_MODE_UNSUPPORTED`) before any vendor call, never falling back to another mode; omitted, the adapter's configured mode is used and reported. `bankAccountVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer with no vendor call, and the same key with another account, IFSC, name or mode is `IPB-PORT-004`; a keyed penny drop whose first call did not finish is never sent again (`pending_unresolved`). The status set is unchanged (`BANK_ACCOUNT_STATUSES`). `contracts` adds `KYC_ADAPTER_FUNDING` and `kycAdapterFunding(adapter)`: per adapter, who funds a penny drop (`provider`, `tenant` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until verified. `DigioKyc` and `IdfyKyc` now provide pennyless bank account checks (stub-shaped, adapters off) and refuse a penny drop `mode_unsupported`; `connectors` adds `BankAccountVerifyStore`, `PgBankAccountVerifyStore`, `MemoryBankAccountVerifyStore`, `keyedBankAccountVerify` and the migration `0012_kyc_bank_account_verify.sql` (`connectors.kyc_bank_account_verify`, forced RLS); `kycMethodRouter` moves a check past an adapter that refuses `mode_unsupported`, but not a keyed check or a penny drop past an unavailable one; the router's breaker no longer counts `mode_unsupported`. `FakeKyc` honours both modes (options `bankAccountModes`, `bankAccountMode`) and counts `bankAccountVendorCalls`; `fakes` adds `KycFixtures.bankAccount` (`BankAccountFixtures`); `testing` adds four contract cases and the Digio and IDfy stubs' bank accounts.
- aac1c2c: A product's own consent artefact beside the bureau consent receipt (Udofin PR-UDF-049; R1-D-203, owner answer #153). `BureauPullRequest.consentRef` is unchanged (the required `cpr_<ULID>` string), so no caller or adapter outside the platform needs a change. New optional `BureauPullRequest.consentArtefact: { kind, id }`, the product's own purpose-consent artefact for the same pull, and `BureauReport.consentArtefact?`, echoed only when the request carried one (an answer to a pull without it is exactly as before). `contracts` adds `ports/consent-ref`: `ConsentReceiptRef` (the `cpr_` string), `ConsentArtefact` (strict `{ kind, id }`: `kind` one to four dot-separated `[a-z][a-z0-9_]*` segments, 3 to 64 characters, `cpr` and `cns` reserved; `id` 3 to 128 characters of `[A-Za-z0-9._-]`, not a platform `cpr_`/`cns_` id; neither may hold a standalone run of 10 or more digits, an Aadhaar-like number (`findAadhaarLike`) or a standalone PAN-shaped run; each refusal a fixed label from `CONSENT_ARTEFACT_REFUSALS`), `consentArtefactProblem`, `consentInForce` (the artefact as `<kind>:<id>` when present, else `consentRef`) and `consentEcho`. The platform checks an artefact's shape only; the product asserts the consent behind it. Neither is sent to the CIC. `fakes` (`FakeCreditBureau`) and `connectors` (`CibilBureau`, whose pull record keeps `consentArtefact?` beside `consentRef`) accept and echo both; `testing` adds contract cases for calls with and without an artefact and the refusals, `contractConsentArtefact` and `malformedConsentArtefacts`.
- d58d5f0: DigiLocker start, document evidence and idempotent pulls (Udofin PR-UDF-040; R1-D-193). `KycPort.startDigilocker({ docTypes, returnUrl }, call)` returns `{ consentSession, signInUrl, expiresAt }` with the evidence; optional on the interface, provided by `FakeKyc`, `DigioKyc` and `kycMethodRouter`, refused `unsupported` by `IdfyKyc`. The return address must pass `digilockerReturnUrlAllowed` (`https:`, no user information, no 12-digit run, a host on the adapter's `digilockerReturnHosts`), else `return_url_not_allowed`. `DigilockerDocument` gains `evidence` and `signatureValid` (`null` when the vendor does not report it). `digilockerPull` is idempotent on `call.idempotencyKey` for 24 hours: a retry returns the stored documents instead of `consent_used`, the same key with another session or other types is `IPB-PORT-004`. `connectors` adds `DigilockerPullStore`, `PgDigilockerPullStore` and `MemoryDigilockerPullStore` and the migration `0010_kyc_digilocker_pull.sql` (`connectors.kyc_digilocker_pull`, forced RLS); the Digio stub gains the start and `completeDigilocker`; `kycContractCases` gains three cases and `KycFixtures.digilockerReturnUrl`.
- 7d70042: CVE-2026-114938 ("Java4Shell", CRITICAL; owner answer #143, R1-D-192): every test image that carries an OpenJDK JVM now starts with `-XX:-UseBASE64Intrinsics`, the HotSpot Base64 intrinsic off on every host whatever its CPU. `startService` appends it last to Keycloak's `JAVA_OPTS_APPEND` and to `JAVA_TOOL_OPTIONS` for Gotenberg (pdftk) and LocalStack, after any value you pass. New exports: `JVM_BASE64_INTRINSIC_OFF`, `TEST_IMAGE_JVM_OPTIONS_VAR` and `withJvmMitigation(name, env)`, for products that start these images themselves.

  **Products, act now (product guide §7cp):** run the platform's mitigated Keycloak customer image (`infra/keycloak/customer-otp`, rebuilt from this release, entrypoint kept), or set the flag yourselves so that `JAVA_OPTS_APPEND` ends with `-XX:-UseBASE64Intrinsics` on every Keycloak node (cluster, failover and rolling-update nodes, and the `kc.sh build` step); set it for Gotenberg (`JAVA_TOOL_OPTIONS`) and OpenSearch (`OPENSEARCH_JAVA_OPTS`) too; check the live JVM with `jcmd <pid> VM.flags -all`; and check your own image scans. The platform's waiver OWNER-WAIVER-CRIT-01 covers only the pinned Keycloak 26.8.2-0 base's OpenJDK build, only while the mitigation test passes, and ends on 15 Dec 2026 at the latest.

- dbaecff: V-CIP webhooks verified without a vendor call (Udofin PR-UDF-046; R1-D-199). `KycPort.verifyWebhook(rawBody, headers, meta?) → { eventId, vcipId, receivedAt }` (`KycWebhookReceipt`), optional on the interface, checks a webhook's size, signature, window and replay only, with no vendor call and no read-back, so a product answers 401 to an unverified event, records `eventId` in its module inbox, acknowledges within 2 s and reads the session back with `vcipStatus` from its queue (IPB-10-27). `handleWebhook` keeps its signature and, where `verifyWebhook` exists, is `verifyWebhook` and then `vcipStatus`. `contracts` adds `verifyKycWebhookWith` (the order: the body's size, at most `KYC_WEBHOOK_MAX_BODY_BYTES` (64 KiB) before anything is read; the Standard Webhooks headers; the signature and `KYC_WEBHOOK_TOLERANCE_SECONDS` (300) window; the replay claim on the delivery's id and timestamp; then the session id), `KYC_WEBHOOK_REFUSALS` (`body_too_large`, `signature_invalid`, `timestamp_stale`, `event_replayed`; `IPB-API-018`, definite), `kycWebhookRefused`, `KYC_WEBHOOK_MALFORMED` (`IPB-PORT-001` for a verified event naming no session) and `KycWebhookReplayStore`. `crypto` adds `verifyStandardWebhook` (C-13: HMAC-SHA-256 over `<id>.<timestamp>.<body>` as IPB-10-21 defines it, constant time, ±5 minutes, `whsec_` secrets, rotation, `v1` only) and `signStandardWebhookForTest`; no new algorithm. `FakeKyc` verifies Standard Webhooks (`FAKE_KYC_WEBHOOK`, `signFakeKycWebhook`, option `webhook: { secrets, replay }`, `vcipStatusVendorCalls`), and its `handleWebhook` now refuses an unsigned event. `KycFixtures.webhook` (optional) drives two new contract cases. `connectors` adds `standardWebhookKycVerifier` for an adapter whose provider signs with Standard Webhooks; `DigioKyc` and `IdfyKyc` refuse `verifyWebhook` `unsupported`; `kycMethodRouter` routes it under `vcip`. **Products: `FakeKyc.handleWebhook` and `verifyWebhook` now refuse an unsigned delivery, so a test that posts an event to the fake must sign it with `signFakeKycWebhook(body)` (from `@infrabyx/fakes` or `@infrabyx/testing`) and pass the headers it returns.** C-13 covers Standard Webhooks v1 by the owner's approval (R1-D-210); RFC 9421 is not approved.
- 80a843a: Liveness by mode, applied thresholds, keyed retries and the template retention statement (Udofin PR-UDF-044; R1-D-197). `LivenessCheck` gains an optional `mode` (`"passive"`, `"active_gesture"` or `"active_voice"`, `LIVENESS_MODES`) and `ScoreResult` an optional `threshold` (the threshold the adapter applied, for liveness and face match) and `mode` (the liveness mode used); the platform's adapters and the fake always set them. An adapter that cannot honour the mode refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`KYC_MODE_UNSUPPORTED`, which `BANK_ACCOUNT_MODE_UNSUPPORTED` now equals) before any vendor call, never falling back; omitted, the configured mode is used and reported. `livenessCheck` and `faceMatch` are idempotent on `call.idempotencyKey` for 24 hours, a key scoped to its method: a retry gets the first answer with no vendor call, and the same key with other frames, another mode or other images is `IPB-PORT-004`. `score` is a finite number from 0 to 1 (`kycScoreValid`): an adapter normalises a vendor score on its known scale and refuses any other `IPB-PORT-003` with `meta.reason: "score_out_of_range"` (`KYC_SCORE_OUT_OF_RANGE`), never clamping. `contracts` adds `KYC_ADAPTER_RETENTION` and `kycAdapterRetention(adapter)`: per adapter, whether the vendor keeps a face template or embedding beyond the call (`none`, `kept` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until a written vendor statement. `IdfyKyc` honours `passive` liveness only (its photo liveness), reports its thresholds (now checked to be from 0 to 1), reads scores on the scale `IDFY_SCORE_SCALE` (1, or the option `scoreScale: 100`) and refuses one off it instead of guessing the scale and clamping; `DigioKyc` has no liveness or face-match path and still refuses both `unsupported`. `connectors` adds `KycScoreCheckStore`, `PgKycScoreCheckStore`, `MemoryKycScoreCheckStore`, `keyedScoreCheck`, `livenessMode`, `scoreOnScale` and the migration `0013_kyc_score_check.sql` (`connectors.kyc_score_check`, forced RLS; no image, template, embedding or storage reference in clear); `kycMethodRouter` moves any call past `mode_unsupported` and keeps a keyed liveness check or face match with an unavailable adapter. `FakeKyc` honours every liveness mode (options `livenessModes`, `livenessMode`, `livenessThreshold`, `faceMatchThreshold`), counts `livenessVendorCalls` and `faceMatchVendorCalls`, and `offScaleNext()` makes its next score off the scale; `fakes` adds `KycFixtures.scores` (`ScoreFixtures`); `testing` adds seven contract cases and the IDfy stub's `livenessChecks`, `faceMatches` and `scoreOnce`.
- ff2a74b: The STATEMENT_ANALYSIS port, its adapters and its fake (Udofin PR-UDF-048; R1-D-202; ADR-0012). `contracts` adds `StatementAnalysisPort`: `analyse({ subjectRef, inputs: [{ fiType, storageKey, sha256 }], reportPrefix }, call?) → StatementAnalysis` (`analysisId` `sta_<ULID>`, `state` `COMPLETED`, `PENDING` or `FAILED`, `report?: { storageKey, sha256 }`, `failureReason?`, `adapter`, `method`, `vendorRef`, `checkedAt`), `status(analysisId, call?)` and `handleWebhook(rawBody, headers, meta?)`, with `StatementAnalysisRequest` (strict; STORAGE references and SHA-256s only, up to 24 inputs in the report prefix's tenant, no Aadhaar-like subject reference; every field REGULATED), `StatementAnalysisResult`, `statementAnalysisResultOnly`, `STATEMENT_ANALYSIS_FAILURES`, `STATEMENT_ANALYSIS_REFUSALS`, `assertStatementAnalysisClass`, `statementInputFormat`, the catalogue entry (tier 2, `int.statement_analysis.`, in `R1_PORTS`), the `sta` id prefix and `PORT_DEFAULT_DATA_CLASS.STATEMENT_ANALYSIS = "REGULATED"`. `config` registers `int.statement_analysis.platform.enabled`, `int.statement_analysis.http.enabled` (both false) and `int.statement_analysis.http.host` (empty). `connectors` adds `@infrabyx/connectors/statement-analysis`: `PlatformStatementAnalyser` (`platform-statement`, the reference: in-platform, no vendor or egress, a checksum-summary report and nothing from a statement's content) and `HttpStatementAnalyser` (`http-statement`, a vendor-neutral HTTP alternative, every vendor shape stub-shaped), both off and refusing `handleWebhook` `unsupported`; `StatementAnalysisStore`, `PgStatementAnalysisStore`, `MemoryStatementAnalysisStore` and the migration `0014_statement_analysis.sql` (`connectors.statement_analysis`, forced RLS, hashes and references only, 24 hours); keyed retries answer the same analysis with one analyser call and the key with another request is `IPB-PORT-004`; an input outside the REGULATED class, or a call class other than REGULATED, is `IPB-PORT-003` before any analyser call, and the router's method table refuses an instance that cannot carry REGULATED. `fakes` adds `FakeStatementAnalysis` (its webhook signed with the approved C-22 profile under a development key), `signFakeStatementAnalysisNotification`, `fakeStatementAnalysisWebhookKeys` and `StatementAnalysisFixtures`; `testing` adds `statementAnalysisContractCases`, `statementAnalysisFakeFixtures`, `contractStatement`, `startStatementAnalysisStub` and the ESLint plugin's port default. Run `infrabyx-migrate` for `connectors/0014` if you wire the adapters' PostgreSQL store.
- d35f7e9: The RE-hosted V-CIP launcher and its signed hand-off (Udofin PR-UDF-045; R1-D-198). `KycPort.launchVcip({ context, jws }, call) → { vcipId, launchUrl, expiresAt }` (`VcipLaunch`, with the evidence), optional on the interface, lets an LSP hand a customer to an RE's V-CIP without hosting any V-CIP component. `contracts` adds `VcipHandoffContext` (tenant, RE, LSP, customer reference, journey id, issued-at, expires-at, nonce: ids and times only, strict, at most `VCIP_HANDOFF_MAX_LIFETIME_SECONDS` (900) from issue to expiry, no field with a 12-digit run or an Aadhaar-like number), `LaunchVcip`, `VCIP_HANDOFF_REFUSALS` (`handoff_invalid`, `handoff_replayed`, `handoff_expired`), `vcipHandoffFailure`, `vcipHandoffTimeRefusal`, `vcipLaunchUrlAllowed` (`https:`, the adapter's exact hosts, no user information, no number) and `VCIP_LAUNCH_URL_REFUSED`. The LSP signs the context with the existing `signRegulatedMessage`; the adapter verifies it with `verifyRegulatedMessage` and its replay store before any vendor call (nothing new in cryptography), and refuses `IPB-PORT-001` with a fixed label, definite. `vcipStatus(vcipId, call?)` takes an optional `PortCall` and reads under its tenant. `VcipManifest` gains `reasonCode` (`VCIP_REASON_CODES`) and `liveness.mode` (`LIVENESS_MODES`); the free-text `reason` stays, deprecated, never to be shown. `VcipSession` gains an optional `vcipId` to start a launched session. `FakeKyc` implements the launcher (`FAKE_VCIP_HANDOFF`, `signFakeVcipHandoff`, `fakeVcipHandoffKeys`, `fakeVcipHandoffContext`, `vcipLaunchVendorCalls`); `KycFixtures.vcipLaunch` (optional) drives three new contract cases. `VcipConductor` takes hand-offs (`handoff: { reId, issuers, replay, launchBaseUrl, launchHosts? }`), schedules the session the RE's official starts with `startVcip({ …, vcipId })`, expires it with its hand-off (`launch_expired`), takes a `reasonCode` on `complete` and `drop`, a liveness `mode` on `assess`, and a `PortCall` or tenant on `vcipStatus`. `DigioKyc` and `IdfyKyc` refuse `launchVcip` `unsupported`; `kycMethodRouter` routes it under `vcip` and never moves a launch past an unavailable adapter.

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
  - @infrabyx/fakes@1.1.0
  - @infrabyx/tenancy@1.21.0
  - @infrabyx/crypto@1.7.0
  - @infrabyx/config@1.20.0
  - @infrabyx/audit@1.11.1
  - @infrabyx/seed@1.0.47

## 1.22.0

### Minor Changes

- 4af2688: Owner answer #132 (4) and (5) (R1-D-187). A reveal names a purpose code (`RevealRequest.purposeCode`; `RevealRule.purposeCodes`, default `REVEAL_PURPOSE_CODES`; refused `purpose_code_invalid`), recorded as the business id `purpose:<code>`. Refused reveals are kept as security audit events in `audit.security_event` (migration `audit/0012`; `PgSecurityEvents`, `SecurityEventSink`), outside the business ledger, never with the value; the threshold-th refusal of one principal within the window raises `RevealRefusalsRepeated` (settings `rules.reveal.refusal_alert_threshold`, `rules.reveal.refusal_alert_window_minutes`). A `revealRule` now requires `securityEvents`, `refusalCounter` and `outbox`. `defineRulesRevealContract` sends a purpose code and checks its refusal.

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/audit@1.11.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/fakes@1.0.2
  - @infrabyx/seed@1.0.46
  - @infrabyx/tenancy@1.20.7

## 1.21.0

### Minor Changes

- 8afdde2: PR-FBX-48 (R1-D-181): the port fakes and their fixtures now live in the new `@infrabyx/fakes` package, which has no `vitest`, Testcontainers or database driver in its tree. `@infrabyx/testing` depends on it and re-exports every name unchanged (the same runtime and type exports as 1.20.0), so test files need no change. A product that wires fakes in a fixture environment at runtime imports them from `@infrabyx/fakes`, lists it in `dependencies`, and keeps `@infrabyx/testing` in `devDependencies` only; its production tree then no longer carries `vitest` and `picomatch` (GHSA-fc5q-39xc-vjpf).

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/audit@1.10.6
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1
  - @infrabyx/fakes@1.0.1
  - @infrabyx/seed@1.0.45
  - @infrabyx/tenancy@1.20.6

## 1.20.0

### Minor Changes

- 3e69471: `AccountingScript.settle` may return a promise; the ACCOUNTING contract cases await it (PR-FBX-46, R1-D-178). The fake is unchanged.

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/audit@1.10.5
  - @infrabyx/seed@1.0.44
  - @infrabyx/tenancy@1.20.5

## 1.19.0

### Minor Changes

- 34f5e49: Inbound mail replies (PR-LDC-50, R1-D-177): `FakeInboundEmail` (records sends with their reply address, and an inbound route) and `defineEmailInboundContract`, run against the fake and the SES adapter. The SES and Brevo stubs record the reply address they were sent.

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/audit@1.10.4
  - @infrabyx/seed@1.0.43
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18

## 1.18.0

### Minor Changes

- 6bb68c1: `FakeWebSnapshot` and `defineWebSnapshotContract` (PR-LDC-40, R1-D-176): the web snapshot contract cases every `WebSnapshotPort` passes.

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/audit@1.10.3
  - @infrabyx/seed@1.0.42
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17

## 1.17.1

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/audit@1.10.2
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16
  - @infrabyx/seed@1.0.41
  - @infrabyx/tenancy@1.20.2

## 1.17.0

### Minor Changes

- c79fef5: `defineRulesRevealContract(name, setup)`: the contract for an entitled reveal in `explain` (PR-LDC-59, R1-D-173). Names only without a grant; exactly one CONFIDENTIAL value with one, ledgered without the value; REGULATED, undeclared and INTERNAL inputs refused; agents, platform contexts, break-glass, impersonation and platform roles refused; another tenant's decision not found; grants single use, bound to their decision and principal, and look-alikes refused; purpose bounds.

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/audit@1.10.1
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15
  - @infrabyx/seed@1.0.40
  - @infrabyx/tenancy@1.20.1

## 1.16.1

### Patch Changes

- 437e10c: `TEST_IMAGES.pgvector` (and `startPostgres`'s fallback, `PG_TEST_IMAGE`) moves to `pgvector/pgvector:0.8.6-pg18` (pinned by digest, pushed 13 Aug 2026), with CI's integration services and the Compose database (R1-D-169). pgvector 0.8.2 to 0.8.6 are fixes only, among them a buffer overflow in parallel HNSW index builds (0.8.2) and possible HNSW index corruption during vacuum (0.8.3).

## 1.16.0

### Minor Changes

- 1089dc7: `FakeAccountingSink` with `accountingContractCases` (PR-FBX-46) and `FakeCalendar` with `calendarContractCases` (PR-LDC-53).
- 1089dc7: AV port: `FakeFileScan`, `fileScanContractCases(storage)` and the `EICAR` test file; the pinned `clamav` test image (PR-LDC-41). A contract case checks that health reports signature freshness.
- 1089dc7: `FakePdf(storage)` gains `extractText` (PR-LDC-39), with `pdfFixture` to build test PDFs and `pdfTextContractCases` for adapters that offer the method.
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
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0
  - @infrabyx/tenancy@1.20.0
  - @infrabyx/audit@1.10.0
  - @infrabyx/config@1.15.0
  - @infrabyx/crypto@1.5.14
  - @infrabyx/seed@1.0.39

## 1.15.0

### Minor Changes

- 15be78b: `FakeAccountingSink` with `accountingContractCases` (PR-FBX-46) and `FakeCalendar` with `calendarContractCases` (PR-LDC-53).
- 15be78b: AV port: `FakeFileScan`, `fileScanContractCases(storage)` and the `EICAR` test file; the pinned `clamav` test image (PR-LDC-41). A contract case checks that health reports signature freshness.

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/tenancy@1.19.0
  - @infrabyx/audit@1.9.0
  - @infrabyx/config@1.14.0
  - @infrabyx/crypto@1.5.13
  - @infrabyx/seed@1.0.38

## 1.14.5

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/audit@1.8.3
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12
  - @infrabyx/seed@1.0.37
  - @infrabyx/tenancy@1.18.2

## 1.14.4

### Patch Changes

- 26c3035: `TEST_IMAGES.keycloak` pinned to Keycloak 26.8.2-0 by digest (R1-D-134): the same findings as 26.8.1-2, nothing new.

## 1.14.3

### Patch Changes

- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/audit@1.8.2
  - @infrabyx/config@1.13.3
  - @infrabyx/seed@1.0.36
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.14.2

### Patch Changes

- e1e85d5: The IDENTITY test image moves to Keycloak's 26.8.1-2 rebuild (`keycloak/keycloak@sha256:3f3c5f8e…`, pinned once 7 days old under PL2-D-32; R1-D-110). It clears CVE-2026-91415; products that run the IdP or the customer-otp image should rebuild on the same digest.

## 1.14.1

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/audit@1.8.1
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10
  - @infrabyx/seed@1.0.35

## 1.14.0

### Minor Changes

- e86dedf: Wave 10 (R1-plan M72 to M74).

  - **`audit`: retire an empty capture table (OWNER-QUESTIONS #122, R1-D-102; Finbyx PR-FBX-39).** `audit/0008` adds `audit.retire_capture(regclass)`: for `app_migrate` only, only inside a migration applied by the platform runner, refused unless the registered table has no rows. It writes the retirement into the capture chain (`audit.capture_retirement`, itself captured, action `audit.capture.retire`), keeps every capture row, ends the registration, and lets the drop guard admit the drop of that one table in the same transaction only; the commit fails if the table is not dropped. Every other drop is still refused. Use: `select audit.retire_capture('<schema>.<table>'); drop table <schema>.<table>;` in one migration. Install `audit/0008` as the database owner, as `audit/0003`.
  - **`tenancy`: one tenant-id rule (Finbyx PR-FBX-40, R1-D-103).** `tenancy/0019` refuses a tenant id other than `tnt_` followed by 1 to 60 lower-case letters and digits, or a ULID; it first checks the existing tenants and stops, naming them, if one breaks the rule. The migration runner sets `ipb.migration` to the file it applies, for that file's transaction.
  - **`contracts`:** `TENANT_ID_REGEX`, `TENANT_ID_PATTERN`, `isTenantId`; every id they admit fits every port's storage prefix. Three new ports, interfaces only (R1-D-104): DISPATCH (`DispatchPort`, ADR-0008, Finbyx PR-FBX-41), COURT_DATA (`CourtDataPort`, ADR-0009, PR-FBX-42) and ODR (`OdrPort`, ADR-0010, PR-FBX-44; Ecosystem Spec 8.9), with catalogue rows.
  - **`testing`:** `FakeDispatch`, `FakeCourtData`, `FakeOdr`, `equatorOdrStub()` (with the group-company disclosure) and the three contract suites.
  - **`workflow`:** timer ids follow the tenant-id rule.

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/audit@1.8.0
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/seed@1.0.34
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9

## 1.13.0

### Minor Changes

- d3888de: The Gotenberg DOCGEN adapter (OWNER-QUESTIONS #120, R1-D-100; R1-plan M71): `GotenbergDocgen` (`@infrabyx/connectors/docgen`) renders `renderHtml` requests to PDF or PDF/A (PDF/A-2b with PDF/UA) through an in-cluster Gotenberg's Chromium route, so Hindi, Punjabi and other Indic text is shaped with the Noto fonts in its image (`fonts-noto-core`); the PDF goes to the tenant's STORAGE under the request's output prefix with its SHA-256 and page count. It sends one `index.html` and nothing else, fails on console exceptions, talks HTTPS to its configured host only, and is off behind the new setting `int.docgen.gotenberg.enabled` (PLATFORM, default false, R4). The template methods are declared unsupported. `@infrabyx/testing` adds `docgenHtmlContractCases` and the pinned `gotenberg` test image (8.39.0); `port-contract` gains a DOCGEN leg; `PORT_EXIT` has the DOCGEN entry. With `renderPdf` from `@infrabyx/export`, vernacular KFS and notices render for every product.

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0
  - @infrabyx/audit@1.7.5
  - @infrabyx/seed@1.0.33
  - @infrabyx/tenancy@1.16.1

## 1.12.0

### Minor Changes

- 67be297: Whose return it is (Finbyx PR-FBX-36; the owner's table, OWNER-QUESTIONS #119; R1-D-97, R1-D-98). `ReturnCodeInfo.attribution` and `PresentationResult.returnAttribution`: `BORROWER` for NACH 04 (balance insufficient), NACH 01 (account closed), NACH 06 (payment stopped by drawer) and UPI Z9 (insufficient funds); `NOT_BORROWER` for NACH 07, 09, every other code and every unknown code (no charge). `bounceChargeable(info)` is true only for `BORROWER`. The table is a platform floor: `classifyReturnCode(channel, code, { borrowerCodes })` takes a tenant's list, which can only shrink the borrower's codes, never widen them. `[VERIFY]` against the sponsor bank's NPCI specification; the testing fake fills the new field.
- 67be297: The TELEPHONY port (Finbyx PR-FBX-38; ADR-0007; R1-D-97): `TelephonyPort` with `clickToCall` (a person or the product's service places it, never an agent; idempotent on its key), `callOutcome`, `storeRecording` (only when the request named a recording disclosure and the adapter reports it was played; stored in the tenant's STORAGE under the request's output prefix with its retention and `deleteAfter`) and `cancel`; catalogue row `TELEPHONY` (tier 2, `int.telephony.`). `@infrabyx/testing` adds `FakeTelephony` and `telephonyContractCases`. No adapter until a provider is chosen.

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/tenancy@1.16.0
  - @infrabyx/audit@1.7.4
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8
  - @infrabyx/seed@1.0.32

## 1.11.2

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/audit@1.7.3
  - @infrabyx/seed@1.0.31
  - @infrabyx/crypto@1.5.7

## 1.11.1

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1
  - @infrabyx/audit@1.7.2
  - @infrabyx/seed@1.0.30

## 1.11.0

### Minor Changes

- 1dda4b2: EMAIL stubs (R1-plan M58; R1-D-90): the SES v2 stub accepts simple-content sends and records them (`simple`); the Brevo stub accepts sends without a template (`subject` and `htmlContent` required, `textContent` optional) and records them, so `BrevoStubMessage.templateId` is now optional.

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/audit@1.7.2
  - @infrabyx/seed@1.0.29
  - @infrabyx/crypto@1.5.6

## 1.10.1

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/audit@1.7.1
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5
  - @infrabyx/seed@1.0.28

## 1.10.0

### Minor Changes

- c8b8f88: BUREAU and ESTAMP DDE for PR-FBX-35 (R1-D-84): the bureau fake and the CIBIL stub report an EMI on one tradeline and none on another, with a contract case for both; the ESTAMP fake keeps each signer's evidence and takes a not-stampable registration; the NeSL DDE stub records signing evidence (`execute(ddeId, ref, evidence?)`) and non-stampable registrations; `estampDdeContractCases` gains the signer-trail and not-stampable cases.
- c8b8f88: `FakeDisbursementRail` (a fake sponsor bank with a `respond()` response-file hook and statement lines) with `disbursementRailContractCases(fixtures)` and `DISBURSEMENT_RAIL_FAKE_FIXTURES`, and `FakeSettlements` with `settlementLineContractCases()`: replayed, repeated and reused idempotency keys, a missing approval, an agent principal, non-integer paise, return codes classed re-presentable or final, statement lines and settlements within the range (PR-FBX-34 (1), (2); R1-D-80).
- c8b8f88: `FakeCompanyData` with a fictional register (`FAKE_COMPANY_REGISTER`, `COMPANY_DATA_FAKE_FIXTURES`: a private company, a listed company and an LLP) and `companyDataContractCases(fixtures)`: malformed identifiers refused before the source, unknown CIN, master data, directors and charges in integer paise, and the register date on every result (PR-LDC-02; R1-D-79).
- c8b8f88: IDENTITY contract cases for identity-provider brokers, `identityBrokerContractCases(fixtures)` (create and update in place without a secret in any answer; a literal secret, a plain string for the reference, a bad alias or URL refused; another tenant can neither take over nor remove a broker; discovery by verified domain to enabled brokers only, one broker per domain; linking only: an unknown user signing in through a broker is refused and an existing account of the broker's tenant is linked, through the `brokerSignIn` fixture; a session of another tenant's account through the broker refused, where the leg provides `brokeredSession`; SAML when the leg serves metadata; removal frees the domain), and `FakeIdentityBrokers` with `FAKE_BROKER_SIGN_IN`, a fake that passes them (PR-LDC-09; R1-D-78).
- c8b8f88: IDENTITY contract cases for the refresh-token grant, `identityRefreshContractCases(fixtures, { pauseMs })` (rotation; a reused token is `refresh_reused` and revokes the session, its successor and access tokens then fail; an unknown token is `refresh_invalid`; no token in any error), and `FakeIdentitySessions`, a fake that passes them (PR-LDC-03; R1-D-77).

### Patch Changes

- c8b8f88: The BUREAU and COMPANY_DATA contract cases match a PAN only as a whole word, so a PAN-shaped run inside a random ULID (a consent id) no longer fails the "known subject" case at random.
- Updated dependencies [c8b8f88]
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
  - @infrabyx/audit@1.7.0
  - @infrabyx/config@1.10.0
  - @infrabyx/seed@1.0.27
  - @infrabyx/crypto@1.5.4

## 1.9.0

### Minor Changes

- 9c368c7: RULES contract cases for the CEL string functions and a refused `matches` pattern, with `RULES_STRING_FIXTURE` and `stringFixtureInput` (PR-LDC-13; R1-D-71).
- 9c368c7: `FakeConsentLedger.latestByPrincipal` and `recordPurposeConsent` (tenant-scoped by `call.tenantId`), and a CONSENT contract case for `latestByPrincipal` (PR-LDC-14; R1-D-72).

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/audit@1.6.5
  - @infrabyx/seed@1.0.26
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.8.1

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/audit@1.6.4
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2
  - @infrabyx/seed@1.0.25
  - @infrabyx/tenancy@1.10.1

## 1.8.0

### Minor Changes

- b3edda2: `MemoryMandateApprovals`: an in-memory mandate approval verifier with the engine's refusals, for adapter tests (`acceptAny` only for the shared contract cases).

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/config@1.9.0
  - @infrabyx/tenancy@1.10.0
  - @infrabyx/contracts@1.16.0
  - @infrabyx/audit@1.6.3
  - @infrabyx/seed@1.0.24
  - @infrabyx/crypto@1.5.1

## 1.7.0

### Minor Changes

- fdd1f1a: `startCibilStub` and `startSetuAaStub`: stub-shaped TransUnion CIBIL and Setu FIU servers for the `cibil` and `setu-aa` adapters' hermetic contract legs (owner answer #97; R1-D-61).
- ed143e3: Stubs and contract cases for the Digio mandate adapter and NeSL DDE (owner answer #100; R1-D-62): `startDigioMandateStub`, `startNeslDdeStub`, `estampDdeContractCases` and `ESTAMP_DDE_FAKE_FIXTURES`.

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0
  - @infrabyx/audit@1.6.2
  - @infrabyx/seed@1.0.23
  - @infrabyx/tenancy@1.9.2

## 1.6.0

### Minor Changes

- 2a95100: The DEVICE_ATTESTATION reference adapter `native` (Udofin PR-UDF-028; owner answer #99; R1-D-59). Exported from `@infrabyx/connectors/device-attestation`:

  - **Play Integrity:** `decodeIntegrityToken` with a C-24 token, the binding, package, signing certificate, licence, device level and age checked, and each token used once.
  - **App Attest:** verified locally with C-27; a key registers once.

  Both halves are off behind `int.device_attestation.play_integrity.enabled` and `int.device_attestation.app_attest.enabled` (`config`). `testing`: `startPlayIntegrityStub`, `nativeDeviceEvidence`, and `DeviceEvidence`, the minter the contract cases now take, so they run on `native` and on the fake. Exit map and port matrix: `DEVICE_ATTESTATION`.

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0
  - @infrabyx/audit@1.6.1
  - @infrabyx/seed@1.0.22
  - @infrabyx/tenancy@1.9.1

## 1.5.1

### Patch Changes

- Updated dependencies [bdcdbe4]
  - @infrabyx/audit@1.6.0
  - @infrabyx/seed@1.0.21

## 1.5.0

### Minor Changes

- 1b99d7a: The CAPTCHA and DEVICE_ATTESTATION ports (Udofin PR-UDF-029 and PR-UDF-028; ADR-0004; R1-D-50). `contracts`: `CaptchaPort` (`verify` returns a verdict: `invalid`, `expired`, `duplicate`, `action_mismatch`, `hostname_mismatch`) and `DeviceAttestationPort` (Play Integrity, App Attest registration and assertions, bound to a nonce or the DPoP key), both catalogued in `R1_PORTS`. `connectors` (`@infrabyx/connectors/captcha`): `TurnstileCaptcha` (reference) and `HCaptchaCaptcha` (alternative), which send only the token and the secret, and `CaptchaGate`, which asks for a token only while `int.captcha.under_attack` is on and then fails closed with 429 IPB-SEC-019. `config`: `int.captcha.under_attack`, `int.captcha.turnstile.enabled`, `int.captcha.hcaptcha.enabled` (both adapters off by default). `testing`: `FakeCaptcha`, `startCaptchaStub`, `captchaContractCases`, `FakeDeviceAttestation`, `deviceAttestationContractCases`. The device-attestation vendor adapters wait for the owner (OWNER-QUESTIONS #99).
- c4117e4: The `ESTAMP`, `PAYOUTS`, `DOCGEN` and `PDF` port interfaces and the PAYMENTS mandate lifecycle (Finbyx PR-FBX-29; IPB-01; R1-D-52), interfaces, fakes and contract cases only. `EstampPort` (`covers`, `quoteDuty`, `purchase`, `attach`, `verify`, `handleWebhook`) with NeSL Digital Document Execution as optional methods (`ddeRegister`, `ddeStatus`, `ddeDownloadExecuted`); `PayoutsPort` (`createBeneficiary`, `validateAccount` with the holder's name, `payout`, `getStatus` with the UTR and value date, `handleWebhook`, `balance`; "accepted" is never final); `DocgenPort` (`render`, `renderBatch`, `renderHtml` to PDF or PDF/A, `previewHtml`, `listTemplates`, `validateTemplate`) and `PdfPort` (IPB-01's operations over STORAGE references); `MandateLifecycle` (`registerMandate` for eNACH, UPI AutoPay and physical NACH with the UMRN, `mandateStatus`, `cancelMandate`), optional on `PaymentsPort`. Every money-moving call carries an idempotency key, an amount in integer paise and a `MoneyAuthorisation` (an approved request and a user or service initiator); `assertMoneyCall` refuses an agent (`IPB-SEC-004`) and a missing approval or key (`IPB-UX-004`). `SignatureRecord` gains the optional `espTransactionId` and `signerIp`. `@infrabyx/testing`: `FakeEstamp`, `FakePayouts`, `FakeMandates`, `FakeDocgen`, `FakePdf`, `FakeEsign` and their contract cases. No vendor adapter: payout and mandate adapters wait for the owner (money movement).
- 1e721cd: `startIdfyKycStub`: a hermetic stub of IDfy's task API (PAN, face compare, photo liveness) in its stub-shaped form, for the `idfy-kyc` contract leg (R1-D-45).
- 854e309: The `livekit` VIDEO_MEET reference adapter (`@infrabyx/connectors/video-meet`; owner answer #88, R1-D-53): a self-hosted LiveKit server called over its HTTP server API with C-26 tokens, the room's policy (India only, no anonymised origin, the official from the official network) enforced before a token is issued, webhooks verified and read back, and recordings moved from the egress disk to the room's STORAGE target with one locked single-part write each before the disk copy is removed. Off behind `int.video_meet.livekit.enabled` (`config`); the egress path is `unproven` until a deployment runs the egress worker. `testing`: the `livekit` test image and `videoMeetContractCases({ signWebhook })`. Compose: the `video` profile.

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
  - @infrabyx/audit@1.5.1
  - @infrabyx/seed@1.0.20

## 1.4.0

### Minor Changes

- 97e8524: The `BUREAU` and `AA_FIU` product ports of IPB-01 §01.4.4.3 (owned by FBX v1.6), with fakes and contract cases (Finbyx PR-FBX-28; R1-D-43; ADR-0003). `contracts`: `CreditBureauPort` (`pull` with a soft or hard enquiry to CIBIL, Experian, Equifax or CRIF, refused without the product's consent receipt; the raw report by STORAGE reference with its SHA-256, the CIC's format version and a normalised summary in integer paise; `status`; `handleWebhook` reads the pull back) and `AccountAggregatorPort`, the FIU side (`requestConsent` with the ReBIT template, `consentStatus`, `revoke` in full or by FI type, `fetch` only under an ACTIVE consent within its range and FI types, each payload by STORAGE reference with its ReBIT schema version and SHA-256, `handleWebhook`); both catalogued (tier 2, owner FBX v1.6, `int.bureau.`, `int.aa_fiu.`) and in `R1_PORTS`. `testing`: `FakeCreditBureau`, `FakeAccountAggregator`, `creditBureauContractCases` and `accountAggregatorContractCases`. Vendor adapters wait for the owner's sandbox documents and accounts.
- 4a87754: Per-object retention that is only ever extended (Finbyx PR-FBX-27; IPB-01-29; R1-D-42). `StoragePort.extendRetention(key, retainUntil)` (S3 `PutObjectRetention` in COMPLIANCE mode; an earlier or equal date, or an object without retention, is refused with `IPB-STOR-003`) and `retentionOf(key)`, on the `s3` and `minio` adapters and `MemoryStorage`, with a shared contract case. `assertImmutable` now also checks the stored SHA-256 checksum against the hash recorded at write, from a HEAD with checksum mode, so no decrypt permission is needed. `putWithRetention` stays one single-part write with the lock mode, the date and a SHA-256 checksum.

### Patch Changes

- Updated dependencies [92706c4]
- Updated dependencies [97e8524]
- Updated dependencies [e41c3bd]
- Updated dependencies [92706c4]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/audit@1.5.0
  - @infrabyx/contracts@1.14.0
  - @infrabyx/tenancy@1.8.0
  - @infrabyx/seed@1.0.19
  - @infrabyx/config@1.5.2
  - @infrabyx/crypto@1.3.1

## 1.3.7

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/audit@1.4.4
  - @infrabyx/config@1.5.1
  - @infrabyx/seed@1.0.18
  - @infrabyx/tenancy@1.7.2

## 1.3.6

### Patch Changes

- 209c3ee: The IDENTITY test image moves to Keycloak's 26.8.1-1 rebuild (`keycloak/keycloak@sha256:a78d6b79…`, pinned once 7 days old under PL2-D-32; R1-D-35), the same digest as the customer one-time-code image and the Compose IdP. It clears one base-image finding (CVE-2026-114406), whose waiver is removed; three stay waived until a Keycloak or UBI release carries their fixes.

## 1.3.5

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/audit@1.4.3
  - @infrabyx/seed@1.0.17
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.3.4

### Patch Changes

- 3b74776: `startPostgres` migrates each fresh database under a server-wide advisory lock (`infrabyx:test-migrate`), so parallel test databases on one server never interleave their migrations. Roles are cluster-wide, and `tenancy/0003` grants `app_ro` a role that `0004` revokes: a test checking role grants could otherwise see another database's half-applied migration (R1-D-31).
- Updated dependencies [2e3a2d3]
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/tenancy@1.7.0
  - @infrabyx/audit@1.4.2
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6
  - @infrabyx/seed@1.0.16

## 1.3.3

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/audit@1.4.1
  - @infrabyx/seed@1.0.15
  - @infrabyx/crypto@1.2.5

## 1.3.2

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/audit@1.4.0
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/seed@1.0.14
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.3.1

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/audit@1.3.0
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/seed@1.0.13
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.3.0

### Minor Changes

- 94b706e: `startDigioKycStub()` for the Digio KYC adapter's hermetic leg. The KYC contract cases now name a minimal call for each method, so an adapter that declares a method `unsupported` is checked to refuse it with the typed error (R1-D-24).

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0
  - @infrabyx/audit@1.2.7
  - @infrabyx/seed@1.0.12
  - @infrabyx/tenancy@1.3.5

## 1.2.1

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/audit@1.2.6
  - @infrabyx/seed@1.0.11
  - @infrabyx/tenancy@1.3.4
  - @infrabyx/crypto@1.2.2

## 1.2.0

### Minor Changes

- ceabe3b: `FakeKyc` and `FakeVideoMeet`, with `kycContractCases(fixtures)` and `videoMeetContractCases()`, the contract every KYC and VIDEO_MEET adapter will pass (PR-FBX-01, R1-D-21).

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/audit@1.2.5
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1
  - @infrabyx/seed@1.0.10
  - @infrabyx/tenancy@1.3.3

## 1.1.0

### Minor Changes

- 849b8f9: `startService` can build its image from a Dockerfile in the repository (`build: { context }`), for test images that extend a pinned one (Keycloak with the customer extension).

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/audit@1.2.4
  - @infrabyx/seed@1.0.9
  - @infrabyx/tenancy@1.3.2

## 1.0.8

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/audit@1.2.3
  - @infrabyx/config@1.0.6
  - @infrabyx/seed@1.0.8
  - @infrabyx/tenancy@1.3.1

## 1.0.7

### Patch Changes

- Updated dependencies [b6058d3]
- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/tenancy@1.3.0
  - @infrabyx/audit@1.2.2
  - @infrabyx/config@1.0.5
  - @infrabyx/crypto@1.0.3
  - @infrabyx/seed@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [1c869a8]
- Updated dependencies [1c869a8]
  - @infrabyx/config@1.0.4
  - @infrabyx/seed@1.0.6
  - @infrabyx/audit@1.2.1
  - @infrabyx/tenancy@1.2.1

## 1.0.5

### Patch Changes

- Updated dependencies [75e9ea4]
- Updated dependencies [75e9ea4]
- Updated dependencies [75e9ea4]
  - @infrabyx/audit@1.2.0
  - @infrabyx/contracts@1.2.0
  - @infrabyx/tenancy@1.2.0
  - @infrabyx/seed@1.0.5
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.0.4

### Patch Changes

- c0ce8ff: `startPostgres` resolves platform packages from the current directory (the caller's package) and then from `@infrabyx/testing`, names any package whose migrations it skipped, and refuses with `requirePlatform: true` (PR-FBX-06).
- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3
  - @infrabyx/audit@1.1.1
  - @infrabyx/seed@1.0.4

## 1.0.3

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/testing/…`); before, they exited 0 without running (PR-UDF-005).
- Updated dependencies [8a2587e]
- Updated dependencies [8a2587e]
- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2
  - @infrabyx/seed@1.0.3
  - @infrabyx/tenancy@1.1.2
  - @infrabyx/audit@1.1.1

## 1.0.2

### Patch Changes

- Updated dependencies [53a973c]
  - @infrabyx/tenancy@1.1.1
  - @infrabyx/audit@1.1.0
  - @infrabyx/seed@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
- Updated dependencies [588b509]
- Updated dependencies [588b509]
  - @infrabyx/audit@1.1.0
  - @infrabyx/contracts@1.1.0
  - @infrabyx/tenancy@1.1.0
  - @infrabyx/seed@1.0.1
  - @infrabyx/config@1.0.1
  - @infrabyx/crypto@1.0.1

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/audit@1.0.0
  - @infrabyx/config@1.0.0
  - @infrabyx/contracts@1.0.0
  - @infrabyx/crypto@1.0.0
  - @infrabyx/seed@1.0.0
  - @infrabyx/tenancy@1.0.0

## 0.5.1

### Patch Changes

- Updated dependencies [9d8cd8c]
- Updated dependencies [b3934f9]
  - @infrabyx/tenancy@0.6.0
  - @infrabyx/config@0.5.1
  - @infrabyx/audit@0.1.5
  - @infrabyx/seed@0.3.1

## 0.5.0

### Minor Changes

- 1fecf45: Owner answer #53 (PL5-D-11): `mediaContractCases()` for the MEDIA port, the `testPng` and `oversizedPngHeader` fixtures, and the `FakeMedia` fixture. The `vendor-import` lint treats `sharp` as a vendor SDK (connectors only).
- 934355c: Fakes and fixtures for the PL5 website ports (PL5-D-02): `FakeConsentLedger`, `FakeCrm`, `FakeHr`, `FakeOhDesk` (SUPPORT and BACKLOG with a status loop), `FakeTrustFeed` with `fixtureTrustDocuments` (no certification claimed), `FakeCatalogue` with `fixtureCatalogue` (placeholder amounts, no real prices), `NoneTagManager`, `NoneAnalytics`, `FakeEgress`, `FakeClaimsGate` and `FakeLawRegister`.

### Patch Changes

- 1e2fe19: PL5 gate: `infrabyx-at-report` reads `.tsx` and `.e2e.test.*` files, three-digit AT ids (`@IPB-04-AT-101`) and skips `.next` build output; the repository's `at:report` now scans the whole repository, apps included.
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
- Updated dependencies [b7de3c6]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
  - @infrabyx/config@0.5.0
  - @infrabyx/contracts@0.5.0
  - @infrabyx/tenancy@0.5.0
  - @infrabyx/seed@0.3.0
  - @infrabyx/audit@0.1.4
  - @infrabyx/crypto@0.4.1

## 0.4.0

### Minor Changes

- c0b6d38: Synthetic AI guardrail corpora (PL4 session 4): `piiGoldenCorpus()` (PAN, Aadhaar including the masked form, mobile, e-mail, UPI, bank account with IFSC, card, voter ID, passport, driving licence, GSTIN, date of birth, JWT, PEM and API keys; check digits computed at run time, nothing real committed), `PII_NEGATIVE_CORPUS`, `INJECTION_CORPUS` (English, Hindi and Hinglish) and `BENIGN_INPUT_CORPUS`, with `syntheticAadhaar`, `syntheticCard` and `syntheticGstin`.
- 200b25a: `FakeLlm` (scripted, records every request), `FakeEmbedding` (deterministic vectors) and `providerError` for AI tests. No test calls a paid provider (PL4-D-03).

  `startPostgres().end()` tolerates the server's expected "terminating connection due to administrator command" (57P01) from `drop database … with (force)` on a client that is still closing. This removes an intermittent unhandled error after the tests have passed. Any other error still surfaces.

  Bedrock Runtime, Vertex AI and vLLM stubs (`startBedrockStub`, `startVertexStub`, `startVllmStub`) and the LLM and EMBEDDING contract cases (`llmContractCases`, `embeddingContractCases`).

- bfa324d: Imagen (`:predict` on `imagen*` models of the Vertex stub) and FLUX (`startFluxStub`) stubs, `stubPng`, `imageGenContractCases`, and the fakes `FakeImageGen`, `FakeSpeech` and `FakeRerank` (PL4 session 5).
- c0b6d38: `startPostgres` falls back to `pgvector/pgvector:0.8.1-pg18` (pinned by digest, `TEST_IMAGES.pgvector`, `PG_TEST_IMAGE`) so AI retrieval migrations run; CI's integration job uses the same image. Point `IPB_TEST_PG_URL` at a PostgreSQL 18 server with the `vector` extension available.

### Patch Changes

- 200b25a: `ipb/port-data-class` knows the IMAGE_GEN default class (INTERNAL), mirroring `PORT_DEFAULT_DATA_CLASS` (PL4-D-02).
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
  - @infrabyx/audit@0.1.3
  - @infrabyx/seed@0.2.2

## 0.3.0

### Minor Changes

- 50093e9: Leegality and Digio stubs (`startLeegalityStub`, `startDigioStub`) and `MemoryEsignEnvelopeStore`
  for the ESIGN contract legs.
- 1ed0659: Expo push and FCM HTTP v1 stubs (the FCM stub checks the RS256 service-account assertion at its
  token endpoint with a throwaway key) and `MemoryPushTokenStore`.
- 53697f5: RULES engine contract cases (`RULE_ENGINE_CASES`, `RULES_FIXTURE`, `fixtureInput`) for
  `defineContractSuite("RULES", …)`.

### Patch Changes

- 2725b6c: `ipb/port-data-class`: PUSH payloads default to INTERNAL, mirroring `@infrabyx/contracts`.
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
  - @infrabyx/audit@0.1.2
  - @infrabyx/seed@0.2.1

## 0.2.0

### Minor Changes

- 13c7379: Vendor stubs for the messaging hermetic legs (PL2-D-64): a recording stub server with failure injection, stubs for SES v2, Brevo, MSG91, Gupshup Enterprise SMS, Gupshup WhatsApp and the Meta Graph API, and `createSnsSigner()` for SignatureVersion 2 test messages (throwaway certificate per run).
- 0c4535d: Razorpay and Cashfree PG stubs for the PAYMENTS hermetic legs (test mode only; random per-run credentials; Cashfree idempotency replay and conflicts).
- a4b9082: PL2 session 1: contract suites take a leg and honour adapter capabilities (unsupported methods
  must throw IPB-PORT-001); pinned test images with `startService`; the sandbox-leg gate
  (`IPB_TEST_SANDBOX_*`, required on nightly runs); a fault-injection proxy for failover tests; and
  the ESLint rule `ipb/port-data-class` (PL2-D-03).
- 2969424: Test images `keycloak` (26.8.1) and `zitadel` (v4.19.5, GHCR, CI only); `startNetwork()` for
  services that talk to each other; `startService({ readyHttp })` probes readiness over HTTP from the
  host for images without a shell.
- 2f29ec8: `existingServiceUrl(name)` for services that CI starts itself (the MinIO server, built from
  source in CI, PL2-D-61).
- 9ac878e: `TEST_IMAGES` adds OpenBao 2.7.1 (KV v2, Transit and database engines) for the SECRETS and KMS
  hermetic legs.
- 2969424: `TEST_IMAGES` adds OpenFGA v1.22.0 for the AUTHZ hermetic leg.
- 858a76a: `TEST_IMAGES` adds the OTel Collector (contrib 0.162.0) and Unleash 8.2.0; `startService` takes
  `files` (configuration copied in before start) and `configure` (bind mounts, networks).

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
- Updated dependencies [7a36249]
- Updated dependencies [13c7379]
- Updated dependencies [13c7379]
- Updated dependencies [13c7379]
- Updated dependencies [0c4535d]
- Updated dependencies [0c4535d]
- Updated dependencies [858a76a]
- Updated dependencies [5482043]
  - @infrabyx/crypto@0.2.0
  - @infrabyx/config@0.2.0
  - @infrabyx/contracts@0.2.0
  - @infrabyx/tenancy@0.2.0
  - @infrabyx/seed@0.2.0
  - @infrabyx/audit@0.1.1

## 0.1.0

### Minor Changes

- 907cfae: PL1 test kit: `startPostgres` (IPB_TEST_PG_URL or Testcontainers postgres:18) with every platform migration, context builders, SECRETS/KMS/STORAGE/FEATURE_FLAG/IDENTITY fakes, the NN pattern suites (@NN-01, @NN-02/45, @NN-18, locked actions, seed refusal), the port contract harness, `infrabyx-migration-lint` over the real PostgreSQL parser with every IPB-09 §09.4.6 rule and checksum manifests, `infrabyx-at-report`, and the IPB ESLint plugin as `@infrabyx/testing/eslint`.

  Audience: developer · Reg: none · Notice class: standard

### Patch Changes

- c2cf60a: PL0 toolchain baseline: pnpm 9 lockfile, Turborepo pipeline, ESLint 10 flat config with the IPB
  rules `ipb/vendor-import`, `ipb/schema-boundary` and `ipb/no-process-env` (placeholders),
  Vitest, Prettier, Renovate per IPB-01 §01.4.1.2, SHA-pinned CI and release workflows, and the
  `ipb:check` structural checks. Released with the seven PL1 packages at 0.1.0 (PL1-D-02 / D-06); the fifteen later-phase packages stay unpublished scaffolds until their own phase.

  Audience: internal · Reg: none · Notice class: standard

- Updated dependencies [c2cf60a]
- Updated dependencies [7dc104c]
- Updated dependencies [542194d]
- Updated dependencies [a17086c]
- Updated dependencies [8f44a2c]
- Updated dependencies [c61454d]
- Updated dependencies [245318b]
  - @infrabyx/audit@0.1.0
  - @infrabyx/config@0.1.0
  - @infrabyx/contracts@0.1.0
  - @infrabyx/crypto@0.1.0
  - @infrabyx/seed@0.1.0
  - @infrabyx/tenancy@0.1.0
