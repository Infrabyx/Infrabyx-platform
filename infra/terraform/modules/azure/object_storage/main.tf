# One storage account per bucket class (IPB-01 §01.4.7), each with one private container,
# `objects`. AUDIT, REGULATED and CONFIDENTIAL are geo-zone-redundant (their copies sit in the
# paired DR region). AUDIT and REGULATED (PR-085) have an account-level immutability policy, which once locked is the
# equivalent of Object Lock in compliance mode (Azure creates it unlocked; immutability_locked
# locks it in the next apply); CONFIDENTIAL has none, and GENERAL and PUBLIC_ASSETS are zone-redundant without one. Every account
# is private, versioned, HTTPS and TLS 1.2 only, Entra ID only (no shared keys), and encrypted
# with the platform key, or a compartment's own key (PR-LDC-60).
locals {
  classes        = ["AUDIT", "REGULATED", "CONFIDENTIAL", "GENERAL", "PUBLIC_ASSETS"]
  abbrev         = { AUDIT = "audit", REGULATED = "reg", CONFIDENTIAL = "conf", GENERAL = "gen", PUBLIC_ASSETS = "pub" }
  locked_classes = { for c in ["AUDIT", "REGULATED"] : c => var.retention_years[c] }
  # Account names are 3 to 24 lower-case letters and digits.
  compact     = replace(replace(var.name, "infrabyx-", "ibx"), "-", "")
  class_names = { for c in local.classes : c => "${local.compact}${local.abbrev[c]}" }

  # PR-LDC-60 (R1-D-158): a compartment location "<CLASS>.<COMPARTMENT>" gets an account of its
  # own with every control of its class (GZRS, the immutability policy where the class has one,
  # private, versioned, Entra ID only) under its own key in place of the platform key. The name
  # ends in b (BOARD_CONFIDENTIAL) or s (SEALED), for example ibxudfprodconfb. Off by default.
  cmp       = { for p in var.storage_compartments : "${p.class}.${p.compartment}" => p }
  cmp_names = { for s, p in local.cmp : s => "${local.compact}${local.abbrev[p.class]}${p.compartment == "SEALED" ? "s" : "b"}" }

  # PR-FBX-59 (R1-D-331): the QUARANTINE account of `contracts` BUCKET_CLASSES, where an upload
  # waits for its scan. Private, versioned, HTTPS and TLS 1.2 only like every account, ZRS with no
  # immutability policy: its copies are deleted once promoted. Under the platform key, or a named
  # tenant key (`quarantine_key_id`). The name ends in quar, for example ibxfbxprodquar.
  quarantine_key = var.quarantine_key_id != "" ? var.quarantine_key_id : var.key_id

  # PR-UDF-169 (R1-D-717; question #390, IPB-01 §01.4.7): the TRANSIENT account of `contracts`
  # BUCKET_CLASSES, for regulated files that live for 1 to 30 days. Only with the owner's decision for
  # the product. No lock and no copy; the STORAGE adapter writes each file under its tenant's own key.
  transient_names = var.transient_decision == "" ? {} : { TRANSIENT = "${local.compact}tran" }

  # Every account, keyed by its location: the five classes, QUARANTINE, then the compartments. The
  # class keys are unchanged, so adding QUARANTINE or compartments never moves an existing account.
  names      = merge(local.class_names, { QUARANTINE = "${local.compact}quar" }, local.transient_names, local.cmp_names)
  slot_tags  = { for s in keys(local.names) : s => merge({ bucket_class = split(".", s)[0] }, length(split(".", s)) > 1 ? { compartment = split(".", s)[1] } : {}) }
  locked     = merge(local.locked_classes, { for s, p in local.cmp : s => var.retention_years[p.class] if contains(keys(local.locked_classes), p.class) })
  replicated = concat(["AUDIT", "REGULATED", "CONFIDENTIAL"], keys(local.cmp))
  cmp_key_of = merge({ for c in local.classes : c => var.key_id }, { for s in keys(local.cmp) : s => lookup(var.compartment_key_ids, s, "") })
  key_of     = merge(local.cmp_key_of, { QUARANTINE = local.quarantine_key }, { for s in keys(local.transient_names) : s => var.key_id })
}

# A compartment's key is its own: never the platform key, never another compartment's (the
# STORAGE adapter refuses the same at start-up). An account name over Azure's 24 characters is
# refused by the provider when the configuration is validated, before anything is created.
resource "terraform_data" "compartment_keys" {
  for_each = local.cmp
  input    = each.key
  lifecycle {
    precondition {
      condition     = length(distinct(values(local.cmp_key_of))) == length(local.cmp_key_of) - length(local.classes) + 1
      error_message = "PR-LDC-60: every compartment location has its own key, distinct from the platform key and from every other compartment's."
    }
  }
}

resource "azurerm_storage_account" "this" {
  for_each                          = local.names
  name                              = each.value
  resource_group_name               = var.resource_group_name
  location                          = var.location
  account_kind                      = "StorageV2"
  account_tier                      = "Standard"
  account_replication_type          = contains(local.replicated, each.key) ? "GZRS" : "ZRS"
  min_tls_version                   = "TLS1_2"
  https_traffic_only_enabled        = true
  allow_nested_items_to_be_public   = false
  shared_access_key_enabled         = false
  default_to_oauth_authentication   = true
  cross_tenant_replication_enabled  = false
  infrastructure_encryption_enabled = true
  public_network_access             = "Enabled"
  identity {
    type         = "UserAssigned"
    identity_ids = [var.cmk_identity_id]
  }
  customer_managed_key {
    key_vault_key_id          = local.key_of[each.key]
    user_assigned_identity_id = var.cmk_identity_id
  }
  network_rules {
    default_action             = "Deny"
    bypass                     = ["AzureServices"]
    virtual_network_subnet_ids = var.allowed_subnet_ids
    ip_rules                   = var.admin_cidrs
  }
  blob_properties {
    versioning_enabled = true
    # Not for TRANSIENT: a file that was erased there is gone, and cannot be brought back.
    dynamic "delete_retention_policy" {
      for_each = each.key == "TRANSIENT" ? [] : [30]
      content {
        days = delete_retention_policy.value
      }
    }
    container_delete_retention_policy {
      days = 30
    }
  }
  dynamic "immutability_policy" {
    for_each = contains(keys(local.locked), each.key) ? [local.locked[each.key]] : []
    content {
      state                         = var.immutability_locked ? "Locked" : "Unlocked"
      period_since_creation_in_days = immutability_policy.value * 365
      allow_protected_append_writes = false
    }
  }
  tags = merge(var.tags, local.slot_tags[each.key])
}

resource "azurerm_storage_container" "objects" {
  for_each              = local.names
  name                  = "objects"
  storage_account_id    = azurerm_storage_account.this[each.key].id
  container_access_type = "private"
}

resource "azurerm_management_lock" "this" {
  for_each   = local.names
  name       = "${each.value}-lock"
  scope      = azurerm_storage_account.this[each.key].id
  lock_level = "CanNotDelete"
  notes      = "Deletion protection (IPB-01 §01.4.9.1); covers the containers"
}

# Owner answer #229 (2) and (3) (R1-D-338; the owner's approval of this deletion policy under #216,
# DPDP Act s. 8(5) and 8(7); the Azure form chosen by the owner on 29 Nov): on QUARANTINE only, a
# previous version (the leftover of a copy already removed after a CLEAN promotion, or an
# overwritten one) is deleted 30 days after its data was written. Azure counts a version's age
# from that write, not from when it became previous (Microsoft Learn, lifecycle policy
# structure), so the account's 30-day blob soft delete keeps every deleted version recoverable
# for 30 more days: nothing is erased before 30 days after it became previous. A promoted copy's
# leftover goes after about 60 days. No `base_blob` action, so no rule deletes a current blob:
# INFECTED and ERROR copies stay for the AV owner to review. The 30 days are fixed, not a variable.
locals {
  quarantine_version_days = 30
}

resource "azurerm_storage_management_policy" "quarantine" {
  storage_account_id = azurerm_storage_account.this["QUARANTINE"].id
  rule {
    name    = "delete-previous-versions-30d"
    enabled = true
    filters {
      blob_types = ["blockBlob"]
    }
    actions {
      version {
        delete_after_days_since_creation = local.quarantine_version_days
      }
    }
  }
}

# Question #390 (R1-D-714, R1-D-717; the owner's approval of this deletion policy): the last resort when
# the job that ends a file's life stands still. Azure deletes a file, and any older version, when it is
# more than 31 days old: after the longest life, but perhaps only hours after it. The rule cannot ask for
# a legal hold: the job copies a held file to REGULATED long before.
resource "azurerm_storage_management_policy" "transient" {
  for_each           = local.transient_names
  storage_account_id = azurerm_storage_account.this[each.key].id
  rule {
    name    = "delete-31d"
    enabled = true
    filters {
      blob_types = ["blockBlob"]
    }
    actions {
      base_blob {
        delete_after_days_since_creation_greater_than = 31
      }
      version {
        delete_after_days_since_creation = 31
      }
    }
  }
}

# PR-FBX-59 (R1-D-331): the roles a product assigns on the QUARANTINE account
# (`azurerm_role_assignment` with `role_definition_id`), so no identity gets more than its step of
# the scan. The API's writes an upload and removes it once promoted or refused (the scanned-write
# removal); the STORAGE adapter reads an object's properties before it deletes it, which needs
# blob read (owner question #229). The AV engine only reads. The account encrypts with its key
# through its own identity, so neither needs a Key Vault grant.
locals {
  blob_actions = "Microsoft.Storage/storageAccounts/blobServices/containers/blobs"
}

resource "azurerm_role_definition" "quarantine_api" {
  name        = "${var.name} quarantine api"
  scope       = azurerm_storage_account.this["QUARANTINE"].id
  description = "PR-FBX-59: the API writes uploads to QUARANTINE and removes them once promoted"
  permissions {
    actions = []
    data_actions = [
      "${local.blob_actions}/write",
      "${local.blob_actions}/add/action",
      "${local.blob_actions}/delete",
      "${local.blob_actions}/read",
    ]
  }
  assignable_scopes = [azurerm_storage_account.this["QUARANTINE"].id]
}

resource "azurerm_role_definition" "quarantine_av" {
  name        = "${var.name} quarantine av engine"
  scope       = azurerm_storage_account.this["QUARANTINE"].id
  description = "PR-FBX-59: the AV engine reads uploads in QUARANTINE"
  permissions {
    actions      = []
    data_actions = ["${local.blob_actions}/read"]
  }
  assignable_scopes = [azurerm_storage_account.this["QUARANTINE"].id]
}

