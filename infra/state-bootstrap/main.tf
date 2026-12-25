# One-time setup for keeping infra/'s Terraform state in S3 instead of the
# local terraform.tfstate (docs/aws-and-deploy.md, "Terraform state in S3").
# Its own root with local state: it only makes the bucket and lock table.
#
#   cd infra/state-bootstrap && terraform init && terraform apply
#
# Then copy infra/backend.tf.example to infra/backend.tf and run
# `terraform init -migrate-state` in infra/.

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

variable "aws_profile" {
  type    = string
  default = "basketball-website"
}

variable "aws_region" {
  type    = string
  default = "us-west-2"
}

provider "aws" {
  profile = var.aws_profile
  region  = var.aws_region
}

data "aws_caller_identity" "current" {}

# Versioned, so every earlier state can be restored.
resource "aws_s3_bucket" "state" {
  bucket = "site-builder-tfstate-${data.aws_caller_identity.current.account_id}"
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# TLS only.
resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TLSOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# Terraform 1.5 locks through DynamoDB (S3-native locking needs 1.10+), so
# two applies can't run at once.
resource "aws_dynamodb_table" "lock" {
  name         = "site-builder-tfstate-lock"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "LockID"
  attribute {
    name = "LockID"
    type = "S"
  }
}

output "backend_bucket" {
  value = aws_s3_bucket.state.bucket
}
