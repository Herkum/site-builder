"""python3 -m unittest discover -s club-manager/backend/tests (from the repo root)

The existing Club Manager tests (backend/tests), run against the copy in
club-manager/backend (club-manager/architecture.md, step 4). No test is
copied: each class here is an existing one whose Club Manager routes (ROUTES)
go to the copied handler, and everything else to the sites handler, as API
Gateway will route them after the switch-over. Nearly every test makes its
club with POST /sites, so whole classes run. Both suites must pass.
"""
import os
import re
import sys
import types
import unittest
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend", "tests"))

import test_handlers as th  # noqa: E402
import test_manager as tm  # noqa: E402
import test_plan_limits as tl  # noqa: E402
import test_purchases as tp  # noqa: E402
import test_registrations as tr  # noqa: E402
import test_workflows as tw  # noqa: E402

# The routes the copy serves (the same list as infra/api.tf's "club_manager").
ROUTES = re.compile(r"^GET /plans$|^[A-Z]+ /purchases|^[A-Z]+ /manager/|^[A-Z]+ /entities/|^POST /sites$")
REACHED = set()


def is_club_manager(event):
    return bool(ROUTES.search(event.get("routeKey", "")))


class Both:
    """A module of the sites handler (purchases, common...) and the copy's
    module of the same name: reading goes to the sites one, a patch to both."""

    def __init__(self, sites, copy):
        object.__setattr__(self, "_pair", (sites, copy))

    def __getattr__(self, name):
        return pair(getattr(self._pair[0], name), getattr(self._pair[1], name, None))

    def __setattr__(self, name, value):
        for module in self._pair:
            setattr(module, name, value)

    def __delattr__(self, name):
        for module in self._pair:
            if name in vars(module):
                delattr(module, name)


def pair(value, other):
    """`value`, or Both when it's a module the copy has its own of
    (self.sites.purchases.domain_buy...)."""
    if isinstance(value, types.ModuleType) and isinstance(other, types.ModuleType) and other is not value:
        return Both(value, other)
    return value


class Router:
    """Stands in for the sites handler module: Club Manager routes go to the
    copy. Reading goes to the sites module (a module both have: Both); a
    patch goes to both, where the copy has the name too."""

    def __init__(self, sites, copy, counter):
        object.__setattr__(self, "_sites", sites)
        object.__setattr__(self, "_copy", copy)
        object.__setattr__(self, "_counter", counter)
        object.__setattr__(self, "_deleted", set())

    def handler(self, event, context):
        if is_club_manager(event):
            self._counter.append(event["routeKey"])
            REACHED.add(event["routeKey"])
            return self._copy.handler(event, context)
        return self._sites.handler(event, context)

    def __getattr__(self, name):
        return pair(getattr(self._sites, name), getattr(self._copy, name, None))

    def __setattr__(self, name, value):
        # mock.patch puts a name back by deleting then setting it: set it on
        # the copy again too, if the copy had it.
        setattr(self._sites, name, value)
        if hasattr(self._copy, name) or name in self._deleted:
            setattr(self._copy, name, value)
            self._deleted.discard(name)

    def __delattr__(self, name):
        delattr(self._sites, name)
        if hasattr(self._copy, name):
            delattr(self._copy, name)
            self._deleted.add(name)


def shared_with(sites):
    """The sites handler's `common` (and its `constants`) for the copy."""
    return {"common": sites.common, "constants": sys.modules["constants"]}


class OnTheCopy:
    """Mixed in before an existing test class."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.copy_calls = []

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        if not cls.copy_calls:
            raise AssertionError(f"{cls.__name__} never reached the copy")

    def route(self, *args, **kwargs):
        """WorkflowTest.route("sites", ...) loads a fresh handler: a Club
        Manager route loads a fresh copy instead. (ManagerTest's route takes
        the handler, so goes through the Router.)"""
        if args and args[0] == "sites" and ROUTES.search(f"{args[1]} {args[2]}"):
            type(self).copy_calls.append(f"{args[1]} {args[2]}")
            REACHED.add(f"{args[1]} {args[2]}")
            handler = th.load_handler("club_manager", reuse=shared_with(self.sites))
            with mock.patch.object(th, "load_handler", lambda name: handler):
                return super().route(*args, **kwargs)
        return super().route(*args, **kwargs)

    def setUp(self):
        super().setUp()
        # From club-manager/backend (th.COMPONENTS), with the sites handler's
        # `common`: the same file, so the same errors and patches.
        copy = th.load_handler("club_manager", reuse=shared_with(self.sites))
        self.sites = Router(self.sites, copy, type(self).copy_calls)


class HandlerOnCopy(OnTheCopy, th.HandlerTest):
    pass


class ClubManagerWorkflowOnCopy(OnTheCopy, tw.ClubManagerWorkflow):
    pass


class PlatformAdminWorkflowOnCopy(OnTheCopy, tw.PlatformAdminWorkflow):
    pass  # an organization's own Club Managers (POST/DELETE /entities/...)


class PurchasesOnCopy(OnTheCopy, tp.PurchasesTest):
    pass


class PlansOnCopy(OnTheCopy, tp.PlansTest):
    pass


class ApprovalOnCopy(OnTheCopy, tp.ApprovalTest):
    pass


class CodesOnCopy(OnTheCopy, tp.CodesTest):
    pass


class OptionsOnCopy(OnTheCopy, tp.OptionsTest):
    pass


class ManagerOnCopy(OnTheCopy, tm.ManagerTest):
    pass


class PlanLimitsOnCopy(OnTheCopy, tl.PlanLimitsTest):
    pass


class RegistrationOnCopy(OnTheCopy, tr.RegistrationTest):
    pass


WHOLE = (HandlerOnCopy, ClubManagerWorkflowOnCopy, PlatformAdminWorkflowOnCopy, PurchasesOnCopy, PlansOnCopy, ApprovalOnCopy, CodesOnCopy, OptionsOnCopy,
         ManagerOnCopy, PlanLimitsOnCopy)
SOME = {RegistrationOnCopy: ["test_club_managers_pay_for_clubs_and_manage_admins_only"]}


class EveryRouteReached(unittest.TestCase):
    """Runs last (load_tests): every route of the copy was called."""

    def test_every_route_reached(self):
        with open(os.path.join(ROOT, "club-manager", "backend", "handler.py")) as f:
            routes = set(re.findall(r'@api\.route\("([^"]+)"', f.read()))
        self.assertEqual(len(routes), 13)
        self.assertTrue(all(ROUTES.search(r) for r in routes), "a route ROUTES doesn't send to the copy")
        self.assertEqual(sorted(routes - REACHED), [], "routes no test called")


def load_tests(loader, tests, pattern):
    suite = unittest.TestSuite()
    for cls in WHOLE:
        suite.addTests(loader.loadTestsFromTestCase(cls))
    for cls, names in SOME.items():
        for name in names:
            suite.addTest(cls(name))
    suite.addTest(EveryRouteReached("test_every_route_reached"))
    return suite
