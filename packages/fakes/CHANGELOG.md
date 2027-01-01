# @infrabyx/fakes

## 1.44.0

### Minor Changes

- 27af0f4: PR-UDF-183: `ApplicationStatusChanged` has the optional field `lsp_application_ref` (version 1.9 of the Specification, PR-133), so that a service provider can tell which of its applications the lender's number belongs to. `FakeLender` sends it, and the lender contract asks for it in the first status of an application: that case is red for a lender until it sends the field. No migration. R1-D-835; guide §7ru.
- 65b0e32: The rest of the fields of Ecosystem Specification v1.8. `ADRReferralCreated` and its borrower's view take `cost_borne_by` and `borrower_share_paise` (PR-UDF-174); `GrievanceUpdated` takes the review of an answer at the lender, and `grievanceReviewProblem` compares it with the time of the message (PR-UDF-171); `amount_due_paise` of `CollateralSaleNoticeGiven` is more than zero (PR-UDF-173; the name is proposed, PR-130). `FakeLender.saleNotice`, and two cases in the contract of a lender. All additive; nothing is sent. R1-D-827; guide §7rg.

### Patch Changes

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

## 1.43.0

### Minor Changes

- e2fa310: PR-FBX-2011: `CoolingOffExitRequested` and `CoolingOffExitAnswered` take an optional `disbursement_utr`, the payment the borrower exits from. With it the request's key is `(loan_id, disbursement_utr)`; without it nothing changes. `originationIdempotencyKey` counts it. `FakeLender` answers a request after a returned payout and a new payment once more, and the lender contract has a case for it. R1-D-813; guide §7rb.
- 9d0fc4d: PR-EQ-1007 (2): `verifyWebhook` of Cashfree and Razorpay answers `payment.disputed` when a bank asks a payment back, with `dispute` (id, state, last day, code of the reason). Before it was `other`. A message alone: the port has no call to answer it. `FakePayments.dispute()` makes one in your tests. R1-D-804; guide §7qy.
- c9d80cc: PR-LD-74: `LeegalityEsign`, `DigioEsign` and `FakeEsign` take `signedFileClass`, the STORAGE class of the signed files and their certificates: `REGULATED` (as before, when it is not given) or `CONFIDENTIAL`. No lock and no period is set by the adapter. New in `contracts`: `SIGNED_FILE_CLASSES`, `SignedFileClass`, `signedFileClass`. R1-D-801; guide §7qv.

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

## 1.42.0

### Minor Changes

- 4b267dd: Small requests of Finbyx and Equator. DLT templates of SMS take the tags of TRAI's direction of 18 November 2025 (PR-FBX-1018); the payment fake has numbers that no two processes share, takes back a payment after a restart and settles a day (PR-EQ-1004, PR-EQ-1007 (1)); WhatsApp and push have recording fakes, and all four give the receipt a provider would send (PR-EQ-1009). R1-D-789; guide §7qn.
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
  - @infrabyx/config@1.60.0
  - @infrabyx/crypto@1.32.0

## 1.41.0

### Minor Changes

- a7119b7: An open payment order can be closed (`cancelOrder`; Cashfree, off; Razorpay has no such call). An erasure can leave the sign-in alone when another account uses it (`signInInUse`). A product's own people may change licences (`productPeople`), and a withdrawal counts from its day. The host of the message schemas is `registry.infrabyx.com` (`SCHEMA_REGISTRY`). Migration `tenancy/0064`. R1-D-778 to R1-D-781; guide §7qd to §7qf.

### Patch Changes

- 91f05bf: Security: two different names without Latin letters no longer count as a match in the check of a bank account or a PAN. R1-D-786; guide §7qk.
- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.40.0

### Minor Changes

- f440c6b: CKYC search and download under the registry's version 2.0 through Digio (`digio-ckyc`; `ckycDownloadStart`, `ckycDownloadFinish`), and Cashfree as a second provider for account aggregators (`cashfree-aa`). Both off and never tried. Two new settings, no migration. R1-D-776, R1-D-777; guide §7qb, §7qc.

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1

## 1.39.0

### Minor Changes

- db381ac: The way to another of our products in both directions, off until it is built (PR-LD-68; R1-D-771; guide §7px): `HttpProductChannel` and `ProductChannelReceiver` in `connectors/egress`, `PartnerMtlsClient.get`, `ProductChannelStandIn` in `fakes` and `testing`, and `OutboxRelay({ growingPauses: true })` with pauses for 72 hours (migration `tenancy/0061`). `LEGAL_EVENTS` holds the shapes of `AgreementExecuted`, `CourtOrderRecorded`, `SigningRequestCompleted` and `StampInstrumentVerified`.

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/config@1.58.2

## 1.38.1

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2

## 1.38.0

### Minor Changes

- 4c007b3: `ExperianBureau`, `EquifaxBureau`, `CrifBureau` and `creditBureaus`: the frame of a credit bureau, whose interface the lender brings as a `BureauDialect`. All off. The record of a pull now names its `bureau` (R1-D-759; guide §7ps).

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/crypto@1.30.1

## 1.37.0

### Minor Changes

- dadf398: A caller from outside with a token bound to its key or its certificate, off: `applyKeycloakBoundClient`, `BoundGuard`, `BoundAsker`, and `rights` in `ProductLinks`. Migration `tenancy/0059` (PR-FBX-940, PR-FBX-94, R1-D-753; guide §7pk).
- dadf398: `odt` as a render format, off: `SofficeOdtConverter` runs LibreOffice in a worker of the product (PR-UDF-094, R1-D-755; guide §7pm).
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
  - @infrabyx/contracts@1.118.0
  - @infrabyx/crypto@1.30.0
  - @infrabyx/config@1.57.0

## 1.36.0

### Minor Changes

- 464c90e: - One manifest can name parts of a module, each with its own licence: `parts`, `attachableParts` (PR-UDF-1003, R1-D-746; guide §7pd).
  - An order names its currency, and an adapter says which ones it takes; Razorpay and Cashfree take INR only, as before (PR-EQ-1001, R1-D-747; guide §7pe).
  - Two new ports without an adapter: ESCROW and FX, with stand-ins and contract cases (PR-EQ-1002, PR-EQ-1003, ADR-0022; guide §7pe).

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

## 1.35.0

### Minor Changes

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

## 1.34.0

### Minor Changes

- a00a144: ESIGN: `downloadSignedSoFar` gives the file with the signatures it has now, before everybody has signed, and `SignatureRecord.inFile` says which signature in the file is whose, with the file's length and SHA-256 right after it (PR-LD-59; R1-D-716; guide §7of). `padesSignatureRevisions` of `@infrabyx/crypto` reads the same from any signed PDF. Not proven with a provider yet.
- f0e17b9: A bucket class `TRANSIENT` for regulated files that are needed for 1 to 30 days, and `TransientFiles` (`@infrabyx/connectors/transient`), which notes why a file may lie there, asks for a legal hold before every removal, copies a held file to `REGULATED` first and ends the life of the others (PR-UDF-169; R1-D-717; guide §7og). Off: it takes no file before the owner's decision for a product. Migration `connectors/0031`.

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

## 1.33.0

### Minor Changes

- bf37f1e: `LoanTransferred` and `ServicerChanged` are signed messages, and the new `ChargePosted` tells the LSP of a charge that the lender posts later (PR-073, question #379; R1-D-701; guide §7ww). **Finbyx and Udofin change on the same day:** `isRegulatedMessage` now answers true for the two transfer messages, so an unsigned one is refused. `ChargePosted` is signed, has the key (`charge_id`, `version`), and moves no money; nothing sends it until a lender uses it. `LoanCharge` has an optional `charge_id`. The mock lender sends the new message when a test asks, and the lender's contract cases check it.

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

## 1.32.0

### Minor Changes

- 5e8b2ee: `ADRInvitationAnswered`, the borrower's signed answer to an invitation to conciliate, with `adrInvitationAnswerAgain`, and the optional `answer_by` of a referral. A borrower's product on an older release refuses a referral with `answer_by`, so update it first (PR-086, R1-D-694).
- f46818f: `REQUEST_EVENTS`: what a borrower asks of the lender through an LSP and the lender's signed answers, by version 1.6 of the Ecosystem Specification (service requests, the revocation of a mandate, completed due diligence, requests under the data protection law, and the borrower's reply to a complaint). `FakeLender` takes and answers them.

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1

## 1.31.0

### Minor Changes

- 062db17: The GRC adapter, its stand-in, the stub and the contract cases take a KRI breach, a loss event and a risk snapshot, each with its key and a receipt (PR-UDF-163, R1-D-688).
- c9c43f9: A storage target can read a file back, checked (`openRead`, `readStorageTarget`), and the S3 target takes a file larger than 256 MB in parts (`putParts`, `describe().maxPartsBytes`). Its `credentials` may have an end. `crypto` has `Sha256Stream`. The new port methods are optional (PR-UDF-166, R1-D-693).

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2

## 1.30.1

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.30.0

### Minor Changes

- 2db5ac6: `MemoryStorage` has `previewErasure` and knows `only` and `notAfter`; its objects keep `writtenAt` (PR-LD-24, R1-D-673).
- 1f91abd: `MemoryStorage.erasableKeys` (PR-LD-20, R1-D-674).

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

## 1.29.0

### Minor Changes

- b4b7170: `FakePdf.bundle` and `FakeDocgen.renderHtmlBytes`.

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.28.0

### Minor Changes

- d9d7594: `MemoryStorage` has `eraseObject` with the option `erasure`, and a legal hold that a test can set (PR-EQ-060, R1-D-658).

### Patch Changes

- e51ce78: `FakeLender`: a certificate number can no longer read as an Aadhaar number (PR-UDF-149, R1-D-657).
- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0

## 1.27.1

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/config@1.49.0

## 1.27.0

### Minor Changes

- 0cef664: `FakePayments` has hosted payment pages (`createPaymentPage`, `payPage`, `cancelPaymentPage`) and `findRefund` (PR-OH-41, PR-OH-43).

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

## 1.26.3

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/crypto@1.22.18

## 1.26.2

### Patch Changes

- b67b921: `FakeIdentityBrokers` reports `freshSignIn` where it is on (PR-LDC-86).
- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/crypto@1.22.17

## 1.26.1

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0

## 1.26.0

### Minor Changes

- ca48272: A mailbox as an intake (PR-OH-38): the port `MAILBOX`, `ImapMailboxReader` in `@infrabyx/connectors/mailbox` (IMAP over TLS, reading only) and `MailboxIntake` in `@infrabyx/notify`, which hands each message to the product once, with sender, subject, text, checked attachments and the results of SPF, DKIM and DMARC. Off until `int.mailbox.imap.enabled` is set. Migration `notify` 0013. ADR-0021; R1-D-621; guide §7mj.

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16

## 1.25.4

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/crypto@1.22.15

## 1.25.3

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/crypto@1.22.14

## 1.25.2

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/crypto@1.22.13

## 1.25.1

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12

## 1.25.0

### Minor Changes

- 2155455: SEARCH, VECTOR, OCR, TRANSLATE and CRM_MARKETING are defined, each with a fake and contract cases (PR-LD-08, PR-LD-09, PR-OH-32). `PgSearch` in `@infrabyx/connectors/search` is full text on PostgreSQL for one tenant at a time, in every Indian script, with access lists and removal in the caller's transaction. Migration `connectors` 0021. Guide §7lw.

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.24.0

### Minor Changes

- 2472e9e: Data schemas for the seven dispute events of Specification §6.9, with a basis that must hold up and strict views for a borrower's product; the fake lender and two contract cases for them (PR-UDF-144). One published list of complaint codes: `GRIEVANCE_CODES` (PR-UDF-145). Guide §7lu.

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10

## 1.23.10

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9

## 1.23.9

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.23.8

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7

## 1.23.7

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0

## 1.23.6

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.23.5

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5

## 1.23.4

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4

## 1.23.3

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3

## 1.23.2

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2

## 1.23.1

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.23.0

### Minor Changes

- ff3ad79: COMPANY_DATA: optional `gstinLookup`, `verifyBusinessPan` (name match only), `lookupUdyam` and `lookupLei`, with the fake, contract cases and a struck-off company; no adapter (PR-EQ-023). R1-D-569; guide §7kz.
- f04db8d: `KycPort.digilockerAttributes`: only the DigiLocker attributes asked for, and no file unless asked (Equator PR-EQ-021; R1-D-566; guide §7kx).
- 081e3ab: The lender's events on a booked loan (PR-UDF-113, 118, 119, 122, 124, 125, 126, 135, 137, 138): `LOAN_EVENTS` with 17 schemas (schedules, dues, DPD, asset class, closure, payments, mandates, transfers, fraud reports, collections, interest certificates), `loanEventIdempotencyKey`, `loanEventSubject`, `RE_SERVICING_DOCUMENT_TYPES`; `NOCIssued` may carry `lsp_application_ref`. `FakeLender.loanEvent`, `loanOutbox`, `interestCertificate`, `takeLoanEvent`; `lspLoanEvent` and three contract cases. R1-D-558; guide §7kp.
- e602cba: PAYMENTS: an optional order expiry (`OrderSpec.expiresAt`), and a checkout page only on a host the adapter publishes (`AdapterDescriptor.checkoutHosts`, `assertCheckoutUrl`); a late capture is still reported. `FakePayments` in `fakes`; the gateway stubs keep an expiry (PR-UDF-120). R1-D-561; guide §7ks.
- ff3ad79: KYC `amlScreen`: `AML_LIST_CODES`, the date of each list that answered (`screened`) and `amlCoverage`; `AmlRescreen` screens customers again when they are due; the fake plays near matches and a missing list (PR-EQ-024). R1-D-570; guide §7la.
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
- Updated dependencies [860c06b]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [cf611ea]
- Updated dependencies [551b4f4]
  - @infrabyx/contracts@1.89.0
  - @infrabyx/config@1.35.0
  - @infrabyx/crypto@1.22.0

## 1.22.14

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6

## 1.22.13

### Patch Changes

- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5

## 1.22.12

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4

## 1.22.11

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5

## 1.22.10

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.22.9

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3

## 1.22.8

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2

## 1.22.7

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0

## 1.22.6

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/crypto@1.21.1

## 1.22.5

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0

## 1.22.4

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0

## 1.22.3

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/crypto@1.20.9

## 1.22.2

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8

## 1.22.1

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7

## 1.22.0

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

## 1.21.1

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.21.0

### Minor Changes

- 6faf8d1: The AA_FIU port carries the AA's identity, the signed consent artefact and signature results as evidence (PR-FBX-92; R1-D-462, owner question #291). `@infrabyx/contracts`: a shared `SignatureCheck` (`VERIFIED`, `NOT_VERIFIED` or `FAILED`, by `PLATFORM`, `PROVIDER` or `NONE`, with `alg`, `keyId`, `checkedAt` and `reason`), `signatureNotVerified`, `CompactJws`, `isCompactJwsShape`, `AA_ID_REGEX`, `aaIdFromHandle` and `AaConsentEvidence`; optional `aaId`, `artefactJws` and `artefactSignature` on `AaConsent` and `fipSignature` on `FiPayload`. `@infrabyx/fakes`: the fake AA fills them with a synthetic artefact and NOT_VERIFIED results, with options and `sendArtefact` for other results; `fakeConsentArtefactJws`. `@infrabyx/connectors`: `setu-aa` fills `aaId` from the handle's suffix (kept in an optional `aaId` on `SetuConsentRecord`) and NOT_VERIFIED results; no artefact yet. `@infrabyx/testing`: contract cases for the shapes, for no result VERIFIED by the platform and for a malformed or oversize artefact never returned. No signature is verified: RS256 is not an approved algorithm.

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4

## 1.20.0

### Minor Changes

- 6f47464: The pledgee's daily statement (PR-FBX-928; R1-D-452, R1-D-460): optional `PledgeDepPort.pledgeeStatement({ pledgeeAccount, asOf })` and `LienRtaPort.lieneeStatement({ lieneeRef, asOf })` list every pledge (`CONFIRMED`, `CLOSURE_REQUESTED`, `INVOCATION_REQUESTED`) or lien (`MARKED`, `REVOCATION_REQUESTED`, `INVOCATION_REQUESTED`) in force in that name at the end of `asOf` in India, one entry per pledge and ISIN or lien and scheme, with the provider's own `statementRef`; ids and units only. A date after today in India, or more than 10,000 entries (`STATEMENT_MAX_ENTRIES`), is refused `unsupported`, never cut short. `PledgeeStatementSchema`, `LieneeStatementSchema` and `indiaDate` are exported. The fakes implement both; `cdsl-las`, `nsdl-epledge`, `mf-central`, `cams` and `kfintech` speak stub-shaped statement paths (off and unproven); the stubs and contract cases in `@infrabyx/testing` cover both.

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3

## 1.19.4

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2

## 1.19.3

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1

## 1.19.2

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2

## 1.19.1

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1

## 1.19.0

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

## 1.18.3

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1

## 1.18.2

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/config@1.26.2

## 1.18.1

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3

## 1.18.0

### Minor Changes

- 1dfa3be: The pledge, lien and price-feed ports (PR-FBX-909; R1-D-430, R1-D-433, ADR-0019). `contracts`: `PledgeDepPort`, `LienRtaPort` and `PriceFeedPort` with Part 7.3's states (`PLEDGE_TRANSITIONS`, `LIEN_TRANSITIONS`), request schemas, refusal helpers and `priceSnapshotAge`; catalogue entries `PLEDGE_DEP`, `LIEN_RTA`, `PRICE_FEED`; `collateralPersonalDataProblems` takes the identifier fields to skip. `fakes`: `FakePledgeDepository`, `FakeLienRta`, `FakePriceFeed` and their fixtures. `testing`: `pledgeDepContractCases`, `lienRtaContractCases`, `priceFeedContractCases`, `collateralSamples` and the stubs `startPledgeDepStub`, `startLienRtaStub`, `startPriceFileStub`. `connectors`: stub-shaped adapters `cdsl-las`, `nsdl-epledge` (`./pledge-dep`), `mf-central`, `cams`, `kfintech` (`./lien-rta`), `nse-bhavcopy`, `amfi-nav`, `bond-valuer` (`./price-feed`), all off and unproven. `config`: their `enabled` and `host` settings, off and empty.

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2

## 1.17.3

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1

## 1.17.2

### Patch Changes

- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/config@1.25.5

## 1.17.1

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.17.0

### Minor Changes

- 436b854: `fixtureTrustDocuments(product?)` and `new FakeTrustFeed({ product })` add the product as a publication target of each fixture document, so its `TrustMirror` shows them (PR-EQ-009; guide §7gu).

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3

## 1.16.0

### Minor Changes

- 96abda0: `FakeTelephony` answers inbound calls (`configureInbound`, `inbound`, `receiveInbound`) and locks a stored recording with `recordingLock`, honouring `retainUntil` (PR-FBX-74; guide §7go).

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2

## 1.15.1

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.15.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0

## 1.14.0

### Minor Changes

- 443b02c: `FakeLender` signs `DisbursementFailed`, and `returnDisbursement(applicationId)` returns a settled payout (`returned_utr`, `returned_at`); `disburse` then pays the loan out again with a new UTR and its own cooling-off end (PR-053; R1-D-350).

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12

## 1.13.0

### Minor Changes

- 15de6fb: `FakeLender.failDisbursement(applicationId)`: a payout that fails before it settles is told by `DisbursementFailed` (attempts from 1, the loan's id fixed by the first); the application stays accepted and `disburse` pays out the same loan (PR-UDF-092, R1-D-344).

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11

## 1.12.6

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10

## 1.12.5

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.12.4

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8

## 1.12.3

### Patch Changes

- bdd282a: PR-FBX-57 (R1-D-304): `FakeCreditBureau` and `FakeAccountAggregator` attach a CLEAN scan record (`fakeCleanScan`) to each file they return, as the platform's adapters now do. `FakeFileScan` also reports EICAR in its JSON-string form (`EICAR_IN_JSON`), which is what a connector stores when a vendor's JSON carries the test string.
- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7

## 1.12.2

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/crypto@1.15.6

## 1.12.1

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5

## 1.12.0

### Minor Changes

- 95acbf9: A return URL on the ESP's hosted signing page (Udofin PR-UDF-086; R1-D-287). `contracts`: `Signer.returnUrl`, an optional `returnUrl` on `aadhaarEsign` and `dscSign`, `returnUrlProblem` and `ESIGN_RETURN_URL_MAX` (https with a host; no query string, fragment or `@`; at most 2,048 characters). `connectors`: Digio passes it in the hosted page's own `redirect_url` parameter, Leegality per invitee at creation (a different session return URL is refused `return_url_fixed`); an invalid one is refused `IPB-PORT-001` `return_url_invalid` before any vendor call. `fakes`: `FakeEsign` checks and records it (`returnUrlOf`). `testing`: tests only.

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4

## 1.11.3

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.11.2

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.11.1

### Patch Changes

- 4fbcf73: `FakeFileScan` maps a failed STORAGE read with `scanReasonOfReadError`, as `clamav` does: `IPB-KMS-001` is `storage_key_unavailable` (R1-D-276).
- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.11.0

### Minor Changes

- 695bc94: Udofin PR-UDF-080 (R1-D-269): `MemoryStorage` takes `MemoryStorageOptions` (the named-key options plus `readError(key)`): `"integrity"` makes `get` and `replicateTo` throw `IPB-STOR-005` with `meta.reason: "hash_mismatch"` for an existing object, as the `s3` adapter does for a tampered object; `"unavailable"` makes `get` throw `IPB-PORT-002` before the lookup. Opt-in: without it nothing changes, and editing `objects` directly is still not detected. `FakeFileScan` answers `ERROR` `hash_mismatch` (was `unavailable`) when STORAGE refuses the read for integrity, as `clamav` does.

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2

## 1.10.1

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.10.0

### Minor Changes

- 86f3d6e: `FakeFileTransfer` (`fake-file-transfer`), the in-memory FILE_TRANSFER server and the CI-green alternative to the `sftp` adapter (Udofin PR-UDF-071; R1-D-254, ADR-0014), with `FakeFileTransferOptions`, `FileTransferFixtures` and `fileTransferFakeFixtures`. It keeps the port's rules: the path rule, the class (REGULATED at least, never SECRET), the `get` cap, no overwrite (`exists`), `not_found` (a put into a missing directory included), `not_a_file`, the list cap, an `enabled` switch and the abort signal; `seed`, `mkdir`, `freshDir` and `stored` for tests. Nothing existing changes.
- c4e2d65: `FakeEsign` `downloadSigned(id, { keyRef })` and `downloadSignedDocuments(id, { keyRef })` write the signed PDF and the chains under the named STORAGE key (Udofin PR-UDF-074; R1-D-260); `signedObjects()` entries carry `keyRef`. A reference the STORAGE fake does not know fails the download with its refusal and writes nothing; a malformed one is refused `IPB-PORT-003` `key_ref_invalid`. The files are written once: a later download naming another reference (or none, after one) is refused `IPB-PORT-003` `key_ref_changed`. Without `storage` the reference is only checked for format.
- af54ffe: `MemoryStorage.keyRefStatuses` and the `keyStateError(tenantId, keyRef)` option (Udofin PR-UDF-076; R1-D-261): `"unavailable"` makes the key-state read (`describeKey`) of that reference throw `IPB-PORT-002`, from `keyRefStatus` and `keyRefStatuses`; `"not_described"` answers `storage_key_not_described` from `keyRefStatuses` and `storage_key_unavailable` from `keyRefStatus`, as the `s3` adapter does. Without the option nothing changes.
- b909f64: `FakeDocgen` can write real files to STORAGE (Udofin PR-UDF-077, R1-D-259): `new FakeDocgen(templates, { storage, renderers: { pdf: toPdf, docx: toDocx }, bucketClass? })`. Each `render` and `renderHtml` then lays out a document (the template and version as title and level-1 heading, one paragraph per data field in key order; for HTML, its title and block text, never its head, scripts or styles; text outside printable ASCII and the rupee sign shown as `?`), renders it and writes the bytes under the request's prefix as `tenant/<tenant>/<module>/<ULID-shaped id>.<ext>` with the bytes' SHA-256 (`CONFIDENTIAL` by default). `pdf` is plain PDF, `pdfa` asks for PDF/A-2b with PDF/UA-1 (`{ pdfa: "2b", pdfua: true, lang: "en" }`), `docx` needs a `docx` renderer (`IPB-PORT-001` otherwise), `html` writes the escaped page. The id comes from the bytes' hash, so a deterministic renderer gives the same key and bytes for the same request; a prefix that is not `tenant/<tenant>/<module>` is refused before anything is written. The renderers are passed in because `@infrabyx/fakes` cannot depend on `@infrabyx/export` (a cycle through `@infrabyx/testing`). New types `FakeDocgenFiles`, `FakeDocgenRenderers`, `FakeDocgenDocument`, `FakeDocgenPdfOptions`. Without the second argument nothing changes.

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

## 1.9.0

### Minor Changes

- aa0e0e8: `FakeLender`'s `LoanDisbursed` carries `lsp_application_ref` (the LSP's reference from `ApplicationSubmitted`) alongside `application_id` (Udofin PR-UDF-061 finding (i); R1-D-256). The subject and `seq` are unchanged.
- 2a00cc7: `FakeEsign` as an ESP with certificates, STORAGE and multi-document envelopes (Udofin PR-UDF-070; R1-D-251). Every signature record carries `signerCertificate` from a throwaway test CA (made on first use; the common name is the signer's name). `new FakeEsign({ storage, now? })` reads each document from STORAGE (refusing `hash_mismatch` or a non-PDF), signs it as a real PAdES incremental update per signer, and on the first download writes the signed PDF and each signer's PEM chain to STORAGE (REGULATED, IPB-01-27 keys under the document's tenant, SHA-256 of the bytes; `certChainRef` is the chain's key). `createMultiDocumentEnvelope`, `downloadSignedDocuments`, `signDocument` and the envelope's `documents` status: it completes only when every document is signed by every signer. Test hooks: `signedObjects()`, `failNextDownload(error?)`, `setSignerCertificate(ref, testSignerOrDerOrPem)`, `decline(id, ref)`, `trustStore()`. `new FakeEsign()` and `new FakeEsign(() => date)` keep the earlier download reference; signing again for a signer who already signed is now a no-op, and the not-completed refusal carries `meta.reason: "not_completed"`.
- 0598167: `FakeLender`'s execution pack uses the PR-UDF-075 additions (R1-D-258) in both carriers: the agreement's e-stamp evidence names `estamp_system: "SHCIL"`, each not-stampable entry `reason_code: "NOT_AN_INSTRUMENT"` (`not_stampable_reason_code` in the manifest) and the disbursement clause `clause_ref: "4.2"` beside `page_or_clause_ref: "cl.4.2"`.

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

## 1.8.0

### Minor Changes

- 674b8db: `FakeAccountAggregator` writes each FI payload to STORAGE on `fetch` (Udofin PR-UDF-065; R1-D-243), as the `setu-aa` adapter does: the bytes of a synthetic ReBIT-shaped JSON payload (new export `fakeFiPayload`) in the `REGULATED` class, under an IPB-01-27 key `<dataPrefix><ULID>.json`, and the result's `sha256` is the lower-case hex SHA-256 of exactly the stored bytes, so a STATEMENT_ANALYSIS adapter can analyse the payloads by reference. New constructor option `storage` (a `StoragePort`) and property `storage`; without it the fake keeps its own `MemoryStorage`, so `new FakeAccountAggregator()` works as before. Changed: a payload's `storageKey` was `<dataPrefix><sessionId>-<fiType>.json`, which was not an IPB-01-27 key and named nothing in STORAGE, and its `sha256` hashed no stored bytes; a test that matched the old key shape or the old digest must read the payload from `storage` instead. `AccountAggregatorFixtures` gains optional `storageOf`, set in `ACCOUNT_AGGREGATOR_FAKE_FIXTURES`.
- 373c28c: PR-UDF-054 (E8; R1-D-245): `FakeEstamp.recordCertificate` records a stamp bought outside the platform, with the shared `assertStampRecord` check, once per idempotency key and a certificate number once per State and channel (`IPB-PORT-004`, `certificate_reused`); `verify` and `attach` work on recorded certificates as on bought ones. Additive; `purchase` and DDE are unchanged.

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0

## 1.7.0

### Minor Changes

- f0edee3: Named tenant key status (Udofin PR-UDF-068; R1-D-239). `contracts`: optional `StoragePort.keyRefStatus(tenantId, keyRef, { bucketClass, compartment?, describeKey? })` answering `{ status: "resolves", keyState? }` or `{ status: "refused", reason, keyState? }` with a write's refusal label or `storage_key_unavailable`, never a key id; `STORAGE_KEY_STATES`, `STORAGE_KEY_UNAVAILABLE`, `isValidStorageTenantId` and `storageKeyRefStatusRefusal`. `connectors`: `S3Storage.keyRefStatus` runs the write's own checks and, with `describeKey`, one read-only KMS `DescribeKey` (a key that is not `Enabled`, or that the role may not describe, answers `storage_key_unavailable`); `MinioStorage` declares it `unsupported`. `fakes`: `MemoryStorage.keyRefStatus` and a `keyStates` option. `testing`: a STORAGE built-in contract case. Read-only, not ledgered; no setting, no migration.

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3

## 1.6.0

### Minor Changes

- fe2bcf7: `FakeLender` (PR-UDF-061 items 13 to 17; R1-D-236):

  - **Envelope subject and seq (§3.2):** `subject` is the aggregate id (`originationSubject`: the application id for the origination events, so one application's status changes, decision, KFS, sanction letter and pack are one stream; the loan id for `LoanDisbursed` and `CoolingOffExitAnswered`; the document id for `DocumentShared`) and `seq` counts per subject from 1. Tests that read the subject as the idempotency key, or `seq` as one counter across the lender, change.
  - **Real synthetic PDFs:** every document is a small valid PDF (`pdfFixture`), and `KFSIssued.document_sha256`, `SanctionLetterIssued.document_sha256` and each `DocumentShared.sha256` are over those bytes; the KFS and the sanction letter carry `document_version: 1`.
  - **v2 document JWS:** each `DocumentShared` is signed with `signDocumentJwsV2` (type, media type, size and application bound) and carries `language: "en"`; `getDocument` answers `media_type`, `size_bytes`, `type` and `application_id`.
  - **The execution pack follows the acceptance:** the KFS and the sanction letter are shared after the sanction; after `BorrowerAccepted` the lender shares the loan agreement, terms and conditions, product summary, privacy policy and the agreement's e-stamp certificate, emits the signed `ExecutionPackIssued` (the CF para 9(3) set, the accepted KFS, enclosures, stamp evidence, not-stampable list, the covenant declared for a request purpose starting `BUSINESS`) and then shares the interim `EXECUTION_PACK_MANIFEST` document. `executionPack()` is refused `pack_unknown` before the acceptance.
  - `CoolingOffExitAnswered` is signed.

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/config@1.22.2

## 1.5.0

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
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2

## 1.4.0

### Minor Changes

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
  - @infrabyx/crypto@1.9.1

## 1.3.0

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
  - @infrabyx/config@1.21.0

## 1.2.0

### Minor Changes

- 3c4b588: The origination contract of Ecosystem Specification §6.2 and §6.3 and a mock lender (Udofin PR-UDF-051; R1-D-217). `contracts/events`: `EligibilityCheckRequest` and `EligibilityCheckAnswer` for the synchronous `POST /v1/eligibility-checks` (3 s budget, `lender_unavailable` past it), the v1 data schemas of `ApplicationSubmitted`, `ApplicationStatusChanged`, `AdditionalInfoRequested`, `DecisionMade`, `KFSIssued`, `SanctionLetterIssued`, `BorrowerAccepted`, `CoolingOffExitRequested` and `LoanDisbursed`, `ORIGINATION_EVENTS` (type, schema, idempotency fields, direction, regulated), `ORIGINATION_REGULATED` and `originationIdempotencyKey`. `crypto`: `localRegulatedSigner(kid)`, an ES256 signer on an in-memory key for tests and fakes only. `fakes`: `FakeLender`, which answers the calls, emits the journey's envelopes and signs the regulated ones (`keys` to verify), with `script` and `outbox` hooks. `testing`: `lenderContractCases()` and `lspEvent()`. Nothing existing changes.

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1

## 1.1.0

### Minor Changes

- 82dc7ef: The AA consent's FIU check, approval link and product reference (Udofin PR-UDF-050; R1-D-204). `contracts`: `AaConsentRequest.fiuId?` (the FIU the consent is for, `AA_FIU_ID_REGEX`) and `AaConsentRequest.consentArtefact?` (the product's own `{ kind, id }`, R1-D-203; `consentRef` is unchanged, the required `cpr_` string); `AaConsent.fiuId?` (the FIU the AA reports) and `AaConsent.approvalUrl?` (the AA's customer approval page, only while PENDING); `aaFiuMismatch`, `AA_FIU_MISMATCH` (`fiu_mismatch`), `aaApprovalUrlAllowed` (`https:`, no user information, an exact listed host, and no 12-digit run or Aadhaar-like number once every RFC 9562 UUID is set aside, so an id whose last group is all digits is accepted; owner answer #154), `RFC9562_UUID`, `isRfc9562Uuid` and `AA_APPROVAL_URL_REFUSED` (`approval_url_not_allowed`). When a request names a FIU, a consent the AA reports for another FIU, or for none, is refused `IPB-PORT-001` `fiu_mismatch` (definite) before anything is kept or returned, and so is every later read-back (`consentStatus`, `revoke`, `fetch`, `handleWebhook`); a request without `fiuId` is compared with nothing, as before. `connectors` (`SetuAccountAggregator`): reads the FIU from the consent read-back's `detail.FIU.id`, keeps the asked FIU in `SetuConsentRecord.fiuId`, answers Setu's link as `approvalUrl` while PENDING only after `aaApprovalUrlAllowed` against the new `approvalHosts` option (default Setu's two hosts), reads the consent back before keeping its record so a refused one leaves none, and deprecates `approvalUrl(consentId)`. `fakes` (`FakeAccountAggregator({ fiuId?, approvalHost? })`) reports its own FIU (`fake-fiu`) and a letters-only link while PENDING, with `reportFiu` and `consentsKept` test hooks; `AccountAggregatorFixtures` gains optional `fiuId` and `reportFiu`. `testing` adds the AA contract cases (calls with and without a consent artefact, the FIU refusals, the link only while PENDING, an Aadhaar-like sweep) and the Setu stub's `fiuId`, `reportFiu`, `linkBase` and `nextConsentId` hooks (its ids are any random UUID, an all-digit last group included).
- 1cdbf0f: Aadhaar offline verification names its form (Udofin PR-UDF-039; R1-D-190). `AadhaarOfflineCheck.kind` (`AADHAAR_OFFLINE_KINDS`: `xml_zip`, the default, or `secure_qr`): the ZIP needs its share code, a Secure QR is refused with one; `AadhaarOfflineResult.kind` echoes it. The contract states the stored-object SHA-256 check before any parse or vendor call (`hash_mismatch`) and that no field carries more than the last four digits. Digio refuses `secure_qr` as `unsupported` until its path is checked against UIDAI's Secure QR specification; the fake verifies both forms. `kycContractCases` gains the case.
- 2f9d3f8: Aadhaar OTP e-KYC for a notified reporting entity (Udofin PR-UDF-041; R1-D-194). `KycPort.aadhaarOtpRequest({ uid, uidKind, consent }, call)` returns `{ txn, expiresAt }` with the evidence and `aadhaarOtpVerify({ txn, otp }, call)` returns `{ ekyc, signatureValid, uidLast4 }` with the evidence; both optional on the interface, provided by `FakeKyc`, `DigioKyc`, `IdfyKyc` and `kycMethodRouter` (the new `aadhaar_otp` method). Every call is refused `not_configured` before any vendor call unless the adapter is built with `notifiedEntity: true`. `contracts` adds `AadhaarOtpRequest`, `AadhaarOtpVerify`, `AADHAAR_UID_KINDS`, `AADHAAR_OTP_REFUSALS` (`uid_invalid`, `mobile_not_linked`, `otp_invalid`, `otp_expired`, `not_configured`) and `aadhaarUidValid` (12-digit Aadhaar number with first digit 2 to 9, or 16-digit VID, each with the Verhoeff check; grouped forms refused). The e-KYC response is written to the adapter's STORAGE; one that carries a full number is refused `ekyc_holds_number`. `aadhaarOtpVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer, the same key with another code or transaction is `IPB-PORT-004`. `connectors` adds `AadhaarOtpVerifyStore`, `PgAadhaarOtpVerifyStore`, `MemoryAadhaarOtpVerifyStore` and the migration `0011_kyc_aadhaar_otp_verify.sql` (`connectors.kyc_aadhaar_otp_verify`, forced RLS); `IdfyKyc` gains `currentTenant`. `fakes` adds `FAKE_AADHAAR_OTP`, `syntheticUid`, `AadhaarOtpFixtures` and `KycFixtures.aadhaarOtp`; `testing` adds five contract cases and the Digio and IDfy stubs' Aadhaar OTP.
- 9e626ef: Bank account checks by mode, keyed retries and the penny-drop funding statement (Udofin PR-UDF-043; R1-D-196). `BankAccountCheck` gains an optional `mode` (`"pennyless"` or `"penny_drop"`, `BANK_ACCOUNT_MODES`) and `BankAccountResult` an optional `mode` (the mode used; always set by the platform's adapters and the fake). An adapter that cannot honour the mode asked refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`BANK_ACCOUNT_MODE_UNSUPPORTED`) before any vendor call, never falling back to another mode; omitted, the adapter's configured mode is used and reported. `bankAccountVerify` is idempotent on `call.idempotencyKey` for 24 hours: a retry gets the first answer with no vendor call, and the same key with another account, IFSC, name or mode is `IPB-PORT-004`; a keyed penny drop whose first call did not finish is never sent again (`pending_unresolved`). The status set is unchanged (`BANK_ACCOUNT_STATUSES`). `contracts` adds `KYC_ADAPTER_FUNDING` and `kycAdapterFunding(adapter)`: per adapter, who funds a penny drop (`provider`, `tenant` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until verified. `DigioKyc` and `IdfyKyc` now provide pennyless bank account checks (stub-shaped, adapters off) and refuse a penny drop `mode_unsupported`; `connectors` adds `BankAccountVerifyStore`, `PgBankAccountVerifyStore`, `MemoryBankAccountVerifyStore`, `keyedBankAccountVerify` and the migration `0012_kyc_bank_account_verify.sql` (`connectors.kyc_bank_account_verify`, forced RLS); `kycMethodRouter` moves a check past an adapter that refuses `mode_unsupported`, but not a keyed check or a penny drop past an unavailable one; the router's breaker no longer counts `mode_unsupported`. `FakeKyc` honours both modes (options `bankAccountModes`, `bankAccountMode`) and counts `bankAccountVendorCalls`; `fakes` adds `KycFixtures.bankAccount` (`BankAccountFixtures`); `testing` adds four contract cases and the Digio and IDfy stubs' bank accounts.
- aac1c2c: A product's own consent artefact beside the bureau consent receipt (Udofin PR-UDF-049; R1-D-203, owner answer #153). `BureauPullRequest.consentRef` is unchanged (the required `cpr_<ULID>` string), so no caller or adapter outside the platform needs a change. New optional `BureauPullRequest.consentArtefact: { kind, id }`, the product's own purpose-consent artefact for the same pull, and `BureauReport.consentArtefact?`, echoed only when the request carried one (an answer to a pull without it is exactly as before). `contracts` adds `ports/consent-ref`: `ConsentReceiptRef` (the `cpr_` string), `ConsentArtefact` (strict `{ kind, id }`: `kind` one to four dot-separated `[a-z][a-z0-9_]*` segments, 3 to 64 characters, `cpr` and `cns` reserved; `id` 3 to 128 characters of `[A-Za-z0-9._-]`, not a platform `cpr_`/`cns_` id; neither may hold a standalone run of 10 or more digits, an Aadhaar-like number (`findAadhaarLike`) or a standalone PAN-shaped run; each refusal a fixed label from `CONSENT_ARTEFACT_REFUSALS`), `consentArtefactProblem`, `consentInForce` (the artefact as `<kind>:<id>` when present, else `consentRef`) and `consentEcho`. The platform checks an artefact's shape only; the product asserts the consent behind it. Neither is sent to the CIC. `fakes` (`FakeCreditBureau`) and `connectors` (`CibilBureau`, whose pull record keeps `consentArtefact?` beside `consentRef`) accept and echo both; `testing` adds contract cases for calls with and without an artefact and the refusals, `contractConsentArtefact` and `malformedConsentArtefacts`.
- d58d5f0: DigiLocker start, document evidence and idempotent pulls (Udofin PR-UDF-040; R1-D-193). `KycPort.startDigilocker({ docTypes, returnUrl }, call)` returns `{ consentSession, signInUrl, expiresAt }` with the evidence; optional on the interface, provided by `FakeKyc`, `DigioKyc` and `kycMethodRouter`, refused `unsupported` by `IdfyKyc`. The return address must pass `digilockerReturnUrlAllowed` (`https:`, no user information, no 12-digit run, a host on the adapter's `digilockerReturnHosts`), else `return_url_not_allowed`. `DigilockerDocument` gains `evidence` and `signatureValid` (`null` when the vendor does not report it). `digilockerPull` is idempotent on `call.idempotencyKey` for 24 hours: a retry returns the stored documents instead of `consent_used`, the same key with another session or other types is `IPB-PORT-004`. `connectors` adds `DigilockerPullStore`, `PgDigilockerPullStore` and `MemoryDigilockerPullStore` and the migration `0010_kyc_digilocker_pull.sql` (`connectors.kyc_digilocker_pull`, forced RLS); the Digio stub gains the start and `completeDigilocker`; `kycContractCases` gains three cases and `KycFixtures.digilockerReturnUrl`.
- dbaecff: V-CIP webhooks verified without a vendor call (Udofin PR-UDF-046; R1-D-199). `KycPort.verifyWebhook(rawBody, headers, meta?) → { eventId, vcipId, receivedAt }` (`KycWebhookReceipt`), optional on the interface, checks a webhook's size, signature, window and replay only, with no vendor call and no read-back, so a product answers 401 to an unverified event, records `eventId` in its module inbox, acknowledges within 2 s and reads the session back with `vcipStatus` from its queue (IPB-10-27). `handleWebhook` keeps its signature and, where `verifyWebhook` exists, is `verifyWebhook` and then `vcipStatus`. `contracts` adds `verifyKycWebhookWith` (the order: the body's size, at most `KYC_WEBHOOK_MAX_BODY_BYTES` (64 KiB) before anything is read; the Standard Webhooks headers; the signature and `KYC_WEBHOOK_TOLERANCE_SECONDS` (300) window; the replay claim on the delivery's id and timestamp; then the session id), `KYC_WEBHOOK_REFUSALS` (`body_too_large`, `signature_invalid`, `timestamp_stale`, `event_replayed`; `IPB-API-018`, definite), `kycWebhookRefused`, `KYC_WEBHOOK_MALFORMED` (`IPB-PORT-001` for a verified event naming no session) and `KycWebhookReplayStore`. `crypto` adds `verifyStandardWebhook` (C-13: HMAC-SHA-256 over `<id>.<timestamp>.<body>` as IPB-10-21 defines it, constant time, ±5 minutes, `whsec_` secrets, rotation, `v1` only) and `signStandardWebhookForTest`; no new algorithm. `FakeKyc` verifies Standard Webhooks (`FAKE_KYC_WEBHOOK`, `signFakeKycWebhook`, option `webhook: { secrets, replay }`, `vcipStatusVendorCalls`), and its `handleWebhook` now refuses an unsigned event. `KycFixtures.webhook` (optional) drives two new contract cases. `connectors` adds `standardWebhookKycVerifier` for an adapter whose provider signs with Standard Webhooks; `DigioKyc` and `IdfyKyc` refuse `verifyWebhook` `unsupported`; `kycMethodRouter` routes it under `vcip`. **Products: `FakeKyc.handleWebhook` and `verifyWebhook` now refuse an unsigned delivery, so a test that posts an event to the fake must sign it with `signFakeKycWebhook(body)` (from `@infrabyx/fakes` or `@infrabyx/testing`) and pass the headers it returns.** C-13 covers Standard Webhooks v1 by the owner's approval (R1-D-210); RFC 9421 is not approved.
- 80a843a: Liveness by mode, applied thresholds, keyed retries and the template retention statement (Udofin PR-UDF-044; R1-D-197). `LivenessCheck` gains an optional `mode` (`"passive"`, `"active_gesture"` or `"active_voice"`, `LIVENESS_MODES`) and `ScoreResult` an optional `threshold` (the threshold the adapter applied, for liveness and face match) and `mode` (the liveness mode used); the platform's adapters and the fake always set them. An adapter that cannot honour the mode refuses `IPB-PORT-002` with `meta.reason: "mode_unsupported"` (`KYC_MODE_UNSUPPORTED`, which `BANK_ACCOUNT_MODE_UNSUPPORTED` now equals) before any vendor call, never falling back; omitted, the configured mode is used and reported. `livenessCheck` and `faceMatch` are idempotent on `call.idempotencyKey` for 24 hours, a key scoped to its method: a retry gets the first answer with no vendor call, and the same key with other frames, another mode or other images is `IPB-PORT-004`. `score` is a finite number from 0 to 1 (`kycScoreValid`): an adapter normalises a vendor score on its known scale and refuses any other `IPB-PORT-003` with `meta.reason: "score_out_of_range"` (`KYC_SCORE_OUT_OF_RANGE`), never clamping. `contracts` adds `KYC_ADAPTER_RETENTION` and `kycAdapterRetention(adapter)`: per adapter, whether the vendor keeps a face template or embedding beyond the call (`none`, `kept` or `unknown`) and the source, a statement only; Digio and IDfy are `unknown` until a written vendor statement. `IdfyKyc` honours `passive` liveness only (its photo liveness), reports its thresholds (now checked to be from 0 to 1), reads scores on the scale `IDFY_SCORE_SCALE` (1, or the option `scoreScale: 100`) and refuses one off it instead of guessing the scale and clamping; `DigioKyc` has no liveness or face-match path and still refuses both `unsupported`. `connectors` adds `KycScoreCheckStore`, `PgKycScoreCheckStore`, `MemoryKycScoreCheckStore`, `keyedScoreCheck`, `livenessMode`, `scoreOnScale` and the migration `0013_kyc_score_check.sql` (`connectors.kyc_score_check`, forced RLS; no image, template, embedding or storage reference in clear); `kycMethodRouter` moves any call past `mode_unsupported` and keeps a keyed liveness check or face match with an unavailable adapter. `FakeKyc` honours every liveness mode (options `livenessModes`, `livenessMode`, `livenessThreshold`, `faceMatchThreshold`), counts `livenessVendorCalls` and `faceMatchVendorCalls`, and `offScaleNext()` makes its next score off the scale; `fakes` adds `KycFixtures.scores` (`ScoreFixtures`); `testing` adds seven contract cases and the IDfy stub's `livenessChecks`, `faceMatches` and `scoreOnce`.
- ff2a74b: The STATEMENT_ANALYSIS port, its adapters and its fake (Udofin PR-UDF-048; R1-D-202; ADR-0012). `contracts` adds `StatementAnalysisPort`: `analyse({ subjectRef, inputs: [{ fiType, storageKey, sha256 }], reportPrefix }, call?) → StatementAnalysis` (`analysisId` `sta_<ULID>`, `state` `COMPLETED`, `PENDING` or `FAILED`, `report?: { storageKey, sha256 }`, `failureReason?`, `adapter`, `method`, `vendorRef`, `checkedAt`), `status(analysisId, call?)` and `handleWebhook(rawBody, headers, meta?)`, with `StatementAnalysisRequest` (strict; STORAGE references and SHA-256s only, up to 24 inputs in the report prefix's tenant, no Aadhaar-like subject reference; every field REGULATED), `StatementAnalysisResult`, `statementAnalysisResultOnly`, `STATEMENT_ANALYSIS_FAILURES`, `STATEMENT_ANALYSIS_REFUSALS`, `assertStatementAnalysisClass`, `statementInputFormat`, the catalogue entry (tier 2, `int.statement_analysis.`, in `R1_PORTS`), the `sta` id prefix and `PORT_DEFAULT_DATA_CLASS.STATEMENT_ANALYSIS = "REGULATED"`. `config` registers `int.statement_analysis.platform.enabled`, `int.statement_analysis.http.enabled` (both false) and `int.statement_analysis.http.host` (empty). `connectors` adds `@infrabyx/connectors/statement-analysis`: `PlatformStatementAnalyser` (`platform-statement`, the reference: in-platform, no vendor or egress, a checksum-summary report and nothing from a statement's content) and `HttpStatementAnalyser` (`http-statement`, a vendor-neutral HTTP alternative, every vendor shape stub-shaped), both off and refusing `handleWebhook` `unsupported`; `StatementAnalysisStore`, `PgStatementAnalysisStore`, `MemoryStatementAnalysisStore` and the migration `0014_statement_analysis.sql` (`connectors.statement_analysis`, forced RLS, hashes and references only, 24 hours); keyed retries answer the same analysis with one analyser call and the key with another request is `IPB-PORT-004`; an input outside the REGULATED class, or a call class other than REGULATED, is `IPB-PORT-003` before any analyser call, and the router's method table refuses an instance that cannot carry REGULATED. `fakes` adds `FakeStatementAnalysis` (its webhook signed with the approved C-22 profile under a development key), `signFakeStatementAnalysisNotification`, `fakeStatementAnalysisWebhookKeys` and `StatementAnalysisFixtures`; `testing` adds `statementAnalysisContractCases`, `statementAnalysisFakeFixtures`, `contractStatement`, `startStatementAnalysisStub` and the ESLint plugin's port default. Run `infrabyx-migrate` for `connectors/0014` if you wire the adapters' PostgreSQL store.
- d35f7e9: The RE-hosted V-CIP launcher and its signed hand-off (Udofin PR-UDF-045; R1-D-198). `KycPort.launchVcip({ context, jws }, call) → { vcipId, launchUrl, expiresAt }` (`VcipLaunch`, with the evidence), optional on the interface, lets an LSP hand a customer to an RE's V-CIP without hosting any V-CIP component. `contracts` adds `VcipHandoffContext` (tenant, RE, LSP, customer reference, journey id, issued-at, expires-at, nonce: ids and times only, strict, at most `VCIP_HANDOFF_MAX_LIFETIME_SECONDS` (900) from issue to expiry, no field with a 12-digit run or an Aadhaar-like number), `LaunchVcip`, `VCIP_HANDOFF_REFUSALS` (`handoff_invalid`, `handoff_replayed`, `handoff_expired`), `vcipHandoffFailure`, `vcipHandoffTimeRefusal`, `vcipLaunchUrlAllowed` (`https:`, the adapter's exact hosts, no user information, no number) and `VCIP_LAUNCH_URL_REFUSED`. The LSP signs the context with the existing `signRegulatedMessage`; the adapter verifies it with `verifyRegulatedMessage` and its replay store before any vendor call (nothing new in cryptography), and refuses `IPB-PORT-001` with a fixed label, definite. `vcipStatus(vcipId, call?)` takes an optional `PortCall` and reads under its tenant. `VcipManifest` gains `reasonCode` (`VCIP_REASON_CODES`) and `liveness.mode` (`LIVENESS_MODES`); the free-text `reason` stays, deprecated, never to be shown. `VcipSession` gains an optional `vcipId` to start a launched session. `FakeKyc` implements the launcher (`FAKE_VCIP_HANDOFF`, `signFakeVcipHandoff`, `fakeVcipHandoffKeys`, `fakeVcipHandoffContext`, `vcipLaunchVendorCalls`); `KycFixtures.vcipLaunch` (optional) drives three new contract cases. `VcipConductor` takes hand-offs (`handoff: { reId, issuers, replay, launchBaseUrl, launchHosts? }`), schedules the session the RE's official starts with `startVcip({ …, vcipId })`, expires it with its hand-off (`launch_expired`), takes a `reasonCode` on `complete` and `drop`, a liveness `mode` on `assess`, and a `PortCall` or tenant on `vcipStatus`. `DigioKyc` and `IdfyKyc` refuse `launchVcip` `unsupported`; `kycMethodRouter` routes it under `vcip` and never moves a launch past an unavailable adapter.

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

## 1.0.2

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2

## 1.0.1

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1

## 1.0.0

- First release (PR-FBX-48, R1-D-181, ADR-0011): the port fakes and fixtures moved out of `@infrabyx/testing`, which re-exports them unchanged. Runtime dependencies: `@infrabyx/contracts`, `@infrabyx/crypto`, `@infrabyx/config`.
