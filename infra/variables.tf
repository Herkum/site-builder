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
