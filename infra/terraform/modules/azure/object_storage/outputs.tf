# Class => storage account; each holds the container `objects`.
output "buckets" {
  value = { for c in local.classes : c => azurerm_storage_account.this[c].name }
}

# compliance once the policies are locked; until then the STORAGE adapter treats the locked
# classes as not yet writable.
output "lock_mode" {
  value = var.immutability_locked ? "compliance" : "unlocked"
}

# PR-LDC-60: "<CLASS>.<COMPARTMENT>" => its account (container `objects`) and key, for the
# settings int.storage.bucket.<class>.<compartment> and the adapter's compartment keys. Empty when off.
output "compartments" {
  value = { for s in keys(local.cmp) : s => { bucket = azurerm_storage_account.this[s].name, key_id = local.key_of[s] } }
}

# PR-FBX-59: the QUARANTINE account (container `objects`), its key, and the roles a product
# assigns on it: `api` to the API's identity (write, delete, and the read its delete takes
# properties with), `av_engine` to the AV engine's (read). Each is a role definition id, its
# scope and its data actions.
output "quarantine" {
  value = {
    bucket = azurerm_storage_account.this["QUARANTINE"].name
    key_id = local.quarantine_key
    policies = {
      api       = { role_definition_id = azurerm_role_definition.quarantine_api.role_definition_resource_id, scope = azurerm_storage_account.this["QUARANTINE"].id, data_actions = azurerm_role_definition.quarantine_api.permissions[0].data_actions }
      av_engine = { role_definition_id = azurerm_role_definition.quarantine_av.role_definition_resource_id, scope = azurerm_storage_account.this["QUARANTINE"].id, data_actions = azurerm_role_definition.quarantine_av.permissions[0].data_actions }
    }
  }
}

# PR-UDF-169: the TRANSIENT account, or null when it is off.
output "transient" {
  value = var.transient_decision == "" ? null : { bucket = azurerm_storage_account.this["TRANSIENT"].name, key_id = var.key_id }
}
