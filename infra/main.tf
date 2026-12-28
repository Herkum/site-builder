terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
    null = {
      source  = "hashicorp/null"
      version = "~> 3.2"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "aws" {
  region  = var.aws_region
  profile = var.aws_profile
}

# CloudFront takes certificates from us-east-1 only (dns.tf).
provider "aws" {
  alias   = "us_east_1"
  region  = "us-east-1"
  profile = var.aws_profile
}

data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id

  # The editor's address: its own domain (dns.tf), else CloudFront's.
  app_origin   = var.app_domain != "" ? "https://${var.app_domain}" : "https://${aws_cloudfront_distribution.app.domain_name}"
  sites_origin = "https://${aws_cloudfront_distribution.sites.domain_name}"

  # `npm run dev` in frontend/ - also allowed by Cognito callbacks, API
  # CORS, and the sites bucket's upload CORS. Change all of them together.
  local_dev_origin = "http://127.0.0.1:5173"
}
