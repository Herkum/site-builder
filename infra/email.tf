# Email in test mode (no SES yet): every email the Lambdas send
# (common.send_email) is published to this topic, whose only subscriber is
# var.email_test_to, whoever it was meant for (the body says). AWS emails
# that address once to confirm the subscription; SNS adds its own footer.
# Moving to SES later replaces this file and send_email only.
resource "aws_sns_topic" "email" {
  count = var.email_test_to == "" ? 0 : 1
  name  = "${var.project_name}-email-test"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.email_test_to == "" ? 0 : 1
  topic_arn = aws_sns_topic.email[0].arn
  protocol  = "email"
  endpoint  = var.email_test_to
}

locals {
  email_topic_arn = var.email_test_to == "" ? "" : aws_sns_topic.email[0].arn
  email_statements = var.email_test_to == "" ? [] : [{
    Effect   = "Allow"
    Action   = ["sns:Publish"]
    Resource = aws_sns_topic.email[0].arn
  }]
}

# Unsubscribe links are signed with this (common.email_token); every
# sender reads it to sign optional emails, the contacts Lambda to check.
resource "random_password" "email_token_secret" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "email_token_secret" {
  name  = "/${var.project_name}/email-token-secret"
  type  = "SecureString"
  value = random_password.email_token_secret.result
}

locals {
  # Every function may send email or texts, so each reads the choices and
  # the token secret.
  contact_rules_statements = [
    {
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.contact_prefs.arn
    },
    {
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = aws_ssm_parameter.email_token_secret.arn
    },
  ]
}
