# @infrabyx/audit

## 1.18.0

### Minor Changes

- 1891651: PR-FBX-2004: an outside reader (`app_external`) may run `tenancy.branch_allowed`, and the kernel takes the branches from the grant. A grant can open the audit ledger for its period and branches (`auditTrail`, off). New kinds `co_lender_or_investor_auditor` and `provider_assurance`. An empty list of branches is refused now, and what a grant covers cannot be changed after the request. Migrations `tenancy/0070`, `tenancy/0071`, `audit/0017`: take both packages together. R1-D-823; guide §7rj.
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

## 1.17.14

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

## 1.17.13

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/config@1.60.0
  - @infrabyx/crypto@1.32.0

## 1.17.12

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.17.11

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/crypto@1.31.1

## 1.17.10

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/config@1.58.2

## 1.17.9

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2

## 1.17.8

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/crypto@1.30.1

## 1.17.7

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

## 1.17.6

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

## 1.17.5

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

## 1.17.4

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

## 1.17.3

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

## 1.17.2

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1

## 1.17.1

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/config@1.52.2

## 1.17.0

### Minor Changes

- e302f37: `externalReadSummary` takes `{ timeZone }`, such as `Asia/Kolkata`, for the day of that zone (PR-LDC-87, R1-D-683).

### Patch Changes

- Updated dependencies [e302f37]
  - @infrabyx/contracts@1.111.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.16.0

### Minor Changes

- 1f91abd: The checks and anchors of the ledger go on in a workspace that an erasure closed: `AuditSweep` asks `TenantSweep` for them by itself. Migration `audit/0016` says which tables stay (PR-LD-20, R1-D-674).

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

## 1.15.2

### Patch Changes

- 228ab8b: A capture registration can be retired by a database owner without superuser (migration `audit/0015`).
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.15.1

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5d59a4a]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/crypto@1.24.0
  - @infrabyx/config@1.50.0

## 1.15.0

### Minor Changes

- b7c5246: `StatutoryCapture.row` and `selectRowCapture` read one row's captured changes through the index (PR-FBX-116, R1-D-650). Migration `audit/0014`.

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/config@1.49.0

## 1.14.55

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

## 1.14.54

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/crypto@1.22.18

## 1.14.53

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/config@1.46.0
  - @infrabyx/contracts@1.104.0
  - @infrabyx/crypto@1.22.17

## 1.14.52

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0

## 1.14.51

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/crypto@1.22.16

## 1.14.50

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/crypto@1.22.15

## 1.14.49

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/crypto@1.22.14

## 1.14.48

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/crypto@1.22.13

## 1.14.47

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12

## 1.14.46

### Patch Changes

- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.14.45

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10

## 1.14.44

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9

## 1.14.43

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.14.42

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7

## 1.14.41

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0

## 1.14.40

### Patch Changes

- 5cc34c4: A transaction opened inside another no longer waits for the same pool (LDC-84). Guide §7mb; R1-D-609. No migration.

  Before, as many simultaneous requests as the pool is wide, each reading a setting inside its own transaction, waited for each other for ever and froze the process. `PgKernel` now takes nested connections from a bounded reserve (`connections: { nestedMax, connectTimeoutMs }`). No service changes.

  A wait for a connection ends after 30 seconds, or the pool's own limit, with `IPB-DB-003`, the metric `db_pool_problem_total` and a log line. New: `@infrabyx/contracts/db-pool` and `nestedTransactionContractCases` in `@infrabyx/testing`.

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.14.39

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/crypto@1.22.5

## 1.14.38

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/crypto@1.22.4

## 1.14.37

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3

## 1.14.36

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2

## 1.14.35

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.14.34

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

## 1.14.33

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6

## 1.14.32

### Patch Changes

- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5

## 1.14.31

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4

## 1.14.30

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/config@1.34.3
  - @infrabyx/crypto@1.21.5

## 1.14.29

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.14.28

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3

## 1.14.27

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/crypto@1.21.2

## 1.14.26

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0

## 1.14.25

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/crypto@1.21.1

## 1.14.24

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0

## 1.14.23

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0

## 1.14.22

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/crypto@1.20.9

## 1.14.21

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8

## 1.14.20

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7

## 1.14.19

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/config@1.28.0
  - @infrabyx/crypto@1.20.6

## 1.14.18

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.14.17

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4

## 1.14.16

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3

## 1.14.15

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2

## 1.14.14

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1

## 1.14.13

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/config@1.27.2

## 1.14.12

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1

## 1.14.11

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0

## 1.14.10

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1

## 1.14.9

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/config@1.26.2

## 1.14.8

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3

## 1.14.7

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/crypto@1.17.2

## 1.14.6

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1

## 1.14.5

### Patch Changes

- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0
  - @infrabyx/config@1.25.5

## 1.14.4

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.14.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3

## 1.14.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2

## 1.14.1

### Patch Changes

- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.14.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0

## 1.13.10

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12

## 1.13.9

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11

## 1.13.8

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10

## 1.13.7

### Patch Changes

- Updated dependencies [8c31007]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.13.6

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8

## 1.13.5

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7

## 1.13.4

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/crypto@1.15.6

## 1.13.3

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5

## 1.13.2

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4

## 1.13.1

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/contracts@1.51.0
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.13.0

### Minor Changes

- 9abffba: Every refused retrieval host is recordable: `retrievalHostRecord(url)` never returns null or throws (the DNS name or IPv6 literal in clear; any other host as `sha256:` + the SHA-256 of `URL.hostname` without one trailing dot, with `host_length`; `RETRIEVAL_HOST_UNPARSABLE` (`unparsable.invalid`) when there is no host to read), and `retrievalHostRefusedEventOf({ partner_tenant_id, document_id, version, url })` builds the checked `connector.retrieval.host_refused` event from it. PR-UDF-082; R1-D-279.

### Patch Changes

- Updated dependencies [9abffba]
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.12.3

### Patch Changes

- Updated dependencies [4fbcf73]
  - @infrabyx/contracts@1.49.0
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.12.2

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/config@1.24.2

## 1.12.1

### Patch Changes

- Updated dependencies [5ee71f6]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.12.0

### Minor Changes

- 25ba32e: Udofin PR-UDF-072 (R1-D-262): migration `audit/0013` widens `audit.security_event`'s kind check to admit `connector.retrieval.host_refused` (expand-only; existing rows pass). `PgSecurityEvents.record` refuses an event of a kind with a typed shape whose detail or resource does not fit it, before it takes a connection, so a URL, query or credential never reaches the table. Apply the migration before recording the new kind.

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

## 1.11.9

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

## 1.11.8

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0

## 1.11.7

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/config@1.22.3

## 1.11.6

### Patch Changes

- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/config@1.22.2

## 1.11.5

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2

## 1.11.4

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/config@1.22.0
  - @infrabyx/crypto@1.9.1

## 1.11.3

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0

## 1.11.2

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/config@1.20.1

## 1.11.1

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

## 1.11.0

### Minor Changes

- 4af2688: Owner answer #132 (4) and (5) (R1-D-187). A reveal names a purpose code (`RevealRequest.purposeCode`; `RevealRule.purposeCodes`, default `REVEAL_PURPOSE_CODES`; refused `purpose_code_invalid`), recorded as the business id `purpose:<code>`. Refused reveals are kept as security audit events in `audit.security_event` (migration `audit/0012`; `PgSecurityEvents`, `SecurityEventSink`), outside the business ledger, never with the value; the threshold-th refusal of one principal within the window raises `RevealRefusalsRepeated` (settings `rules.reveal.refusal_alert_threshold`, `rules.reveal.refusal_alert_window_minutes`). A `revealRule` now requires `securityEvents`, `refusalCounter` and `outbox`. `defineRulesRevealContract` sends a purpose code and checks its refusal.

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2

## 1.10.6

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1

## 1.10.5

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0

## 1.10.4

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/crypto@1.5.18

## 1.10.3

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/crypto@1.5.17

## 1.10.2

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16

## 1.10.1

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15

## 1.10.0

### Minor Changes

- 1089dc7: Business ids on ledger entries (PR-LDC-30): `businessIds` on `record`, inside the hash when present; `AuditService.history(ctx, businessId)` and `LedgerFilter.businessId`. Migrations `audit/0010` (column, check, chain trigger) and `audit/0011` (concurrent partial GIN index).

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

## 1.9.0

### Minor Changes

- 15be78b: Business ids on ledger entries (PR-LDC-30): `businessIds` on `record`, inside the hash when present; `AuditService.history(ctx, businessId)` and `LedgerFilter.businessId`. Migrations `audit/0010` (column, check, chain trigger) and `audit/0011` (concurrent partial GIN index).

### Patch Changes

- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/config@1.14.0
  - @infrabyx/crypto@1.5.13

## 1.8.3

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12

## 1.8.2

### Patch Changes

- 0aa0f1d: Register `audit.outbox` for the outbox relay (`audit` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/config@1.13.3
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.8.1

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10

## 1.8.0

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

## 1.7.5

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0

## 1.7.4

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/config@1.12.1
  - @infrabyx/crypto@1.5.8

## 1.7.3

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.7.2

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.7.1

### Patch Changes

- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5

## 1.7.0

### Minor Changes

- c8b8f88: `AuditService.externalReadSummary(ctx, day)` summarises one tenant's external reads on one UTC day from the `platform.external_read` ledger entries that `ExternalReads` writes: reads per grant and table, per grantee and per table, each with the first and last read time. It reads in the tenant's context under the ledger's RLS, refuses an external principal (IPB-SEC-005) and returns ids, counts and times only, never the grantee's name, IP or user-agent hashes, trace ids or digests. The entries keep the row count only inside a digest, so reads are counted, not rows (PR-LDC-10; R1-D-81).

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

## 1.6.5

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/contracts@1.18.0
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.6.4

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2

## 1.6.3

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/config@1.9.0
  - @infrabyx/contracts@1.16.0
  - @infrabyx/crypto@1.5.1

## 1.6.2

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0

## 1.6.1

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0

## 1.6.0

### Minor Changes

- bdcdbe4: Chain lanes for the audit ledger and the statutory capture (Finbyx PR-FBX-32; IPB-02-51; ADR-0005; R1-D-58). Each tenant's two chains become 32 lanes (`audit.lane_setting`, raised only with `audit.set_chain_lanes`), so up to 32 of a tenant's transactions append at once instead of queuing on one head row. Each lane is the same SHA-256 chain (PL1-C-01) with the lane and the position (`lane`, `lane_seq`) hashed. A transaction takes a free lane (`FOR UPDATE SKIP LOCKED`) and keeps it until it ends. `seq` becomes a global sequence: unique and increasing in each lane, but no longer a count. Existing chains continue as lane 0 and nothing written is changed. Migrations `audit/0006` (lane heads, sequences, triggers; briefly locks the ledger and the capture) and `audit/0007` (two unique indexes, built concurrently). `verifyChain` and `verifyCaptureChain` verify lane by lane and return `lanes` (`head.hash` is now `lanesRoot`). `AuditService.verify` and `StatutoryCapture.verify` also compare each lane's end with its stored head, so a deleted tail is reported. Anchors are format 3 (`ANCHOR_FORMAT_LANES`: every lane head of both chains), and verification accepts formats 1 to 3. New exports: `lanePosition`, `lanesRoot`, `laneHeadMismatch`, `captureLanes`, the `LaneHead` type. Run `infrabyx-migrate`.

## 1.5.1

### Patch Changes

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

## 1.5.0

### Minor Changes

- 92706c4: One ledger entry for a job step over many resources (Finbyx PR-FBX-30; IPB-02-51; R1-D-41). Migration `audit/0005` adds `audit.batch_member`, append-only for every role. `PgAuditSink.recordBatch(tx, { action, run, step, resourceType, resourceIds })` writes one `job_step` entry (`<run>/<step>/<type>`) whose digest covers the full id list (1 to 100,000), and lists the ids in order; `verifyBatch(tx, ledgerId)` recomputes it. Run `infrabyx-migrate`.

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0
  - @infrabyx/config@1.5.2
  - @infrabyx/crypto@1.3.1

## 1.4.4

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/config@1.5.1

## 1.4.3

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/crypto@1.2.7

## 1.4.2

### Patch Changes

- 3f20011: An `external` principal is recorded as a `user` actor in the ledger (R1-D-29); its entries name the grant it reads under.
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/config@1.4.1
  - @infrabyx/crypto@1.2.6

## 1.4.1

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/crypto@1.2.5

## 1.4.0

### Minor Changes

- 2b307e0: The ledger records the context's branch (`audit/0004`, `branch_id`, R1-D-26). The chain covers it only when it is set, so existing entries verify unchanged.

### Patch Changes

- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.3.0

### Minor Changes

- cd25633: Database-level statutory audit capture (Finbyx PR-FBX-10 item 2; R1-D-25). Migration `audit/0003` adds `audit.register_capture('<schema>.<table>')`: every insert, update and delete on a registered table is captured with before and after values, actor, entity, branch, break-glass grant, trace, action, reason, database login and role, and transaction id. Rows go into a per-tenant hash chain that only `audit.capture_row()` writes and nobody changes. Event triggers refuse disabling it. `StatutoryCapture`, `AuditService.verifyCapture` and `AuditSweep.verifyCaptureAll` are the gap detector. The daily anchor's format 2 signs the capture head, and `verifyCaptureAgainstAnchor` checks an export against it.

### Patch Changes

- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.2.7

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0

## 1.2.6

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/crypto@1.2.2

## 1.2.5

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1

## 1.2.4

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0

## 1.2.3

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/config@1.0.6

## 1.2.2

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

- 75e9ea4: `AuditSweep` (PR-UDF-013): `verifyAll()` for the weekly chain verification and `anchorAll(date)` for the daily anchor of every tenant (IPB-02-51), over `TenantSweep`.

### Patch Changes

- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.1.1

### Patch Changes

- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2

## 1.1.0

### Minor Changes

- 588b509: Migration `audit/0002` lets the outbox relay (`svc_outbox_relay`, R1-D-01) append the ledger entry of each batch it dispatches, under the ledger's tenant and actor policy; no read and no other table.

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

## 0.1.5

### Patch Changes

- Updated dependencies [b3934f9]
  - @infrabyx/config@0.5.1

## 0.1.4

### Patch Changes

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

## 0.1.3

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
  - @infrabyx/contracts@0.4.0
  - @infrabyx/config@0.4.0
  - @infrabyx/crypto@0.4.0

## 0.1.2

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

## 0.1.1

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

- 7dc104c: PL1 audit ledger: database-computed SHA-256 hash chain over RFC 8785 canonical JSON with per-tenant heads, insert-only for every role, actor bound to the verified context, correction entries, a TypeScript verifier that reports the first break and emits LedgerChainBroken, and signed daily anchors written with retention through the STORAGE and KMS ports. Migration `audit/0001_init.sql`.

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
