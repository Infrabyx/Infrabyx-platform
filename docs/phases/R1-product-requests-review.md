# Product requests: what is met and what is open (23 December 2026)

Every product's `docs/platform-requests.md` was read on 23 December 2026 (read only) and checked against this repository's code, not only its records. For the owner: security and defect rows are fixed; new features wait for your answer (OWNER-QUESTIONS #331).

"Met" names the first release with it. "Open" means the code does not have it.

## 1. Fixed now

| Request     | Product | What was wrong                                                                       | Fix                          |
| ----------- | ------- | ------------------------------------------------------------------------------------ | ---------------------------- |
| PR-EQ-016   | Equator | **Security.** A rate limit keyed on the first `X-Forwarded-For` entry can be avoided | `tenancy` 1.40.0, guide §7jz |
| PR-FBX-1004 | Finbyx  | **Security.** `connectors` brought a `semver` inside GHSA-rfgr-cjwv-66j6             | `connectors` 1.55.5          |
| PR-FBX-990  | Finbyx  | **Defect.** A required group of radio cards failed axe. Never recorded here          | `ui` 1.20.0, guide §7jy      |
| PR-EQ-002   | Equator | **Defect.** The zstd contract cases did not type-check for a Next.js proxy           | `testing` 1.66.3, guide §7jy |

## 2. Udofin, PR-UDF-122 to 133

| Request    | What it asks                                                          | State                                                                                                                           |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| PR-UDF-122 | Schemas for the DPD, classification, closure, NOC and transfer events | **Open, in part.** `NOCIssued` is in `contracts` 1.75.0, without `lsp_application_ref`; the other five are not built            |
| PR-UDF-123 | A servicing-request pair of events                                    | **Open.** Waits for your Ecosystem Spec §6.3 filing                                                                             |
| PR-UDF-124 | The lender's split on each schedule line, and KFS charge references   | **Open**                                                                                                                        |
| PR-UDF-125 | Which instalments a receipt was applied to                            | **Open**                                                                                                                        |
| PR-UDF-126 | Approved borrower wording per asset class                             | **Open**                                                                                                                        |
| PR-UDF-127 | A holiday calendar per tenant                                         | **Open.** Needs a plan and a migration                                                                                          |
| PR-UDF-128 | An event for a completed full KYC                                     | **Open.** Waits for your Ecosystem filing                                                                                       |
| PR-UDF-129 | The CKYCR identifier on a lender event                                | **Open.** Waits for your Ecosystem filing                                                                                       |
| PR-UDF-130 | The Keycloak login driver for tests                                   | **Met in part:** `testing` 1.59.0 exports `KeycloakLoginDriver`. The helper that starts Keycloak with a product's realm is open |
| PR-UDF-131 | The inbox's gap sweep threw                                           | **Met:** `tenancy` 1.34.3                                                                                                       |
| PR-UDF-132 | A lender contract case failed at random                               | **Met:** `testing` 1.51.2                                                                                                       |
| PR-UDF-133 | The npm config as an environment secret in `dev:up`                   | **Met** by the scaffold of 1 December (guide §7gs (c)); no package release. Copy `scripts/dev-up.mjs` again                     |

## 3. Equator, PR-EQ-005 to 018

| Request   | What it asks                                              | State                                                                                                                                                      |
| --------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR-EQ-005 | `ldScript` escapes all five characters                    | **Met:** `cms` 1.4.1                                                                                                                                       |
| PR-EQ-006 | Status, dates and grantor per role on a membership        | **Open**                                                                                                                                                   |
| PR-EQ-007 | List and remove a user's sign-in factors                  | **Open**                                                                                                                                                   |
| PR-EQ-008 | Evidence on a consent record, and itemised notices        | **Open.** The second (legal) approval is approval policy, so it needs your decision                                                                        |
| PR-EQ-009 | Trust fixtures that target the product                    | **Met:** `fakes` 1.17.0                                                                                                                                    |
| PR-EQ-010 | The `tenancy.user` id as the principal                    | **Met:** `contracts` 1.62.0, `tenancy` 1.34.0, `connectors` 1.42.0, `seed` 1.3.0                                                                           |
| PR-EQ-011 | A DPoP proof builder and a fake customer identity         | **Met in part:** `FakeCustomerIdentity` in `connectors` 1.48.0; `browserDpop` in `crypto` 1.21.0 builds proofs in a browser. A server-side builder is open |
| PR-EQ-012 | Verify a second contact point                             | **Open**                                                                                                                                                   |
| PR-EQ-013 | Two logins on one account; sign out of every device       | **Open**                                                                                                                                                   |
| PR-EQ-014 | SMTP for the local stack; fakes that record SMS and email | **Met in part:** the `smtp` adapter in `connectors` 1.54.0. The recording fakes are open                                                                   |
| PR-EQ-015 | List and revoke one session; sign-in history              | **Open**                                                                                                                                                   |
| PR-EQ-016 | The client's address behind proxies                       | **Met:** `tenancy` 1.40.0 and `testing` 1.67.0                                                                                                             |
| PR-EQ-017 | The escaped JSON-LD text without its `<script>` element   | **Open**                                                                                                                                                   |
| PR-EQ-018 | A renderer for a page with no script                      | **Open**                                                                                                                                                   |

PR-EQ-001 (the ODR wire contract) is also open: it waits for your Specification proposal PR-056. PR-EQ-003 is met by the scaffold (guide §7gs).

## 4. Rows that were missing here

These are in a product's file and had no row here. PR-FBX-990 and PR-EQ-002 were fixed (§1).

| Request        | What it asks                                                                | Recommendation                                                                          |
| -------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| PR-UDF-118     | A shared schema for a borrower's payment-fraud report (`RiskSignalRaised`)  | Build with PR-UDF-122, as one lender-events minor                                       |
| PR-UDF-119     | `MandateRegistered`, and the lender's answer to it                          | Build the first with PR-UDF-122; the second may need a Specification change             |
| PR-UDF-120     | An order's expiry, and the hosts a checkout may use                         | Locked list (payments): needs your approval first                                       |
| PR-FBX-47      | OpenAPI documents generated from the Zod schemas, with a drift check        | Build: IPB-10-02 asks for it, and every product would write its own                     |
| PR-FBX-23      | Keep expired idempotency keys for a set number of days                      | Locked list (retention): approve; the default stays as today                            |
| PR-FBX-02      | Storage and keys that a tenant owns                                         | Waits for your answer to #83                                                            |
| PR-FBX-17      | Run an approved request on a date; a workflow designer                      | Settings have effective dates since `config` 1.29.0. Leave the designer in Finbyx       |
| PR-FBX-18      | Shared pincode, IFSC, holiday and GST State data                            | After the pilot; join it with PR-UDF-127's calendar                                     |
| LDC-63         | A Word file with tracked changes                                            | After the pilot; ComplyCl has not forwarded it                                          |
| PR-OH-01 to 11 | New ports and adapters: marketing, WORKSPACE, payroll, e-invoice and others | Leave until the Hub reaches the phase that needs each one. PR-OH-02 and 09 are payments |

PR-FBX-992 (the sidebar drawer) was missing too, and is met by `ui` 1.10.0.

**Udofin's older rows** (PR-UDF-001 to 036) have a triage in R1-D-56, not rows here. Its file still says "open" for these, which are met: PR-UDF-025 (`notify` 1.1.11), 031 (`tenancy` 1.9.0), 032 and 034 (`connectors` 1.5.0), 035 (`workflow` 1.2.0) and 036 (`crypto` 1.21.0).

## 5. Accepted earlier and still open

| Requests                                                                            | What they ask                                                     | Recommendation                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| PR-UDF-113, 118, 119, 122, 124 to 126                                               | Lender events for the loan's life                                 | **First.** One `contracts`, `fakes` and `testing` minor; no product can share these until then |
| PR-EQ-007, 012, 013, 015; PR-OH-14, 25                                              | Identity: factors, contact points, sessions, `auth_time`          | **Second.** One plan. PR-OH-25 first, since a step-up check depends on it                      |
| PR-EQ-017, 014 (fakes), 011 (server)                                                | Small helpers                                                     | One small PR; each lets Equator drop a local copy                                              |
| PR-EQ-006, PR-OH-12, PR-OH-22, 24                                                   | Who may act: roles with dates, product scope, approval per entity | Plans first. PR-OH-22 and 24 are approval policy and need your decision                        |
| PR-EQ-008                                                                           | Consent evidence                                                  | Plan first; approve the second approver separately                                             |
| PR-EQ-018                                                                           | A page with no script                                             | Build when Equator schedules its SMS notice page                                               |
| PR-OH-15, 17 to 19                                                                  | Clock drift alarm, repository checks, log scan, money type        | PR-OH-18 first (it finds personal data in logs); the rest when the Hub needs them              |
| PR-OH-21, 23                                                                        | Message signatures; a shared party match                          | Cryptography. #248 is open; PR-OH-23 is approved (C-32) and not built                          |
| PR-UDF-094, 100, 101, 104 to 108, 110 to 112, 114 to 117, 121                       | Udofin's batches 7, 8, 12 to 20 and 22                            | Ask Udofin which it still needs after its upgrade, then order them                             |
| PR-LDC-73                                                                           | Registers: a row filter on the list query                         | Small; build it with the next `registers` change                                               |
| PR-FBX-83, 94, 95, 910, 912, 917 to 919, 922, 929 to 932, 940, 943, 944, 979 to 982 | Finbyx's after-pilot list                                         | No change: after the pilot                                                                     |

PR-UDF-106 (c), `ReconciliationBreakRaised`, is met by `contracts` 1.75.0. PR-OH-16 is met in part: `ui` 1.16.0 has the notification centre and 1.7.0 the grouped sidebar.
