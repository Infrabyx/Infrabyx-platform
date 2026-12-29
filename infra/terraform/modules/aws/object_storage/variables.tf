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

variable "kms_key_arn" {
  description = "Primary-region key"
  type        = string
}

variable "dr_kms_key_arn" {
  description = "DR-region replica key"
  type        = string
}

variable "retention_years" {
  description = "Default Object Lock (compliance) retention per locked class (IPB-01 §01.4.7). REGULATED has no default: the product's statutory rule decides it."
  type = object({
    AUDIT     = optional(number, 8)
    REGULATED = number
  })
  validation {
    condition     = var.retention_years.REGULATED >= 1
    error_message = "REGULATED retention is at least 1 year; set the product's statutory period."
  }
}

variable "erasure_role_arns" {
  description = "The roles that may remove a version from a CONFIDENTIAL bucket (PR-085). Empty, the default, refuses everybody. A name here is a decision of the owner for that product."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for a in var.erasure_role_arns : can(regex("^arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]+$", a))])
    error_message = "erasure_role_arns names single IAM roles, without a wildcard."
  }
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

variable "compartment_kms_key_arns" {
  description = "\"<CLASS>.<COMPARTMENT>\" => that location's own primary-region key (the kms module's compartment_key_arns)"
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for p in var.storage_compartments : contains(keys(var.compartment_kms_key_arns), "${p.class}.${p.compartment}")])
    error_message = "PR-LDC-60: every compartment location in storage_compartments needs its own key here."
  }
}

variable "compartment_dr_kms_key_arns" {
  description = "\"<CLASS>.<COMPARTMENT>\" => the DR replica of that location's key"
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for p in var.storage_compartments : contains(keys(var.compartment_dr_kms_key_arns), "${p.class}.${p.compartment}")])
    error_message = "PR-LDC-60: every compartment location in storage_compartments needs its own key here."
  }
}

variable "quarantine_kms_key_arn" {
  description = "PR-FBX-59: the key of the QUARANTINE bucket, a named tenant key; empty for the platform key"
  type        = string
  default     = ""
  validation {
    condition     = var.quarantine_kms_key_arn == "" || can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:(key|alias)/.+$", var.quarantine_kms_key_arn))
    error_message = "quarantine_kms_key_arn is empty (the platform key) or a KMS key or alias ARN."
  }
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
