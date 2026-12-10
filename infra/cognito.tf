locals {
  google_idp_enabled = var.google_client_id != "" && var.google_client_secret != ""
}

# Open sign-up: anyone can create an account with email + password on the
# Hosted UI (and with Google, once its credentials are set).
resource "aws_cognito_user_pool" "users" {
  name = "${var.project_name}-users"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  password_policy {
    minimum_length    = 10
    require_lowercase = true
    require_uppercase = false
    require_numbers   = true
    require_symbols   = false
  }

  schema {
    name                = "email"
    attribute_data_type = "String"
    mutable             = true
    required            = true

    string_attribute_constraints {
      min_length = 3
      max_length = 254
    }
  }
}

# Cognito domain prefixes are globally unique, so the account id keeps this
# one from clashing with anyone else's site-builder.
resource "aws_cognito_user_pool_domain" "users" {
  domain       = "${var.project_name}-${local.account_id}"
  user_pool_id = aws_cognito_user_pool.users.id
}

resource "aws_cognito_identity_provider" "google" {
  count         = local.google_idp_enabled ? 1 : 0
  user_pool_id  = aws_cognito_user_pool.users.id
  provider_name = "Google"
  provider_type = "Google"

  # Everything below authorize_scopes is a value Cognito fills in on its
  # own for a Google IdP. Declared explicitly (matching what AWS returns)
  # so every plan doesn't show a perpetual diff trying to null them out.
  provider_details = {
    client_id                     = var.google_client_id
    client_secret                 = var.google_client_secret
    authorize_scopes              = "openid email profile"
    attributes_url                = "https://people.googleapis.com/v1/people/me?personFields="
    attributes_url_add_attributes = "true"
    authorize_url                 = "https://accounts.google.com/o/oauth2/v2/auth"
    oidc_issuer                   = "https://accounts.google.com"
    token_request_method          = "POST"
    token_url                     = "https://www.googleapis.com/oauth2/v4/token"
  }

  # email_verified matters: club access is granted by verified email, and
  # without this mapping Google sign-ins arrive unverified and see nothing.
  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }
}

resource "aws_cognito_user_pool_client" "editor" {
  name         = "${var.project_name}-editor"
  user_pool_id = aws_cognito_user_pool.users.id

  generate_secret = false

  allowed_oauth_flows                  = ["code"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email", "profile"]

  # The editor stores only the id_token and returns to the Hosted UI when it
  # expires (no refresh-token flow), so this is the session length.
  id_token_validity     = 8
  access_token_validity = 8
  token_validity_units {
    id_token     = "hours"
    access_token = "hours"
  }

  supported_identity_providers = concat(["COGNITO"], local.google_idp_enabled ? ["Google"] : [])

  # The editor handles the ?code= callback on its own root URL.
  callback_urls = ["${local.app_origin}/", "${local.local_dev_origin}/"]
  logout_urls   = ["${local.app_origin}/", "${local.local_dev_origin}/"]

  depends_on = [aws_cognito_identity_provider.google]
}

output "cognito_hosted_ui_domain" {
  value = "https://${aws_cognito_user_pool_domain.users.domain}.auth.${var.aws_region}.amazoncognito.com"
}

output "cognito_app_client_id" {
  value = aws_cognito_user_pool_client.editor.id
}

output "google_idp_redirect_uri_to_register_in_google_console" {
  description = "Add this exact URI as an authorized redirect URI on the Google OAuth client"
  value       = "https://${aws_cognito_user_pool_domain.users.domain}.auth.${var.aws_region}.amazoncognito.com/oauth2/idpresponse"
}
