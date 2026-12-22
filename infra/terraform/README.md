# infra/terraform

OpenTofu modules per cloud with one output contract (IPB-01-34, §01.4.9; PL6 plan §7). Products compose a cloud's `platform` module in `infra/terraform/envs/<product>/<env>/` and read only its outputs. Nothing here is applied from this repository.

| Path                           | What it is                                                                                                                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract/outputs.schema.json` | The output contract of §01.4.9.3 and the bucket classes; `contract.test.mjs` checks every cloud against it                                                                                                  |
| `modules/<cloud>/<module>`     | `aws`, `azure`, `gcp`: `network`, `kubernetes`, `postgres`, `redis`, `object_storage`, `kms`, `secrets`, `dns_cdn_edge`, `observability_backend`, `registry`, `iam_workload_identity`, `bastion_breakglass` |
| `modules/<cloud>/platform`     | The composition: region check (IPB-01-36), every module, the contract outputs; `tests/contract.tftest.hcl`                                                                                                  |
| `envs/example/preview`         | An example environment stack: providers, the platform module, the contract as one output, client-side state and plan encryption (AES-GCM, `enforced`; PL6-D-16)                                             |

## What the AWS modules set

- **Regions:** ap-south-1 with DR in ap-south-2; anything else needs `region_adr` (an ADR with the IPB-02 residency review).
- **Keys:** one multi-region platform CMK, rotated, with a DR replica; every bucket, database, cache, log group, secret, node volume and registry is encrypted with it.
- **Buckets:** one per class; `AUDIT`, `REGULATED` and `CONFIDENTIAL` with Object Lock in compliance mode (8 years, the product's statutory period, 1 year) and replicated with their lock to the DR region; every bucket private, versioned, TLS-only, SSE-KMS.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location (`BOARD_CONFIDENTIAL` or `SEALED` in `CONFIDENTIAL` or `REGULATED`), a bucket `<name>-<conf|reg>-<board|sealed>` with its class's lock, retention and DR replication, under its own multi-region KMS key (rotated, alias `alias/<name>-<conf|reg>-<board|sealed>`, a DR replica); `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** a bucket `<name>-quarantine` for uploads waiting for their scan: private, owner-enforced, versioned and TLS only, never locked and never copied to DR (its copies are deleted once promoted), under the platform key or `quarantine_kms_key_arn` (a named tenant key). Two managed policies to attach: `api` (put, delete, and the get the STORAGE adapter heads with before a delete; `kms:GenerateDataKey`) and `av_engine` (get; `kms:Decrypt`); `storage.quarantine` returns `{ bucket, key_id, policies }`. A lifecycle rule (owner answer #229) expires noncurrent versions and noncurrent delete markers 30 days after they became noncurrent and removes orphaned delete markers; it never expires a current object.
- **PostgreSQL 18:** private, Multi-AZ from staging up, TLS forced, IAM authentication, RDS-managed admin password, deletion protection, 35-day backups.
- **Redis 7:** TLS required, encryption at rest, IAM-authenticated users only, the default user off.
- **EKS:** private endpoint unless `admin_cidrs` is set, secrets envelope-encrypted, control-plane logs, IMDSv2-only nodes with encrypted volumes, IRSA roles per service account.
- **Secrets:** placeholders at `secrets/<env>/…` (database, Redis, kubeconfig) whose values the bootstrap writes; never a value in state.
- **Break-glass:** off by default; an MFA-only role for SSM sessions when enabled.

## What the Azure modules set

- **Regions:** centralindia with DR in southindia (its paired region); anything else needs `region_adr`. Everything sits in one resource group per environment.
- **Keys:** an HSM-backed platform key in a premium vault in each region, rotated yearly, purge protection on, the vault firewall closed except the node subnet and `admin_cidrs`; one user-assigned identity uses it for storage, PostgreSQL and the registry.
- **Storage:** one account per class, with the container `objects`; `AUDIT`, `REGULATED` and `CONFIDENTIAL` geo-zone-redundant (copies in southindia) with an account immutability policy. Azure creates the policy unlocked: set `immutability_locked = true` in the apply after the accounts exist, and `storage.lock_mode` turns from `unlocked` to `compliance`. Every account is private, versioned, HTTPS and TLS 1.2 only, Entra ID only (no shared keys), CMK-encrypted.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location, an account `<compact><conf|reg><b|s>` (at most 24 characters; the provider refuses a longer one at validation) with its class's replication and immutability policy, under its own RSA-HSM key in the primary vault (rotated yearly; Key Vault replicates the vault to the paired region), used through the existing CMK identity; `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** an account `<compact>quar` (container `objects`) for uploads waiting for their scan: private, versioned, HTTPS and TLS 1.2 only, Entra ID only, zone-redundant with no immutability policy (its copies are deleted once promoted), under the platform key or `quarantine_key_id`. Two custom roles assignable on that account only: `api` (blob write, add, delete and read) and `av_engine` (blob read); `storage.quarantine` returns `{ bucket, key_id, policies }`. A management policy (owner answer #229) deletes previous versions 30 days after their data was written (Azure's count), then the 30-day soft delete keeps them recoverable; it never deletes a current blob.
- **PostgreSQL 18:** Flexible Server in a delegated subnet, no public access, Entra ID authentication only (the bootstrap runs as the `pg-admin` managed identity), TLS 1.2 or later, zone-redundant HA from staging up, geo-redundant backups under the DR key, a delete lock.
- **Redis:** Azure Cache Premium across three zones behind a private endpoint, TLS 1.2, Entra ID authentication with access keys off. Redis 6 is the newest version Azure Cache offers (PL6-D-06).
- **AKS:** private API server unless `admin_cidrs` is set, local accounts off, Azure RBAC, workload identity, the Key Vault CSI driver, Cilium network policy, encryption at host, control-plane logs. etcd uses Azure's platform-managed encryption (PL6-D-06).
- **Secrets:** a separate vault; OpenTofu creates no secret (Key Vault needs a value). The bootstrap writes `secrets-<env>-db-app-rw`, `-redis-url` and `-k8s-kubeconfig`; each workload identity reads this vault only.
- **Registry:** ACR Premium, no admin user or anonymous pull, a geo-replica in southindia, CMK, untagged manifests purged after 30 days; the kubelet identity pulls.
- **Deletion protection:** `CanNotDelete` locks on every storage account, key vault and the PostgreSQL server, which cover their containers, keys, secrets and database (PL6-D-07).
- **Break-glass:** off by default; named Entra groups get AKS cluster admin while enabled (time-bound elevation is Entra PIM).

## What the GCP modules set

- **Regions:** asia-south1 with DR in asia-south2; anything else needs `region_adr`, and `multi_region` (default `asia`) follows the regions. The project is the provider's.
- **Keys:** an HSM platform key in key rings in the primary region, the DR region and the multi-region, rotated every 90 days; the Google service agents get encrypt and decrypt on them only.
- **Buckets:** one per class; `AUDIT`, `REGULATED` and `CONFIDENTIAL` dual-region (asia-south1 and asia-south2) with a locked retention policy; every bucket with uniform access, public access prevention, versioning and CMEK.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location, a dual-region bucket `<name>-<conf|reg>-<board|sealed>` with its class's locked retention, under its own HSM key in the multi-region ring (rotated every 90 days), which only the storage service agent may use; `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** a regional bucket `<name>-quarantine` for uploads waiting for their scan: uniform access, public access prevention, versioning, no retention policy (its copies are deleted once promoted), under the platform key or `quarantine_key_id`. Two custom project roles to bind on that bucket: `api` (`storage.objects.create`, `.delete`, `.get`) and `av_engine` (`storage.objects.get`); `storage.quarantine` returns `{ bucket, key_id, policies }`. A lifecycle rule (owner answer #229) deletes noncurrent versions 30 days after they became noncurrent; it never matches a live object.
- **PostgreSQL 18:** Cloud SQL on a private IP only, TLS required, IAM database authentication, CMEK, regional HA from staging up, point-in-time recovery with backups in asia-south2, deletion protection, connection, lock and checkpoint logs.
- **Redis 7.2:** Memorystore Standard with a replica in a second zone, private service access, TLS, AUTH, CMEK. Google generates the AUTH string, so it is in state (PL6-D-06).
- **GKE:** regional, private nodes and endpoint unless `admin_cidrs` is set, master authorized networks, Workload Identity, secrets encrypted with the platform key, network policy, Binary Authorization, shielded COS nodes with the GKE metadata server, a dedicated node service account, control-plane logs.
- **Secrets:** Secret Manager entries `secrets-<env>-db-app-rw`, `-redis-url` and `-k8s-kubeconfig` without a version, replicated to both regions under the platform key; each workload service account reads `secrets-<env>-*` only.
- **Registry:** Artifact Registry (Docker) with immutable tags, CMEK, untagged versions cleaned up after 30 days.
- **Break-glass:** off by default; Kubernetes Engine admin for named members under an IAM condition that expires at `expires_at`.

## Version pins (owner answer #321, R1-D-521)

The shared modules keep `required_version = ">= 1.10.0"`, so a product's stack chooses its OpenTofu release; the
top-level stacks (`envs/<product>/<env>/`, and `envs/example/preview` here) pin OpenTofu exactly, today `1.13.1`,
the release `scripts/ci/infra-tools.sh` builds. Renovate does not manage `required_version` (it would propose
Terraform's numbering, which OpenTofu refuses at `init`); move the stack pin by hand with the CI toolchain.

## Tests (`infra` CI job)

`tofu fmt -check`, `tofu init -backend=false` and `tofu validate` for every module and the example stack (with a throwaway `TF_VAR_state_passphrase` per run, since the encryption key is needed at init); `tofu test` in each `platform` (mock providers: no credentials, no resources; `@IPB-01-AT-14`); `tflint --recursive` with `.tflint.hcl` (the Terraform recommended preset and the three cloud rulesets); `trivy config`; and `pnpm infra:test` for the contract file check.

| Tool     | Version                                   | Source                                                                                                          |
| -------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| OpenTofu | 1.13.1                                    | built from the `v1.13.1` tag at commit `233700b795b6d2372f1c56ed57a4abaec9d36475` (`scripts/ci/infra-tools.sh`) |
| AWS      | 6.69.1                                    | `hashicorp/aws` from the OpenTofu registry, exact pin in every `versions.tf`                                    |
| AzureRM  | 5.10.0                                    | `hashicorp/azurerm`, as above                                                                                   |
| Google   | 8.7.0                                     | `hashicorp/google`, as above                                                                                    |
| tflint   | 0.64.0                                    | `go install github.com/terraform-linters/tflint@v0.64.0`                                                        |
| Rulesets | AWS 0.49.0, AzureRM 0.32.0, Google 0.40.0 | `go install github.com/terraform-linters/tflint-ruleset-<name>@<version>` into `TFLINT_PLUGIN_DIR`              |

Each was published at least 7 days before it was pinned (PL2-D-32). Lock files are written by `tofu init` and not committed until a session with registry access can generate and review them (PL6-D-05).
