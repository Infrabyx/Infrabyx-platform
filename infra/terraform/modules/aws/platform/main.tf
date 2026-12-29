# The AWS platform for one product environment (IPB-01 §01.4.9, §01.4.12; PL6 plan §7). It is
# validated and tested with mock providers in CI and never applied from this repository.

locals {
  name        = "infrabyx-${var.product}-${var.env}"
  secrets     = "secrets/${var.env}"
  tags        = { product = var.product, env = var.env, managed_by = "opentofu", standard = "IPB-01" }
  cluster_net = module.network.cidr

  # The environments that keep every redundancy, whatever sizes they are given.
  protected = contains(["prod", "dr", "pre-prod", "staging"], var.env)

  # IPB-01-36: ap-south-1 with recovery in ap-south-2. The recovery environment itself runs in the
  # recovery region, so for `dr` alone the pair may be given the other way round (PR-FBX-113).
  reference_regions = (
    (var.region_primary == "ap-south-1" && var.region_dr == "ap-south-2") ||
    (var.env == "dr" && var.region_primary == "ap-south-2" && var.region_dr == "ap-south-1")
  )
  regions_ok = var.region_adr != "" || local.reference_regions

  reference_azs = {
    "ap-south-1" = ["ap-south-1a", "ap-south-1b", "ap-south-1c"]
    "ap-south-2" = ["ap-south-2a", "ap-south-2b", "ap-south-2c"]
  }
  azs = var.azs != null ? var.azs : lookup(local.reference_azs, var.region_primary, [])

  backup_copy = var.postgres_backup_copy != null ? var.postgres_backup_copy : contains(["prod", "dr"], var.env)
}

resource "terraform_data" "region_check" {
  input = var.region_primary
  lifecycle {
    precondition {
      condition     = local.regions_ok
      error_message = "IPB-01-36: production runs in ap-south-1 with DR in ap-south-2 (env dr may run in ap-south-2 with ap-south-1 as its other region); other regions need region_adr (an ADR with the IPB-02 residency review)."
    }
  }
}

module "kms" {
  source       = "../kms"
  providers    = { aws = aws, aws.dr = aws.dr }
  name         = local.name
  compartments = [for p in var.storage_compartments : "${p.class}.${p.compartment}"]
  signing_keys = var.signing_keys
  tags         = local.tags
}

module "network" {
  source       = "../network"
  name         = local.name
  azs          = local.azs
  nat_gateways = var.nat_gateways
  kms_key_arn  = module.kms.platform_key_arn
  tags         = local.tags
}

module "secrets" {
  source      = "../secrets"
  name        = local.name
  path_prefix = local.secrets
  kms_key_arn = module.kms.platform_key_arn
  tags        = local.tags
}

module "kubernetes" {
  source              = "../kubernetes"
  name                = local.name
  subnet_ids          = module.network.private_subnet_ids
  kms_key_arn         = module.kms.platform_key_arn
  secrets_path_prefix = local.secrets
  admin_cidrs         = var.admin_cidrs
  kubernetes_version  = var.kubernetes_version
  node_instance_types = var.node_instance_types
  node_count          = var.node_count
  tags                = local.tags
}

module "postgres" {
  source               = "../postgres"
  name                 = local.name
  db_name              = var.product
  vpc_id               = module.network.vpc_id
  subnet_ids           = module.network.private_subnet_ids
  allowed_cidrs        = [local.cluster_net]
  kms_key_arn          = module.kms.platform_key_arn
  instance_class       = var.postgres_instance_class
  allocated_storage_gb = var.postgres_storage_gb
  multi_az             = local.protected
  secrets_path_prefix  = local.secrets
  tags                 = local.tags
}

# PR-FBX-113: the daily backups and transaction logs of PostgreSQL, copied by RDS to the DR region
# and encrypted there with the platform key's replica. Made in the DR region, so by its provider.
resource "aws_db_instance_automated_backups_replication" "postgres" {
  count                  = local.backup_copy ? 1 : 0
  provider               = aws.dr
  source_db_instance_arn = module.postgres.instance_arn
  kms_key_id             = module.kms.dr_key_arn
  retention_period       = module.postgres.backup_retention_days
}

module "redis" {
  source              = "../redis"
  name                = local.name
  node_type           = var.redis_node_type
  nodes               = var.redis_nodes
  vpc_id              = module.network.vpc_id
  subnet_ids          = module.network.private_subnet_ids
  allowed_cidrs       = [local.cluster_net]
  kms_key_arn         = module.kms.platform_key_arn
  secrets_path_prefix = local.secrets
  tags                = local.tags
}

module "object_storage" {
  source          = "../object_storage"
  providers       = { aws = aws, aws.dr = aws.dr }
  name            = local.name
  kms_key_arn     = module.kms.platform_key_arn
  dr_kms_key_arn  = module.kms.dr_key_arn
  retention_years = { REGULATED = var.regulated_retention_years }
  tags            = local.tags
  # PR-LDC-60 (R1-D-158): compartment buckets, each under its own key; none by default.
  storage_compartments        = var.storage_compartments
  compartment_kms_key_arns    = module.kms.compartment_key_arns
  compartment_dr_kms_key_arns = module.kms.compartment_dr_key_arns
  # PR-085: the roles that may remove a version from CONFIDENTIAL; none by default.
  erasure_role_arns = var.erasure_role_arns
  # PR-FBX-59 (R1-D-331): QUARANTINE under the platform key unless a named tenant key is given.
  quarantine_kms_key_arn = var.quarantine_kms_key_arn
  # PR-UDF-169 (R1-D-717): files that live for days; none without the owner's decision.
  transient_decision = var.transient_decision
}

module "dns_cdn_edge" {
  source = "../dns_cdn_edge"
  name   = local.name
  domain = var.domain
  tags   = local.tags
}

module "observability_backend" {
  source      = "../observability_backend"
  name        = local.name
  kms_key_arn = module.kms.platform_key_arn
  tags        = local.tags
}

module "registry" {
  source      = "../registry"
  name        = local.name
  kms_key_arn = module.kms.platform_key_arn
  tags        = local.tags
}

module "iam_workload_identity" {
  source            = "../iam_workload_identity"
  name              = local.name
  oidc_provider_arn = module.kubernetes.oidc_provider_arn
  oidc_issuer       = module.kubernetes.oidc_issuer
  workloads         = { for sa, extra in var.workloads : sa => concat([module.secrets.read_policy_arn], extra) }
  tags              = local.tags
}

module "bastion_breakglass" {
  source = "../bastion_breakglass"
  name   = local.name
  tags   = local.tags
}
