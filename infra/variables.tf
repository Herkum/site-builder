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

variable "club_payment_provider" {
  description = "Buying clubs: \"stripe\" (Stripe Checkout; keys in the stripe-keys parameter, stripe.tf), \"mock\", or \"\" (the same as payment_provider)."
  type        = string
  default     = ""
}

variable "email_test_to" {
  description = "Test mode for email (no SES yet): every email the Lambdas send goes to this one address through an SNS topic, whoever it was meant for. Set it in terraform.tfvars (gitignored); \"\" = emails are only logged. AWS emails it once to confirm the subscription."
  type        = string
  default     = ""
}

variable "google_client_id" {
  description = "Client ID of the Google OAuth client. Optional: adds \"Continue with Google\" (docs/aws-and-deploy.md); its secret goes in Parameter Store with backend/scripts/set_signin_keys.py."
  type        = string
  default     = ""
}

variable "microsoft_client_id" {
  description = "Application (client) ID of the Azure app registration. Optional: adds \"Continue with Microsoft\" (docs/aws-and-deploy.md); its secret goes in Parameter Store with backend/scripts/set_signin_keys.py."
  type        = string
  default     = ""
}

variable "amazon_client_id" {
  description = "Client ID of the Login with Amazon security profile. Optional: adds \"Continue with Amazon\" (docs/aws-and-deploy.md); its secret goes in Parameter Store with backend/scripts/set_signin_keys.py."
  type        = string
  default     = ""
}

variable "platform_admins" {
  description = "Emails of Team Manager operators: they approve new clubs (which can't publish until approved) and take sites down, at #/platform. Set in terraform.tfvars (gitignored). Empty = new clubs need no approval."
  type        = list(string)
  default     = []
}

variable "max_clubs_per_account" {
  description = "How many clubs one account may create (platform admins: no limit)."
  type        = number
  default     = 3
}

variable "sites_domain" {
  description = "Club websites' domain (sites_dns.tf): each club at https://<slug>.<sites_domain>/, old .../<slug>/ links redirected. A Route 53 zone in this account (or under sites_zone). Empty = the sites CloudFront address with /<slug>/, as before."
  type        = string
  default     = ""
}

variable "sites_zone" {
  description = "The Route 53 zone sites_domain's records go in, when sites_domain is a subdomain of it. Empty = sites_domain itself."
  type        = string
  default     = ""
}

variable "app_domain" {
  description = "The editor's domain, a Route 53 zone in this account (dns.tf): served there and at www., with the Platform Admin sign-in at /admin. Empty = the CloudFront address. Published sites stay on their own distribution (a different origin, architecture.md \"Two origins\")."
  type        = string
  default     = "team-manager.us"
}
