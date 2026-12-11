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

variable "deletion_window_days" {
  description = "Days before a scheduled key deletion takes effect"
  type        = number
  default     = 30
}

variable "compartments" {
  description = "PR-LDC-60 (R1-D-158): the storage compartment locations, as \"<CLASS>.<COMPARTMENT>\", each getting its own key. Off by default."
  type        = set(string)
  default     = []
  validation {
    condition     = alltrue([for s in var.compartments : can(regex("^(REGULATED|CONFIDENTIAL)\\.(BOARD_CONFIDENTIAL|SEALED)$", s))])
    error_message = "a compartment location is REGULATED or CONFIDENTIAL, then BOARD_CONFIDENTIAL or SEALED, such as CONFIDENTIAL.SEALED."
  }
}

variable "signing_keys" {
  description = "OWNER-KMS-SIGN-01 (R1-D-426 (e)): names of ECDSA P-256 signing keys for regulated events and approvals (C-22), each with a DR replica. AWS cannot rotate an asymmetric key: rotating means a new name (a new kid), keeping the old key for verification. Off by default."
  type        = set(string)
  default     = []
  validation {
    condition     = alltrue([for k in var.signing_keys : can(regex("^[a-z][a-z0-9-]{1,30}$", k))])
    error_message = "a signing key name is lower-case letters, digits and hyphens, 2 to 31 characters, starting with a letter."
  }
}
