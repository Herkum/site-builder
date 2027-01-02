"""python3 -m unittest discover -s platform-admin/backend/tests (from the repo root)

The existing Platform Admin tests (backend/tests), run against the copy in
platform-admin/backend (platform-admin/architecture.md, step 4). No test is
copied: each class here is an existing one whose `/platform` calls go to the
copied handler, and everything else to the sites handler, as API Gateway
will route them after the switch-over. Both suites must pass.
"""
import inspect
import os
import sys
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend", "tests"))

import test_handlers as th  # noqa: E402
import test_manager as tm  # noqa: E402
import test_purchases as tp  # noqa: E402
import test_workflows as tw  # noqa: E402

def is_platform(event):
    return event.get("routeKey", "").split(" ", 1)[-1].startswith("/platform")


class Router:
    """Stands in for the sites handler module: `/platform` routes go to the
    copy. Reading goes to the sites module; a patch goes to both, where the
    copy has the name too."""

    def __init__(self, sites, copy, counter):
        object.__setattr__(self, "_sites", sites)
        object.__setattr__(self, "_copy", copy)
        object.__setattr__(self, "_counter", counter)

    def handler(self, event, context):
        if is_platform(event):
            self._counter.append(event["routeKey"])
            return self._copy.handler(event, context)
        return self._sites.handler(event, context)

    def __getattr__(self, name):
        return getattr(self._sites, name)

    def __setattr__(self, name, value):
        setattr(self._sites, name, value)
        if hasattr(self._copy, name):
            setattr(self._copy, name, value)

    def __delattr__(self, name):
        delattr(self._sites, name)
        if hasattr(self._copy, name):
            delattr(self._copy, name)


class OnTheCopy:
    """Mixed in before an existing test class."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.platform_calls = []

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        if not cls.platform_calls:
            raise AssertionError(f"{cls.__name__} never reached the copy")

    def setUp(self):
        super().setUp()
        copy = th.load_handler("platform")  # from platform-admin/backend (th.COMPONENTS)
        self.sites = Router(self.sites, copy, type(self).platform_calls)


# Whole classes: every test in them is about Platform Admin.
class PlatformAdminWorkflowOnCopy(OnTheCopy, tw.PlatformAdminWorkflow):
    pass


class PlansOnCopy(OnTheCopy, tp.PlansTest):
    pass


class ApprovalOnCopy(OnTheCopy, tp.ApprovalTest):
    pass


class CodesOnCopy(OnTheCopy, tp.CodesTest):
    pass


class OptionsOnCopy(OnTheCopy, tp.OptionsTest):
    pass


# Big classes: only their tests that call a /platform route.
class HandlerOnCopy(OnTheCopy, th.HandlerTest):
    pass


class PurchasesOnCopy(OnTheCopy, tp.PurchasesTest):
    pass


class ManagerOnCopy(OnTheCopy, tm.ManagerTest):
    pass


class ClubManagerWorkflowOnCopy(OnTheCopy, tw.ClubManagerWorkflow):
    pass


WHOLE = (PlatformAdminWorkflowOnCopy, PlansOnCopy, ApprovalOnCopy, CodesOnCopy, OptionsOnCopy)
SOME = (HandlerOnCopy, PurchasesOnCopy, ManagerOnCopy, ClubManagerWorkflowOnCopy)


def platform_helpers(cls):
    """The class's own helpers that call a /platform route (`platform`, `plat`, `addon`...)."""
    return [name for name, f in inspect.getmembers(cls, inspect.isfunction)
            if not name.startswith("test") and "/platform" in inspect.getsource(f)]


def touches_platform(cls, name):
    source = inspect.getsource(getattr(cls, name))
    helpers = {"platform", "plat", *platform_helpers(cls)}  # plat takes the route as an argument
    return "/platform" in source or any(f"self.{h}(" in source for h in helpers)


def load_tests(loader, tests, pattern):
    suite = unittest.TestSuite()
    for cls in WHOLE:
        suite.addTests(loader.loadTestsFromTestCase(cls))
    for cls in SOME:
        for name in loader.getTestCaseNames(cls):
            if touches_platform(cls, name):
                suite.addTest(cls(name))
    return suite
