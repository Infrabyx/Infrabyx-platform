# infra/terraform

OpenTofu modules per cloud with one output contract (IPB-01-34, §01.4.9; PL6 plan §7). Products compose a cloud's `platform` module in `infra/terraform/envs/<product>/<env>/` and read only its outputs. Nothing here is applied from this repository.

| Path                           | What it is                                                                                                                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract/outputs.schema.json` | The output contract of §01.4.9.3 and the bucket classes; `contract.test.mjs` checks every cloud against it                                                                                                  |
| `modules/<cloud>/<module>`     | `aws`, `azure`, `gcp`: `network`, `kubernetes`, `postgres`, `redis`, `object_storage`, `kms`, `secrets`, `dns_cdn_edge`, `observability_backend`, `registry`, `iam_workload_identity`, `bastion_breakglass` |
| `modules/<cloud>/platform`     | The composition: region check (IPB-01-36), every module, the contract outputs; `tests/contract.tftest.hcl`                                                                                                  |
| `envs/example/pilot`           | The same for a small `prod`: the pilot sizes in `terraform.tfvars` (PR-FBX-113)                                                                                                                             |
| `envs/example/preview`         | An example environment stack: providers, the platform module, the contract as one output, client-side state and plan encryption (AES-GCM, `enforced`; PL6-D-16)                                             |

## What the AWS modules set

- **Regions:** ap-south-1 with DR in ap-south-2. The recovery environment itself (`env = "dr"`) may run in ap-south-2 with ap-south-1 as its other region: swap `region_primary` and `region_dr`, and the regions of the `aws` and `aws.dr` providers with them. Anything else needs `region_adr` (an ADR with the IPB-02 residency review) and names its `azs`.
- **Keys:** one multi-region platform CMK, rotated, with a DR replica; every bucket, database, cache, log group, secret, node volume and registry is encrypted with it.
- **Buckets:** one per class; `AUDIT` and `REGULATED` with Object Lock in compliance mode (8 years, the product's statutory period). `CONFIDENTIAL` has none (IPB-01 §01.4.7, PR-085). All three are replicated to the DR region, the first two with their lock. Nobody removes a version from `CONFIDENTIAL`, there or in the DR copy, but the roles in `erasure_role_arns` (none by default); every bucket private, versioned, TLS-only, SSE-KMS.
- **Signing keys (PR-FBX-110, off by default):** for each name in `signing_keys`, an ECDSA P-256 key with a replica in the DR region; `kms.signing_keys` returns `{ arn, dr_arn, alias }` per name.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location (`BOARD_CONFIDENTIAL` or `SEALED` in `CONFIDENTIAL` or `REGULATED`), a bucket `<name>-<conf|reg>-<board|sealed>` with the DR replication and, in `REGULATED`, the lock of its class, under its own multi-region KMS key (rotated, alias `alias/<name>-<conf|reg>-<board|sealed>`, a DR replica); `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** a bucket `<name>-quarantine` for uploads waiting for their scan: private, owner-enforced, versioned and TLS only, never locked and never copied to DR (its copies are deleted once promoted), under the platform key or `quarantine_kms_key_arn` (a named tenant key). Two managed policies to attach: `api` (put, delete, and the get the STORAGE adapter heads with before a delete; `kms:GenerateDataKey`) and `av_engine` (get; `kms:Decrypt`); `storage.quarantine` returns `{ bucket, key_id, policies }`. A lifecycle rule (owner answer #229) expires noncurrent versions and noncurrent delete markers 30 days after they became noncurrent and removes orphaned delete markers; it never expires a current object.
- **TRANSIENT (PR-UDF-169, off by default):** with `transient_decision` (the owner's decision for the product), a bucket `<name>-transient` for regulated files that live for 1 to 30 days: private, versioned, TLS only, never locked and never copied to DR. Only the roles in `erasure_role_arns` delete there. Its rule deletes every file 31 days after it was written, older versions and unfinished uploads a day later; it does not ask for a legal hold, the job of `TransientFiles` does. `storage.transient` returns `{ bucket, key_id }`, or null.
- **PostgreSQL 18:** private, Multi-AZ from staging up, TLS forced, IAM authentication, RDS-managed admin password, deletion protection, 35-day backups. In `prod` and `dr` (elsewhere with `postgres_backup_copy = true`) RDS copies the backups and transaction logs to `region_dr`, encrypted with the platform key's replica there and kept as long. This is a copy to restore from, not a running replica.
- **Redis 7:** TLS required, encryption at rest, IAM-authenticated users only, the default user off.
- **Sizes (PR-FBX-113):** see below; the defaults are the standard size.
- **EKS:** private endpoint unless `admin_cidrs` is set, secrets envelope-encrypted, control-plane logs, IMDSv2-only nodes with encrypted volumes, IRSA roles per service account.
- **Secrets:** placeholders at `secrets/<env>/…` (database, Redis, kubeconfig) whose values the bootstrap writes; never a value in state.
- **Break-glass:** off by default; an MFA-only role for SSM sessions when enabled.

### AWS sizes and what they cost (PR-FBX-113)

| Input of `platform`                      | Default (standard size)  | `envs/example/pilot`    | In `prod`, `dr`, `pre-prod` and `staging`         |
| ---------------------------------------- | ------------------------ | ----------------------- | ------------------------------------------------- |
| `azs`                                    | the region's three zones | two zones               | at least two; three recommended; fixed for good   |
| `kubernetes_version`                     | 1.36                     | 1.36                    | any version EKS offers                            |
| `node_instance_types`, `node_count`      | `m7g.large`, 3 (2 to 6)  | `t4g.large`, 2 (2 to 4) | Graviton only; `min` at least 2                   |
| `nat_gateways`                           | one per zone             | one per zone            | one per zone                                      |
| `postgres_instance_class`, `_storage_gb` | `db.r7g.large`, 100 GB   | `db.t4g.medium`, 50 GB  | any class, always Multi-AZ                        |
| `postgres_backup_copy`                   | on in `prod` and `dr`    | on                      | cannot be off in `prod` between ap-south-1 and -2 |
| `redis_node_type`, `redis_nodes`         | `cache.r7g.large`, 2     | `cache.t4g.small`, 2    | any type, at least 2 nodes with failover          |

A size changes capacity, never a control: encryption, deletion protection, 35-day backups, TLS and logs are the same at every size, and a value that would take a redundancy away from those four environments is refused at plan time. Elsewhere one server, one Redis node and one NAT gateway are allowed.

Fixed monthly cost of a `prod` environment in US dollars, on demand in ap-south-1, for 730 hours:

| Line                                          | Standard size                |          USD | Pilot size                   |        USD |
| --------------------------------------------- | ---------------------------- | -----------: | ---------------------------- | ---------: |
| EKS cluster, version in standard support      | 0.10/h                       |        73.00 | the same                     |      73.00 |
| Servers                                       | 3 `m7g.large` at 0.0583/h    |       127.68 | 2 `t4g.large` at 0.0448/h    |      65.41 |
| Server disks, 50 GB gp3 each at 0.0912/GB     | 150 GB                       |        13.68 | 100 GB                       |       9.12 |
| NAT gateways at 0.056/h                       | 3                            |       122.64 | 2                            |      81.76 |
| Their public IPv4 addresses at 0.005/h        | 3                            |        10.95 | 2                            |       7.30 |
| PostgreSQL, Multi-AZ                          | `db.r7g.large` at 0.544/h    |       397.12 | `db.t4g.medium` at 0.167/h   |     121.91 |
| PostgreSQL storage, Multi-AZ gp3 at 0.262/GB  | 100 GB                       |        26.20 | 50 GB                        |      13.10 |
| Redis, 2 nodes                                | `cache.r7g.large` at 0.224/h |       327.04 | `cache.t4g.small` at 0.041/h |      59.86 |
| KMS: the platform key and its replica at 1.00 | 2                            |         2.00 | 2                            |       2.00 |
| Secrets Manager at 0.40                       | 4                            |         1.60 | 4                            |       1.60 |
| Route 53 zone                                 | 1                            |         0.50 | 1                            |       0.50 |
| **Total**                                     |                              | **1,102.41** |                              | **435.56** |
| EKS extended support at 0.50/h more           | not with 1.36                |            0 | not with 1.36                |          0 |

The default is 1.36 (owner, 26 December 2026; OWNER-QUESTIONS #369), in standard support until 2 August 2027. A version past its standard support costs 0.50 an hour more, 365.00 a month for each cluster.

Source: AWS's public price list (`pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<service>/current/`), read on 26 December 2026, prices in force from 1 November or 1 December 2026; EKS support dates from the EKS user guide on the same day. Check both before an order. Tax is not included.

Not included, because it depends on use: data through a NAT gateway (0.056/GB), data between zones and regions, CloudWatch logs (0.67/GB taken in, 0.03/GB-month kept), S3 and the registry, KMS calls (0.03 per 10,000), the copied PostgreSQL backups in ap-south-2 (0.095/GB-month), load above the base speed of t4g types (0.04 for a server and 0.075 for PostgreSQL per vCPU-hour), and each further KMS key (1.00 a month, so 2.00 for a tenant key with its replica, plus 1.00 for each of a key's first two yearly rotations). The modules create no load balancer; one Application Load Balancer from the ingress is 17.45 a month and its use.

Growing later:

- **In place:** the number of servers, Redis nodes and types, the PostgreSQL class (with a short failover, in the maintenance window unless it is applied at once) and its storage, which never shrinks.
- **Not in place: `node_instance_types`.** AWS cannot change the type of a node group, so the plan says `forces replacement`: every server goes before the new ones come. In a running environment first add a second node group of the new type in the product's own configuration, move the work to it (`kubectl drain`), and only then change the input.
- **Never: `azs`.** AWS accepts only the zones the cluster was made with. From two zones to three means a new cluster and a move. Choose three at the start if the environment is to grow into full production: the third zone is about USD 45 a month (a NAT gateway and its address).

## What the Azure modules set

- **Regions:** centralindia with DR in southindia (its paired region); anything else needs `region_adr`. Everything sits in one resource group per environment.
- **Keys:** an HSM-backed platform key in a premium vault in each region, rotated yearly, purge protection on, the vault firewall closed except the node subnet and `admin_cidrs`; one user-assigned identity uses it for storage, PostgreSQL and the registry.
- **Storage:** one account per class, with the container `objects`; `AUDIT`, `REGULATED` and `CONFIDENTIAL` geo-zone-redundant (copies in southindia); `AUDIT` and `REGULATED` with an account immutability policy, `CONFIDENTIAL` without one (PR-085). Azure creates the policy unlocked: set `immutability_locked = true` in the apply after the accounts exist, and `storage.lock_mode` turns from `unlocked` to `compliance`. Every account is private, versioned, HTTPS and TLS 1.2 only, Entra ID only (no shared keys), CMK-encrypted.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location, an account `<compact><conf|reg><b|s>` (at most 24 characters; the provider refuses a longer one at validation) with its class's replication and, in `REGULATED`, its immutability policy, under its own RSA-HSM key in the primary vault (rotated yearly; Key Vault replicates the vault to the paired region), used through the existing CMK identity; `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** an account `<compact>quar` (container `objects`) for uploads waiting for their scan: private, versioned, HTTPS and TLS 1.2 only, Entra ID only, zone-redundant with no immutability policy (its copies are deleted once promoted), under the platform key or `quarantine_key_id`. Two custom roles assignable on that account only: `api` (blob write, add, delete and read) and `av_engine` (blob read); `storage.quarantine` returns `{ bucket, key_id, policies }`. A management policy (owner answer #229) deletes previous versions 30 days after their data was written (Azure's count), then the 30-day soft delete keeps them recoverable; it never deletes a current blob.
- **TRANSIENT (PR-UDF-169, off by default):** with `transient_decision`, an account `<compact>tran` (container `objects`), zone-redundant, with no immutability policy and no soft delete, so an erased file is gone. A management policy deletes every blob and version 31 days after it was written. `storage.transient` returns `{ bucket, key_id }`, or null.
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
- **Buckets:** one per class; `AUDIT`, `REGULATED` and `CONFIDENTIAL` dual-region (asia-south1 and asia-south2); `AUDIT` and `REGULATED` with a locked retention policy, `CONFIDENTIAL` without one (PR-085); every bucket with uniform access, public access prevention, versioning and CMEK.
- **Storage compartments (PR-LDC-60, off by default):** for each `storage_compartments` location, a dual-region bucket `<name>-<conf|reg>-<board|sealed>`, in `REGULATED` with the locked retention of its class, under its own HSM key in the multi-region ring (rotated every 90 days), which only the storage service agent may use; `storage.compartments` returns `{ bucket, key_id }` per location.
- **QUARANTINE (PR-FBX-59):** a regional bucket `<name>-quarantine` for uploads waiting for their scan: uniform access, public access prevention, versioning, no retention policy (its copies are deleted once promoted), under the platform key or `quarantine_key_id`. Two custom project roles to bind on that bucket: `api` (`storage.objects.create`, `.delete`, `.get`) and `av_engine` (`storage.objects.get`); `storage.quarantine` returns `{ bucket, key_id, policies }`. A lifecycle rule (owner answer #229) deletes noncurrent versions 30 days after they became noncurrent; it never matches a live object.
- **TRANSIENT (PR-UDF-169, off by default):** with `transient_decision`, a regional bucket `<name>-transient` with versioning, no retention policy and no soft delete, so an erased file is gone. Its rules delete a file 31 days after it was written, an older version a day after it was replaced and an unfinished upload after a day. `storage.transient` returns `{ bucket, key_id }`, or null.
- **PostgreSQL 18:** Cloud SQL on a private IP only, TLS required, IAM database authentication, CMEK, regional HA from staging up, point-in-time recovery with backups in asia-south2, deletion protection, connection, lock and checkpoint logs.
- **Redis 7.2:** Memorystore Standard with a replica in a second zone, private service access, TLS, AUTH, CMEK. Google generates the AUTH string, so it is in state (PL6-D-06).
- **GKE:** regional, private nodes and endpoint unless `admin_cidrs` is set, master authorized networks, Workload Identity, secrets encrypted with the platform key, network policy, Binary Authorization, shielded COS nodes with the GKE metadata server, a dedicated node service account, control-plane logs.
- **Secrets:** Secret Manager entries `secrets-<env>-db-app-rw`, `-redis-url` and `-k8s-kubeconfig` without a version, replicated to both regions under the platform key; each workload service account reads `secrets-<env>-*` only.
- **Registry:** Artifact Registry (Docker) with immutable tags, CMEK, untagged versions cleaned up after 30 days.
- **Break-glass:** off by default; Kubernetes Engine admin for named members under an IAM condition that expires at `expires_at`.

## Version pins (owner answer #321, R1-D-521)

The shared modules keep `required_version = ">= 1.10.0"`, so a product's stack chooses its OpenTofu release; the
top-level stacks (`envs/<product>/<env>/`, and `envs/example/*` here) pin OpenTofu exactly, today `1.13.1`,
the release `scripts/ci/infra-tools.sh` builds. Renovate does not manage `required_version` (it would propose
Terraform's numbering, which OpenTofu refuses at `init`); move the stack pin by hand with the CI toolchain.

## A `CONFIDENTIAL` bucket made before PR-085

Earlier releases of these modules locked `CONFIDENTIAL` for one year. Read the plan before you apply this one:

- **AWS:** the bucket stays. Only its default period goes. A file written before keeps its own lock until its date, and nobody can shorten that. Object Lock itself cannot be switched off, which does no harm.
- **Azure and Google Cloud:** a policy that was locked cannot be removed, and the apply fails. Make a new account or bucket and write new files there; the old one ends with its last lock. A policy that is not locked yet goes away with the apply.
- **Versions on Azure and Google Cloud:** these modules give no workload a right on `CONFIDENTIAL`. Give the right to delete a version (`…/blobs/deleteBlobVersion/action`, `storage.objects.delete`) to the erasure role alone.

## Tests (`infra` CI job)

`tofu fmt -check`, `tofu init -backend=false` and `tofu validate` for every module and the example stacks (with a throwaway `TF_VAR_state_passphrase` per run, since the encryption key is needed at init); `tofu test` in each `platform` (mock providers: no credentials, no resources; `@IPB-01-AT-14`); `tflint --recursive` with `.tflint.hcl` (the Terraform recommended preset and the three cloud rulesets); `trivy config`; and `pnpm infra:test` for the contract file check.

| Tool     | Version                                   | Source                                                                                                          |
| -------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| OpenTofu | 1.13.1                                    | built from the `v1.13.1` tag at commit `233700b795b6d2372f1c56ed57a4abaec9d36475` (`scripts/ci/infra-tools.sh`) |
| AWS      | 6.69.1                                    | `hashicorp/aws` from the OpenTofu registry, exact pin in every `versions.tf`                                    |
| AzureRM  | 5.10.0                                    | `hashicorp/azurerm`, as above                                                                                   |
| Google   | 8.7.0                                     | `hashicorp/google`, as above                                                                                    |
| tflint   | 0.64.0                                    | `go install github.com/terraform-linters/tflint@v0.64.0`                                                        |
| Rulesets | AWS 0.49.0, AzureRM 0.32.0, Google 0.40.0 | `go install github.com/terraform-linters/tflint-ruleset-<name>@<version>` into `TFLINT_PLUGIN_DIR`              |

Each was published at least 7 days before it was pinned (PL2-D-32). Lock files are written by `tofu init` and not committed until a session with registry access can generate and review them (PL6-D-05).
