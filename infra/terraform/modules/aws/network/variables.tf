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

variable "cidr" {
  description = "VPC CIDR block"
  type        = string
  default     = "10.0.0.0/16"
}

variable "azs" {
  description = "Availability zones (two at least; three recommended in prod)"
  type        = list(string)
}

variable "nat_gateways" {
  description = "NAT gateways, spread over the zones; null for one per zone. With fewer, the loss of one zone cuts the others' way out."
  type        = number
  default     = null
  validation {
    condition     = var.nat_gateways == null ? true : var.nat_gateways >= 1 && var.nat_gateways <= length(var.azs) && floor(var.nat_gateways) == var.nat_gateways
    error_message = "nat_gateways is a whole number from 1 to the number of zones."
  }
}

variable "flow_log_retention_days" {
  description = "CloudWatch retention of VPC flow logs"
  type        = number
  default     = 180
}

variable "kms_key_arn" {
  description = "KMS key for the flow-log group"
  type        = string
}
