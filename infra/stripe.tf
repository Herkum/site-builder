# Stripe Checkout for buying clubs (backend/common/payments.py,
# StripeProvider; sites/purchases.py). Only when club_payment_provider is
# "stripe". Its keys, {"secret_key", "webhook_secret"}, are in this encrypted
# parameter: Terraform makes it empty and never writes it again, so no key is
# in terraform.tfvars or the state. backend/scripts/set_stripe_keys.py puts
# them in.
resource "aws_ssm_parameter" "stripe_keys" {
  name  = "/${var.project_name}/stripe-keys"
  type  = "SecureString"
  value = "{}"

  lifecycle {
    ignore_changes = [value]
  }
}

# Stripe's webhook endpoint: add it in the Stripe Dashboard (Developers ›
# Webhooks) with the checkout.session.* events.
output "stripe_webhook_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/stripe/webhook"
}
