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
  description = "Primary region; ap-south-1 unless region_adr names an ADR (IPB-01-36)"
  type        = string
  default     = "ap-south-1"
}

variable "region_dr" {
  description = "DR region; ap-south-2 unless region_adr names an ADR (IPB-01-36)"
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
  description = "Availability zones in the primary region"
  type        = list(string)
  default     = ["ap-south-1a", "ap-south-1b", "ap-south-1c"]
}

variable "domain" {
  description = "The product's DNS zone"
  type        = string
}

variable "regulated_retention_years" {
  description = "Object Lock retention of the REGULATED class: the product's statutory period (IPB-01 §01.4.7 [VERIFY])"
  type        = number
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

variable "quarantine_kms_key_arn" {
  description = "PR-FBX-59 (R1-D-331): a named tenant key for the QUARANTINE bucket; empty for the platform key"
  type        = string
  default     = ""
}

