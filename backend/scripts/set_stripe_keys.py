"""Put Stripe's keys in Parameter Store, for buying clubs by card.

The sites Lambda reads them from one encrypted (SecureString) parameter,
/site-builder/stripe-keys: {"secret_key", "webhook_secret"}. Terraform makes
the parameter but never writes its value (infra/stripe.tf), so a key is never
in terraform.tfvars, the Terraform state or Git. Both are typed at prompts
(not echoed) and never printed.

    python3 backend/scripts/set_stripe_keys.py            # dry run: checks what you type
    python3 backend/scripts/set_stripe_keys.py --apply

- Secret key: Stripe Dashboard › Developers › API keys (sk_test_…, or a
  restricted rk_test_… key with Checkout Sessions and Refunds write).
  A live key (sk_live_…) is refused without --live.
- Webhook secret: Developers › Webhooks › the endpoint for the
  `stripe_webhook_url` Terraform output (whsec_…). Events:
  checkout.session.completed, checkout.session.async_payment_succeeded,
  checkout.session.async_payment_failed, checkout.session.expired,
  charge.refund.updated.

Then set `club_payment_provider = "stripe"` in infra/terraform.tfvars and run
terraform apply. Running Lambdas keep the keys they read until they restart
(any deploy of the function does it). Needs
`aws sso login --profile basketball-website`.
"""

import argparse
import getpass
import json
import sys

PARAMETER = "/site-builder/stripe-keys"
TEST_PREFIXES = ("sk_test_", "rk_test_")
LIVE_PREFIXES = ("sk_live_", "rk_live_")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="write it (without: check what's typed, write nothing)")
    parser.add_argument("--live", action="store_true", help="allow a live key (real money)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--name", default=PARAMETER)
    args = parser.parse_args()

    secret = getpass.getpass("Stripe secret key (not shown): ").strip()
    if secret.startswith(LIVE_PREFIXES) and not args.live:
        sys.exit("That's a live key (real money). Use a test key, or add --live.")
    if not secret.startswith(TEST_PREFIXES + LIVE_PREFIXES):
        sys.exit("That isn't a Stripe secret key (sk_test_…, rk_test_…).")
    webhook = getpass.getpass("Webhook signing secret (not shown): ").strip()
    if not webhook.startswith("whsec_"):
        sys.exit("That isn't a webhook signing secret (whsec_…).")
    mode = "live" if secret.startswith(LIVE_PREFIXES) else "test"
    print(f"{'Writing' if args.apply else 'Would write'} {args.name}: a {mode} secret key ({secret[:8]}…) and a webhook secret.")
    if not args.apply:
        print("Dry run: nothing written. Add --apply to write it.")
        return
    import boto3
    ssm = boto3.Session(profile_name=args.profile, region_name=args.region).client("ssm")
    ssm.put_parameter(Name=args.name, Value=json.dumps({"secret_key": secret, "webhook_secret": webhook}),
                      Type="SecureString", Overwrite=True)
    print("Written. Set club_payment_provider = \"stripe\" in infra/terraform.tfvars and run terraform apply.")


if __name__ == "__main__":
    main()
