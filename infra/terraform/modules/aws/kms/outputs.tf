output "platform_key_arn" {
  value = aws_kms_key.platform.arn
}

output "dr_key_arn" {
  value = aws_kms_replica_key.dr.arn
}

# "<CLASS>.<COMPARTMENT>" => key ARN (empty when no compartment is configured).
output "compartment_key_arns" {
  value = { for s, k in aws_kms_key.compartment : s => k.arn }
}

output "compartment_dr_key_arns" {
  value = { for s, k in aws_kms_replica_key.compartment_dr : s => k.arn }
}

output "compartment_aliases" {
  value = { for s, a in aws_kms_alias.compartment : s => a.name }
}

# Signing key name => key ARN, its DR replica's ARN and its alias (empty when none is configured).
# The ARN is the version-pinned key id the AwsKms adapter answers from pinSigningKey (R1-D-426 (b)).
output "signing_key_arns" {
  value = { for k, v in aws_kms_key.signing : k => v.arn }
}

output "signing_dr_key_arns" {
  value = { for k, v in aws_kms_replica_key.signing_dr : k => v.arn }
}

output "signing_aliases" {
  value = { for k, a in aws_kms_alias.signing : k => a.name }
}
