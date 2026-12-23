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

## 6. Filed on 22 and 23 December

Read again on 23 December, after §1 to §5 were written. LawDocs and LawDocsComply filed nothing new.

**A number used twice.** The Hub's nine new rows are PR-OH-15 to 23, but those numbers already belong to the Hub's requests of 1 and 2 December (§5). This page and the guide write the new ones as "PR-OH-nn of 23 Dec". The Hub should renumber them, from PR-OH-26.

**Already met before the row was read:** the `aria-required` part of PR-EQ-022 (1), and PR-OH-19 of 23 Dec (`ui` 1.20.0); PR-FBX-1003 (`cms` 1.4.39).

**Fixed the same day, released by run 693**

| Request                                                                                   | What was wrong                                                                                                                                                                            | Fix                                                                                   |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| PR-EQ-025 (1), (2), (4), (5)                                                              | **Security.** Every tenant's sign-in provider was named on the realm's own page; a tenant's address could lead inside the network; the session did not say which provider it came through | Decisions R1-D-544 and 545, guide §7ka and §7kd                                       |
| PR-EQ-019                                                                                 | Equator's theme still had the retired teal, coral and green                                                                                                                               | R1-D-545, guide §7kd                                                                  |
| PR-EQ-029                                                                                 | The seed took away roles a product had granted; the credentials command failed in a git worktree; no way to ask for the second factor when a role is granted                              | R1-D-545, guide §7kd                                                                  |
| PR-EQ-027 (4), and the claim PR-OH-25 asks for                                            | **Security.** A step-up's age could only be counted from `iat`, which a silent renewal refreshes                                                                                          | R1-D-544: `auth_time` on `VerifiedClaims`. PR-OH-25's shared contract case stays open |
| PR-EQ-020; PR-EQ-022, the rest; PR-EQ-026 (2); PR-OH-15, 17, 18, 20, 21, 22 (3) of 23 Dec | Dates typed in part were lost, the first press on the submit button was lost, and seven smaller defects in the kit                                                                        | R1-D-542, guide §7kb. Two style refusals from React Aria itself remain                |
| PR-OH-16, 22 (2) and (4) of 23 Dec                                                        | A fourth checker could not be stored; two workers could send one message twice; a switched-off channel counted as working                                                                 | R1-D-543, guide §7kc                                                                  |
| PR-OH-24 (1) of 23 Dec                                                                    | Every archive stated that no record in it was under legal hold                                                                                                                            | R1-D-546, guide §7ke. Part (2): R1-D-547, guide §7kf                                  |

**New features, waiting for your answer**

| Request                        | What it asks                                                   | Recommendation                                                                       |
| ------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| PR-UDF-135, 137                | Schemas for the interest certificate and the collection events | Build with the lender-events minor (PR-UDF-122)                                      |
| PR-UDF-136                     | A signed loan snapshot, read by loan and sequence              | Build after that minor; the plan must first settle its fields with the Specification |
| PR-UDF-134                     | A sealed export for one person                                 | Plan first: it needs an approved sealing format (cryptography is on the locked list) |
| PR-FBX-108                     | Display names for a tenant's users, in a batch                 | Build with the identity plan; names only                                             |
| PR-OH-22 (1) of 23 Dec         | Send `approval.requested` and `approval.decided`               | Build: small, and the catalogue already names both                                   |
| PR-OH-23 of 23 Dec             | When emergency access ended, and its review                    | Build: small; one migration with new columns                                         |
| PR-FBX-101 (Class of Activity) | One code list                                                  | Waits for the BSR-1 handbook (#323)                                                  |
| PR-FBX-102                     | The credit bureaus' microfinance format                        | Build when you can supply the bureaus' format document                               |

## 7. Equator's features: a recommendation and a size for each

The owner forwarded PR-EQ-019 to 029 on 23 December and asked for this list, and for PR-EQ-008 and 013, which **block Equator's go-live**. **S** is one small PR. **M** is one PR with a contract case and usually a migration. **L** is a plan first, then several PRs.

| Request                            | Recommendation                                                                                                                                                                                      | Size      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| **PR-EQ-008** (blocks go-live)     | **Build next:** the evidence fields, the guardian as the person consenting, purpose metadata and the itemised notice set, all additive. Your decision: does a notice need a second, legal approval? | M         |
| **PR-EQ-013** (blocks go-live)     | **Build next.** Sign out everywhere, keeping the account, first and alone. Then the second login, with a short plan, because linking two logins is a way to take over an account                    | S, then M |
| PR-EQ-021 (DigiLocker attributes)  | Build: an optional request for named attributes that returns no file. It shrinks what a product stores                                                                                              | S         |
| PR-EQ-023 (GSTIN, PAN, Udyam, LEI) | Build the port and the fakes now. A live adapter needs a paid provider, so it needs your word                                                                                                       | M         |
| PR-EQ-024 (sanction lists)         | Build the codes, list dates, fakes and the re-screening job. You choose the provider for the MHA list                                                                                               | M         |
| PR-EQ-025 (3) (client secret)      | Build with the identity plan: a write-only hand-over to SECRETS, never read back                                                                                                                    | M         |
| PR-EQ-026 (1) (rights requests)    | Plan first: every product needs one, and it touches retention                                                                                                                                       | L         |
| PR-EQ-027 (1), (2)                 | Wait for your decision: a second field key per tenant is a cryptography choice                                                                                                                      | L         |
| PR-EQ-027 (3) (log of reads)       | Build alone; it needs neither of the other two                                                                                                                                                      | M         |
| PR-EQ-028 (elevation for staff)    | Wait for your decision: who approves, and for how long, is approval policy                                                                                                                          | L         |
