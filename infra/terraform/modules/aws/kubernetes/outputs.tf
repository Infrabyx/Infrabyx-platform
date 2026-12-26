output "cluster_name" {
  value = aws_eks_cluster.this.name
}

output "oidc_provider_arn" {
  value = aws_iam_openid_connect_provider.this.arn
}

output "oidc_issuer" {
  value = aws_eks_cluster.this.identity[0].oidc[0].issuer
}

output "kubeconfig_ref" {
  value = aws_secretsmanager_secret.kubeconfig.name
}

output "size" {
  value = {
    version        = aws_eks_cluster.this.version
    instance_types = aws_eks_node_group.default.instance_types
    min            = aws_eks_node_group.default.scaling_config[0].min_size
    desired        = aws_eks_node_group.default.scaling_config[0].desired_size
    max            = aws_eks_node_group.default.scaling_config[0].max_size
  }
}
