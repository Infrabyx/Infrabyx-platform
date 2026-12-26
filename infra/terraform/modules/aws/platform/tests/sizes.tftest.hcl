# Sizes, zones and the recovery region of the AWS platform (PR-FBX-113), on plans: the defaults are
# the sizes the platform always had, a smaller size never takes a redundancy from prod, dr, pre-prod
# or staging, and the recovery environment runs in ap-south-2 without an ADR.

# The mocks are those of contract.tftest.hcl, which says why each is there.
mock_provider "aws" {
  mock_resource "aws_eks_cluster" {
    defaults = {
      identity = [{ oidc = [{ issuer = "https://oidc.eks.ap-south-1.amazonaws.com/id/EXAMPLE" }] }]
    }
  }
  # The mock provider fills computed attributes with random strings; the provider still validates
  # the ARNs one resource passes to another, so those resources get well-formed ones.
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:ap-south-1:111122223333:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = { arn = "arn:aws:kms:ap-south-1:111122223333:key/mrk-00000000000000000000000000000000" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111122223333:role/mock" }
  }
  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::111122223333:policy/mock" }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::111122223333:oidc-provider/oidc.eks.ap-south-1.amazonaws.com/id/EXAMPLE" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-south-1:111122223333:log-group:mock" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock" }
  }
  mock_resource "aws_db_instance" {
    defaults = { arn = "arn:aws:rds:ap-south-1:111122223333:db:mock" }
  }
  # IDs the provider checks for their prefix.
  mock_resource "aws_vpc" {
    defaults = { id = "vpc-0123456789abcdef0" }
  }
  mock_resource "aws_subnet" {
    defaults = { id = "subnet-0123456789abcdef0" }
  }
  mock_resource "aws_security_group" {
    defaults = { id = "sg-0123456789abcdef0" }
  }
  mock_resource "aws_internet_gateway" {
    defaults = { id = "igw-0123456789abcdef0" }
  }
  mock_resource "aws_nat_gateway" {
    defaults = { id = "nat-0123456789abcdef0" }
  }
  mock_resource "aws_route_table" {
    defaults = { id = "rtb-0123456789abcdef0" }
  }
  mock_resource "aws_eip" {
    defaults = { id = "eipalloc-0123456789abcdef0" }
  }
  mock_resource "aws_launch_template" {
    defaults = { id = "lt-0123456789abcdef0" }
  }
}

mock_provider "aws" {
  alias = "dr"
  mock_resource "aws_db_instance_automated_backups_replication" {
    defaults = { id = "arn:aws:rds:ap-south-2:111122223333:auto-backup:mock" }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:ap-south-2:111122223333:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = { arn = "arn:aws:kms:ap-south-2:111122223333:key/mrk-00000000000000000000000000000000" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111122223333:role/mock" }
  }
  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::111122223333:policy/mock" }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::111122223333:oidc-provider/oidc.eks.ap-south-2.amazonaws.com/id/EXAMPLE" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-south-2:111122223333:log-group:mock" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock" }
  }
}

variables {
  product                   = "fbx"
  env                       = "prod"
  domain                    = "app.example.test"
  regulated_retention_years = 8
}

run "defaults_are_the_standard_size" {
  command = plan

  assert {
    condition     = module.kubernetes.size.instance_types == tolist(["m7g.large"]) && module.kubernetes.size.min == 2 && module.kubernetes.size.desired == 3 && module.kubernetes.size.max == 6 && module.kubernetes.size.version == "1.33"
    error_message = "servers stay m7g.large, 2 to 6 with 3 to start, on Kubernetes 1.33"
  }
  assert {
    condition     = module.postgres.size == { instance_class = "db.r7g.large", storage_gb = 100, multi_az = true } && module.postgres.backup_retention_days == 35
    error_message = "PostgreSQL stays db.r7g.large with 100 GB, Multi-AZ, 35 days of backups"
  }
  assert {
    condition     = module.redis.size == { node_type = "cache.r7g.large", nodes = 2, failover = true }
    error_message = "Redis stays two cache.r7g.large nodes with failover"
  }
  assert {
    condition     = join(" ", module.network.size.azs) == "ap-south-1a ap-south-1b ap-south-1c" && module.network.size.nat_gateways == 3
    error_message = "the network stays in the three zones of ap-south-1 with a NAT gateway in each"
  }
}

run "defaults_outside_production" {
  command = plan
  variables {
    env = "preview"
  }

  assert {
    condition     = module.postgres.size == { instance_class = "db.r7g.large", storage_gb = 100, multi_az = false } && module.redis.size.nodes == 2 && module.network.size.nat_gateways == 3 && module.kubernetes.size.desired == 3
    error_message = "outside production only Multi-AZ PostgreSQL is off, as before"
  }
  assert {
    condition     = length(aws_db_instance_automated_backups_replication.postgres) == 0
    error_message = "backups are not copied outside prod and dr unless postgres_backup_copy asks"
  }
}

run "pilot_size_in_prod_keeps_every_redundancy" {
  command = plan
  variables {
    azs                     = ["ap-south-1a", "ap-south-1b"]
    kubernetes_version      = "1.36"
    node_instance_types     = ["t4g.large"]
    node_count              = { min = 2, desired = 2, max = 4 }
    postgres_instance_class = "db.t4g.medium"
    postgres_storage_gb     = 50
    redis_node_type         = "cache.t4g.small"
  }

  assert {
    condition     = module.kubernetes.size.instance_types == tolist(["t4g.large"]) && module.kubernetes.size.min == 2 && module.kubernetes.size.desired == 2 && module.kubernetes.size.max == 4 && module.kubernetes.size.version == "1.36"
    error_message = "the servers and the Kubernetes version are the ones asked for"
  }
  assert {
    condition     = module.postgres.size == { instance_class = "db.t4g.medium", storage_gb = 50, multi_az = true } && module.postgres.backup_retention_days == 35 && length(aws_db_instance_automated_backups_replication.postgres) == 1
    error_message = "a small PostgreSQL in prod is still Multi-AZ, with 35 days of backups and their copy"
  }
  assert {
    condition     = module.redis.size == { node_type = "cache.t4g.small", nodes = 2, failover = true }
    error_message = "a small Redis in prod still has its replica and failover"
  }
  assert {
    condition     = length(module.network.size.azs) == 2 && module.network.size.nat_gateways == 2
    error_message = "two zones, each with its own NAT gateway"
  }
}

run "one_of_each_outside_production" {
  command = plan
  variables {
    env                  = "dev"
    azs                  = ["ap-south-1a", "ap-south-1b"]
    node_count           = { min = 1, desired = 1, max = 2 }
    nat_gateways         = 1
    redis_nodes          = 1
    postgres_backup_copy = true
  }

  assert {
    condition     = module.kubernetes.size.min == 1 && module.network.size.nat_gateways == 1 && length(module.network.size.azs) == 2
    error_message = "one server and one NAT gateway for two zones"
  }
  assert {
    condition     = module.redis.size == { node_type = "cache.r7g.large", nodes = 1, failover = false }
    error_message = "one Redis node has no failover to switch on"
  }
  assert {
    condition     = length(aws_db_instance_automated_backups_replication.postgres) == 1
    error_message = "postgres_backup_copy switches the copy on elsewhere"
  }
}

run "one_server_refused_in_prod" {
  command = plan
  variables {
    node_count = { min = 1, desired = 2, max = 4 }
  }
  expect_failures = [var.node_count]
}

run "one_redis_node_refused_in_staging" {
  command = plan
  variables {
    env         = "staging"
    redis_nodes = 1
  }
  expect_failures = [var.redis_nodes]
}

run "one_nat_gateway_refused_in_pre_prod" {
  command = plan
  variables {
    env          = "pre-prod"
    nat_gateways = 1
  }
  expect_failures = [var.nat_gateways]
}

run "one_nat_gateway_refused_in_dr" {
  command = plan
  variables {
    env            = "dr"
    region_primary = "ap-south-2"
    region_dr      = "ap-south-1"
    nat_gateways   = 2
  }
  expect_failures = [var.nat_gateways]
}

run "no_backup_copy_refused_in_prod" {
  command = plan
  variables {
    postgres_backup_copy = false
  }
  expect_failures = [var.postgres_backup_copy]
}

run "one_zone_refused" {
  command = plan
  variables {
    env = "dev"
    azs = ["ap-south-1a"]
  }
  expect_failures = [var.azs]
}

run "the_same_zone_twice_refused" {
  command = plan
  variables {
    azs = ["ap-south-1a", "ap-south-1a"]
  }
  expect_failures = [var.azs]
}

run "a_local_zone_refused" {
  command = plan
  variables {
    azs = ["ap-south-1a", "ap-south-1-del-1a"]
  }
  expect_failures = [var.azs]
}

run "intel_servers_refused" {
  command = plan
  variables {
    node_instance_types = ["m7g.large", "m7i.large"]
  }
  expect_failures = [var.node_instance_types]
}

run "node_count_out_of_order_refused" {
  command = plan
  variables {
    node_count = { min = 3, desired = 2, max = 4 }
  }
  expect_failures = [var.node_count]
}

run "too_little_storage_refused" {
  command = plan
  variables {
    postgres_storage_gb = 10
  }
  expect_failures = [var.postgres_storage_gb]
}

# The recovery region without an ADR (PR-FBX-113 (2)).
run "dr_runs_in_the_recovery_region" {
  command = plan
  variables {
    env            = "dr"
    region_primary = "ap-south-2"
    region_dr      = "ap-south-1"
  }

  assert {
    condition     = output.region.primary == "ap-south-2" && output.region.dr == "ap-south-1"
    error_message = "env dr runs in ap-south-2, with ap-south-1 as its other region"
  }
  assert {
    condition     = join(" ", module.network.size.azs) == "ap-south-2a ap-south-2b ap-south-2c" && module.network.size.nat_gateways == 3
    error_message = "the default zones follow the region"
  }
  assert {
    condition     = module.postgres.size.multi_az && module.redis.size.failover && length(aws_db_instance_automated_backups_replication.postgres) == 1
    error_message = "dr keeps prod's redundancy and copies its backups to the other region"
  }
}

run "dr_beside_the_primary_still_plans" {
  command = plan
  variables {
    env = "dr"
  }
}

run "swapped_regions_need_an_adr_in_prod" {
  command = plan
  variables {
    region_primary = "ap-south-2"
    region_dr      = "ap-south-1"
  }
  expect_failures = [terraform_data.region_check]
}

run "dr_in_another_region_needs_an_adr" {
  command = plan
  variables {
    env            = "dr"
    region_primary = "ap-south-2"
    region_dr      = "ap-southeast-1"
  }
  expect_failures = [terraform_data.region_check]
}

run "one_region_for_both_needs_an_adr" {
  command = plan
  variables {
    env            = "dr"
    region_primary = "ap-south-2"
    region_dr      = "ap-south-2"
  }
  expect_failures = [terraform_data.region_check]
}

run "zones_of_another_region_refused" {
  command = plan
  variables {
    env            = "dr"
    region_primary = "ap-south-2"
    region_dr      = "ap-south-1"
    azs            = ["ap-south-1a", "ap-south-1b"]
  }
  expect_failures = [var.azs]
}

run "an_approved_region_names_its_zones" {
  command = plan
  variables {
    region_primary = "eu-west-1"
    region_dr      = "eu-central-1"
    region_adr     = "ADR-0009"
  }
  expect_failures = [var.azs]
}

run "an_approved_pair_may_leave_the_copy_out" {
  command = plan
  variables {
    region_primary       = "eu-west-1"
    region_dr            = "eu-central-1"
    region_adr           = "ADR-0009"
    azs                  = ["eu-west-1a", "eu-west-1b"]
    postgres_backup_copy = false
  }

  assert {
    condition     = length(aws_db_instance_automated_backups_replication.postgres) == 0
    error_message = "AWS copies backups between some region pairs only, so an approved pair may turn it off"
  }
}
