variable "aws_region" {
  description = "AWS region for all resources"
  type        = string
  default     = "us-west-2"
}

variable "aws_profile" {
  description = "AWS CLI profile to use. Defaults to the same SSO profile as basketball-website; every resource name is prefixed with project_name, so the two stacks don't collide."
  type        = string
  default     = "basketball-website"
}

variable "project_name" {
  description = "Short name used as a prefix for resource names"
  type        = string
  default     = "site-builder"
}

variable "payment_provider" {
  description = "Online payments in Billing: \"mock\" (test mode, no money moves; backend/common/payments.py) or \"\" (off). Stripe later."
  type        = string
  default     = "mock"
}

variable "email_test_to" {
  description = "Test mode for email (no SES yet): every email the Lambdas send goes to this one address through an SNS topic, whoever it was meant for. Set it in terraform.tfvars (gitignored); \"\" = emails are only logged. AWS emails it once to confirm the subscription."
  type        = string
  default     = ""
}

variable "google_client_id" {
  description = "Client ID of the Google OAuth client. Optional: with its secret, adds \"Continue with Google\" (docs/aws-and-deploy.md)."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "Client secret for google_client_id."
  type        = string
  sensitive   = true
  default     = ""
}

variable "microsoft_client_id" {
  description = "Application (client) ID of the Azure app registration. Optional: with its secret, adds \"Continue with Microsoft\" (docs/aws-and-deploy.md)."
  type        = string
  default     = ""
}

variable "microsoft_client_secret" {
  description = "Client secret for microsoft_client_id."
  type        = string
  sensitive   = true
  default     = ""
}

variable "amazon_client_id" {
  description = "Client ID of the Login with Amazon security profile. Optional: with its secret, adds \"Continue with Amazon\" (docs/aws-and-deploy.md)."
  type        = string
  default     = ""
}

variable "amazon_client_secret" {
  description = "Client secret for amazon_client_id."
  type        = string
  sensitive   = true
  default     = ""
}

variable "club_yearly_price" {
  description = "What a club pays Site Builder for a year, in dollars. Set, new clubs are bought (\"Buy a club\" on the sign-in page) and Club Managers renew them. 0 = anyone creates a club, free. Test cards only while payment_provider is \"mock\": no money moves."
  type        = number
  default     = 0

  validation {
    condition     = var.club_yearly_price == 0 || var.club_yearly_price >= 1
    error_message = "Use 0 (free), or a price of at least $1."
  }
}

variable "platform_admins" {
  description = "Emails of Site Builder operators: they approve new clubs (which can't publish until approved) and take sites down, at #/platform. Set in terraform.tfvars (gitignored). Empty = new clubs need no approval."
  type        = list(string)
  default     = []
}

variable "max_clubs_per_account" {
  description = "How many clubs one account may create (platform admins: no limit)."
  type        = number
  default     = 3
}

variable "app_domain" {
  description = "The editor's domain, a Route 53 zone in this account (dns.tf): served there and at www., with the Platform Admin sign-in at /admin/login. Empty = the CloudFront address. Published sites stay on their own distribution (a different origin, architecture.md \"Two origins\")."
  type        = string
  default     = "team-manager.us"
}
