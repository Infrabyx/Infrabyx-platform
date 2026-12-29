# Inputs of the Azure platform composition: the names of the AWS and GCP platform modules, so a
# product's environment stack swaps clouds by swapping the module source (IPB-01 §01.4.9).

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
  description = "Primary region; centralindia unless region_adr names an ADR (IPB-01-36)"
  type        = string
  default     = "centralindia"
}

variable "region_dr" {
  description = "DR region; southindia (the paired region) unless region_adr names an ADR (IPB-01-36)"
  type        = string
  default     = "southindia"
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
  description = "Availability zones in the primary region (Azure numbers them)"
  type        = list(string)
  default     = ["1", "2", "3"]
}

variable "domain" {
  description = "The product's DNS zone"
  type        = string
}

variable "regulated_retention_years" {
  description = "Immutability retention of the REGULATED class: the product's statutory period (IPB-01 §01.4.7 [VERIFY])"
  type        = number
}

variable "workloads" {
  description = "Service account => extra Azure role names at the resource group (Key Vault Secrets User on the secrets vault is always assigned)"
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
  description = "Networks allowed to the Kubernetes API server and to the vault and account firewalls (the deployment runner); empty keeps them private"
  type        = list(string)
  default     = []
}

variable "immutability_locked" {
  description = "Lock the immutability policies (irreversible). Azure creates them unlocked, so this is set in the apply after the accounts exist (PL6-D-06)"
  type        = bool
  default     = false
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

variable "quarantine_key_id" {
  description = "PR-FBX-59 (R1-D-331): a named tenant key for the QUARANTINE account; empty for the platform key"
  type        = string
  default     = ""
}


variable "transient_decision" {
  description = "PR-UDF-169 (R1-D-717): the owner's decision for this product, such as R1-D-900, that turns the TRANSIENT account on. Empty, the default, makes none. Take it away only when the account is empty: the files go with it, or stay without their rule."
  type        = string
  default     = ""
  validation {
    condition     = var.transient_decision == "" || can(regex("^R[0-9]+-D-[0-9]+$", var.transient_decision))
    error_message = "transient_decision is empty or names one decision of the owner."
  }
}
