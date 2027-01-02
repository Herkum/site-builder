"""A club's website on a domain it owns (Club Info › Web address; plans'
`own_domain` "connect" or "either"; aws-and-deploy.md, "Club website
addresses").

Each domain is a tenant of the club-domains distribution (CloudFront SaaS
Manager, infra/club_domains.tf): its `slug` parameter is the origin path, so
lincolnhoops.org/about/ serves the bucket's <slug>/about/. CloudFront issues
the certificate itself once the club's CNAME points at our routing endpoint.

The site's `domain`: {name, status pending/live/failed, tenant_id, target,
added_at, added_by, checked_at, error}. A Slugs row named after the domain
(slugs never have a dot) keeps one club per domain; after removal it holds
`tenant_id` + `released` until the daily run deletes the tenant (CloudFront
deletes only a disabled tenant that has finished deploying).
"""
# COPY of backend/functions/sites/domains.py, which the app still uses: change
# both until the switch-over (common/README.md); tests/test_drift.py compares them.

import os
import re

import boto3
from botocore.exceptions import ClientError

import common
import domain_buy
from common import db

DISTRIBUTION_ID = os.environ.get("CLUB_DOMAINS_DISTRIBUTION_ID", "")
HOST_RE = re.compile(r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
# Ours, or AWS's: never a club's.
NOT_CLUBS = ("cloudfront.net", "amazonaws.com", "amazon.com", "aws")
FAILED = {"validation-timed-out", "failed", "revoked", "expired"}
VIEW = ("name", "status", "target", "added_at", "added_by", "checked_at", "error", "extra", "registered")


def _cloudfront():
    return boto3.client("cloudfront")


def allowed(site, how="connect"):
    """Whether the club's plan lets it connect a domain it owns ("connect";
    no plan: yes, no limits as everywhere) or have us register one
    ("register"; only a plan that includes it, since we pay for it)."""
    if not (site or {}).get("plan"):
        return how == "connect"
    return common.plan_limits(site)["own_domain"] in (how, "either")


def options(site):
    """What Club Info › Web address offers: {connect, register}."""
    on = bool(DISTRIBUTION_ID)
    return {"connect": on and allowed(site, "connect"), "register": on and allowed(site, "register")}


def view(site):
    """The club's domain for the editor, without CloudFront's ids."""
    domain = (site or {}).get("domain")
    return {k: domain[k] for k in VIEW if k in domain} if isinstance(domain, dict) else None


def clean_name(value):
    """A host name typed in Club Info, lowercased, without https:// or a
    path. Raises Bad."""
    name = str(value or "").strip().lower()
    name = re.sub(r"^https?://", "", name).split("/")[0].rstrip(".")
    if not HOST_RE.match(name):
        raise common.Bad("Enter a domain like www.yourclub.org.")
    ours = [d for d in (common.SITES_DOMAIN,) if d]
    if any(name == d or name.endswith("." + d) for d in (*ours, *NOT_CLUBS)):
        raise common.Bad("Enter a domain your club owns.")
    return name


def _routing_endpoint(cf):
    """The default connection group: its id and the address clubs point
    their CNAME at."""
    for group in cf.list_connection_groups().get("ConnectionGroups") or []:
        if group.get("IsDefault"):
            return group["Id"], group["RoutingEndpoint"]
    raise common.Conflict("Own domains aren't set up yet.")


def _tenant_name(site_id, name):
    return re.sub(r"[^a-z0-9-]", "-", f"club-{site_id[:8]}-{name}")[:128].strip("-")


def can_add(site, how):
    """Raises unless the club may add a domain this way (`how`) now."""
    if not DISTRIBUTION_ID:
        raise common.Conflict("Own domains aren't set up yet.")
    if not allowed(site, how):
        what = "its own domain" if how == "connect" else "a domain registered for it"
        raise common.Forbidden(f"{site.get('name') or 'This club'}'s plan doesn't include {what}. {common.CHANGE_PLAN}")
    if isinstance(site.get("domain"), dict):
        raise common.Conflict("Remove the current domain first.")


def claim(site, name):
    """One club per domain: a Slugs row named after it. Raises Conflict."""
    try:
        db.slugs.put_item(Item={"slug": name, "site_id": site["site_id"], "kind": "domain"},
                          ConditionExpression="attribute_not_exists(slug)")
    except ClientError as error:
        if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        raise common.Conflict("That domain is already connected to a club, or still being released. Try again tomorrow.") from None


def make_tenant(site, names):
    """The club's tenant for these host names (the first is the
    certificate's primary): (tenant_id, routing endpoint)."""
    cf = _cloudfront()
    group_id, target = _routing_endpoint(cf)
    tenant = cf.create_distribution_tenant(
        DistributionId=DISTRIBUTION_ID, Name=_tenant_name(site["site_id"], names[0]), Domains=[{"Domain": n} for n in names],
        Parameters=[{"Name": "slug", "Value": site["slug"]}], ConnectionGroupId=group_id, Enabled=True,
        ManagedCertificateRequest={"ValidationTokenHost": "cloudfront", "PrimaryDomainName": names[0]},
    )["DistributionTenant"]
    return tenant["Id"], target


def save(site_id, domain):
    db.sites.update_item(Key={"site_id": site_id}, UpdateExpression="SET #d = :d",
                         ExpressionAttributeNames={"#d": "domain"}, ExpressionAttributeValues={":d": domain})


def connect(site, body, actor):
    """Starts serving the club's website at a domain it owns: claims the name,
    makes its tenant, and returns the DNS record to add. Replaces nothing:
    remove the current domain first."""
    can_add(site, "connect")
    name = clean_name(body.get("domain"))
    claim(site, name)
    try:
        tenant_id, target = make_tenant(site, [name])
    except Exception:
        db.slugs.delete_item(Key={"slug": name})
        raise
    domain = {"name": name, "status": "pending", "tenant_id": tenant_id, "target": target,
              "added_at": common.now_ms(), "added_by": actor, "checked_at": common.now_ms()}
    save(site["site_id"], domain)
    return view({"domain": domain})


def _state(cf, tenant_id):
    """(status, error) from CloudFront: live once the certificate is issued,
    the domain active and the tenant deployed."""
    tenant = cf.get_distribution_tenant(Identifier=tenant_id)["DistributionTenant"]
    try:
        cert = cf.get_managed_certificate_details(Identifier=tenant_id)["ManagedCertificateDetails"].get("CertificateStatus", "")
    except ClientError:
        cert = ""
    if cert in FAILED:
        return "failed", "The certificate couldn't be issued: check the DNS record, then remove the domain and add it again."
    domains_on = all(d.get("Status") == "active" for d in tenant.get("Domains") or [{}])
    if cert == "issued" and domains_on and tenant.get("Status") == "Deployed":
        return "live", ""
    return "pending", ""


def check(site):
    """Re-reads the domain's state from CloudFront and saves it."""
    domain = site.get("domain")
    if not isinstance(domain, dict) or not (domain.get("tenant_id") or domain.get("status") == "registering"):
        raise common.NotFound()
    if domain.get("status") == "live":
        return view(site)
    if domain.get("status") == "registering":
        return view({"domain": domain_buy.advance(site, domain)})
    status, error = _state(_cloudfront(), domain["tenant_id"])
    domain = {**domain, "status": status, "checked_at": common.now_ms()}
    domain.pop("error", None)
    if error:
        domain["error"] = error
    save(site["site_id"], domain)
    if status == "live":
        common.send_email(common.club_staff_emails(site["site_id"], {"admin"}), f"{site.get('name') or 'Your club'}'s website is at {domain['name']}",
                          f"Your club's website is now at https://{domain['name']}/.", site=site)
    return view({"domain": domain})


def release(site, deleting=False):
    """Stops serving the club's domain: disables its tenant, which the daily
    run deletes, and drops it from the club. Safe to call with none. A
    domain we registered stays registered to the club (domain_buy.keep);
    `deleting` the club also stops renewing it."""
    domain = site.get("domain")
    if not isinstance(domain, dict):
        return
    if domain.get("status") == "registering":
        raise common.Conflict("The domain is still being registered. Try again once it's done.")
    if domain.get("registered"):
        domain_buy.keep(site, domain, deleting)
    tenant_id = domain.get("tenant_id")
    if tenant_id:
        cf = _cloudfront()
        try:
            tag = cf.get_distribution_tenant(Identifier=tenant_id)["ETag"]
            cf.update_distribution_tenant(Id=tenant_id, IfMatch=tag, Enabled=False)
        except ClientError as error:
            if error.response["Error"]["Code"] not in ("EntityNotFound", "NoSuchDistributionTenant"):
                raise
        db.slugs.put_item(Item={"slug": domain["name"], "site_id": "", "kind": "domain", "tenant_id": tenant_id, "released": True})
    else:
        db.slugs.delete_item(Key={"slug": domain["name"]})
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="REMOVE #d", ExpressionAttributeNames={"#d": "domain"})


def daily(scan):
    """The daily run: deletes released tenants that CloudFront has finished
    disabling, and re-checks domains still waiting for DNS."""
    done = {"deleted": 0, "checked": 0}
    cf = None
    for row in scan(db.slugs):
        if row.get("kind") != "domain" or not row.get("released"):
            continue
        cf = cf or _cloudfront()
        try:
            got = cf.get_distribution_tenant(Identifier=row["tenant_id"])
            tenant = got["DistributionTenant"]
            if tenant.get("Enabled") or tenant.get("Status") != "Deployed":
                continue
            cf.delete_distribution_tenant(Id=row["tenant_id"], IfMatch=got["ETag"])
        except ClientError as error:
            if error.response["Error"]["Code"] not in ("EntityNotFound", "NoSuchDistributionTenant"):
                print(f"domain {row['slug']}: {error}")
                continue
        db.slugs.delete_item(Key={"slug": row["slug"]})
        done["deleted"] += 1
    for site in scan(db.sites):
        if isinstance(site.get("domain"), dict) and site["domain"].get("status") in ("pending", "registering"):
            try:
                check(site)
                done["checked"] += 1
            except (ClientError, common.Conflict) as error:
                print(f"domain check {site['site_id']}: {error}")
    return done
