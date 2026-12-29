output "buckets" {
  value = { for c in local.classes : c => aws_s3_bucket.this[c].bucket }
}

output "lock_mode" {
  value = "compliance"
}

# PR-LDC-60: "<CLASS>.<COMPARTMENT>" => its bucket and key, for the settings
# int.storage.bucket.<class>.<compartment> and the adapter's compartmentKmsKeyIds. Empty when off.
output "compartments" {
  value = { for s in keys(local.cmp) : s => { bucket = aws_s3_bucket.this[s].bucket, key_id = local.key_of[s] } }
}

# PR-FBX-59: the QUARANTINE bucket, its key, and the policies a product attaches: `api` to the
# API's service account (put, delete, and the get its delete heads with), `av_engine` to the AV
# engine's (read). Each is a managed policy ARN and its JSON.
output "quarantine" {
  value = {
    bucket = aws_s3_bucket.this["QUARANTINE"].bucket
    key_id = local.quarantine_key
    policies = {
      api       = { arn = aws_iam_policy.quarantine_api.arn, json = local.quarantine_api_policy }
      av_engine = { arn = aws_iam_policy.quarantine_av.arn, json = local.quarantine_av_policy }
    }
  }
}

# PR-UDF-169: the TRANSIENT bucket, or null when it is off.
output "transient" {
  value = var.transient_decision == "" ? null : { bucket = aws_s3_bucket.this["TRANSIENT"].bucket, key_id = var.kms_key_arn }
}
