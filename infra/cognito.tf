# Email + password sign-in: anyone can create an account on the Hosted UI.
# Google, Microsoft and Amazon don't come through here (signin.tf).
resource "aws_cognito_user_pool" "users" {
  name = "${var.project_name}-users"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  # Local-dev impersonation (see impersonation below). Only the custom
  # auth flow runs these; Hosted UI sign-in never does.
  lambda_config {
    define_auth_challenge          = aws_lambda_function.function["impersonate"].arn
    create_auth_challenge          = aws_lambda_function.function["impersonate"].arn
    verify_auth_challenge_response = aws_lambda_function.function["impersonate"].arn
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

  supported_identity_providers = ["COGNITO"]

  # USER_SRP_AUTH is the Hosted UI's password sign-in (this list replaces the
  # default, so it must stay). CUSTOM_AUTH is local-dev impersonation, which
  # needs the secret.
  explicit_auth_flows = ["ALLOW_USER_SRP_AUTH", "ALLOW_CUSTOM_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]

  # The editor handles the ?code= callback on its own root URL.
  callback_urls = ["${local.app_origin}/", "${local.local_dev_origin}/"]
  logout_urls   = ["${local.app_origin}/", "${local.local_dev_origin}/"]
}

output "cognito_hosted_ui_domain" {
  value = "https://${aws_cognito_user_pool_domain.users.domain}.auth.${var.aws_region}.amazoncognito.com"
}

output "cognito_app_client_id" {
  value = aws_cognito_user_pool_client.editor.id
}

# Local-dev impersonation secret: the dev server answers the custom auth
# challenge with it, read with the developer's AWS login (which can read every
# table anyway). No password changes. The value is in local state.
resource "random_password" "impersonation_secret" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "impersonation_secret" {
  name  = "/${var.project_name}/impersonation-secret"
  type  = "SecureString"
  value = random_password.impersonation_secret.result
}

resource "aws_lambda_permission" "cognito_impersonate" {
  statement_id  = "AllowCognitoTriggers"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["impersonate"].function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.users.arn
}

output "cognito_user_pool_id" {
  value = aws_cognito_user_pool.users.id
}
