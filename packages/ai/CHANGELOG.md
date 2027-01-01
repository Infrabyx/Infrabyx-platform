# @infrabyx/ai

## 1.8.0

### Minor Changes

- 27af0f4: PR-OH-60: `classifyInput` finds more wordings that give the AI orders, in English, Hindi and Hinglish, also behind signs that nobody sees. A tool in the manifest of a skill takes an optional `args_class`: a waiting call that holds only ids, codes, numbers, dates and hashes is kept at that class, and any other call at the skill's `data_class_max`, sealed as before. `callClass` tells which. More test texts in `INJECTION_CORPUS` and `BENIGN_INPUT_CORPUS`. No migration. R1-D-832; guide §7rq.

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
  - @infrabyx/audit@1.18.0
  - @infrabyx/config@1.62.0
  - @infrabyx/crypto@1.33.0

## 1.7.1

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
  - @infrabyx/audit@1.17.14
  - @infrabyx/crypto@1.32.1

## 1.7.0

### Minor Changes

- c2a132f: **`notify` (PR-EQ-1011):** `mayDeliver` asks the product just before a delivery leaves; `NotificationRequest.channel` sends on one named channel; `TenantTemplateStore` takes a legal review by language (`review`), and `TemplateRegistrations` keeps the SMS and WhatsApp texts with their state. Migration `notify/0015` also repairs the WhatsApp choices of an organisation, which the database refused with an error since `notify/0004`.

  **`vidhi` (PR-OH-51):** `Notebooks.setSourceState` puts a source aside or takes it out, and what used it is old; `setPeople`, `writers` and `access` say who reads and who adds; `orders: "refuse"` refuses a paper with orders to the AI (`hasOrders` in `ai`). The people given for a single source (`addSource`, `acl`) now count; before, the list was stored and never used. Migration `vidhi/0007`. R1-D-793; guide §7qs.

- f8f79a2: Two ways to Claude (PR-OH-52): `anthropic_direct` (US or GLOBAL, public and internal data only; off), and `bedrock_claude_in` for profiles that begin with `in.`, which starts only when the account keeps no data in both Indian regions. A monthly limit for each caller, prices with their day, the cost of cached tokens and batches, `effort`, and a refusal or a cut-off answer as results of their own. **Changed for Bedrock:** only a model id with its maker or an `in.` profile is accepted, no ARN, and the role needs two more read permissions. Migration `ai/0008`; three settings. A notebook no longer keeps an output that was refused or cut off. R1-D-787; guide §7ql.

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
  - @infrabyx/audit@1.17.13

## 1.6.12

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/audit@1.17.12
  - @infrabyx/config@1.59.1
  - @infrabyx/crypto@1.31.2

## 1.6.11

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/config@1.59.0
  - @infrabyx/audit@1.17.11
  - @infrabyx/crypto@1.31.1
  - @infrabyx/tenancy@1.64.1

## 1.6.10

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/tenancy@1.64.0
  - @infrabyx/audit@1.17.10
  - @infrabyx/config@1.58.2

## 1.6.9

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/audit@1.17.9
  - @infrabyx/config@1.58.1
  - @infrabyx/crypto@1.30.2
  - @infrabyx/tenancy@1.63.2

## 1.6.8

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/config@1.58.0
  - @infrabyx/contracts@1.119.0
  - @infrabyx/audit@1.17.8
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.6.7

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
  - @infrabyx/audit@1.17.7

## 1.6.6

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
  - @infrabyx/audit@1.17.6

## 1.6.5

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
  - @infrabyx/audit@1.17.5

## 1.6.4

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
  - @infrabyx/audit@1.17.4
  - @infrabyx/tenancy@1.60.1

## 1.6.3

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
  - @infrabyx/audit@1.17.3

## 1.6.2

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/audit@1.17.2
  - @infrabyx/config@1.52.3
  - @infrabyx/crypto@1.25.1
  - @infrabyx/tenancy@1.59.2

## 1.6.1

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/audit@1.17.1
  - @infrabyx/config@1.52.2
  - @infrabyx/tenancy@1.59.1

## 1.6.0

### Minor Changes

- e302f37: The settings type names `explain`, so that a wrapper does not drop it (PR-LDC-89, R1-D-679).

### Patch Changes

- Updated dependencies [6483813]
- Updated dependencies [e302f37]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/audit@1.17.0
  - @infrabyx/config@1.52.1
  - @infrabyx/crypto@1.24.3

## 1.5.6

### Patch Changes

- 1f91abd: Holds on a run, their release and the clean-up go on in a workspace that an erasure closed. A migration says what an erased workspace leaves in the tables of this package (PR-LD-20, R1-D-674).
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
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/tenancy@1.58.0
  - @infrabyx/config@1.52.0
  - @infrabyx/audit@1.16.0
  - @infrabyx/crypto@1.24.2

## 1.5.5

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [807403f]
- Updated dependencies [4333eb1]
- Updated dependencies [228ab8b]
- Updated dependencies [228ab8b]
- Updated dependencies [b4b7170]
  - @infrabyx/config@1.51.0
  - @infrabyx/tenancy@1.57.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/audit@1.15.2
  - @infrabyx/crypto@1.24.1

## 1.5.4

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
  - @infrabyx/audit@1.15.1

## 1.5.3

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

## 1.5.2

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
  - @infrabyx/audit@1.14.55
  - @infrabyx/crypto@1.22.19

## 1.5.1

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
- Updated dependencies [6547968]
  - @infrabyx/config@1.47.0
  - @infrabyx/contracts@1.105.0
  - @infrabyx/audit@1.14.54
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18

## 1.5.0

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
  - @infrabyx/audit@1.14.53
  - @infrabyx/crypto@1.22.17

## 1.4.26

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0
  - @infrabyx/audit@1.14.52

## 1.4.25

### Patch Changes

- Updated dependencies [10f4461]
  - @infrabyx/config@1.45.0
  - @infrabyx/audit@1.14.52
  - @infrabyx/tenancy@1.51.1

## 1.4.24

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0
  - @infrabyx/audit@1.14.51

## 1.4.23

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/config@1.44.0
  - @infrabyx/audit@1.14.51
  - @infrabyx/crypto@1.22.16
  - @infrabyx/tenancy@1.50.3

## 1.4.22

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/config@1.43.0
  - @infrabyx/contracts@1.102.1
  - @infrabyx/audit@1.14.50
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15

## 1.4.21

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/config@1.42.0
  - @infrabyx/audit@1.14.49
  - @infrabyx/crypto@1.22.14
  - @infrabyx/tenancy@1.50.1

## 1.4.20

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/config@1.41.0
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/audit@1.14.48
  - @infrabyx/crypto@1.22.13

## 1.4.19

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/audit@1.14.47
  - @infrabyx/config@1.40.6
  - @infrabyx/crypto@1.22.12
  - @infrabyx/tenancy@1.49.1

## 1.4.18

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/audit@1.14.46
  - @infrabyx/config@1.40.5
  - @infrabyx/crypto@1.22.11

## 1.4.17

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/audit@1.14.45
  - @infrabyx/config@1.40.4
  - @infrabyx/crypto@1.22.10
  - @infrabyx/tenancy@1.48.1

## 1.4.16

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/tenancy@1.48.0
  - @infrabyx/audit@1.14.44

## 1.4.15

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/audit@1.14.44
  - @infrabyx/config@1.40.3
  - @infrabyx/crypto@1.22.9
  - @infrabyx/tenancy@1.47.1

## 1.4.14

### Patch Changes

- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0
  - @infrabyx/audit@1.14.43

## 1.4.13

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/audit@1.14.43
  - @infrabyx/config@1.40.2
  - @infrabyx/crypto@1.22.8

## 1.4.12

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/audit@1.14.42
  - @infrabyx/config@1.40.1
  - @infrabyx/crypto@1.22.7
  - @infrabyx/tenancy@1.45.2

## 1.4.11

### Patch Changes

- Updated dependencies [92f49a4]
- Updated dependencies [92f49a4]
  - @infrabyx/config@1.40.0
  - @infrabyx/audit@1.14.41
  - @infrabyx/tenancy@1.45.1

## 1.4.10

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/audit@1.14.40
  - @infrabyx/config@1.39.0
  - @infrabyx/crypto@1.22.6

## 1.4.9

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/config@1.38.0
  - @infrabyx/audit@1.14.39
  - @infrabyx/crypto@1.22.5
  - @infrabyx/tenancy@1.44.1

## 1.4.8

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/config@1.37.0
  - @infrabyx/audit@1.14.38
  - @infrabyx/crypto@1.22.4

## 1.4.7

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/audit@1.14.37
  - @infrabyx/config@1.36.2
  - @infrabyx/crypto@1.22.3
  - @infrabyx/tenancy@1.43.2

## 1.4.6

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/audit@1.14.36
  - @infrabyx/config@1.36.1
  - @infrabyx/crypto@1.22.2
  - @infrabyx/tenancy@1.43.1

## 1.4.5

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/config@1.36.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/audit@1.14.35
  - @infrabyx/crypto@1.22.1

## 1.4.4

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
  - @infrabyx/audit@1.14.34

## 1.4.3

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/audit@1.14.33
  - @infrabyx/config@1.34.6
  - @infrabyx/crypto@1.21.6
  - @infrabyx/tenancy@1.41.4

## 1.4.2

### Patch Changes

- Updated dependencies [3904728]
- Updated dependencies [3904728]
  - @infrabyx/config@1.34.5
  - @infrabyx/tenancy@1.41.3
  - @infrabyx/audit@1.14.32

## 1.4.1

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/config@1.34.4
  - @infrabyx/tenancy@1.41.2
  - @infrabyx/audit@1.14.31

## 1.4.0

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
  - @infrabyx/tenancy@1.41.1

## 1.3.32

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/audit@1.14.29
  - @infrabyx/config@1.34.2
  - @infrabyx/crypto@1.21.4

## 1.3.31

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0
  - @infrabyx/audit@1.14.28

## 1.3.30

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/audit@1.14.28
  - @infrabyx/config@1.34.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/tenancy@1.39.10

## 1.3.29

### Patch Changes

- Updated dependencies [16f53c0]
- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/config@1.34.0
  - @infrabyx/audit@1.14.27
  - @infrabyx/crypto@1.21.2
  - @infrabyx/tenancy@1.39.9

## 1.3.28

### Patch Changes

- Updated dependencies [c4c3bdb]
  - @infrabyx/config@1.33.0
  - @infrabyx/audit@1.14.26
  - @infrabyx/tenancy@1.39.8

## 1.3.27

### Patch Changes

- Updated dependencies [808c93e]
- Updated dependencies [808c93e]
  - @infrabyx/config@1.32.0
  - @infrabyx/contracts@1.84.0
  - @infrabyx/audit@1.14.25
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.3.26

### Patch Changes

- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
- Updated dependencies [ae1f30e]
  - @infrabyx/config@1.31.0
  - @infrabyx/audit@1.14.24
  - @infrabyx/tenancy@1.39.6

## 1.3.25

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [036ab54]
- Updated dependencies [1e0a398]
- Updated dependencies [ce756f4]
  - @infrabyx/config@1.30.0
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/audit@1.14.23
  - @infrabyx/tenancy@1.39.5

## 1.3.24

### Patch Changes

- Updated dependencies [7184931]
- Updated dependencies [7184931]
  - @infrabyx/config@1.29.0
  - @infrabyx/contracts@1.82.0
  - @infrabyx/audit@1.14.22
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9

## 1.3.23

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/audit@1.14.21
  - @infrabyx/config@1.28.2
  - @infrabyx/crypto@1.20.8
  - @infrabyx/tenancy@1.39.3

## 1.3.22

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/audit@1.14.20
  - @infrabyx/config@1.28.1
  - @infrabyx/crypto@1.20.7
  - @infrabyx/tenancy@1.39.2

## 1.3.21

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/config@1.28.0
  - @infrabyx/audit@1.14.19
  - @infrabyx/crypto@1.20.6
  - @infrabyx/tenancy@1.39.1

## 1.3.20

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/audit@1.14.18
  - @infrabyx/config@1.27.7
  - @infrabyx/crypto@1.20.5

## 1.3.19

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/audit@1.14.17
  - @infrabyx/config@1.27.6
  - @infrabyx/crypto@1.20.4
  - @infrabyx/tenancy@1.38.2

## 1.3.18

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/audit@1.14.16
  - @infrabyx/config@1.27.5
  - @infrabyx/crypto@1.20.3
  - @infrabyx/tenancy@1.38.1

## 1.3.17

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0
  - @infrabyx/audit@1.14.15

## 1.3.16

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/audit@1.14.15
  - @infrabyx/config@1.27.4
  - @infrabyx/crypto@1.20.2
  - @infrabyx/tenancy@1.37.6

## 1.3.15

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/audit@1.14.14
  - @infrabyx/config@1.27.3
  - @infrabyx/crypto@1.20.1
  - @infrabyx/tenancy@1.37.5

## 1.3.14

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/audit@1.14.13
  - @infrabyx/config@1.27.2
  - @infrabyx/tenancy@1.37.4

## 1.3.13

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/audit@1.14.12
  - @infrabyx/config@1.27.1
  - @infrabyx/crypto@1.19.1
  - @infrabyx/tenancy@1.37.3

## 1.3.12

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/config@1.27.0
  - @infrabyx/audit@1.14.11
  - @infrabyx/tenancy@1.37.2

## 1.3.11

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/audit@1.14.10
  - @infrabyx/config@1.26.3
  - @infrabyx/crypto@1.18.1
  - @infrabyx/tenancy@1.37.1

## 1.3.10

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/tenancy@1.37.0
  - @infrabyx/audit@1.14.9
  - @infrabyx/config@1.26.2

## 1.3.9

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/audit@1.14.8
  - @infrabyx/config@1.26.1
  - @infrabyx/crypto@1.17.3
  - @infrabyx/tenancy@1.36.3

## 1.3.8

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/config@1.26.0
  - @infrabyx/audit@1.14.7
  - @infrabyx/crypto@1.17.2
  - @infrabyx/tenancy@1.36.2

## 1.3.7

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/audit@1.14.6
  - @infrabyx/config@1.25.6
  - @infrabyx/crypto@1.17.1
  - @infrabyx/tenancy@1.36.1

## 1.3.6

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
  - @infrabyx/audit@1.14.5
  - @infrabyx/config@1.25.5

## 1.3.5

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/audit@1.14.4
  - @infrabyx/config@1.25.4
  - @infrabyx/crypto@1.16.4

## 1.3.4

### Patch Changes

- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3
  - @infrabyx/audit@1.14.3

## 1.3.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/audit@1.14.3
  - @infrabyx/config@1.25.3
  - @infrabyx/crypto@1.16.3
  - @infrabyx/tenancy@1.34.2

## 1.3.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/audit@1.14.2
  - @infrabyx/config@1.25.2
  - @infrabyx/crypto@1.16.2
  - @infrabyx/tenancy@1.34.1

## 1.3.1

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/audit@1.14.1
  - @infrabyx/config@1.25.1
  - @infrabyx/crypto@1.16.1

## 1.3.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/audit@1.14.0
  - @infrabyx/config@1.25.0
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0
  - @infrabyx/tenancy@1.33.0

## 1.2.28

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0
  - @infrabyx/audit@1.13.10

## 1.2.27

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/audit@1.13.10
  - @infrabyx/config@1.24.14
  - @infrabyx/crypto@1.15.12
  - @infrabyx/tenancy@1.31.4

## 1.2.26

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3
  - @infrabyx/audit@1.13.9

## 1.2.25

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/audit@1.13.9
  - @infrabyx/config@1.24.13
  - @infrabyx/crypto@1.15.11
  - @infrabyx/tenancy@1.31.2

## 1.2.24

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/audit@1.13.8
  - @infrabyx/config@1.24.12
  - @infrabyx/crypto@1.15.10
  - @infrabyx/tenancy@1.31.1

## 1.2.23

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/audit@1.13.7
  - @infrabyx/config@1.24.11
  - @infrabyx/crypto@1.15.9

## 1.2.22

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/audit@1.13.6
  - @infrabyx/config@1.24.10
  - @infrabyx/crypto@1.15.8
  - @infrabyx/tenancy@1.30.4

## 1.2.21

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/audit@1.13.5
  - @infrabyx/config@1.24.9
  - @infrabyx/crypto@1.15.7
  - @infrabyx/tenancy@1.30.3

## 1.2.20

### Patch Changes

- Updated dependencies [c45aaa0]
- Updated dependencies [4e319d1]
  - @infrabyx/config@1.24.8
  - @infrabyx/contracts@1.54.0
  - @infrabyx/audit@1.13.4
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6

## 1.2.19

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/audit@1.13.3
  - @infrabyx/config@1.24.7
  - @infrabyx/crypto@1.15.5
  - @infrabyx/tenancy@1.30.1

## 1.2.18

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0
  - @infrabyx/audit@1.13.2

## 1.2.17

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/audit@1.13.2
  - @infrabyx/config@1.24.6
  - @infrabyx/crypto@1.15.4
  - @infrabyx/tenancy@1.29.1

## 1.2.16

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0
  - @infrabyx/audit@1.13.1

## 1.2.15

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/audit@1.13.1
  - @infrabyx/config@1.24.5
  - @infrabyx/crypto@1.15.3

## 1.2.14

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0
  - @infrabyx/audit@1.13.0

## 1.2.13

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/audit@1.13.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/config@1.24.4
  - @infrabyx/crypto@1.15.2

## 1.2.12

### Patch Changes

- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/audit@1.12.3
  - @infrabyx/config@1.24.3
  - @infrabyx/crypto@1.15.1

## 1.2.11

### Patch Changes

- b131e84: Udofin PR-UDF-079 (R1-D-270): one `ai.grounded_answer` golden case (`pii-restore-masked`) words its masked record as "the masked number XXXX XXXX dddd" instead of "Aadhaar XXXX XXXX dddd", which the stricter no-Aadhaar sweep reads as a labelled value. The case still tests the masked form's tokenising and restoring; the golden set's score is unchanged (110/110).
- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/audit@1.12.2
  - @infrabyx/config@1.24.2
  - @infrabyx/tenancy@1.24.1

## 1.2.10

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/audit@1.12.1
  - @infrabyx/config@1.24.1
  - @infrabyx/crypto@1.14.1

## 1.2.9

### Patch Changes

- Updated dependencies [2769b78]
- Updated dependencies [5aba118]
- Updated dependencies [2a0ea72]
- Updated dependencies [25ba32e]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/config@1.24.0
  - @infrabyx/contracts@1.46.0
  - @infrabyx/crypto@1.14.0
  - @infrabyx/audit@1.12.0
  - @infrabyx/tenancy@1.23.1

## 1.2.8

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
  - @infrabyx/audit@1.11.9
  - @infrabyx/config@1.23.1

## 1.2.7

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [2d543fe]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/config@1.23.0
  - @infrabyx/crypto@1.12.0
  - @infrabyx/audit@1.11.8
  - @infrabyx/tenancy@1.22.2

## 1.2.6

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/audit@1.11.7
  - @infrabyx/config@1.22.3
  - @infrabyx/tenancy@1.22.1

## 1.2.5

### Patch Changes

- Updated dependencies [206b3c1]
- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/tenancy@1.22.0
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0
  - @infrabyx/audit@1.11.6
  - @infrabyx/config@1.22.2

## 1.2.4

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/audit@1.11.5
  - @infrabyx/config@1.22.1
  - @infrabyx/crypto@1.9.2
  - @infrabyx/tenancy@1.21.4

## 1.2.3

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/config@1.22.0
  - @infrabyx/audit@1.11.4
  - @infrabyx/crypto@1.9.1
  - @infrabyx/tenancy@1.21.3

## 1.2.2

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/config@1.21.0
  - @infrabyx/audit@1.11.3
  - @infrabyx/tenancy@1.21.2

## 1.2.1

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/audit@1.11.2
  - @infrabyx/config@1.20.1
  - @infrabyx/tenancy@1.21.1

## 1.2.0

### Minor Changes

- b0e0b72: One no-Aadhaar rule, its scanner and a test-database sweep (Udofin PR-UDF-042; R1-D-195). `contracts` adds the subpath `@infrabyx/contracts/aadhaar`: `findAadhaarLike(text, { letters? })` returns `{ kind: "AADHAAR" | "VID", start, end, masked }` for each 12-digit Aadhaar number (first digit 2 to 9, Verhoeff) and 16-digit VID (Verhoeff), plain or grouped in fours, bounded by a non-digit (a letter or `+` is a boundary; `letters: "join"` makes a letter part of the run), masked to the last four digits; also `holdsAadhaarLike` and `AADHAAR_LIKE_KINDS`. `verhoeffValid` moves there and is re-exported unchanged from the root and `./search-refusal`. `testing` adds `startPostgres({ beforeDrop(admin) })` (run by `end()` before the drop; a throwing hook still drops the database, then `end()` rejects with its error), the `infrabyx-aadhaar-scan` bin (exit 1 on a find, 0 on none, 2 on a usage error; masked output only), and `scanTextForAadhaar`, `scanPathsForAadhaar` and `scanDatabaseForAadhaar` (also as `@infrabyx/testing/aadhaar-scan`). `ai`'s scrubber uses the shared rule for its AADHAAR detector: a 16-digit VID is now tokenised as `AADHAAR`, and twelve digits right after a `+` are no longer missed; `verhoeffValid` keeps its behaviour. `connectors`' e-KYC check (`holdsAadhaarNumber`) uses the shared rule with `letters: "join"` and now also refuses a grouped number.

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
  - @infrabyx/audit@1.11.1

## 1.1.17

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/audit@1.11.0
  - @infrabyx/config@1.19.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/tenancy@1.20.7

## 1.1.16

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/audit@1.10.6
  - @infrabyx/config@1.18.1
  - @infrabyx/crypto@1.6.1
  - @infrabyx/tenancy@1.20.6

## 1.1.15

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/config@1.18.0
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/audit@1.10.5
  - @infrabyx/tenancy@1.20.5

## 1.1.14

### Patch Changes

- Updated dependencies [34f5e49]
- Updated dependencies [34f5e49]
  - @infrabyx/config@1.17.0
  - @infrabyx/contracts@1.33.0
  - @infrabyx/audit@1.10.4
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18

## 1.1.13

### Patch Changes

- Updated dependencies [6bb68c1]
- Updated dependencies [6bb68c1]
  - @infrabyx/config@1.16.0
  - @infrabyx/contracts@1.32.0
  - @infrabyx/audit@1.10.3
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17

## 1.1.12

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/audit@1.10.2
  - @infrabyx/config@1.15.2
  - @infrabyx/crypto@1.5.16
  - @infrabyx/tenancy@1.20.2

## 1.1.11

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/audit@1.10.1
  - @infrabyx/config@1.15.1
  - @infrabyx/crypto@1.5.15
  - @infrabyx/tenancy@1.20.1

## 1.1.10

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

## 1.1.9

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

## 1.1.8

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/audit@1.8.3
  - @infrabyx/config@1.13.4
  - @infrabyx/crypto@1.5.12
  - @infrabyx/tenancy@1.18.2

## 1.1.7

### Patch Changes

- 0aa0f1d: Register `ai.outbox` for the outbox relay (`ai` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/audit@1.8.2
  - @infrabyx/config@1.13.3
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.1.6

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/audit@1.8.1
  - @infrabyx/config@1.13.2
  - @infrabyx/crypto@1.5.10

## 1.1.5

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/audit@1.8.0
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/config@1.13.1
  - @infrabyx/crypto@1.5.9

## 1.1.4

### Patch Changes

- Updated dependencies [d3888de]
  - @infrabyx/config@1.13.0
  - @infrabyx/audit@1.7.5
  - @infrabyx/tenancy@1.16.1

## 1.1.3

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

## 1.1.2

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/config@1.12.0
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/audit@1.7.3
  - @infrabyx/crypto@1.5.7

## 1.1.1

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1
  - @infrabyx/audit@1.7.2

## 1.1.0

### Minor Changes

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
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/config@1.11.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/audit@1.7.2
  - @infrabyx/crypto@1.5.6

## 1.0.28

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/audit@1.7.1
  - @infrabyx/config@1.10.1
  - @infrabyx/crypto@1.5.5

## 1.0.27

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
- Updated dependencies [c8b8f88]
  - @infrabyx/tenancy@1.12.0
  - @infrabyx/contracts@1.19.0
  - @infrabyx/audit@1.7.0
  - @infrabyx/config@1.10.0
  - @infrabyx/crypto@1.5.4

## 1.0.26

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/audit@1.6.5
  - @infrabyx/config@1.9.2
  - @infrabyx/crypto@1.5.3

## 1.0.25

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/audit@1.6.4
  - @infrabyx/config@1.9.1
  - @infrabyx/crypto@1.5.2
  - @infrabyx/tenancy@1.10.1

## 1.0.24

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
  - @infrabyx/crypto@1.5.1

## 1.0.23

### Patch Changes

- Updated dependencies [fdd1f1a]
- Updated dependencies [ed143e3]
  - @infrabyx/config@1.8.0
  - @infrabyx/audit@1.6.2
  - @infrabyx/tenancy@1.9.2

## 1.0.22

### Patch Changes

- Updated dependencies [2a95100]
- Updated dependencies [2a95100]
  - @infrabyx/config@1.7.0
  - @infrabyx/crypto@1.5.0
  - @infrabyx/audit@1.6.1
  - @infrabyx/tenancy@1.9.1

## 1.0.21

### Patch Changes

- Updated dependencies [bdcdbe4]
  - @infrabyx/audit@1.6.0

## 1.0.20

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

## 1.0.19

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
  - @infrabyx/config@1.5.2
  - @infrabyx/crypto@1.3.1

## 1.0.18

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/audit@1.4.4
  - @infrabyx/config@1.5.1
  - @infrabyx/tenancy@1.7.2

## 1.0.17

### Patch Changes

- Updated dependencies [63c5ad2]
- Updated dependencies [63c5ad2]
  - @infrabyx/config@1.5.0
  - @infrabyx/contracts@1.12.0
  - @infrabyx/audit@1.4.3
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.0.16

### Patch Changes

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

## 1.0.15

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/config@1.4.0
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/audit@1.4.1
  - @infrabyx/crypto@1.2.5

## 1.0.14

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/audit@1.4.0
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/config@1.3.2
  - @infrabyx/crypto@1.2.4

## 1.0.13

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/audit@1.3.0
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/config@1.3.1
  - @infrabyx/crypto@1.2.3

## 1.0.12

### Patch Changes

- Updated dependencies [94b706e]
  - @infrabyx/config@1.3.0
  - @infrabyx/audit@1.2.7
  - @infrabyx/tenancy@1.3.5

## 1.0.11

### Patch Changes

- Updated dependencies [f5622c9]
- Updated dependencies [f5622c9]
  - @infrabyx/config@1.2.0
  - @infrabyx/contracts@1.7.0
  - @infrabyx/audit@1.2.6
  - @infrabyx/tenancy@1.3.4
  - @infrabyx/crypto@1.2.2

## 1.0.10

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/audit@1.2.5
  - @infrabyx/config@1.1.1
  - @infrabyx/crypto@1.2.1
  - @infrabyx/tenancy@1.3.3

## 1.0.9

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/config@1.1.0
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/audit@1.2.4
  - @infrabyx/tenancy@1.3.2

## 1.0.8

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/audit@1.2.3
  - @infrabyx/config@1.0.6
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

## 1.0.6

### Patch Changes

- Updated dependencies [1c869a8]
  - @infrabyx/config@1.0.4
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
  - @infrabyx/config@1.0.3
  - @infrabyx/crypto@1.0.2

## 1.0.4

### Patch Changes

- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3
  - @infrabyx/audit@1.1.1

## 1.0.3

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/ai/…`); before, they exited 0 without running (PR-UDF-005).
- Updated dependencies [8a2587e]
- Updated dependencies [8a2587e]
  - @infrabyx/config@1.0.2
  - @infrabyx/tenancy@1.1.2
  - @infrabyx/audit@1.1.1

## 1.0.2

### Patch Changes

- Updated dependencies [53a973c]
  - @infrabyx/tenancy@1.1.1
  - @infrabyx/audit@1.1.0

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
- Updated dependencies [588b509]
- Updated dependencies [588b509]
  - @infrabyx/audit@1.1.0
  - @infrabyx/contracts@1.1.0
  - @infrabyx/tenancy@1.1.0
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
  - @infrabyx/tenancy@1.0.0

## 0.2.1

### Patch Changes

- Updated dependencies [9d8cd8c]
- Updated dependencies [b3934f9]
  - @infrabyx/tenancy@0.6.0
  - @infrabyx/config@0.5.1
  - @infrabyx/audit@0.1.5

## 0.2.0

### Minor Changes

- de53086: Owner answers #34 and #35 (PL4-D-13).

  - Migration `ai/0005_retrieval_erasure.sql` (run `infrabyx-migrate`; it creates the `svc_ai_index_sweep` reader role).
  - `RetrievalService.deleteResource(ctx, resourceRef)`: call it when the product deletes a resource. It deletes every chunk of the resource in every index version and ledgers `ai.retrieval.erase` in the same transaction. A re-embedding batch read before the erasure cannot copy the resource back. Agents may not erase (`IPB-SEC-004`).
  - `RetrievalRetention.sweep()`: run it daily from one worker. It deletes retired index versions 30 days after retirement, chunks first, each step ledgered. PostgreSQL refuses any other delete of chunks or versions.
  - `infrabyx-ai prompts sync` now accepts the scripted CI eval result in staging (synthetic data). Pre-production, production and DR still need a live result from an owner-approved paid run.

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
  - @infrabyx/audit@0.1.4
  - @infrabyx/crypto@0.4.1

## 0.1.0

### Minor Changes

- 200b25a: First release of the AI Gateway (PL4 session 2, PL4-D-03): migration `ai/0001_init.sql`, with:

  - `ModelRegistry`: lifecycle, with R4 promotion and default changes checked by `PLT_SECURITY_OFFICER`, and BLOCKED at once;
  - `PromptRegistry`;
  - `LlmGateway` `chat` and `tools`: data-class routing that fails closed, failover in the band, breaker, caps, kill switches, the tool allow-list, data-block separation, and one run row per call with events;
  - `aiTrace`, with no content.

- c0b6d38: PL4 session 4: scrubber, guardrails, structured output, prompts and evals.

  - `Scrubber`: reversible `<PII:KIND:n>` tokens for every outbound request above PUBLIC (Aadhaar with Verhoeff and the masked form, PAN, mobile, e-mail, UPI, bank account with IFSC, card with Luhn, voter ID, passport, driving licence, GSTIN with its checksum, DOB, JWT, PEM, API keys), extended by `ai.scrub.patterns`; what it finds raises the request's data class, never lowers it.
  - Guardrails in `LlmGateway`: the input classifier (blocks at `ai.guard.input_threshold.<feature>`, `IPB-AI-042`), the output classifier (new PII, echoed hidden context, unknown citations, reserved advice; redact or withhold per `ai.guard.output_policy.<feature>`), `GuardrailTriggered` events, per-user hourly runs (`IPB-SEC-019`) and input size (`IPB-SEC-013` with `truncated: false`).
  - `LlmGateway.structured`: JSON Schema validation with one repair turn, then `IPB-AI-041`. Results now carry `blocked`, `citations` and `ungrounded`.
  - Platform prompts `ai.grounded_answer@1`, `ai.summarise@1` and `ai.extract_fields@1` with golden sets, baselines and versioned results; the `infrabyx-ai` CLI (`prompt-lint`, `eval`, `prompts sync`). `eval --live` refuses to start without `--approved-by`.

- bfa324d: IMAGE_GEN (PL4 session 5, PL4-D-07; OWN-10): migration `ai/0004_image.sql` and `ImageService`. Images are generated only for the permitted uses, never of real people, customers, regulators, courts or documents passing as genuine (`IPB-AI-030`); each is labelled ("AI-generated image" band, XMP, `Infrabyx-SGI` statement) before it is stored, or refused (`IPB-AI-031`). Publishing needs an R2 approval by a content role (`requestPublish`); the CMS calls `assertPublishable` (`IPB-AI-031`, `IPB-AI-032`). `SpeechGateway` answers `IPB-AI-010` until a SPEECH adapter exists.
- b205b1d: `infrabyx-ai` takes several prompt sets (`--set <prompts dir>:<evals dir>`, repeatable) for `prompt-lint`, `eval` and `prompts sync`, so `@infrabyx/vidhi` keeps its persona prompts in its own package. The output classifier now recognises a bulleted system rule echoed without its bullet, and "you should cancel / take / exit / decline" as reserved advice.
- c0b6d38: Tenant-scoped hybrid retrieval (PL4 session 4): migration `ai/0003_retrieval.sql` (needs PostgreSQL with pgvector), `EmbeddingGateway` (routing, scrubbing, caps and run rows for EMBEDDING) and `RetrievalService` (`createIndex`, `addChunks`, `activate`, `search` with pgvector HNSW plus full-text search fused by reciprocal rank fusion, the product's `authorize` callback and a data-class ceiling, and resumable `reembedBatch`). Chunk text is sealed with FieldCrypto; vectors and the lexical index come from scrubbed text.
- f6e9a88: AI run retention (owner approval OWNER-QUESTIONS #30, PL4-D-05): migration `ai/0002_run_retention.sql` and `RunRetention`. Run `sweep()` daily from one worker: it deletes routine runs older than `ai.obs.run_retention_days` (180, never lower) with one ledger entry per run. Runs linked to an approval, a statutory output or a maker-checker request are held (`hold` on a gateway request, or `RunRetention.hold`) and never deleted while held; call `release` when the linked record is deleted. PostgreSQL refuses any delete of a run younger than 180 days or held.
- 9af583a: `usageSummary(kernel, ctx, { from, to, principalId? })`: run count, tokens, cost by currency, unpriced and blocked runs for a period, read inside the `ai` module (PL4-D-11).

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
  - @infrabyx/audit@0.1.3
