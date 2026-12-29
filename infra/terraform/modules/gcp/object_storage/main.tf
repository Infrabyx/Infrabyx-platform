# One bucket per class (IPB-01 §01.4.7). AUDIT, REGULATED and CONFIDENTIAL are dual-region
# (primary and DR region). AUDIT and REGULATED (PR-085) have a locked retention policy, the equivalent of Object Lock in
# compliance mode; CONFIDENTIAL has none, and GENERAL and PUBLIC_ASSETS are regional without one. Every bucket has uniform
# access, public access prevention, versioning and the platform key, or a compartment's own key (PR-LDC-60); GCS serves TLS only.
locals {
  classes            = ["AUDIT", "REGULATED", "CONFIDENTIAL", "GENERAL", "PUBLIC_ASSETS"]
  locked_classes     = { for c in ["AUDIT", "REGULATED"] : c => var.retention_years[c] }
  replicated_classes = ["AUDIT", "REGULATED", "CONFIDENTIAL"]
  class_names        = { for c in local.classes : c => "${var.name}-${replace(lower(c), "_", "-")}" }

  # PR-LDC-60 (R1-D-158): a compartment location "<CLASS>.<COMPARTMENT>" gets a bucket of its own
  # with every control of its class (dual-region, locked retention where the class has it, uniform access, public access
  # prevention, versioning) under its own key in place of the platform key. Off by default.
  cmp_abbrev = { REGULATED = "reg", CONFIDENTIAL = "conf", BOARD_CONFIDENTIAL = "board", SEALED = "sealed" }
  cmp        = { for p in var.storage_compartments : "${p.class}.${p.compartment}" => p }
  cmp_names  = { for s, p in local.cmp : s => "${var.name}-${local.cmp_abbrev[p.class]}-${local.cmp_abbrev[p.compartment]}" }

  # PR-FBX-59 (R1-D-331): the QUARANTINE bucket of `contracts` BUCKET_CLASSES, where an upload
  # waits for its scan. Regional, private, versioned like every bucket, but with no retention
  # policy: its copies are deleted once promoted. Under the platform key, or a named tenant key.
  quarantine_key = var.quarantine_key_id != "" ? var.quarantine_key_id : var.key_id

  # PR-UDF-169 (R1-D-717; question #390, IPB-01 §01.4.7): the TRANSIENT bucket of `contracts`
  # BUCKET_CLASSES, for regulated files that live for 1 to 30 days. Only with the owner's decision for
  # the product. No lock and no copy; the STORAGE adapter writes each file under its tenant's own key.
  transient_names = var.transient_decision == "" ? {} : { TRANSIENT = "${var.name}-transient" }

  # Every bucket, keyed by its location: the five classes, QUARANTINE, then the compartments. The
  # class keys are unchanged, so adding QUARANTINE or compartments never moves an existing bucket.
  names      = merge(local.class_names, { QUARANTINE = "${var.name}-quarantine" }, local.transient_names, local.cmp_names)
  locked     = merge(local.locked_classes, { for s, p in local.cmp : s => var.retention_years[p.class] if contains(keys(local.locked_classes), p.class) })
  replicated = concat(local.replicated_classes, keys(local.cmp))
  cmp_key_of = merge(
    { for c in local.classes : c => contains(local.replicated_classes, c) ? var.multi_region_key_id : var.key_id },
    { for s in keys(local.cmp) : s => lookup(var.compartment_key_ids, s, "") },
  )
  key_of = merge(local.cmp_key_of, { QUARANTINE = local.quarantine_key }, { for s in keys(local.transient_names) : s => var.key_id })
  # Owner answer #229 (R1-D-338): the days after which a noncurrent QUARANTINE version is deleted.
  quarantine_noncurrent_days = 30
  slot_labels = { for s in keys(local.names) : s => merge(
    { bucket_class = lower(split(".", s)[0]) },
    length(split(".", s)) > 1 ? { compartment = lower(replace(split(".", s)[1], "_", "-")) } : {},
  ) }
}

# A compartment's key exists and is its own: never the platform key, never another compartment's
# (the STORAGE adapter refuses the same at start-up).
resource "terraform_data" "compartment_keys" {
  for_each = local.cmp
  input    = each.key
  lifecycle {
    precondition {
      condition     = length(distinct(values(local.cmp_key_of))) == length(local.cmp) + length(distinct([var.key_id, var.multi_region_key_id]))
      error_message = "PR-LDC-60: every compartment location has its own key, distinct from the platform keys and from every other compartment's."
    }
  }
}

resource "google_storage_bucket" "this" {
  for_each                    = local.names
  name                        = each.value
  location                    = upper(contains(local.replicated, each.key) ? var.multi_region : var.region)
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  versioning {
    enabled = true
  }
  encryption {
    default_kms_key_name = local.key_of[each.key]
  }
  dynamic "custom_placement_config" {
    for_each = contains(local.replicated, each.key) ? [1] : []
    content {
      data_locations = [upper(var.region), upper(var.region_dr)]
    }
  }
  # Owner answer #229 (2) and (3) (R1-D-338; the owner's approval of this deletion policy under
  # #216, DPDP Act s. 8(5) and 8(7)): on QUARANTINE only, a noncurrent version (the leftover of a
  # copy already removed after a CLEAN promotion, or an overwritten one; GCS has no delete
  # markers) is deleted 30 days after it became noncurrent. The condition matches noncurrent
  # versions only (`ARCHIVED`) and sends no age: no rule deletes a live object, so INFECTED and
  # ERROR copies stay for the AV owner to review. The 30 days are fixed here, not a variable.
  dynamic "lifecycle_rule" {
    for_each = each.key == "QUARANTINE" ? [local.quarantine_noncurrent_days] : []
    content {
      action {
        type = "Delete"
      }
      condition {
        with_state                 = "ARCHIVED"
        days_since_noncurrent_time = lifecycle_rule.value
        send_age_if_zero           = false
      }
    }
  }
  # Question #390 (R1-D-714, R1-D-717; the owner's approval of this deletion policy): the last resort
  # when the job that ends a file's life stands still. A file goes 31 times 24 hours after it was
  # written: after the longest life, but perhaps only minutes after it. An older version and an
  # unfinished upload go after a day. The rule cannot ask for a legal hold: the job copies a held file to REGULATED long before. Google's own
  # soft delete, seven days by default, is off here: an erased file is gone.
  dynamic "lifecycle_rule" {
    for_each = each.key == "TRANSIENT" ? [31] : []
    content {
      action {
        type = "Delete"
      }
      condition {
        age        = lifecycle_rule.value
        with_state = "LIVE"
      }
    }
  }
  dynamic "lifecycle_rule" {
    for_each = each.key == "TRANSIENT" ? [1] : []
    content {
      action {
        type = "Delete"
      }
      condition {
        with_state                 = "ARCHIVED"
        days_since_noncurrent_time = lifecycle_rule.value
        send_age_if_zero           = false
      }
    }
  }
  dynamic "lifecycle_rule" {
    for_each = each.key == "TRANSIENT" ? [1] : []
    content {
      action {
        type = "AbortIncompleteMultipartUpload"
      }
      condition {
        age = lifecycle_rule.value
      }
    }
  }
  dynamic "soft_delete_policy" {
    for_each = each.key == "TRANSIENT" ? [0] : []
    content {
      retention_duration_seconds = soft_delete_policy.value
    }
  }
  dynamic "retention_policy" {
    for_each = contains(keys(local.locked), each.key) ? [local.locked[each.key]] : []
    content {
      is_locked        = true
      retention_period = retention_policy.value * 31536000
    }
  }
  labels = merge(var.tags, local.slot_labels[each.key])
}

# PR-FBX-59 (R1-D-331): the roles a product binds on the QUARANTINE bucket
# (`google_storage_bucket_iam_member`), so no service account gets more than its step of the
# scan. The API's writes an upload and removes it once promoted or refused (the scanned-write
# removal); the STORAGE adapter reads an object's metadata before it deletes it, which needs
# storage.objects.get (owner question #229). The AV engine only reads. GCS encrypts with the
# bucket's key through its own service agent, so neither needs a KMS grant.
resource "google_project_iam_custom_role" "quarantine_api" {
  role_id     = "${replace(var.name, "-", "_")}_quarantine_api"
  title       = "${var.name} QUARANTINE API"
  description = "PR-FBX-59: the API writes uploads to QUARANTINE and removes them once promoted"
  permissions = ["storage.objects.create", "storage.objects.delete", "storage.objects.get"]
}

resource "google_project_iam_custom_role" "quarantine_av" {
  role_id     = "${replace(var.name, "-", "_")}_quarantine_av"
  title       = "${var.name} QUARANTINE AV engine"
  description = "PR-FBX-59: the AV engine reads uploads in QUARANTINE"
  permissions = ["storage.objects.get"]
}

