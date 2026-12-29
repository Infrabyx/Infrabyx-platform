variable "name" {
  description = "Resource name prefix: infrabyx-<product>-<env>"
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,40}$", var.name))
    error_message = "name is lower-case letters, digits and hyphens, 3 to 41 characters."
  }
}

variable "tags" {
  description = "Tags on every resource (product, env, data class)"
  type        = map(string)
  default     = {}
}

variable "resource_group_name" {
  type = string
}

variable "location" {
  description = "Primary region (centralindia unless an ADR says otherwise)"
  type        = string
}

variable "key_id" {
  description = "The platform key (versionless id)"
  type        = string
}

variable "cmk_identity_id" {
  type = string
}

variable "allowed_subnet_ids" {
  description = "Subnets admitted by the account firewalls (the node subnet)"
  type        = list(string)
}

variable "admin_cidrs" {
  description = "Networks of the deployment runner (plain addresses for /32)"
  type        = list(string)
  default     = []
}

variable "retention_years" {
  description = "Default immutability (locked) retention per locked class (IPB-01 §01.4.7). REGULATED has no default: the product's statutory rule decides it."
  type = object({
    AUDIT     = optional(number, 8)
    REGULATED = number
  })
  validation {
    condition     = var.retention_years.REGULATED >= 1
    error_message = "REGULATED retention is at least 1 year; set the product's statutory period."
  }
}

variable "immutability_locked" {
  description = "Lock the immutability policies (irreversible). Azure creates them unlocked, so this is set in the apply after the accounts exist (PL6-D-06)"
  type        = bool
  default     = false
}

variable "storage_compartments" {
  description = "PR-LDC-60 (R1-D-158): compartment locations to create, each with its own bucket and key. Off by default."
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

variable "compartment_key_ids" {
  description = "\"<CLASS>.<COMPARTMENT>\" => that location's own key, versionless (the kms module's compartment_key_ids)"
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for p in var.storage_compartments : contains(keys(var.compartment_key_ids), "${p.class}.${p.compartment}")])
    error_message = "PR-LDC-60: every compartment location in storage_compartments needs its own key here."
  }
}

variable "quarantine_key_id" {
  description = "PR-FBX-59: the key of the QUARANTINE account, a named tenant key (versionless id); empty for the platform key"
  type        = string
  default     = ""
  validation {
    condition     = var.quarantine_key_id == "" || can(regex("^https://[a-z0-9-]+\\.vault\\.azure\\.net/keys/[A-Za-z0-9-]+$", var.quarantine_key_id))
    error_message = "quarantine_key_id is empty (the platform key) or a versionless Key Vault key id."
  }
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
