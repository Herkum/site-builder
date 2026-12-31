"""A club's website on a domain it owns (sites domains.py): connecting it
makes a CloudFront tenant, checking moves it live, removing releases it, and
the daily run deletes released tenants."""

import json
import unittest
from unittest import mock

from botocore.exceptions import ClientError

import test_handlers as th
from test_handlers import SNS, event

BOB = "bob@example.com"


class FakeCloudFront:
    """The tenant calls domains.py makes, in memory."""

    def __init__(self):
        self.tenants, self.cert, self.n = {}, {}, 0

    def list_connection_groups(self):
        return {"ConnectionGroups": [{"Id": "cg-other", "IsDefault": False, "RoutingEndpoint": "x.cloudfront.net"},
                                     {"Id": "cg-1", "IsDefault": True, "RoutingEndpoint": "d111.cloudfront.net"}]}

    def create_distribution_tenant(self, **kw):
        self.n += 1
        tid = f"dt_{self.n}"
        self.tenants[tid] = {"Id": tid, "Enabled": True, "Status": "InProgress", "Request": kw,
                             "Domains": [{"Domain": kw["Domains"][0]["Domain"], "Status": "inactive"}]}
        self.cert[tid] = "pending-validation"
        return {"DistributionTenant": self.tenants[tid], "ETag": "E1"}

    def _tenant(self, tid):
        if tid not in self.tenants:
            raise ClientError({"Error": {"Code": "EntityNotFound"}}, "GetDistributionTenant")
        return self.tenants[tid]

    def get_distribution_tenant(self, Identifier):
        return {"DistributionTenant": self._tenant(Identifier), "ETag": "E1"}

    def get_managed_certificate_details(self, Identifier):
        return {"ManagedCertificateDetails": {"CertificateStatus": self.cert[Identifier]}}

    def update_distribution_tenant(self, Id, IfMatch, Enabled):
        self._tenant(Id).update(Enabled=Enabled, Status="InProgress")

    def delete_distribution_tenant(self, Id, IfMatch):
        del self.tenants[Id]

    def go_live(self, tid):
        self.cert[tid] = "issued"
        self.tenants[tid].update(Status="Deployed", Domains=[{**self.tenants[tid]["Domains"][0], "Status": "active"}])


class DomainsBase(unittest.TestCase):
    setUp_handlers, create_club = th.HandlerTest.setUp, th.HandlerTest.create_club

    def setUp(self):
        self.setUp_handlers()
        self.cf = FakeCloudFront()
        self.domains = self.sites.domains
        self.domains._cloudfront = lambda: self.cf
        self.domains.DISTRIBUTION_ID = "EMULTI"
        self.sid, _ = self.create_club()

    def api(self, route, body=None, user=th.ALICE):
        e = event(route.split(" ")[0], user=user, body=body, site_id=self.sid)
        e["routeKey"] = route
        result = self.sites.handler(e, None)
        return result["statusCode"], json.loads(result["body"])

    def connect(self, name="www.lincolnhoops.org"):
        return self.api("PUT /sites/{site_id}/domain", {"domain": name})

    def site(self):
        return self.tables["Sites"].items[(self.sid,)]



class DomainsTest(DomainsBase):
    def test_connect_then_live(self):
        status, body = self.connect("https://WWW.LincolnHoops.org/about")
        self.assertEqual(status, 200)
        self.assertEqual((body["domain"]["name"], body["domain"]["status"], body["domain"]["target"]),
                         ("www.lincolnhoops.org", "pending", "d111.cloudfront.net"))
        request = self.cf.tenants["dt_1"]["Request"]
        self.assertEqual(request["Parameters"], [{"Name": "slug", "Value": "my-club"}])  # its folder
        self.assertEqual((request["DistributionId"], request["ConnectionGroupId"]), ("EMULTI", "cg-1"))
        self.assertEqual(request["ManagedCertificateRequest"]["ValidationTokenHost"], "cloudfront")
        self.assertEqual(self.tables["Slugs"].items[("www.lincolnhoops.org",)]["site_id"], self.sid)
        # The club GET shows it without CloudFront's ids.
        _, club = th.call(self.sites, "GET", site_id=self.sid)
        self.assertNotIn("tenant_id", club["site"]["domain"])
        self.assertEqual(club["site"]["domain_options"], {"connect": True, "register": False})  # no plan: connect only

        self.assertEqual(self.api("POST /sites/{site_id}/domain/check")[1]["domain"]["status"], "pending")
        SNS.sent.clear()
        self.cf.go_live("dt_1")
        self.assertEqual(self.api("POST /sites/{site_id}/domain/check")[1]["domain"]["status"], "live")
        self.assertTrue(any("www.lincolnhoops.org" in m["subject"] for m in SNS.sent))
        common = self.sites.common
        self.assertEqual(common.site_url("my-club", common.live_domain(self.site())), "https://www.lincolnhoops.org/")

    def test_names_and_rules(self):
        for bad in ("", "lincoln", "x.cloudfront.net", "a.team-manager.us", "team-manager.us", "has space.org", "-bad.org"):
            with mock.patch.object(self.sites.common, "SITES_DOMAIN", "team-manager.us"):
                self.assertEqual(self.connect(bad)[0], 400, bad)
        self.assertEqual(self.connect()[0], 200)
        self.assertEqual(self.connect("www.other.org")[1]["error"], "Remove the current domain first.")
        # Another club can't take it.
        other, _ = self.create_club(slug="other")
        self.sid, mine = other, self.sid
        self.assertEqual(self.connect()[0], 409)
        self.sid = mine
        # Only Admins.
        th.call(self.staff, "POST", body={"email": BOB, "name": "Bob", "roles": ["site_builder"]}, site_id=self.sid)
        self.assertEqual(self.api("DELETE /sites/{site_id}/domain", user=BOB)[0], 403)

    def test_plan_gate(self):
        self.site()["plan"] = {"plan_id": "p1", "name": "Basic", "limits": {**self.sites.common.PLAN_LIMITS, "own_domain": "register"}}
        status, body = self.connect()
        self.assertEqual(status, 403)
        self.assertIn("own domain", body["error"])
        for how in ("connect", "either"):
            self.site()["plan"]["limits"]["own_domain"] = how
            self.assertTrue(self.domains.allowed(self.site()))
        self.domains.DISTRIBUTION_ID = ""
        self.assertEqual(self.connect()[1]["error"], "Own domains aren't set up yet.")

    def test_remove_releases_it_and_daily_deletes_the_tenant(self):
        self.connect()
        self.assertEqual(self.api("DELETE /sites/{site_id}/domain")[0], 204)
        self.assertNotIn("domain", self.site())
        row = self.tables["Slugs"].items[("www.lincolnhoops.org",)]
        self.assertEqual((row["released"], row["tenant_id"], self.cf.tenants["dt_1"]["Enabled"]), (True, "dt_1", False))
        scan = self.sites._scan
        self.assertEqual(self.domains.daily(scan)["deleted"], 0)  # still disabling
        self.cf.tenants["dt_1"]["Status"] = "Deployed"
        self.assertEqual(self.domains.daily(scan)["deleted"], 1)
        self.assertEqual(self.cf.tenants, {})
        self.assertNotIn(("www.lincolnhoops.org",), self.tables["Slugs"].items)
        self.assertEqual(self.connect()[0], 200)  # free again

    def test_daily_checks_pending_and_deleting_the_club_releases(self):
        self.connect()
        self.cf.go_live("dt_1")
        self.assertEqual(self.domains.daily(self.sites._scan)["checked"], 1)
        self.assertEqual(self.site()["domain"]["status"], "live")
        self.assertEqual(th.call(self.sites, "DELETE", site_id=self.sid)[0], 204)
        self.assertTrue(self.tables["Slugs"].items[("www.lincolnhoops.org",)]["released"])


class FakeRoute53Domains:
    def __init__(self):
        self.taken, self.registered, self.ops, self.renewing = {"lincolnhoops.com"}, [], {}, set()

    def list_prices(self, Tld):
        price = {"com": 15.0, "org": 15.0, "net": 17.0}[Tld]
        return {"Prices": [{"Name": Tld, "RegistrationPrice": {"Price": price}, "RenewalPrice": {"Price": price}}]}

    def check_domain_availability(self, DomainName):
        return {"Availability": "UNAVAILABLE" if DomainName in self.taken else "AVAILABLE"}

    def register_domain(self, **kw):
        self.registered.append(kw)
        self.taken.add(kw["DomainName"])
        self.renewing.add(kw["DomainName"])
        self.ops["op-1"] = "IN_PROGRESS"
        return {"OperationId": "op-1"}

    def get_operation_detail(self, OperationId):
        return {"Status": self.ops[OperationId], "Message": "Registrar said no"}

    def disable_domain_auto_renew(self, DomainName):
        self.renewing.discard(DomainName)

    def get_domain_suggestions(self, DomainName, SuggestionCount, OnlyAvailable):
        label = DomainName.rpartition(".")[0]
        names = [f"{label}.org", f"{label}club.com", f"{label}.io", f"go{label}.net", "lincolnhoops.com"]
        return {"SuggestionsList": [{"DomainName": n, "Availability": "AVAILABLE"} for n in names if n not in self.taken][:SuggestionCount]}


class FakeRoute53:
    def __init__(self):
        self.changes = []

    def list_hosted_zones_by_name(self, DNSName, MaxItems):
        return {"HostedZones": [{"Id": "/hostedzone/Z1", "Name": f"{DNSName}."}]}

    def change_resource_record_sets(self, HostedZoneId, ChangeBatch):
        self.changes.append((HostedZoneId, ChangeBatch["Changes"]))


# Club Info's address, in parts: the owner itself is the club's organization,
# with Club Info's email and phone, and the person registering as contact.
CONTACT = {"address": "1 Main St", "city": "Lincoln", "state": "ne", "zip": "68501"}


class RegisterDomainTest(DomainsBase):
    def setUp(self):
        super().setUp()
        self.r53d, self.r53 = FakeRoute53Domains(), FakeRoute53()
        buy = self.sites.domain_buy
        buy._domains, buy._route53 = (lambda: self.r53d), (lambda: self.r53)
        self.site()["plan"] = {"plan_id": "p1", "name": "Plus", "limits": {**self.sites.common.PLAN_LIMITS, "own_domain": "either"}}
        self.site()["info"] = {"email": "info@lincolnhoops.org", "phone": "(555) 123-4567"}
        self.site()["entity_id"] = "e1"
        self.tables["ClubEntities"].items[("e1",)] = {"entity_id": "e1", "name": "Lincoln Hoops", "kind": "nonprofit"}
        self.tables["Staff"].items[(self.sid, th.ALICE)]["name"] = "Ann Lee"

    def register(self, name="lincolnhoops.org", **extra):
        return self.api("POST /sites/{site_id}/domain/register", {"domain": name, "contact": CONTACT, "agree": True, **extra})

    def test_search_register_then_live(self):
        status, body = self.api("POST /sites/{site_id}/domain/search", {"name": "Lincoln Hoops"})
        self.assertEqual(status, 200)
        self.assertEqual([(r["name"], r["available"], r["price_cents"]) for r in body["results"]],
                         [("lincolnhoops.com", False, 1500), ("lincolnhoops.org", True, 1500), ("lincolnhoops.net", True, 1700)])
        # Similar free names: our endings only, none shown twice.
        self.assertEqual([(r["name"], r["price_cents"], r["suggested"]) for r in body["suggestions"]],
                         [("lincolnhoopsclub.com", 1500, True), ("golincolnhoops.net", 1700, True)])
        status, body = self.register()
        self.assertEqual((status, body["domain"]["status"]), (200, "registering"))
        sent = self.r53d.registered[0]
        self.assertEqual(sent["RegistrantContact"]["OrganizationName"], "Lincoln Hoops")  # the club's organization owns it
        self.assertEqual((sent["RegistrantContact"]["ContactType"], sent["RegistrantContact"]["Email"], sent["RegistrantContact"]["LastName"]),
                         ("ASSOCIATION", "info@lincolnhoops.org", "Lee"))  # Club Info's email; the person registering
        self.assertEqual((sent["RegistrantContact"]["PhoneNumber"], sent["RegistrantContact"]["State"]), ("+1.5551234567", "NE"))
        self.assertTrue(sent["AutoRenew"] and sent["PrivacyProtectRegistrantContact"])
        # Still registering: nothing else happens yet.
        self.assertEqual(self.api("POST /sites/{site_id}/domain/check")[1]["domain"]["status"], "registering")
        self.assertEqual(self.api("DELETE /sites/{site_id}/domain")[0], 409)
        # Done: the tenant (the domain and www.) and the DNS records.
        self.r53d.ops["op-1"] = "SUCCESSFUL"
        self.assertEqual(self.api("POST /sites/{site_id}/domain/check")[1]["domain"]["status"], "pending")
        self.assertEqual([d["Domain"] for d in self.cf.tenants["dt_1"]["Request"]["Domains"]], ["lincolnhoops.org", "www.lincolnhoops.org"])
        zone, changes = self.r53.changes[0]
        self.assertEqual(zone, "/hostedzone/Z1")
        self.assertEqual([(c["ResourceRecordSet"]["Name"], c["ResourceRecordSet"]["Type"]) for c in changes],
                         [("lincolnhoops.org", "A"), ("lincolnhoops.org", "AAAA"), ("www.lincolnhoops.org", "CNAME")])
        self.cf.go_live("dt_1")
        self.assertEqual(self.api("POST /sites/{site_id}/domain/check")[1]["domain"]["status"], "live")
        # Removing keeps it the club's; deleting the club stops renewing.
        self.assertEqual(self.api("DELETE /sites/{site_id}/domain")[0], 204)
        self.assertEqual(self.site()["registered_domains"][0]["name"], "lincolnhoops.org")
        self.assertIn("lincolnhoops.org", self.r53d.renewing)

    def test_rules(self):
        self.assertEqual(self.register("lincolnhoops.com")[1]["error"], "That name was just taken. Search again.")
        self.assertEqual(self.register("lincolnhoops.us")[0], 400)
        self.assertEqual(self.register(agree=False)[0], 400)
        for bad in ({"state": "Nebraska"}, {"zip": "x"}, {"address": ""}):
            self.assertEqual(self.api("POST /sites/{site_id}/domain/register",
                                      {"domain": "lincolnhoops.org", "contact": {**CONTACT, **bad}, "agree": True})[0], 400, bad)
        self.tables["Staff"].items[(self.sid, th.ALICE)]["name"] = "Ann"
        self.assertEqual(self.register()[0], 400)  # a first and last name for the contact
        self.tables["Staff"].items[(self.sid, th.ALICE)]["name"] = "Ann Lee"
        self.site()["info"] = {"phone": "(555) 123-4567"}
        self.assertEqual(self.register()[0], 409)  # Club Info's email: the registrar's confirmation goes there
        self.site()["info"] = {"email": "info@lincolnhoops.org", "phone": "(555) 123-4567"}
        # A plan that only connects, or no plan: no registering (we'd pay).
        self.site()["plan"]["limits"]["own_domain"] = "connect"
        self.assertEqual(self.register()[0], 403)
        del self.site()["plan"]
        self.assertEqual(self.register()[0], 403)
        self.assertEqual(self.r53d.registered, [])

    def test_failed_registration_lets_the_name_go_and_deleting_stops_renewing(self):
        self.register()
        self.r53d.ops["op-1"] = "FAILED"
        body = self.api("POST /sites/{site_id}/domain/check")[1]["domain"]
        self.assertEqual(body["status"], "failed")
        self.assertNotIn(("lincolnhoops.org",), self.tables["Slugs"].items)
        self.assertEqual(self.api("DELETE /sites/{site_id}/domain")[0], 204)
        # A live registered domain: deleting the club stops renewing it.
        self.r53d.ops["op-1"] = "SUCCESSFUL"
        self.r53d.taken.discard("lincolnhoops.net")
        self.register("lincolnhoops.net")
        self.r53d.ops["op-1"] = "SUCCESSFUL"
        self.api("POST /sites/{site_id}/domain/check")
        self.assertEqual(th.call(self.sites, "DELETE", site_id=self.sid)[0], 204)
        self.assertNotIn("lincolnhoops.net", self.r53d.renewing)


class RootLinksTest(unittest.TestCase):
    def test_typed_links_start_at_the_root(self):
        th.install_fakes()
        publish = th.load_handler("publish")
        root = publish._root_links
        self.assertEqual(root({"url": "/club/register/", "n": 3, "list": ["/club", "/clubs/x/", "https://a.org/club/"]}, "club"),
                         {"url": "/register/", "n": 3, "list": ["/", "/clubs/x/", "https://a.org/club/"]})
        self.assertEqual(root("See [us](/club/about/) or <a href=\"/club/news/\">news</a>", "club"),
                         "See [us](/about/) or <a href=\"/news/\">news</a>")
        self.assertEqual(root("/club/club/", "club"), "/club/")  # a page named like the club


if __name__ == "__main__":
    unittest.main()
