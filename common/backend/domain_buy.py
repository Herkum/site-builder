"""A domain we register for the club (Club Info › Web address; plans'
`own_domain` "register" or "either"; aws-and-deploy.md, "Club website
addresses").

Route 53 Domains registers it in our AWS account (the yearly fee is in the
plan's price; it renews itself) with **the club as registrant** (decided
2026-12-28): its contact details, so it can take the domain if it leaves.
Registering takes minutes to hours; the site's `domain` is `registering`
until it's done (Check now, or the daily run: `advance`), then we make the
club's tenant for the domain and www. and point Route 53's zone (made by the
registration) at it, and it goes `pending` -> `live` like a connected one.
"""
# COPY of backend/functions/sites/domain_buy.py, which the app still uses: change
# both until the switch-over (common/README.md); tests/test_drift.py compares them.

import re

import boto3
from botocore.exceptions import ClientError

import common
import domains
import entities
from common import db

# Plain, cheap endings. .us needs extra legal details (nexus); premium
# names Route 53 won't sell. Never more than this a year, to register or renew.
TLDS = ("com", "org", "net")
MAX_PRICE_USD = 30
SUGGESTIONS = 10  # similar free names offered beside the exact ones
LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
# CloudFront's hosted zone, for an alias record (the bare domain can't be a CNAME).
CLOUDFRONT_ZONE = "Z2FDTNDATAQYW2"
CONTACT_TYPES = {"person": "PERSON", "company": "COMPANY", "association": "ASSOCIATION"}
STATE_RE = re.compile(r"^[A-Z]{2}$")
ZIP_RE = re.compile(r"^\d{5}(-\d{4})?$")


def _domains():
    return boto3.client("route53domains", region_name="us-east-1")


def _route53():
    return boto3.client("route53")


def _prices():
    """{tld: (register, renew)} in USD, from Route 53's price list."""
    client, out = _domains(), {}
    for tld in TLDS:
        for price in client.list_prices(Tld=tld).get("Prices") or []:
            if price.get("Name") == tld:
                out[tld] = (float(price["RegistrationPrice"]["Price"]), float(price["RenewalPrice"]["Price"]))
    return out


def _label(value):
    """The name to look up (lincolnhoops from "Lincoln Hoops" or
    "lincolnhoops.org"). Raises Bad."""
    text = str(value or "").strip().lower()
    text = re.sub(r"^https?://", "", text).split("/")[0]
    text = text.removeprefix("www.")
    text = text.rsplit(".", 1)[0] if text.rsplit(".", 1)[-1] in TLDS else text
    text = re.sub(r"[^a-z0-9-]", "", text.replace(" ", ""))
    if not LABEL_RE.match(text):
        raise common.Bad("Type a name of letters, numbers and dashes, like lincolnhoops.")
    return text


def search(site, body):
    """Which of the name's endings are free, with their yearly price."""
    domains.can_add(site, "register")
    return quote(body.get("name"))


def quote(name):
    """search without the plan check: My Clubs' Add-Ons, before the club has
    bought Purchase domain name."""
    label = _label(name)
    client, prices = _domains(), _prices()
    found = []
    for tld in TLDS:
        name = f"{label}.{tld}"
        state = client.check_domain_availability(DomainName=name).get("Availability", "")
        register, renew = prices.get(tld, (None, None))
        cheap = register is not None and max(register, renew) <= MAX_PRICE_USD
        found.append({"name": name, "available": state == "AVAILABLE" and cheap,
                      "price_cents": round(max(register, renew) * 100) if register is not None else None})
    return {"results": found, "suggestions": _suggestions(client, label, prices, {f["name"] for f in found})}


def _suggestions(client, label, prices, shown):
    """Similar names that are free (Route 53's suggestions; decided
    2026-12-30), in our endings and within the price cap, up to SUGGESTIONS.
    Best effort: none if Route 53 can't suggest."""
    try:
        names = client.get_domain_suggestions(DomainName=f"{label}.com", SuggestionCount=SUGGESTIONS * 3, OnlyAvailable=True)
    except ClientError as error:
        print(f"domain suggestions {label}: {error}")
        return []
    out = []
    for item in names.get("SuggestionsList") or []:
        name = str(item.get("DomainName") or "").lower()
        tld = name.rpartition(".")[2]
        register, renew = prices.get(tld, (None, None))
        if name in shown or register is None or max(register, renew) > MAX_PRICE_USD or item.get("Availability", "AVAILABLE") != "AVAILABLE":
            continue
        out.append({"name": name, "available": True, "price_cents": round(max(register, renew) * 100), "suggested": True})
        shown.add(name)
        if len(out) == SUGGESTIONS:
            break
    return out


def for_sale(name):
    """A name a buyer picked (Add-Ons): its yearly price in cents, the higher
    of registering and renewing, if it's free and within MAX_PRICE_USD; else
    Bad or Conflict."""
    name = str(name or "").strip().lower()
    label, _, tld = name.rpartition(".")
    if tld not in TLDS or not LABEL_RE.match(label):
        raise common.Bad("Search for a name, then pick one that's free.")
    register_usd, renew_usd = _prices().get(tld, (None, None))
    if register_usd is None or max(register_usd, renew_usd) > MAX_PRICE_USD:
        raise common.Conflict("That ending isn't sold here. Pick .com, .org or .net.")
    if _domains().check_domain_availability(DomainName=name).get("Availability") != "AVAILABLE":
        raise common.Conflict(f"{name} was just taken. Search again.")
    return name, round(max(register_usd, renew_usd) * 100)


# Who owns a domain we register: the club's organization (Sites entity_id),
# as Route 53 calls it (decided 2026-12-30).
OWNER_TYPES = {"business": "company", "school": "association", "nonprofit": "association"}


def _person(site, entity, email):
    """Whoever registers it, as (first, last), from their staff profile (else
    their organization's Club Managers list): Route 53 needs a person to
    contact even when an organization owns the domain."""
    named = (db.staff.get_item(Key={"site_id": site["site_id"], "email": email}).get("Item") or {}).get("name", "")
    named = named or next((m.get("name") for m in entity.get("managers") or [] if m.get("email") == email and m.get("name")), "")
    parts = str(named).split()
    if len(parts) < 2:
        raise common.Bad("Add your first and last name in My Staff Profile: the registrar needs a contact person.")
    return " ".join(parts[:-1]), parts[-1]

def owner(site, email, sent):
    """The registrant (Add-Ons and Club Info › Web address alike): the club's
    organization, its name and type; Club Info's email (the registrar's
    confirmation goes there) and phone; the address sent (Club Info's, in
    parts); `email`'s person as contact. Raises Bad or Conflict."""
    info = site.get("info") or {}
    if not info.get("email") or not info.get("phone"):
        raise common.Conflict("Add the club's email and phone in Club Info first: the registrar sends its confirmation to that email.")
    entity = entities.get(site.get("entity_id")) or {}
    first, last = _person(site, entity, email)
    sent = sent if isinstance(sent, dict) else {}
    contact = {"type": OWNER_TYPES.get(entity.get("kind"), "association"), "organization": entity.get("name") or site.get("name", ""),
               "first_name": first, "last_name": last, "email": info["email"], "phone": info["phone"],
               **{k: sent.get(k, "") for k in ("address", "address2", "city", "state", "zip")}}
    _contact({"contact": contact})
    return contact


def _contact(body):
    """The registrant (the club), as Route 53 takes it. Raises Bad."""
    sent = body.get("contact") if isinstance(body.get("contact"), dict) else {}

    def text(key, label, most=255, need=True):
        value = str(sent.get(key) or "").strip()
        if (need and not value) or len(value) > most:
            raise common.Bad(f"{label}: required, up to {most} characters." if need else f"{label}: up to {most} characters.")
        return value

    kind = CONTACT_TYPES.get(str(sent.get("type") or "person"))
    if not kind:
        raise common.Bad("Pick who owns it: a person, a company or an association.")
    email = text("email", "Email", 254).lower()
    if not common.EMAIL_RE.match(email):
        raise common.Bad("Enter a valid email: the owner must confirm it.")
    phone = common.normalize_phone(sent.get("phone"))
    if not phone:
        raise common.Bad("Enter a US phone number.")
    state = text("state", "State", 2).upper()
    zip_code = text("zip", "ZIP code", 10)
    if not STATE_RE.match(state) or not ZIP_RE.match(zip_code):
        raise common.Bad("Enter a two-letter state and a ZIP code.")
    contact = {
        "FirstName": text("first_name", "First name", 100), "LastName": text("last_name", "Last name", 100),
        "ContactType": kind, "AddressLine1": text("address", "Street address"), "City": text("city", "City", 100),
        "State": state, "ZipCode": zip_code, "CountryCode": "US", "Email": email,
        # Route 53's form: +1.5551234567.
        "PhoneNumber": f"+1.{phone[2:]}",
    }
    if kind != "PERSON":
        contact["OrganizationName"] = text("organization", "Organization", 255)
    line2 = text("address2", "Address line 2", need=False)
    if line2:
        contact["AddressLine2"] = line2
    return contact


def register(site, body, actor):
    """Registers a free name (`domain`, as search found it) for the club,
    with it as registrant. Charged to our AWS account."""
    domains.can_add(site, "register")
    name = str(body.get("domain") or "").strip().lower()
    label, _, tld = name.rpartition(".")
    if tld not in TLDS or not LABEL_RE.match(label):
        raise common.Bad("Pick one of the names found.")
    if body.get("agree") is not True:
        raise common.Bad("Tick that the club agrees to the registration terms.")
    contact = _contact(body)
    client = _domains()
    register_usd, renew_usd = _prices().get(tld, (None, None))
    if register_usd is None or max(register_usd, renew_usd) > MAX_PRICE_USD:
        raise common.Conflict("That ending costs more than plans include.")
    if client.check_domain_availability(DomainName=name).get("Availability") != "AVAILABLE":
        raise common.Conflict("That name was just taken. Search again.")
    domains.claim(site, name)
    try:
        operation = client.register_domain(
            DomainName=name, DurationInYears=1, AutoRenew=True,
            RegistrantContact=contact, AdminContact=contact, TechContact=contact,
            PrivacyProtectRegistrantContact=True, PrivacyProtectAdminContact=True, PrivacyProtectTechContact=True,
        )["OperationId"]
    except ClientError as error:
        db.slugs.delete_item(Key={"slug": name})
        raise common.Conflict(f"Couldn't register {name}: {error.response['Error'].get('Message', 'try again later')}.") from None
    now = common.now_ms()
    domain = {"name": name, "extra": [f"www.{name}"], "status": "registering", "added_at": now, "added_by": actor, "checked_at": now,
              "registered": {"operation_id": operation, "at": now, "by": actor, "price_cents": round(max(register_usd, renew_usd) * 100),
                             "owner": f"{contact['FirstName']} {contact['LastName']}", "owner_email": contact["Email"]}}
    domains.save(site["site_id"], domain)
    return domains.view({"domain": domain})


def _point_dns(name, target):
    """The registration's zone: the domain (alias) and www. (CNAME) at the
    club's tenant."""
    zones = _route53().list_hosted_zones_by_name(DNSName=name, MaxItems="1").get("HostedZones") or []
    zone = next((z for z in zones if z["Name"].rstrip(".") == name), None)
    if not zone:
        raise common.Conflict(f"{name} has no DNS zone yet. Check again in a few minutes.")
    alias = {"HostedZoneId": CLOUDFRONT_ZONE, "DNSName": target, "EvaluateTargetHealth": False}
    changes = [{"Action": "UPSERT", "ResourceRecordSet": {"Name": name, "Type": kind, "AliasTarget": alias}} for kind in ("A", "AAAA")]
    changes.append({"Action": "UPSERT", "ResourceRecordSet": {"Name": f"www.{name}", "Type": "CNAME", "TTL": 300,
                                                              "ResourceRecords": [{"Value": target}]}})
    _route53().change_resource_record_sets(HostedZoneId=zone["Id"], ChangeBatch={"Comment": "Team Manager club website", "Changes": changes})


def advance(site, domain):
    """A registration's next step: once Route 53 finishes, the tenant and the
    DNS records; a failure lets the name go. Saves and returns the domain."""
    detail = _domains().get_operation_detail(OperationId=domain["registered"]["operation_id"])
    status = detail.get("Status")
    domain = {**domain, "checked_at": common.now_ms()}
    if status in ("ERROR", "FAILED"):
        db.slugs.delete_item(Key={"slug": domain["name"]})
        domains.save(site["site_id"], {**domain, "status": "failed", "error": f"Registration failed: {detail.get('Message') or 'no reason given'}. Remove it and try another name."})
        return {**domain, "status": "failed"}
    if status != "SUCCESSFUL":
        domains.save(site["site_id"], domain)
        return domain
    tenant_id, target = domains.make_tenant(site, [domain["name"], *domain.get("extra", [])])
    domain = {**domain, "status": "pending", "tenant_id": tenant_id, "target": target}
    domains.save(site["site_id"], domain)  # the tenant first: never made twice
    _point_dns(domain["name"], target)
    return domain


def registered_names(site):
    """Every domain we registered for the club: on its website, or kept
    after leaving it (registered_domains)."""
    domain = site.get("domain") if isinstance(site.get("domain"), dict) else {}
    names = [domain["name"]] if domain.get("registered") and domain.get("name") else []
    return names + [d["name"] for d in site.get("registered_domains") or [] if isinstance(d, dict) and d.get("name")]


def set_renewing(site, on):
    """Route 53 renews the club's registered domains only while the club is
    renewed (decided 2026-12-30): off when it stops, on again when it's
    renewed. Best effort: a failure is logged, never stops the caller."""
    names = registered_names(site)
    client = _domains() if names else None
    for name in names:
        try:
            if on:
                client.enable_domain_auto_renew(DomainName=name)
            else:
                client.disable_domain_auto_renew(DomainName=name)
        except ClientError as error:
            print(f"auto-renew {'on' if on else 'off'} {name}: {error}")


def keep(site, domain, deleting):
    """A registered domain leaving the club's website stays the club's
    (handed over on request: an authorization code from Route 53); the club
    keeps a record of it. Deleting the club stops renewing it."""
    record = {**domain["registered"], "name": domain["name"], "released_at": common.now_ms()}
    if deleting:
        try:
            _domains().disable_domain_auto_renew(DomainName=domain["name"])
        except ClientError as error:
            print(f"auto-renew {domain['name']}: {error}")
        return
    kept = [*(site.get("registered_domains") or []), record]
    db.sites.update_item(Key={"site_id": site["site_id"]}, UpdateExpression="SET registered_domains = :kept",
                         ExpressionAttributeValues={":kept": kept})
