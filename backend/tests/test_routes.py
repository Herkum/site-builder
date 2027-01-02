"""Every route API Gateway sends (infra/api.tf) is one its Lambda has
(common.Api), and the other way round."""
import os
import re
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(__file__))
import test_handlers as th  # noqa: E402

API_TF = os.path.join(os.path.dirname(__file__), "..", "..", "infra", "api.tf")
# Routes moved to a component's Lambda whose old code is still there:
# {old Lambda: (new Lambdas)}. Each component's step 6 (platform-admin/ and
# club-manager/architecture.md) deletes the sites Lambda's old code and its entry.
MOVED_FROM = {"sites": ("platform", "club_manager")}


def gateway_routes():
    """{function: {route key}} from api.tf's `routes` and `public_routes`."""
    with open(API_TF) as f:
        found = re.findall(r'^    "([A-Z]+ /[^"]*)"\s*= "(\w+)"$', f.read(), re.M)
    routes = {}
    for key, function in found:
        routes.setdefault(function, set()).add(key)
    return routes


class RoutesTest(unittest.TestCase):
    def setUp(self):
        th.install_fakes()
        env = mock.patch.dict(os.environ, {"SIGNIN_ORIGINS": "https://app.example"})
        env.start()
        self.addCleanup(env.stop)

    def test_lambdas_have_exactly_api_gateways_routes(self):
        routes = gateway_routes()
        self.assertGreater(len(routes), 20)
        for function, keys in routes.items():
            with self.subTest(function):
                # Until they're removed (step 6), the old code keeps the routes moved away.
                moved = set().union(*(routes.get(to, set()) for to in MOVED_FROM.get(function, ())))
                self.assertEqual(set(th.load_handler(function).api.routes), keys | moved)

    def test_public_routes(self):
        """The only routes without a sign-in."""
        public = set()
        for function in gateway_routes():
            handler = th.load_handler(function)
            public |= {key for key, (_fn, who) in handler.api.routes.items() if who == handler.common.PUBLIC}
        self.assertEqual(public, {"POST /unsubscribe", "POST /signin", "GET /plans", "POST /stripe/webhook"})


if __name__ == "__main__":
    unittest.main()
