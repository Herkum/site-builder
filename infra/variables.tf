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
  description = "Online payments in Billing: \"mock\" (test mode, no money moves; billing/payments.py) or \"\" (off). Stripe later."
  type        = string
  default     = "mock"
}

variable "email_test_to" {
  description = "Test mode for email (no SES yet): every email the Lambdas send goes to this one address through an SNS topic, whoever it was meant for. Set it in terraform.tfvars (gitignored); \"\" = emails are only logged. AWS emails it once to confirm the subscription."
  type        = string
  default     = ""
}

variable "google_client_id" {
  description = "OAuth 2.0 Client ID from Google Cloud Console. Optional: without it, users sign up with email + password on the Cognito Hosted UI."
  type        = string
  sensitive   = true
  default     = ""
}

variable "google_client_secret" {
  description = "OAuth 2.0 Client Secret from Google Cloud Console. Optional - see google_client_id."
  type        = string
  sensitive   = true
  default     = ""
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
