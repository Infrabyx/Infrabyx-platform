# The platform CMK: multi-region, rotated yearly, replicated to the DR region (IPB-01 §01.4.12).
resource "aws_kms_key" "platform" {
  description             = "${var.name} platform key"
  multi_region            = true
  enable_key_rotation     = true
  deletion_window_in_days = var.deletion_window_days
  tags                    = var.tags
}

resource "aws_kms_alias" "platform" {
  name          = "alias/${var.name}-platform"
  target_key_id = aws_kms_key.platform.key_id
}

resource "aws_kms_replica_key" "dr" {
  provider                = aws.dr
  description             = "${var.name} platform key (DR replica)"
  primary_key_arn         = aws_kms_key.platform.arn
  deletion_window_in_days = var.deletion_window_days
  tags                    = var.tags
}

# PR-LDC-60 (R1-D-158): one key per storage compartment location, the same kind as the platform
# key (multi-region, rotated yearly, replicated to the DR region) and never shared with it or
# with another compartment. Off by default (no compartments, no keys).
locals {
  cmp_abbrev = { REGULATED = "reg", CONFIDENTIAL = "conf", BOARD_CONFIDENTIAL = "board", SEALED = "sealed" }
  cmp_slots  = { for s in var.compartments : s => join("-", [for p in split(".", s) : local.cmp_abbrev[p]]) }
}

resource "aws_kms_key" "compartment" {
  for_each                = local.cmp_slots
  description             = "${var.name} ${each.key} compartment key"
  multi_region            = true
  enable_key_rotation     = true
  deletion_window_in_days = var.deletion_window_days
  tags                    = merge(var.tags, { compartment = each.key })
}

resource "aws_kms_alias" "compartment" {
  for_each      = local.cmp_slots
  name          = "alias/${var.name}-${each.value}"
  target_key_id = aws_kms_key.compartment[each.key].key_id
}

resource "aws_kms_replica_key" "compartment_dr" {
  for_each                = local.cmp_slots
  provider                = aws.dr
  description             = "${var.name} ${each.key} compartment key (DR replica)"
  primary_key_arn         = aws_kms_key.compartment[each.key].arn
  deletion_window_in_days = var.deletion_window_days
  tags                    = merge(var.tags, { compartment = each.key })
}

# OWNER-KMS-SIGN-01 (R1-D-426 (e)): ECDSA P-256 signing keys for the regulated-message JWS (C-22)
# and approval records, multi-region with a DR replica. AWS does not rotate asymmetric keys: a
# rotation is a new name and a new kid, with the old key kept for verification. The key policy
# stays with the deployer, as for the other keys. Off by default (no names, no keys).
resource "aws_kms_key" "signing" {
  for_each                 = var.signing_keys
  description              = "${var.name} ${each.key} signing key (ES256, C-22)"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = "ECC_NIST_P256"
  multi_region             = true
  # AWS does not rotate an asymmetric key in place: a rotation is a new key and a new kid (R1-D-427).
  enable_key_rotation     = false
  deletion_window_in_days = var.deletion_window_days
  tags                    = merge(var.tags, { purpose = "signing" })
}

resource "aws_kms_alias" "signing" {
  for_each      = var.signing_keys
  name          = "alias/${var.name}-sign-${each.key}"
  target_key_id = aws_kms_key.signing[each.key].key_id
}

resource "aws_kms_replica_key" "signing_dr" {
  for_each                = var.signing_keys
  provider                = aws.dr
  description             = "${var.name} ${each.key} signing key (DR replica)"
  primary_key_arn         = aws_kms_key.signing[each.key].arn
  deletion_window_in_days = var.deletion_window_days
  tags                    = merge(var.tags, { purpose = "signing" })
}
