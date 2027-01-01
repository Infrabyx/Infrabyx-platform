# @infrabyx/consent

## 1.14.0

### Minor Changes

- c35652a: PR-UDF-178: `LedgerCuts` ends the oldest part of the audit ledger, off. Whole days go up to a signed anchor, after eight years at least; two people of the platform's staff decide, and any legal hold stops it, also in PostgreSQL: of `LegalHolds`, of `consent` and of `trust`. `verify` compares what went with what the ledger says. `AuditService.verify`, the anchors and the restore drill begin at the last cut; `verifyAgainstAnchor` takes the anchor to begin from. `beginsAfter` says where the ledger begins. `retiredAnchorKeyIds` names the anchor keys of before. `@infrabyx/audit` now depends on `@infrabyx/tenancy`. Migrations `audit/0018`, `consent/0011`, `trust/0006`. R1-D-826; guide §7rl.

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
  - @infrabyx/ui@1.39.1

## 1.13.7

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [9e8c673]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [6353dd0]
- Updated dependencies [c1de2fb]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0
  - @infrabyx/config@1.61.0
  - @infrabyx/tenancy@1.67.0
  - @infrabyx/ui@1.39.0
  - @infrabyx/crypto@1.32.1

## 1.13.6

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [67e0c35]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/tenancy@1.66.0
  - @infrabyx/config@1.60.0
  - @infrabyx/ui@1.38.0
  - @infrabyx/crypto@1.32.0

## 1.13.5

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2
  - @infrabyx/ui@1.37.4

## 1.13.4

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1
  - @infrabyx/tenancy@1.64.1
  - @infrabyx/ui@1.37.3

## 1.13.3

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/tenancy@1.64.0
  - @infrabyx/config@1.58.2
  - @infrabyx/ui@1.37.2

## 1.13.2

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2
  - @infrabyx/tenancy@1.63.2
  - @infrabyx/ui@1.37.1

## 1.13.1

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/ui@1.37.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.13.0

### Minor Changes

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
- Updated dependencies [0f013ab]
  - @infrabyx/contracts@1.118.0
  - @infrabyx/tenancy@1.63.0
  - @infrabyx/ui@1.36.0
  - @infrabyx/crypto@1.30.0
  - @infrabyx/config@1.57.0

## 1.12.6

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
  - @infrabyx/ui@1.35.5

## 1.12.5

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
  - @infrabyx/ui@1.35.4

## 1.12.4

### Patch Changes

- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [786f7d8]
  - @infrabyx/contracts@1.115.0
  - @infrabyx/crypto@1.27.0
  - @infrabyx/config@1.54.0
  - @infrabyx/ui@1.35.3
  - @infrabyx/tenancy@1.60.1

## 1.12.3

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
  - @infrabyx/ui@1.35.2

## 1.12.2

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1
  - @infrabyx/tenancy@1.59.2
  - @infrabyx/ui@1.35.1

## 1.12.1

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/ui@1.35.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2
  - @infrabyx/tenancy@1.59.1

## 1.12.0

### Minor Changes

- e302f37: The settings type names `explain`, so that a wrapper does not drop it (PR-LDC-89, R1-D-679).

### Patch Changes

- Updated dependencies [6483813]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3
  - @infrabyx/ui@1.34.2

## 1.11.1

### Patch Changes

- 1f91abd: The clean-up goes on in a workspace that an erasure closed. A migration says what an erased workspace leaves in the tables of this package (PR-LD-20, R1-D-674).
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
  - @infrabyx/ui@1.34.1

## 1.11.0

### Minor Changes

- 807403f: A clearer default text for the contact form, and `consentTextParts` to show a text with its links (PR-LD-42).

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [4333eb1]
- Updated dependencies [228ab8b]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/tenancy@1.57.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/ui@1.34.0
  - @infrabyx/crypto@1.24.1

## 1.10.4

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5d59a4a]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
- Updated dependencies [e51ce78]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/tenancy@1.56.0
  - @infrabyx/ui@1.33.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0

## 1.10.3

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/ui@1.32.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/config@1.49.0
  - @infrabyx/tenancy@1.55.0

## 1.10.2

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
- Updated dependencies [0cef664]
- Updated dependencies [7d4254e]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/ui@1.31.0
  - @infrabyx/tenancy@1.54.0
  - @infrabyx/config@1.48.0
  - @infrabyx/crypto@1.22.19

## 1.10.1

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18
  - @infrabyx/ui@1.30.1

## 1.10.0

### Minor Changes

- ed1c740: A setting that cannot be read refuses or takes the stricter side; before, it counted as not set (R1-D-631). Guide §7mq.

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [af5e240]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/tenancy@1.53.0
  - @infrabyx/ui@1.30.0
  - @infrabyx/crypto@1.22.17

## 1.9.7

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0

## 1.9.6

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0
  - @infrabyx/tenancy@1.51.1

## 1.9.5

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0

## 1.9.4

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16
  - @infrabyx/tenancy@1.50.3
  - @infrabyx/ui@1.29.2

## 1.9.3

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15
  - @infrabyx/ui@1.29.1

## 1.9.2

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/ui@1.29.0
  - @infrabyx/crypto@1.22.14
  - @infrabyx/tenancy@1.50.1

## 1.9.1

### Patch Changes

- Updated dependencies [f83bfb0]
- Updated dependencies [f83bfb0]
  - @infrabyx/ui@1.28.0
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/crypto@1.22.13

## 1.9.0

### Minor Changes

- 479bc70: `PurposeConsents` takes `noticeMakerRoles`, more roles that may draft a consent notice (Operations Hub PR-OH-30). The Hub's personas include two CRM administrators, a director, a register administrator and a data protection officer (PR-OH-34). The archive's README says to open the CSV files as text; the reference map is `REF-EXPORT-1.12` (PR-OH-37).

  export_map: REF-EXPORT-1.12

  **For customers:** the README of an archive now says to open its CSV files as text, because a value that starts with `=`, `+`, `-` or `@` may be read as a formula by a spreadsheet. The files themselves have not changed.

## 1.8.5

### Patch Changes

- Updated dependencies [e759552]
- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/ui@1.27.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12
  - @infrabyx/tenancy@1.49.1

## 1.8.4

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11
  - @infrabyx/ui@1.26.2

## 1.8.3

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10
  - @infrabyx/tenancy@1.48.1
  - @infrabyx/ui@1.26.1

## 1.8.2

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/ui@1.26.0
  - @infrabyx/tenancy@1.48.0

## 1.8.1

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9
  - @infrabyx/tenancy@1.47.1
  - @infrabyx/ui@1.25.1

## 1.8.0

### Minor Changes

- f90e14a: `PurposeConsents` (PR-EQ-053, PR-OH-30): `noticeMakerRoles` names who else may draft a notice or a notice set, and an item of a set says what it is required for in that set (`requiredFor`, or `null` for optional). No migration. Guide §7mf; R1-D-613.

### Patch Changes

- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0
  - @infrabyx/ui@1.25.0

## 1.7.5

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8
  - @infrabyx/ui@1.24.1

## 1.7.4

### Patch Changes

- Updated dependencies [9be6b80]
  - @infrabyx/ui@1.24.0

## 1.7.3

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7
  - @infrabyx/tenancy@1.45.2
  - @infrabyx/ui@1.23.1

## 1.7.2

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/ui@1.23.0
  - @infrabyx/config@1.40.0
  - @infrabyx/tenancy@1.45.1

## 1.7.1

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6
  - @infrabyx/ui@1.22.6

## 1.7.0

### Minor Changes

- fb39de4: One register of what people ask about their own data (`RightsRequests`): access, correction, erasure, nomination and grievance, with two dates, a desk, reminders and a summary. It never deletes or sends anything. Off until a product builds it. Migration `consent` 0009; settings `priv.requests.answer_days` and `priv.requests.outer_days`; events `RightsRequestReceived` and `RightsRequestClosed`. PR-EQ-026 (1); R1-D-587; guide §7lh.

  `WorkflowTimers`: a timer that is set again while it fires keeps its new time; before, it could be marked as fired and never run.

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5
  - @infrabyx/tenancy@1.44.1
  - @infrabyx/ui@1.22.5

## 1.6.5

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4
  - @infrabyx/ui@1.22.4

## 1.6.4

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3
  - @infrabyx/tenancy@1.43.2
  - @infrabyx/ui@1.22.3

## 1.6.3

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2
  - @infrabyx/tenancy@1.43.1
  - @infrabyx/ui@1.22.2

## 1.6.2

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1
  - @infrabyx/ui@1.22.1

## 1.6.1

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
  - @infrabyx/ui@1.22.0
  - @infrabyx/crypto@1.22.0

## 1.6.0

### Minor Changes

- f2c33b4: Purpose records can keep evidence (channel, screen text, guardian with verification, expiry), purposes can name their lawful basis, and one itemised notice set can cover several purposes, with an optional legal approval. Migration `consent` 0008 (Equator PR-EQ-008; R1-D-553; guide §7kk).

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6
  - @infrabyx/tenancy@1.41.4
  - @infrabyx/ui@1.21.3

## 1.5.2

### Patch Changes

- 44133a5: `ConsentPurge.sweep` reaches every due record, also behind ones that must stay. Migration `consent` 0007: a tenant's first run only reports what is due and deletes nothing (OWNER-QUESTIONS #337 (2); R1-D-551; guide §7ki).
- Updated dependencies [3904728]
- Updated dependencies [3904728]
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5
  - @infrabyx/tenancy@1.41.3
  - @infrabyx/ui@1.21.2

## 1.5.1

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4
  - @infrabyx/tenancy@1.41.2

## 1.5.0

### Minor Changes

- 40ca52d: The clean-up jobs skip records your product holds (OperationsHub PR-OH-24 of 23 Dec, second part; R1-D-547; guide §7kf).

  - New optional `legalHoldCheck` on `ConsentPurge`, `CmsPurge`, `FeedbackSweep`, `TrustSweep`, `RunRetention` and `ExportService`. The job asks it just before each delete, in the same transaction, and keeps what it names. If it fails, nothing of that batch is deleted and the job fails.
  - `@infrabyx/contracts/legal-hold`: the `LegalHoldCheck` type and the list of record kinds.
  - `legalHoldCheckContractCases` in `testing`: run them against your own function.
  - Without the function every job deletes what it did before. No migration or setting. (`CmsPurge` no longer fails when another sweep has just taken everything that was due.)

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5
  - @infrabyx/tenancy@1.41.1
  - @infrabyx/ui@1.21.1

## 1.4.45

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/ui@1.21.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.4.44

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0

## 1.4.43

### Patch Changes

- Updated dependencies [a4ef7cd]
- Updated dependencies [a4ef7cd]
  - @infrabyx/ui@1.20.0
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/tenancy@1.39.10

## 1.4.42

### Patch Changes

- Updated dependencies [e576f2b]
  - @infrabyx/ui@1.19.0

## 1.4.41

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2
  - @infrabyx/tenancy@1.39.9
  - @infrabyx/ui@1.18.1

## 1.4.40

### Patch Changes

- Updated dependencies [c4c3bdb]
- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0
  - @infrabyx/ui@1.18.0
  - @infrabyx/tenancy@1.39.8

## 1.4.39

### Patch Changes

- Updated dependencies [e9ff310]
  - @infrabyx/ui@1.17.0

## 1.4.38

### Patch Changes

- Updated dependencies [d1f7fef]
- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/ui@1.16.1
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.4.37

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0
  - @infrabyx/ui@1.16.0
  - @infrabyx/tenancy@1.39.6

## 1.4.36

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
- Updated dependencies [c03d705]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/ui@1.15.2
  - @infrabyx/tenancy@1.39.5

## 1.4.35

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9
  - @infrabyx/ui@1.15.1

## 1.4.34

### Patch Changes

- Updated dependencies [b11dca8]
  - @infrabyx/ui@1.15.0

## 1.4.33

### Patch Changes

- Updated dependencies [89cc2b5]
- Updated dependencies [20f2e10]
  - @infrabyx/ui@1.14.1

## 1.4.32

### Patch Changes

- Updated dependencies [cedef00]
  - @infrabyx/ui@1.14.0

## 1.4.31

### Patch Changes

- Updated dependencies [85f75dc]
- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/ui@1.13.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8
  - @infrabyx/tenancy@1.39.3

## 1.4.30

### Patch Changes

- Updated dependencies [a0cdf6d]
- Updated dependencies [1ffae99]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/ui@1.12.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7
  - @infrabyx/tenancy@1.39.2

## 1.4.29

### Patch Changes

- Updated dependencies [fc56ef7]
  - @infrabyx/ui@1.11.1

## 1.4.28

### Patch Changes

- Updated dependencies [0968979]
  - @infrabyx/ui@1.11.0

## 1.4.27

### Patch Changes

- Updated dependencies [31b3fe5]
  - @infrabyx/ui@1.10.0

## 1.4.26

### Patch Changes

- Updated dependencies [d405f14]
  - @infrabyx/ui@1.9.0

## 1.4.25

### Patch Changes

- Updated dependencies [6694cc3]
  - @infrabyx/ui@1.8.0

## 1.4.24

### Patch Changes

- Updated dependencies [b56fab4]
  - @infrabyx/ui@1.7.0

## 1.4.23

### Patch Changes

- Updated dependencies [a33c0e8]
  - @infrabyx/ui@1.6.2

## 1.4.22

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/config@1.28.0
  - @infrabyx/crypto@1.20.6
  - @infrabyx/tenancy@1.39.1
  - @infrabyx/ui@1.6.1

## 1.4.21

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/ui@1.6.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.4.20

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4
  - @infrabyx/tenancy@1.38.2
  - @infrabyx/ui@1.5.4

## 1.4.19

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3
  - @infrabyx/tenancy@1.38.1
  - @infrabyx/ui@1.5.3

## 1.4.18

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0

## 1.4.17

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2
  - @infrabyx/tenancy@1.37.6
  - @infrabyx/ui@1.5.2

## 1.4.16

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1
  - @infrabyx/tenancy@1.37.5
  - @infrabyx/ui@1.5.1

## 1.4.15

### Patch Changes

- Updated dependencies [739024d]
  - @infrabyx/ui@1.5.0

## 1.4.14

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2
  - @infrabyx/tenancy@1.37.4

## 1.4.13

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1
  - @infrabyx/tenancy@1.37.3
  - @infrabyx/ui@1.4.12

## 1.4.12

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0
  - @infrabyx/tenancy@1.37.2
  - @infrabyx/ui@1.4.11

## 1.4.11

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1
  - @infrabyx/tenancy@1.37.1
  - @infrabyx/ui@1.4.10

## 1.4.10

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/tenancy@1.37.0
  - @infrabyx/config@1.26.2
  - @infrabyx/ui@1.4.9

## 1.4.9

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3
  - @infrabyx/tenancy@1.36.3
  - @infrabyx/ui@1.4.8

## 1.4.8

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2
  - @infrabyx/tenancy@1.36.2
  - @infrabyx/ui@1.4.7

## 1.4.7

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1
  - @infrabyx/tenancy@1.36.1
  - @infrabyx/ui@1.4.6

## 1.4.6

### Patch Changes

- Updated dependencies [591cfb0]
- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/tenancy@1.36.0
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/config@1.25.5
  - @infrabyx/ui@1.4.5

## 1.4.5

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4
  - @infrabyx/ui@1.4.4

## 1.4.4

### Patch Changes

- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3

## 1.4.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3
  - @infrabyx/tenancy@1.34.2
  - @infrabyx/ui@1.4.3

## 1.4.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2
  - @infrabyx/tenancy@1.34.1
  - @infrabyx/ui@1.4.2

## 1.4.1

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1
  - @infrabyx/ui@1.4.1

## 1.4.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0
  - @infrabyx/tenancy@1.33.0
  - @infrabyx/ui@1.4.0

## 1.3.44

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0

## 1.3.43

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12
  - @infrabyx/tenancy@1.31.4
  - @infrabyx/ui@1.3.31

## 1.3.42

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3

## 1.3.41

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11
  - @infrabyx/tenancy@1.31.2
  - @infrabyx/ui@1.3.30

## 1.3.40

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10
  - @infrabyx/tenancy@1.31.1
  - @infrabyx/ui@1.3.29

## 1.3.39

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9
  - @infrabyx/ui@1.3.28

## 1.3.38

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8
  - @infrabyx/tenancy@1.30.4
  - @infrabyx/ui@1.3.27

## 1.3.37

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7
  - @infrabyx/tenancy@1.30.3
  - @infrabyx/ui@1.3.26

## 1.3.36

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6
  - @infrabyx/ui@1.3.25

## 1.3.35

### Patch Changes

- 4db3acb: Refuse zstd content codings while the runtime's bundled zstd 1.5.7 is affected by CVE-2026-124851 (LDC-68; R1-D-294; guide §7fb). New `@infrabyx/connectors/content-coding`: `refuseZstdBodies` (and `refuseZstdBodiesWith`) answers a `Content-Encoding: zstd` request 415 `IPB-SEC-010` before any body parser or guard, while gzip, deflate and br pass; `refuseZstdFetch` never offers zstd and refuses a zstd response unread. `createEgress`, the OpenFGA and Cerbos adapters, the OH consent ledger and Vidhi's MCP client no longer offer zstd, and `createEgress` refuses a zstd answer with `IPB-SEC-010` without retrying. Whole-object assertions on the headers an injected fetch receives gain `accept-encoding: gzip, deflate, br`.

## 1.3.34

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5
  - @infrabyx/tenancy@1.30.1
  - @infrabyx/ui@1.3.24

## 1.3.33

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0

## 1.3.32

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4
  - @infrabyx/tenancy@1.29.1
  - @infrabyx/ui@1.3.23

## 1.3.31

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0

## 1.3.30

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3
  - @infrabyx/ui@1.3.22

## 1.3.29

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0

## 1.3.28

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2
  - @infrabyx/ui@1.3.21

## 1.3.27

### Patch Changes

- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1
  - @infrabyx/ui@1.3.20

## 1.3.26

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2
  - @infrabyx/tenancy@1.24.1
  - @infrabyx/ui@1.3.19

## 1.3.25

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1
  - @infrabyx/ui@1.3.18

## 1.3.24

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
  - @infrabyx/ui@1.3.17

## 1.3.23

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
  - @infrabyx/ui@1.3.16

## 1.3.22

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
  - @infrabyx/ui@1.3.15

## 1.3.21

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3
  - @infrabyx/tenancy@1.22.1
  - @infrabyx/ui@1.3.14

## 1.3.20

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
  - @infrabyx/ui@1.3.13

## 1.3.19

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2
  - @infrabyx/tenancy@1.21.4
  - @infrabyx/ui@1.3.12

## 1.3.18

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
  - @infrabyx/ui@1.3.11

## 1.3.17

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0
  - @infrabyx/tenancy@1.21.2
  - @infrabyx/ui@1.3.10

## 1.3.16

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1
  - @infrabyx/tenancy@1.21.1
  - @infrabyx/ui@1.3.9

## 1.3.15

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
  - @infrabyx/ui@1.3.8

## 1.3.14

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/tenancy@1.20.7
  - @infrabyx/ui@1.3.7

## 1.3.13

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1
  - @infrabyx/tenancy@1.20.6
  - @infrabyx/ui@1.3.6

## 1.3.12

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/tenancy@1.20.5
  - @infrabyx/ui@1.3.5

## 1.3.11

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18
  - @infrabyx/ui@1.3.4

## 1.3.10

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17
  - @infrabyx/ui@1.3.3

## 1.3.9

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16
  - @infrabyx/tenancy@1.20.2
  - @infrabyx/ui@1.3.2

## 1.3.8

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15
  - @infrabyx/tenancy@1.20.1
  - @infrabyx/ui@1.3.1

## 1.3.7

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
  - @infrabyx/config@1.15.0
  - @infrabyx/ui@1.3.0
  - @infrabyx/crypto@1.5.14

## 1.3.6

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
  - @infrabyx/ui@1.2.16

## 1.3.5

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12
  - @infrabyx/tenancy@1.18.2
  - @infrabyx/ui@1.2.15

## 1.3.4

### Patch Changes

- 0aa0f1d: Register `consent.outbox` for the outbox relay (`consent` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/config@1.13.3
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11
  - @infrabyx/ui@1.2.14

## 1.3.3

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10
  - @infrabyx/ui@1.2.13

## 1.3.2

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9
  - @infrabyx/ui@1.2.12

## 1.3.1

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0
  - @infrabyx/tenancy@1.16.1

## 1.3.0

### Minor Changes

- 67be297: The purpose-consent purge per tenant, dry run first (Finbyx PR-FBX-37, R1-D-97). `ConsentPurge.dryRunPurposes(tenantId)` runs #95's delete under the same rule and RLS and rolls it back, returning a report (ids, purposes, times, counts by purpose, SHA-256), kept as a `dry_run` row in `consent.purpose_purge_run` (`consent/0005`) and ledgered as `consent.purpose.purge.dry_run`. `purgePurposesFor(tenantId, { dryRunId })` then deletes in that tenant only the records the dry run listed (and the rule still allows), refused unless the dry run is the tenant's and at most 72 hours old. Every record deleted, by it or by `sweepPurposes`, now has its own `consent.purpose.purge.record` ledger entry (id and purpose, no personal data). `tenantsWithPurposesDue()` lists the tenants to run one by one. The 8-year rule itself is unchanged.

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/tenancy@1.16.0
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8
  - @infrabyx/ui@1.2.11

## 1.2.5

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7
  - @infrabyx/ui@1.2.10

## 1.2.4

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1

## 1.2.3

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6
  - @infrabyx/ui@1.2.9

## 1.2.2

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5
  - @infrabyx/ui@1.2.8

## 1.2.1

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
  - @infrabyx/ui@1.2.7

## 1.2.0

### Minor Changes

- 9c368c7: Platform purpose notices (`tier: "platform"` purposes: drafted by a PLT_DPO, approved by a different PLT_LEGAL_REVIEWER, read-only and citable in every tenant, tenant-scope writes refused by PostgreSQL), `PgConsentLedger.latestByPrincipal` (`OhConsentLedger` declares it unsupported), `ConsentSubjects.endRelationship`, and #95's ledgered purge `ConsentPurge.sweepPurposes()` (purpose-consent records and their notice versions once the relationship has ended and 8 years have passed since the later of that end and any withdrawal; a legal hold keeps them); migration `consent/0004` (PR-LDC-14, OWNER-QUESTIONS #95; R1-D-72).

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3
  - @infrabyx/ui@1.2.6

## 1.1.6

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2
  - @infrabyx/tenancy@1.10.1
  - @infrabyx/ui@1.2.5

## 1.1.5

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
  - @infrabyx/ui@1.2.4

## 1.1.4

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0
  - @infrabyx/tenancy@1.9.2

## 1.1.3

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0
  - @infrabyx/tenancy@1.9.1

## 1.1.2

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
  - @infrabyx/ui@1.2.3

## 1.1.1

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
  - @infrabyx/ui@1.2.2

## 1.1.0

### Minor Changes

- cff2a02: Consent to a product's own purposes (Finbyx PR-FBX-26; IPB-04-78; DPDP Act 2023 s.5–6; R1-D-38). Migration `consent/0003` adds `consent.purpose_notice` (a tenant's notice per purpose and language, versioned, approved by a person other than its maker, immutable once approved, SHA-256 computed by the database) and `consent.purpose_record` (append-only grants and withdrawals, each grant naming the exact notice version, language and SHA-256). `PurposeConsents` takes the product's purposes (`<product>.<area>[.<detail>]`), drafts, approves, retires and serves notices (`currentNotice`), records `grant` and `withdraw`, and reads `consentState(subject, purpose)`; each change is ledgered, and with an outbox emits `PurposeConsentChanged`. Run `infrabyx-migrate`.

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/config@1.5.1
  - @infrabyx/tenancy@1.7.2
  - @infrabyx/ui@1.2.1

## 1.0.17

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/ui@1.2.0
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.0.16

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/tenancy@1.7.0
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6
  - @infrabyx/ui@1.1.10

## 1.0.15

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/crypto@1.2.5
  - @infrabyx/ui@1.1.9

## 1.0.14

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4
  - @infrabyx/ui@1.1.8

## 1.0.13

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3
  - @infrabyx/ui@1.1.7

## 1.0.12

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0
  - @infrabyx/tenancy@1.3.5

## 1.0.11

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/tenancy@1.3.4
  - @infrabyx/crypto@1.2.2
  - @infrabyx/ui@1.1.6

## 1.0.10

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1
  - @infrabyx/tenancy@1.3.3
  - @infrabyx/ui@1.1.5

## 1.0.9

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/tenancy@1.3.2
  - @infrabyx/ui@1.1.4

## 1.0.8

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/config@1.0.6
  - @infrabyx/tenancy@1.3.1
  - @infrabyx/ui@1.1.3

## 1.0.7

### Patch Changes

- Updated dependencies [b6058d3]
- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/tenancy@1.3.0
  - @infrabyx/config@1.0.5
  - @infrabyx/crypto@1.0.3
  - @infrabyx/ui@1.1.2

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
  - @infrabyx/ui@1.1.1

## 1.0.4

### Patch Changes

- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3

## 1.0.3

### Patch Changes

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

- Updated dependencies [84e4200]
- Updated dependencies [588b509]
- Updated dependencies [588b509]
  - @infrabyx/ui@1.1.0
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
  - @infrabyx/ui@1.0.0

## 0.1.1

### Patch Changes

- Updated dependencies [9d8cd8c]
- Updated dependencies [b3934f9]
  - @infrabyx/tenancy@0.6.0
  - @infrabyx/config@0.5.1

## 0.1.0

### Minor Changes

- 1fecf45: Owner answer #57 (PL5-D-11), with migration `consent/0002_form_consent_end.sql`: a form consent for a marketing lead ends 24 months after the last interaction and the sweep then deletes it on the #48 rule, unless the person has an active relationship or a legal hold applies. `ConsentSubjects` records interactions and relationships (the product reports them) and legal holds (PLT_LEGAL_REVIEWER only). `ConsentPurge.sweep()` also removes status rows with no record left and returns `subjects`.
- 686d24b: The consent package (PL5 session 5c), with migration `consent/0001_init.sql`.

  - **Texts:** consent texts with a DPO maker and a legal-reviewer checker.
  - **Ledgers:** the append-only consent ledger (`PgConsentLedger`, plus `OhConsentLedger`, which is unproven), and the acceptance ledger (`IPB-POL-010`).
  - **CMP:** the CMP components, with equal Accept all, Reject all and Manage controls. Escape counts as Reject. Also covered: GPC, region wording and re-prompting.
  - **Gating:** the consent endpoint, the first-party controller, and inert script gating with the locked sensitive routes.
  - **Purge:** the consent purge removes a record 3 years after the consent ends (#48). Run `ConsentPurge.sweep()` daily.

- b7de3c6: PL5 session 7: the preference centre's category help keys are literal strings (`hlp.consent.functional`, `.analytics`, `.marketing`), so `hlp-lint` checks them against the platform registry.

  `ConsentTexts.drafts(ctx)` lists the texts waiting for the PLT_LEGAL_REVIEWER (the Studio queue and the public-site seed).

  Fixes found by the group site's accessibility gate: the banner controller posts to the form's `action` attribute (a `<button name="action">` no longer hides `form.action`), the cookie table scrolls inside a labelled region, and the category fieldsets shrink to 320 px (`min-width: 0`).

- 1076df2: PL5 session 8b: `ConsentTexts.list(ctx)`, every text and version for Studio, for PLT_DPO or PLT_LEGAL_REVIEWER in the platform context (`IPB-UX-011` otherwise).

### Patch Changes

- Updated dependencies [de53086]
- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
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
- Updated dependencies [b50922c]
- Updated dependencies [1076df2]
- Updated dependencies [f1da214]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [8dfe167]
  - @infrabyx/config@0.5.0
  - @infrabyx/contracts@0.5.0
  - @infrabyx/ui@0.1.0
  - @infrabyx/tenancy@0.5.0
  - @infrabyx/crypto@0.4.1
