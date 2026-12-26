output "primary_endpoint" {
  value = aws_elasticache_replication_group.this.primary_endpoint_address
}

output "url_secret_path" {
  value = aws_secretsmanager_secret.url.name
}

output "size" {
  value = {
    node_type = aws_elasticache_replication_group.this.node_type
    nodes     = aws_elasticache_replication_group.this.num_cache_clusters
    failover  = aws_elasticache_replication_group.this.automatic_failover_enabled && aws_elasticache_replication_group.this.multi_az_enabled
  }
}
