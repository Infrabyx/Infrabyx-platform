---
"@infrabyx/connectors": minor
---

`VaultTransit` can log in with the Kubernetes service account, as `VaultSecrets` does (one shared login, renewed before it ends), and `AwsKms` takes `replicaRegion`, which gives tenant and sealed-store keys a replica and alias in the recovery region; `scheduleKeyDeletion` now schedules every copy of a multi-Region key (PR-FBX-110, R1-D-654).
