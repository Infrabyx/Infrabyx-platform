# Inputs of the AWS platform composition (IPB-01 §01.4.9; PL6 plan §7). The same inputs exist on
# Azure and GCP, so a product's environment stack swaps clouds by swapping the module source.

variable "product" {
  description = "Product code, lower case (udf, fbx, ld, ldc, eq, oh)"
  type        = string
  validation {
    condition     = contains(["udf", "fbx", "ld", "ldc", "eq", "oh", "grp"], var.product)
    error_message = "product is one of udf, fbx, ld, ldc, eq, oh, grp."
  }
}

variable "env" {
  description = "Environment (IPB-09-15)"
  type        = string
  validation {
    condition     = contains(["dev", "test", "preview", "staging", "pre-prod", "demo", "prod", "dr"], var.env)
    error_message = "env is one of the IPB-09-15 environments that run in a cloud."
  }
}

variable "region_primary" {
  description = "The region this environment runs in; ap-south-1, or ap-south-2 for env dr, unless region_adr names an ADR (IPB-01-36). The aws provider must be set to it."
  type        = string
  default     = "ap-south-1"
}

variable "region_dr" {
  description = "The other region, for key replicas and copies; ap-south-2, or ap-south-1 for env dr in ap-south-2, unless region_adr names an ADR (IPB-01-36). The aws.dr provider must be set to it."
  type        = string
  default     = "ap-south-2"
}

variable "region_adr" {
  description = "The ADR approving other regions (with the IPB-02 residency review); empty for the reference regions"
  type        = string
  default     = ""
  validation {
    condition     = var.region_adr == "" || can(regex("^ADR-[0-9]{4}$", var.region_adr))
    error_message = "region_adr is empty or an ADR id such as ADR-0007."
  }
}

variable "azs" {
  description = "Availability zones in region_primary; null for all three of ap-south-1 or ap-south-2. Two is the least; three is recommended in prod. Fixed once applied: AWS keeps a cluster to the zones it was made with."
  type        = list(string)
  default     = null
  validation {
    condition     = var.azs == null ? contains(keys(local.reference_azs), var.region_primary) : length(var.azs) >= 2 && length(distinct(var.azs)) == length(var.azs)
    error_message = "azs names at least two different zones; a region other than ap-south-1 and ap-south-2 has no default."
  }
  validation {
    condition     = var.azs == null ? true : alltrue([for z in var.azs : can(regex("^${var.region_primary}[a-z]$", z))])
    error_message = "every entry of azs is an availability zone of region_primary, not a local zone."
  }
}

# Sizes (PR-FBX-113). The defaults are the standard size; envs/example/pilot is the small one. A
# size never takes a redundancy away from prod, dr, pre-prod and staging: PostgreSQL is Multi-AZ
# there whatever its class, and fewer than two servers, two Redis nodes or one NAT gateway per
# zone is refused. Capacity is the product's own choice: burstable (t4g) types are allowed anywhere.

variable "kubernetes_version" {
  description = "EKS minor version. 1.36 is in standard support until 2 August 2027; AWS bills a version past it at six times the price of the cluster. An upgrade in place goes one minor version at a time."
  type        = string
  default     = "1.36"
  validation {
    condition     = can(regex("^1\\.[0-9]{2}$", var.kubernetes_version))
    error_message = "kubernetes_version is a minor version such as 1.36."
  }
}

variable "node_instance_types" {
  description = "EC2 types of the cluster's servers. Graviton (arm64) only, as the node image is."
  type        = list(string)
  default     = ["m7g.large"]
  validation {
    condition     = length(var.node_instance_types) > 0 && alltrue([for t in var.node_instance_types : can(regex("^[a-z]+[0-9]+g[a-z]*\\.[a-z0-9-]+$", t))])
    error_message = "node_instance_types names at least one Graviton (arm64) type, such as m7g.large or t4g.large."
  }
}

variable "node_count" {
  description = "Servers in the cluster: the least, the number to start with and the most"
  type        = object({ min = number, desired = number, max = number })
  default = {
    min     = 2
    desired = 3
    max     = 6
  }
  validation {
    condition     = var.node_count.min >= 1 && var.node_count.min <= var.node_count.desired && var.node_count.desired <= var.node_count.max && alltrue([for n in values(var.node_count) : floor(n) == n])
    error_message = "node_count is whole numbers with 1 <= min <= desired <= max."
  }
  validation {
    condition     = !local.protected || var.node_count.min >= 2
    error_message = "prod, dr, pre-prod and staging keep at least two servers (node_count.min >= 2), so the loss of one zone does not stop the product."
  }
}

variable "nat_gateways" {
  description = "NAT gateways; null for one per zone. Fewer only outside prod, dr, pre-prod and staging."
  type        = number
  default     = null
  validation {
    condition     = var.nat_gateways == null ? true : var.nat_gateways >= 1 && var.nat_gateways <= length(local.azs) && floor(var.nat_gateways) == var.nat_gateways
    error_message = "nat_gateways is a whole number from 1 to the number of zones."
  }
  validation {
    condition     = !local.protected || (var.nat_gateways == null ? true : var.nat_gateways == length(local.azs))
    error_message = "prod, dr, pre-prod and staging keep one NAT gateway per zone; use fewer zones (at least two) to have fewer gateways."
  }
}

variable "postgres_instance_class" {
  description = "RDS class of PostgreSQL. Whatever the class, prod, dr, pre-prod and staging run Multi-AZ."
  type        = string
  default     = "db.r7g.large"
  validation {
    condition     = can(regex("^db\\.[a-z0-9]+\\.[a-z0-9]+$", var.postgres_instance_class))
    error_message = "postgres_instance_class is an RDS class, such as db.t4g.medium or db.r7g.large."
  }
}

variable "postgres_storage_gb" {
  description = "PostgreSQL storage in GB (gp3). It can grow later, never shrink."
  type        = number
  default     = 100
  validation {
    condition     = var.postgres_storage_gb >= 20 && var.postgres_storage_gb <= 65536 && floor(var.postgres_storage_gb) == var.postgres_storage_gb
    error_message = "postgres_storage_gb is a whole number from 20 to 65536."
  }
}

variable "postgres_backup_copy" {
  description = "Copy PostgreSQL's automated backups to region_dr, kept as long as the originals; null for yes in prod and dr, no elsewhere"
  type        = bool
  default     = null
  validation {
    condition     = var.postgres_backup_copy != false || var.env != "prod" || !local.reference_regions
    error_message = "prod keeps a copy of its database backups in the recovery region (IPB-01-36); only a region pair approved by region_adr may turn it off."
  }
}

variable "redis_node_type" {
  description = "ElastiCache node type"
  type        = string
  default     = "cache.r7g.large"
  validation {
    condition     = can(regex("^cache\\.[a-z0-9]+\\.[a-z0-9]+$", var.redis_node_type))
    error_message = "redis_node_type is an ElastiCache node type, such as cache.t4g.small or cache.r7g.large."
  }
}

variable "redis_nodes" {
  description = "Redis nodes: a primary and its replicas in other zones. One node, without failover, only outside prod, dr, pre-prod and staging."
  type        = number
  default     = 2
  validation {
    condition     = var.redis_nodes >= 1 && var.redis_nodes <= 6 && floor(var.redis_nodes) == var.redis_nodes
    error_message = "redis_nodes is a whole number from 1 to 6."
  }
  validation {
    condition     = !local.protected || var.redis_nodes >= 2
    error_message = "prod, dr, pre-prod and staging keep at least two Redis nodes with automatic failover."
  }
}

variable "domain" {
  description = "The product's DNS zone"
  type        = string
}

variable "regulated_retention_years" {
  description = "Object Lock retention of the REGULATED class: the product's statutory period (IPB-01 §01.4.7 [VERIFY])"
  type        = number
}

variable "erasure_role_arns" {
  description = "The roles that may remove a version from a CONFIDENTIAL bucket (PR-085); empty refuses everybody"
  type        = list(string)
  default     = []
}

variable "workloads" {
  description = "Service account => extra IAM policy ARNs (the secrets read policy is always attached)"
  type        = map(list(string))
  default = {
    api     = []
    worker  = []
    web     = []
    public  = []
    console = []
  }
}

variable "admin_cidrs" {
  description = "Networks allowed to the Kubernetes API endpoint; empty keeps it private"
  type        = list(string)
  default     = []
}

variable "storage_compartments" {
  description = "PR-LDC-60 (R1-D-158): compartment locations to create, each with its own bucket and key; storage.compartments returns them. Off by default."
  type = list(object({
    class       = string # REGULATED or CONFIDENTIAL
    compartment = string # BOARD_CONFIDENTIAL or SEALED
  }))
  default = []
  validation {
    condition     = alltrue([for p in var.storage_compartments : contains(["REGULATED", "CONFIDENTIAL"], p.class) && contains(["BOARD_CONFIDENTIAL", "SEALED"], p.compartment)])
    error_message = "a compartment is BOARD_CONFIDENTIAL or SEALED, in the class REGULATED or CONFIDENTIAL."
  }
  validation {
    condition     = length(distinct([for p in var.storage_compartments : "${p.class}.${p.compartment}"])) == length(var.storage_compartments)
    error_message = "each compartment location (class and compartment) is given once."
  }
}

variable "signing_keys" {
  description = "PR-FBX-110: names of ECDSA P-256 signing keys for regulated events and approvals (C-22), each with a replica in region_dr; kms.signing_keys returns them. A rotation is a new name, with the old one kept for verification. Off by default."
  type        = set(string)
  default     = []
  validation {
    condition     = alltrue([for k in var.signing_keys : can(regex("^[a-z][a-z0-9-]{1,30}$", k))])
    error_message = "a signing key name is lower-case letters, digits and hyphens, 2 to 31 characters, starting with a letter."
  }
}

variable "quarantine_kms_key_arn" {
  description = "PR-FBX-59 (R1-D-331): a named tenant key for the QUARANTINE bucket; empty for the platform key"
  type        = string
  default     = ""
}


variable "transient_decision" {
  description = "PR-UDF-169 (R1-D-717): the owner's decision for this product, such as R1-D-900, that turns the TRANSIENT bucket on. Empty, the default, makes none. Take it away only when the bucket is empty: the files go with it, or stay without their rule."
  type        = string
  default     = ""
  validation {
    condition     = var.transient_decision == "" || can(regex("^R[0-9]+-D-[0-9]+$", var.transient_decision))
    error_message = "transient_decision is empty or names one decision of the owner."
  }
}
