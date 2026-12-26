output "host" {
  value = aws_db_instance.this.address
}

output "port" {
  value = tostring(aws_db_instance.this.port)
}

output "db" {
  value = var.db_name
}

output "credentials_secret_path" {
  value = aws_secretsmanager_secret.app_rw.name
}

output "instance_arn" {
  value = aws_db_instance.this.arn
}

output "backup_retention_days" {
  value = aws_db_instance.this.backup_retention_period
}

output "size" {
  value = {
    instance_class = aws_db_instance.this.instance_class
    storage_gb     = aws_db_instance.this.allocated_storage
    multi_az       = aws_db_instance.this.multi_az
  }
}
