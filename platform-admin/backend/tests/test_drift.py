"""python3 -m unittest discover -s platform-admin/backend/tests (from the repo root)

Until the switch-over the app runs backend/functions/sites; the files here
are copies of its Platform Admin parts (platform-admin/architecture.md,
step 4). Each definition must match its original, except that a call to
another module's Platform Admin only function goes to its admin_ module
(`admin_plans.create` for `plans.create`). settings.py is copied whole.
Change both, or this fails. Reads text only.
"""
import ast
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
SITES = ROOT / "backend" / "functions" / "sites"
HERE = ROOT / "platform-admin" / "backend"
ADMIN = re.compile(r"(?<![\w.])admin_(\w+)\.")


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


def copies():
    yield "handler.py", "handler.py"
    for path in sorted(HERE.glob("admin_*.py")):
        yield path.name, path.name.removeprefix("admin_")


class CopiesMatchTheSitesLambda(unittest.TestCase):
    def test_each_definition_matches_its_original(self):
        for copy, original in copies():
            theirs = definitions(SITES / original)
            for name, text in definitions(HERE / copy).items():
                if name == "handler" and copy == "handler.py":
                    continue  # `handler = api`, at the end of both
                with self.subTest(f"{copy} {name}"):
                    self.assertIn(name, theirs, f"{name} isn't in sites/{original}")
                    self.assertEqual(ADMIN.sub(r"\1.", text), theirs[name])

    def test_settings_is_copied_whole(self):
        lines = (HERE / "settings.py").read_text().split("\n")
        self.assertTrue(lines[0].startswith("# COPY of "))
        self.assertEqual("\n".join(lines[2:]), (SITES / "settings.py").read_text())  # less the two COPY lines

    def test_the_same_platform_routes(self):
        route = re.compile(r'@api\.route\("([A-Z]+ /platform[^"]*)"')
        self.assertEqual(sorted(route.findall((HERE / "handler.py").read_text())),
                         sorted(route.findall((SITES / "handler.py").read_text())))
        self.assertEqual(len(route.findall((HERE / "handler.py").read_text())), 22)


if __name__ == "__main__":
    unittest.main()
