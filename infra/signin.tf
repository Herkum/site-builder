# Sign-in with Google, Microsoft or Amazon, straight with each (not through
# Cognito, which keeps email + password). The signin Lambda gives out our own
# pass; the authorizer Lambda checks that or a Cognito token on every route.
# A provider is on once its client ID is in terraform.tfvars; its secret is
# never in Terraform (below). With none on, the API keeps checking Cognito's
# tokens by itself (api.tf).

locals {
  # Client IDs are public (the browser sends them).
  signin_ids = {
    google    = var.google_client_id
    microsoft = var.microsoft_client_id
    amazon    = var.amazon_client_id
  }
  signin_client_ids = { for name, id in local.signin_ids : name => id if id != "" }
  signin_enabled    = length(local.signin_client_ids) > 0
}

# Every provider's client ID and secret: {"google": {"client_id",
# "client_secret"}, ...}. Terraform makes it empty and never writes it again:
# backend/scripts/set_signin_keys.py puts the keys in, so no secret is in
# terraform.tfvars or the state.
resource "aws_ssm_parameter" "signin_providers" {
  name  = "/${var.project_name}/signin-providers"
  type  = "SecureString"
  value = "{}"

  lifecycle {
    ignore_changes = [value]
  }
}

# Signs our pass. Changing it signs out everyone who came in with one.
resource "random_password" "session_secret" {
  length  = 64
  special = false
}

resource "aws_ssm_parameter" "session_secret" {
  name  = "/${var.project_name}/session-secret"
  type  = "SecureString"
  value = random_password.session_secret.result
}

# On its own, not in lambda.tf's functions: it needs the Cognito client, and
# the pool needs one of those functions (a cycle). It reads no tables.
data "archive_file" "authorizer_zip" {
  type        = "zip"
  output_path = "${path.module}/build/authorizer.zip"

  source {
    content  = file("${path.module}/../backend/functions/authorizer/handler.py")
    filename = "handler.py"
  }
  source {
    content  = file("${path.module}/../backend/common/session.py")
    filename = "session.py"
  }
}

resource "aws_iam_role" "authorizer" {
  name = "${var.project_name}-authorizer"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "authorizer" {
  name = "${var.project_name}-authorizer-policy"
  role = aws_iam_role.authorizer.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      local.logs_statement,
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = aws_ssm_parameter.session_secret.arn
      },
    ]
  })
}

resource "aws_lambda_function" "authorizer" {
  function_name    = "${var.project_name}-authorizer"
  role             = aws_iam_role.authorizer.arn
  handler          = "handler.handler"
  runtime          = "python3.12"
  filename         = data.archive_file.authorizer_zip.output_path
  source_code_hash = data.archive_file.authorizer_zip.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      COGNITO_ISSUER       = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.users.id}"
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.editor.id
      SESSION_SECRET_PARAM = aws_ssm_parameter.session_secret.name
    }
  }
}

resource "aws_apigatewayv2_authorizer" "app" {
  api_id                            = aws_apigatewayv2_api.api.id
  authorizer_type                   = "REQUEST"
  identity_sources                  = ["$request.header.Authorization"]
  name                              = "${var.project_name}-app-authorizer"
  authorizer_uri                    = aws_lambda_function.authorizer.invoke_arn
  authorizer_payload_format_version = "2.0"
  enable_simple_responses           = true
  authorizer_result_ttl_in_seconds  = 300

  # Before any route uses it, API Gateway must be allowed to ask, and the
  # Lambda to read its secret.
  depends_on = [aws_lambda_permission.authorizer, aws_iam_role_policy.authorizer]
}

resource "aws_lambda_permission" "authorizer" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.authorizer.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/authorizers/*"
}

output "signin_redirect_uri" {
  description = "The redirect address to register with Google, Microsoft and Amazon"
  value       = "${local.app_origin}/"
}
