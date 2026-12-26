# A pilot's size: the fewest servers, zones and Redis nodes that prod accepts, on burstable types.
# t4g servers and databases run at a base speed and pay extra for longer peaks, so watch their CPU
# credits; how many users the size carries is for the product to measure.
size = {
  azs                = ["ap-south-1a", "ap-south-1b"] # one NAT gateway in each; fixed once applied
  kubernetes_version = "1.36"                         # in standard support until 2 August 2027

  node_instance_types = ["t4g.large"] # 2 vCPU, 8 GB each
  node_count          = { min = 2, desired = 2, max = 4 }

  postgres_instance_class = "db.t4g.medium" # 2 vCPU, 4 GB, and a standby in the other zone
  postgres_storage_gb     = 50              # it can grow, never shrink

  redis_node_type = "cache.t4g.small" # 1.37 GB
  redis_nodes     = 2                 # a primary and a replica with failover
}
