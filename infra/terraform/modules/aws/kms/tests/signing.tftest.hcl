# OWNER-KMS-SIGN-01 (R1-D-426 (e)): the optional signing keys, against mock providers (no
# credentials, no resources). With no names the module makes no signing key; with one name it makes
# an ECC_NIST_P256 SIGN_VERIFY key, multi-region, without automatic rotation, its DR replica and the
# alias alias/<name>-sign-<key>.

mock_provider "aws" {
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:ap-south-1:111122223333:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = { arn = "arn:aws:kms:ap-south-1:111122223333:key/mrk-00000000000000000000000000000000" }
  }
}

mock_provider "aws" {
  alias = "dr"
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:ap-south-2:111122223333:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = { arn = "arn:aws:kms:ap-south-2:111122223333:key/mrk-00000000000000000000000000000000" }
  }
}

variables {
  name = "infrabyx-fbx-prod"
}

run "no_signing_keys_by_default" {
  command = plan

  assert {
    condition     = length(aws_kms_key.signing) == 0 && length(aws_kms_replica_key.signing_dr) == 0 && length(aws_kms_alias.signing) == 0
    error_message = "no signing key is made unless one is named"
  }
}

run "one_signing_key" {
  command = apply

  variables {
    signing_keys = ["regulated"]
  }

  assert {
    condition     = aws_kms_key.signing["regulated"].key_usage == "SIGN_VERIFY" && aws_kms_key.signing["regulated"].customer_master_key_spec == "ECC_NIST_P256"
    error_message = "a signing key is an ECC_NIST_P256 SIGN_VERIFY key (ES256, C-22)"
  }
  assert {
    condition     = aws_kms_key.signing["regulated"].multi_region && !aws_kms_key.signing["regulated"].enable_key_rotation
    error_message = "a signing key is multi-region and never rotated in place (a rotation is a new name and kid)"
  }
  assert {
    condition     = aws_kms_key.signing["regulated"].deletion_window_in_days == 30
    error_message = "a signing key keeps the module's deletion window"
  }
  assert {
    condition     = output.signing_aliases["regulated"] == "alias/infrabyx-fbx-prod-sign-regulated"
    error_message = "the alias is alias/<name>-sign-<key>"
  }
  assert {
    condition     = can(regex("^arn:aws:kms:ap-south-1:", output.signing_key_arns["regulated"])) && can(regex("^arn:aws:kms:ap-south-2:", output.signing_dr_key_arns["regulated"]))
    error_message = "each signing key has its ARN and a DR replica's"
  }
}

run "a_bad_name_is_refused" {
  command = plan

  variables {
    signing_keys = ["Regulated Key"]
  }

  expect_failures = [var.signing_keys]
}
