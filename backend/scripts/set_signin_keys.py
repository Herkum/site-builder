"""Put a sign-in provider's client ID and secret in Parameter Store.

The signin Lambda reads every provider's keys from one encrypted (SecureString)
parameter, /site-builder/signin-providers: {"google": {"client_id",
"client_secret"}, ...}. Terraform makes the parameter but never writes its
value (infra/signin.tf), so a secret is never in terraform.tfvars or the
Terraform state. This sets one provider and keeps the others. The secret is
never printed.

    # Google: the client file downloaded from Google Cloud Console
    python3 backend/scripts/set_signin_keys.py google --file infra/client_secret_….json            # dry run
    python3 backend/scripts/set_signin_keys.py google --file infra/client_secret_….json --apply

    # Microsoft or Amazon: the ID, and the secret typed at a prompt (not echoed)
    python3 backend/scripts/set_signin_keys.py microsoft --client-id <id> --apply

    # Take a provider out
    python3 backend/scripts/set_signin_keys.py amazon --remove --apply

The button shows only once the provider's client ID is in terraform.tfvars
too (`google_client_id`) and `terraform apply` has run. Running Lambdas keep
the keys they read until they restart (any deploy of the function does it).
Needs `aws sso login --profile basketball-website`.
"""

import argparse
import getpass
import json

PROVIDERS = ("google", "microsoft", "amazon")
PARAMETER = "/site-builder/signin-providers"


def keys_from_google_file(text):
    """(client_id, client_secret, redirect URIs) from Google's client file."""
    data = json.loads(text)
    client = data.get("web")
    if not isinstance(client, dict):
        raise ValueError("Not a Google web client file: make the OAuth client a Web application.")
    client_id, secret = str(client.get("client_id") or ""), str(client.get("client_secret") or "")
    if not client_id or not secret:
        raise ValueError("The file has no client_id or client_secret.")
    return client_id, secret, [str(u) for u in client.get("redirect_uris") or []]


def merged(current, provider, keys):
    """The parameter's new value: `provider` set to `keys`, or taken out
    (None); the others kept."""
    out = {k: v for k, v in (current or {}).items() if k in PROVIDERS}
    if keys is None:
        out.pop(provider, None)
    else:
        out[provider] = keys
    return out


def describe(value):
    """What's stored, safe to print: providers and client IDs, no secrets."""
    return {name: {"client_id": keys.get("client_id", ""), "client_secret": f"set ({len(keys.get('client_secret') or '')} characters)"}
            for name, keys in sorted(value.items())}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("provider", choices=PROVIDERS)
    parser.add_argument("--file", help="Google's downloaded client file (client_secret_….json)")
    parser.add_argument("--client-id", help="the client ID, for Microsoft or Amazon (the secret is asked for)")
    parser.add_argument("--remove", action="store_true", help="take this provider's keys out")
    parser.add_argument("--apply", action="store_true", help="write it (without: show what would be written)")
    parser.add_argument("--profile", default="basketball-website")
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--name", default=PARAMETER)
    args = parser.parse_args()

    redirects = []
    if args.remove:
        keys = None
    elif args.file:
        with open(args.file, encoding="utf-8") as f:
            client_id, secret, redirects = keys_from_google_file(f.read())
        keys = {"client_id": client_id, "client_secret": secret}
    elif args.client_id:
        secret = getpass.getpass(f"{args.provider} client secret (not shown): ").strip()
        if not secret:
            parser.error("No secret typed.")
        keys = {"client_id": args.client_id.strip(), "client_secret": secret}
    else:
        parser.error("Give --file (Google), --client-id, or --remove.")

    import boto3

    ssm = boto3.Session(profile_name=args.profile, region_name=args.region).client("ssm")
    try:
        current = json.loads(ssm.get_parameter(Name=args.name, WithDecryption=True)["Parameter"]["Value"] or "{}")
    except ssm.exceptions.ParameterNotFound:
        current = {}
    value = merged(current, args.provider, keys)
    print(f"{args.name} now: {json.dumps(describe(current))}")
    print(f"{'Writing' if args.apply else 'Would write'}: {json.dumps(describe(value))}")
    if redirects:
        print(f"Redirect URIs on the Google client: {', '.join(redirects)}")
    if not args.apply:
        print("Dry run: nothing written. Add --apply to write it.")
        return
    ssm.put_parameter(Name=args.name, Value=json.dumps(value), Type="SecureString", Overwrite=True)
    print("Written. Run terraform apply (with the client ID in terraform.tfvars) to turn the button on.")


if __name__ == "__main__":
    main()
