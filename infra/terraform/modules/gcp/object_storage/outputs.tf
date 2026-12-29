output "buckets" {
  value = { for c in local.classes : c => google_storage_bucket.this[c].name }
}

output "lock_mode" {
  value = "compliance"
}

# PR-LDC-60: "<CLASS>.<COMPARTMENT>" => its bucket and key, for the settings
# int.storage.bucket.<class>.<compartment> and the adapter's compartment keys. Empty when off.
output "compartments" {
  value = { for s in keys(local.cmp) : s => { bucket = google_storage_bucket.this[s].name, key_id = local.key_of[s] } }
}

# PR-FBX-59: the QUARANTINE bucket, its key, and the roles a product binds on it: `api` to the
# API's service account (create, delete, and the get its delete reads metadata with),
# `av_engine` to the AV engine's (get). Each is a custom role id and its permissions.
output "quarantine" {
  value = {
    bucket = google_storage_bucket.this["QUARANTINE"].name
    key_id = local.quarantine_key
    policies = {
      api       = { role = google_project_iam_custom_role.quarantine_api.name, permissions = google_project_iam_custom_role.quarantine_api.permissions }
      av_engine = { role = google_project_iam_custom_role.quarantine_av.name, permissions = google_project_iam_custom_role.quarantine_av.permissions }
    }
  }
}

# PR-UDF-169: the TRANSIENT bucket, or null when it is off.
output "transient" {
  value = var.transient_decision == "" ? null : { bucket = google_storage_bucket.this["TRANSIENT"].name, key_id = var.key_id }
}
