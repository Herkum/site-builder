"""python3 -m unittest discover -s club-manager/backend/tests (from the repo root)

Until the switch-over the app runs backend/functions/sites; the files here
are copies of its Club Manager parts (club-manager/architecture.md, step 4).
Each definition in handler.py and manager.py must match its original, and
manager.py has every one but the daily job's (limits_daily, _amount), which
the sites Lambda keeps. Change both, or this fails. Reads text only.
"""
import ast
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
SITES = ROOT / "backend" / "functions" / "sites"
HERE = ROOT / "club-manager" / "backend"
# The copy's routes: the same pattern as tests/test_club_manager.py's ROUTES.
ROUTES = re.compile(r"^GET /plans$|^[A-Z]+ /purchases|^[A-Z]+ /manager/|^[A-Z]+ /entities/|^POST /sites$")
KEPT_BY_SITES = {"limits_daily", "_amount"}


def definitions(path):
    """Top-level functions and assignments by name, with the comment lines above."""
    text = path.read_text()
    lines = text.split("\n")
    found = {}
    for node in ast.parse(text).body:
        if isinstance(node, ast.FunctionDef):
            names = [node.name]
        elif isinstance(node, ast.Assign):
            names = [e.id for t in node.targets for e in (t.elts if isinstance(t, ast.Tuple) else [t]) if isinstance(e, ast.Name)]
        else:
            continue
        start = min([d.lineno for d in getattr(node, "decorator_list", [])] + [node.lineno]) - 1
        while start > 0 and lines[start - 1].startswith("#"):
            start -= 1
        for name in names:
            found[name] = "\n".join(lines[start:node.end_lineno])
    return found


def routes(path):
    return sorted(r for r in re.findall(r'@api\.route\("([^"]+)"', path.read_text()) if ROUTES.search(r))


class CopiesMatchTheSitesLambda(unittest.TestCase):
    def test_each_definition_matches_its_original(self):
        for name in ("handler.py", "manager.py"):
            theirs = definitions(SITES / name)
            for key, text in definitions(HERE / name).items():
                if key == "handler" and name == "handler.py":
                    continue  # `handler = api`, at the end of both
                with self.subTest(f"{name} {key}"):
                    self.assertIn(key, theirs, f"{key} isn't in sites/{name}")
                    self.assertEqual(text, theirs[key])

    def test_manager_has_all_but_the_daily_job(self):
        self.assertEqual(set(definitions(SITES / "manager.py")) - set(definitions(HERE / "manager.py")), KEPT_BY_SITES)

    def test_the_same_club_manager_routes(self):
        self.assertEqual(routes(HERE / "handler.py"), routes(SITES / "handler.py"))
        self.assertEqual(len(routes(HERE / "handler.py")), 13)
        every = re.findall(r'@api\.route\("([^"]+)"', (HERE / "handler.py").read_text())
        self.assertEqual(sorted(every), routes(HERE / "handler.py"))  # nothing else


if __name__ == "__main__":
    unittest.main()
