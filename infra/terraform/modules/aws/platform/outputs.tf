# The output contract (IPB-01 §01.4.9.3; infra/terraform/contract/outputs.schema.json). A product's
# environment stack reads only these, never the provider resources (IPB-01-34).

output "kubeconfig_ref" {
  value = module.kubernetes.kubeconfig_ref
}

output "postgres" {
  value = {
    host                    = module.postgres.host
    port                    = module.postgres.port
    db                      = module.postgres.db
    ssl_mode                = "verify-full"
    credentials_secret_path = module.postgres.credentials_secret_path
  }
}

output "redis" {
  value = {
    url_secret_path = module.redis.url_secret_path
  }
}

output "storage" {
  value = {
    buckets      = module.object_storage.buckets
    lock_mode    = module.object_storage.lock_mode
    compartments = module.object_storage.compartments
    # PR-FBX-59: the QUARANTINE bucket, its key and the API and AV engine policies to attach.
    quarantine = module.object_storage.quarantine
    # PR-UDF-169: the bucket class TRANSIENT, null when it is off.
    transient = module.object_storage.transient
  }
}

output "kms" {
  value = {
    platform_key_id = module.kms.platform_key_arn
    # PR-FBX-110: signing key name => its ARN (the id the KMS adapter signs with), its replica's
    # ARN in the DR region and its alias; empty unless signing_keys names one.
    signing_keys = { for k, arn in module.kms.signing_key_arns : k => {
      arn    = arn
      dr_arn = module.kms.signing_dr_key_arns[k]
      alias  = module.kms.signing_aliases[k]
    } }
  }
}

output "secrets" {
  value = {
    provider    = module.secrets.provider
    path_prefix = module.secrets.path_prefix
  }
}

output "edge" {
  value = {
    zone_id         = module.dns_cdn_edge.zone_id
    origin_hostname = module.dns_cdn_edge.origin_hostname
  }
}

output "observability" {
  value = {
    otlp_endpoint = module.observability_backend.otlp_endpoint
  }
}

output "registry" {
  value = {
    url = module.registry.url
  }
}

output "region" {
  value = {
    primary = var.region_primary
    dr      = var.region_dr
  }
}
