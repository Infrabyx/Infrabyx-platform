locals {
  classes = ["AUDIT", "REGULATED", "CONFIDENTIAL", "GENERAL", "PUBLIC_ASSETS"]
  # AUDIT and REGULATED always run with a lock; the others run without one (IPB-01 §01.4.7, PR-085).
  # CONFIDENTIAL still has its copy in the DR region, and its versions have `versions_policy`.
  locked_classes     = { for c in ["AUDIT", "REGULATED"] : c => var.retention_years[c] }
  replicated_classes = ["AUDIT", "REGULATED", "CONFIDENTIAL"]
  class_names        = { for c in local.classes : c => "${var.name}-${replace(lower(c), "_", "-")}" }

  # PR-LDC-60 (R1-D-158): a compartment location "<CLASS>.<COMPARTMENT>" gets a bucket of its own
  # with every control of its class (a lock where the class has one, DR copy, private, versioned, TLS only)
  # under its own key in place of the platform key. Off by default.
  cmp_abbrev = { REGULATED = "reg", CONFIDENTIAL = "conf", BOARD_CONFIDENTIAL = "board", SEALED = "sealed" }
  cmp        = { for p in var.storage_compartments : "${p.class}.${p.compartment}" => p }
  cmp_names  = { for s, p in local.cmp : s => "${var.name}-${local.cmp_abbrev[p.class]}-${local.cmp_abbrev[p.compartment]}" }

  # PR-FBX-59 (R1-D-331): the QUARANTINE bucket of `contracts` BUCKET_CLASSES, where an upload
  # waits for its scan. Private, versioned and TLS only like every bucket, but never locked and
  # never copied to DR: its copies are deleted once promoted. Under the platform key, or a named
  # tenant key (`quarantine_kms_key_arn`).
  quarantine_key = var.quarantine_kms_key_arn != "" ? var.quarantine_kms_key_arn : var.kms_key_arn

  # PR-UDF-169 (R1-D-717; question #390, IPB-01 §01.4.7): the TRANSIENT bucket of `contracts`
  # BUCKET_CLASSES, for regulated files that live for 1 to 30 days. Only with the owner's decision for
  # the product. No lock and no copy; the STORAGE adapter writes each file under its tenant's own key.
  transient_names = var.transient_decision == "" ? {} : { TRANSIENT = "${var.name}-transient" }

  # Every bucket, keyed by its location: the five classes, QUARANTINE, then the compartments. The
  # class keys are unchanged, so adding QUARANTINE or compartments never moves an existing bucket.
  names      = merge(local.class_names, { QUARANTINE = "${var.name}-quarantine" }, local.transient_names, local.cmp_names)
  slot_tags  = { for s in keys(local.names) : s => merge({ bucket_class = split(".", s)[0] }, length(split(".", s)) > 1 ? { compartment = split(".", s)[1] } : {}) }
  locked     = merge(local.locked_classes, { for s, p in local.cmp : s => var.retention_years[p.class] if contains(keys(local.locked_classes), p.class) })
  replicated = toset(concat(local.replicated_classes, keys(local.cmp)))
  cmp_key_of = merge({ for c in local.classes : c => var.kms_key_arn }, { for s in keys(local.cmp) : s => lookup(var.compartment_kms_key_arns, s, "") })
  key_of     = merge(local.cmp_key_of, { QUARANTINE = local.quarantine_key }, { for s in keys(local.transient_names) : s => var.kms_key_arn })
  dr_key_of = merge(
    { for c in local.replicated_classes : c => var.dr_kms_key_arn },
    { for s in keys(local.cmp) : s => lookup(var.compartment_dr_kms_key_arns, s, "") },
  )
}

# A compartment's keys exist and are its own: never the platform key, never another
# compartment's (the STORAGE adapter refuses the same at start-up).
resource "terraform_data" "compartment_keys" {
  for_each = local.cmp
  input    = each.key
  lifecycle {
    precondition {
      condition = (
        length(distinct(values(local.cmp_key_of))) == length(local.cmp_key_of) - length(local.classes) + 1 &&
        length(distinct(values(local.dr_key_of))) == length(local.dr_key_of) - length(local.replicated_classes) + 1
      )
      error_message = "PR-LDC-60: every compartment location has its own primary and DR key, distinct from the platform key and from every other compartment's."
    }
  }
}

resource "aws_s3_bucket" "this" {
  for_each            = local.names
  bucket              = each.value
  object_lock_enabled = contains(keys(local.locked), each.key)
  tags                = merge(var.tags, local.slot_tags[each.key])
  # S3 cannot take Object Lock off a bucket. A CONFIDENTIAL bucket made before PR-085 keeps it, with
  # no default period; without this the plan would replace the bucket.
  lifecycle {
    ignore_changes = [object_lock_enabled]
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = local.names
  bucket                  = aws_s3_bucket.this[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = local.names
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = local.names
  bucket   = aws_s3_bucket.this[each.key].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = local.names
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = local.key_of[each.key]
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_object_lock_configuration" "this" {
  for_each = local.locked
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    default_retention {
      mode  = "COMPLIANCE"
      years = each.value
    }
  }
}

# CONFIDENTIAL has no lock, so removing a version is the right of the erasure role alone (IPB-01
# §01.4.7, PR-085): the bucket refuses it to everybody else, whatever their own policies allow. An
# administrator of the account can still change this policy; a lock is stronger. The same is true for
# TRANSIENT, and there for a soft delete too: the bucket's rule ends an older version a day later.
locals {
  unlocked_copies = { for s in local.replicated : s => split(".", s)[0] if !contains(keys(local.locked), s) }
  versions_policy = { for s, arn in merge(
    { for s in keys(local.unlocked_copies) : s => aws_s3_bucket.this[s].arn },
    { for s in keys(local.unlocked_copies) : "${s}-dr" => aws_s3_bucket.dr[s].arn },
    { for s in keys(local.transient_names) : s => aws_s3_bucket.this[s].arn },
    ) : s => [merge({
      Sid       = "OnlyErasureRemovesVersions"
      Effect    = "Deny"
      Principal = "*"
      Action    = concat(["s3:DeleteObjectVersion"], s == "TRANSIENT" ? ["s3:DeleteObject"] : [])
      Resource  = ["${arn}/*"]
    }, length(var.erasure_role_arns) == 0 ? {} : { Condition = { ArnNotEquals = { "aws:PrincipalArn" = var.erasure_role_arns } } })]
  }
}

# Without a role that may delete, no file of TRANSIENT could go before the bucket's rule on day 31.
resource "terraform_data" "transient_erasure" {
  for_each = local.transient_names
  input    = each.key
  lifecycle {
    precondition {
      condition     = length(var.erasure_role_arns) > 0
      error_message = "PR-UDF-169: transient_decision needs erasure_role_arns, the roles that end the life of a file."
    }
  }
}

# TLS only, on every bucket.
resource "aws_s3_bucket_policy" "tls" {
  for_each = local.names
  bucket   = aws_s3_bucket.this[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.this[each.key].arn, "${aws_s3_bucket.this[each.key].arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }], flatten([for s, p in local.versions_policy : p if s == each.key]))
  })
  depends_on = [aws_s3_bucket_public_access_block.this]
}

# DR copies of AUDIT, REGULATED, CONFIDENTIAL and the compartments, with the lock of their source, in the DR region (IPB-01 §01.4.7).
resource "aws_s3_bucket" "dr" {
  for_each            = local.replicated
  provider            = aws.dr
  bucket              = "${local.names[each.key]}-dr"
  object_lock_enabled = contains(keys(local.locked), each.key)
  tags                = merge(var.tags, local.slot_tags[each.key], { role = "dr" })
  lifecycle {
    ignore_changes = [object_lock_enabled]
  }
}

resource "aws_s3_bucket_policy" "dr_versions" {
  for_each = local.unlocked_copies
  provider = aws.dr
  bucket   = aws_s3_bucket.dr[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = local.versions_policy["${each.key}-dr"]
  })
  depends_on = [aws_s3_bucket_public_access_block.dr]
}

resource "aws_s3_bucket_public_access_block" "dr" {
  for_each                = local.replicated
  provider                = aws.dr
  bucket                  = aws_s3_bucket.dr[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "dr" {
  for_each = local.replicated
  provider = aws.dr
  bucket   = aws_s3_bucket.dr[each.key].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "dr" {
  for_each = local.replicated
  provider = aws.dr
  bucket   = aws_s3_bucket.dr[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = local.dr_key_of[each.key]
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_object_lock_configuration" "dr" {
  for_each = local.locked
  provider = aws.dr
  bucket   = aws_s3_bucket.dr[each.key].id
  rule {
    default_retention {
      mode  = "COMPLIANCE"
      years = each.value
    }
  }
}

resource "aws_iam_role" "replication" {
  name = "${var.name}-s3-replication"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "s3.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
  tags = var.tags
}

resource "aws_iam_role_policy" "replication" {
  name = "replicate-locked-classes"
  role = aws_iam_role.replication.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetReplicationConfiguration", "s3:ListBucket"]
        Resource = [for c in local.replicated : aws_s3_bucket.this[c].arn]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObjectVersionForReplication", "s3:GetObjectVersionAcl", "s3:GetObjectRetention", "s3:GetObjectLegalHold"]
        Resource = [for c in local.replicated : "${aws_s3_bucket.this[c].arn}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ReplicateObject", "s3:ReplicateDelete", "s3:ObjectOwnerOverrideToBucketOwner"]
        Resource = [for c in local.replicated : "${aws_s3_bucket.dr[c].arn}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = distinct([for s in local.replicated : local.key_of[s]])
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Encrypt", "kms:GenerateDataKey"]
        Resource = distinct(values(local.dr_key_of))
      }
    ]
  })
}

resource "aws_s3_bucket_replication_configuration" "this" {
  for_each = local.replicated
  bucket   = aws_s3_bucket.this[each.key].id
  role     = aws_iam_role.replication.arn
  rule {
    id     = "to-dr"
    status = "Enabled"
    filter {}
    delete_marker_replication {
      status = "Disabled"
    }
    source_selection_criteria {
      sse_kms_encrypted_objects {
        status = "Enabled"
      }
    }
    destination {
      bucket = aws_s3_bucket.dr[each.key].arn
      encryption_configuration {
        replica_kms_key_id = local.dr_key_of[each.key]
      }
    }
  }
  depends_on = [aws_s3_bucket_versioning.this, aws_s3_bucket_versioning.dr]
}

# PR-FBX-59 (R1-D-331): the policies a product attaches for QUARANTINE, so no role gets more than
# its step of the scan. The API's service account writes an upload and removes it once promoted
# or refused (the scanned-write removal); the STORAGE adapter heads an object before it deletes
# it, and S3 authorises HeadObject by s3:GetObject, so the API also holds s3:GetObject (owner
# question #229). The AV engine only reads. Neither may delete a version or change the bucket.
locals {
  quarantine_arn = aws_s3_bucket.this["QUARANTINE"].arn
  quarantine_api_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "QuarantineWriteAndRemove"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject", "s3:GetObject"]
        Resource = ["${local.quarantine_arn}/*"]
      },
      {
        Sid      = "QuarantineKeyForWrites"
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey"]
        Resource = [local.quarantine_key]
      },
    ]
  })
  quarantine_av_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "QuarantineRead"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${local.quarantine_arn}/*"]
      },
      {
        Sid      = "QuarantineKeyForReads"
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = [local.quarantine_key]
      },
    ]
  })
}

resource "aws_iam_policy" "quarantine_api" {
  name        = "${var.name}-quarantine-api"
  description = "PR-FBX-59: the API writes uploads to QUARANTINE and removes them once promoted"
  policy      = local.quarantine_api_policy
  tags        = var.tags
}

resource "aws_iam_policy" "quarantine_av" {
  name        = "${var.name}-quarantine-av"
  description = "PR-FBX-59: the AV engine reads uploads in QUARANTINE"
  policy      = local.quarantine_av_policy
  tags        = var.tags
}

# Owner answer #229 (2) and (3) (R1-D-338; the owner's approval of this deletion policy under #216,
# DPDP Act s. 8(5) and 8(7)): on QUARANTINE only, a version that has become noncurrent (the
# leftover of a copy already removed after a CLEAN promotion, or an overwritten one) and a
# noncurrent delete marker expire 30 days after they became noncurrent; a delete marker left with
# no version behind it is then removed. No rule expires a current object: INFECTED and ERROR
# copies stay for the AV owner to review. Only TRANSIENT has a rule besides it. The 30 days are
# the owner's and fixed here, not a variable: a product changes them only with the owner's word.
locals {
  quarantine_noncurrent_days = 30
}

resource "aws_s3_bucket_lifecycle_configuration" "quarantine" {
  bucket = aws_s3_bucket.this["QUARANTINE"].id
  rule {
    id     = "expire-noncurrent-30d"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = local.quarantine_noncurrent_days
    }
    expiration {
      expired_object_delete_marker = true
    }
  }
  depends_on = [aws_s3_bucket_versioning.this]
}

# Question #390 (R1-D-714, R1-D-717; the owner's approval of this deletion policy): the last resort when
# the job that ends a file's life stands still. S3 deletes a file 31 days after it was written, a day
# after the longest life, its older versions and the unfinished uploads a day later. The rule cannot ask
# for a legal hold: the job copies a held file to REGULATED long before. Fixed here, not a variable.
resource "aws_s3_bucket_lifecycle_configuration" "transient" {
  for_each = local.transient_names
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    id     = "expire-31d"
    status = "Enabled"
    filter {}
    expiration {
      days = 31
    }
    noncurrent_version_expiration {
      noncurrent_days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
  rule {
    id     = "expire-delete-markers"
    status = "Enabled"
    filter {}
    expiration {
      expired_object_delete_marker = true
    }
  }
  depends_on = [aws_s3_bucket_versioning.this]
}
