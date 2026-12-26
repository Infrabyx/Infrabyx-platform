# Example of a small production environment (PR-FBX-113): a pilot with real data, at the sizes in
# terraform.tfvars and with every redundancy of prod. Its monthly cost is in infra/terraform/README.md.
# Validated in CI, never applied from this repository. Copy the folder to
# infra/terraform/envs/<product>/prod/ in the product. The zones cannot change after the first apply, and
# another server type replaces every server: "Growing later" in that README.
#
# State is SECRET class: see envs/example/preview for how it is kept and encrypted.

terraform {
  required_version = "1.13.1"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.69.1"
    }
  }
  # Client-side state encryption, as in envs/example/preview.
  encryption {
    key_provider "pbkdf2" "state" {
      passphrase = var.state_passphrase
    }
    method "aes_gcm" "state" {
      keys = key_provider.pbkdf2.state
    }
    state {
      method   = method.aes_gcm.state
      enforced = true
    }
    plan {
      method   = method.aes_gcm.state
      enforced = true
    }
  }
  # backend "s3" {
  #   bucket       = "<state bucket>"
  #   key          = "<product>/<env>/platform.tfstate"
  #   region       = "ap-south-1"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}

variable "state_passphrase" {
  description = "Passphrase the state and plan encryption key is derived from; never committed"
  type        = string
  sensitive   = true
}

variable "size" {
  description = "The sizes of the environment; terraform.tfvars has the pilot's"
  type = object({
    azs                     = list(string)
    kubernetes_version      = string
    node_instance_types     = list(string)
    node_count              = object({ min = number, desired = number, max = number })
    postgres_instance_class = string
    postgres_storage_gb     = number
    redis_node_type         = string
    redis_nodes             = number
  })
}

provider "aws" {
  region = "ap-south-1"
}

provider "aws" {
  alias  = "dr"
  region = "ap-south-2"
}

module "platform" {
  source                    = "../../../modules/aws/platform"
  providers                 = { aws = aws, aws.dr = aws.dr }
  product                   = "grp"
  env                       = "prod"
  domain                    = "app.example.test"
  regulated_retention_years = 8

  azs                     = var.size.azs
  kubernetes_version      = var.size.kubernetes_version
  node_instance_types     = var.size.node_instance_types
  node_count              = var.size.node_count
  postgres_instance_class = var.size.postgres_instance_class
  postgres_storage_gb     = var.size.postgres_storage_gb
  redis_node_type         = var.size.redis_node_type
  redis_nodes             = var.size.redis_nodes
}

output "platform" {
  description = "The output contract (IPB-01 §01.4.9.3)"
  value = {
    kubeconfig_ref = module.platform.kubeconfig_ref
    postgres       = module.platform.postgres
    redis          = module.platform.redis
    storage        = module.platform.storage
    kms            = module.platform.kms
    secrets        = module.platform.secrets
    edge           = module.platform.edge
    observability  = module.platform.observability
    registry       = module.platform.registry
    region         = module.platform.region
  }
}
