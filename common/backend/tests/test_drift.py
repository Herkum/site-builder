"""python3 -m unittest discover -s common/backend/tests (from the repo root)

Each module here is a copy of the sites Lambda's (backend/functions/sites),
which the app still uses (common/README.md). Until the switch-over each must
match its original exactly, less the Platform Admin only functions listed in
LEFT_OUT (step 3 of platform-admin/architecture.md) and the imports only they
used; an extract (EXTRACTS, e.g. clubs.py from the handler) must hold the
same definitions as its original: change both, or this fails. Reads text only; imports no Lambda code.
"""
import ast
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
ORIGINALS = ROOT / "backend" / "functions" / "sites"
COPIES = ROOT / "common" / "backend"

# Platform Admin only (common/tools/callgraph.py): they go to platform-admin/backend.
LEFT_OUT = {
    "plans": ["_clean", "_sales", "create", "delete", "ids", "overview", "reorder", "update"],
    "codes": ["_clean", "_rows", "_view", "_whole", "create", "overview", "state", "update"],
    "prices": ["_cents", "_part", "save"],
    "entities": ["delete", "ensure_all", "update"],
    "purchases": ["_reason", "_scan_purchases", "_waiting", "_year_still_payable", "approve",
                  "club_history", "decline", "grant", "paid_offline", "platform_overview"],
    "addons": ["ids", "overview"],
    "domains": [],
    "domain_buy": [],
    "visits": [],
}
UNUSED_IMPORTS = {"plans": ["import uuid"]}  # only a left-out function used it

# Definitions copied out of a module into one of their own: file -> (original, names).
EXTRACTS = {
    "clubs": ("handler", ["THEME_KEYS", "THEME_TEXT_LIMITS", "_clean_theme", "_block", "_club_template", "_new_club"]),
}


def definition(text, name):
    """A top-level function or assignment by name, with the comment lines above it."""
    lines = text.split("\n")
    for node in ast.parse(text).body:
        names = [node.name] if isinstance(node, ast.FunctionDef) else [
            t.id for t in getattr(node, "targets", []) if isinstance(t, ast.Name)]
        if name in names:
            start = node.lineno - 1
            while start > 0 and lines[start - 1].startswith("#"):
                start -= 1
            return "\n".join(lines[start:node.end_lineno])
    raise AssertionError(f"{name} not found")


def without(text, names):
    """The module less those top-level functions, each with the comment
    lines above it and the blank lines after it."""
    lines = text.split("\n")
    cuts = []
    for node in ast.parse(text).body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            start = min([d.lineno for d in node.decorator_list] + [node.lineno]) - 1
            while start > 0 and lines[start - 1].startswith("#"):
                start -= 1
            end = node.end_lineno
            while end < len(lines) and lines[end] == "":
                end += 1
            cuts.append((start, end))
    missing = set(names) - {n.name for n in ast.parse(text).body if isinstance(n, ast.FunctionDef)}
    if missing:
        raise AssertionError(f"not in the original any more, update LEFT_OUT: {sorted(missing)}")
    for start, end in sorted(cuts, reverse=True):
        del lines[start:end]
    return lines


class CopiesMatchOriginals(unittest.TestCase):
    def test_every_module_listed_has_a_copy(self):
        self.assertEqual(sorted(p.stem for p in COPIES.glob("*.py")), sorted([*LEFT_OUT, *EXTRACTS]))

    def test_each_copy_matches_its_original(self):
        for mod, names in LEFT_OUT.items():
            with self.subTest(mod):
                wanted = without((ORIGINALS / f"{mod}.py").read_text(), names)
                for line in UNUSED_IMPORTS.get(mod, []):
                    at = wanted.index(line)
                    del wanted[at:at + (2 if wanted[at + 1] == "" else 1)]
                copy = [line for line in (COPIES / f"{mod}.py").read_text().split("\n")
                        if not line.startswith(("# COPY of ", "# both until the switch-over", "# Left out, Platform Admin only"))]
                self.assertEqual(copy, wanted, f"common/backend/{mod}.py differs from its original")

    def test_each_extract_matches_its_original(self):
        for file, (original, names) in EXTRACTS.items():
            copy = (COPIES / f"{file}.py").read_text()
            source = (ORIGINALS / f"{original}.py").read_text()
            for name in names:
                with self.subTest(f"{file}.{name}"):
                    self.assertEqual(definition(copy, name), definition(source, name))
            defined = {n.name for n in ast.parse(copy).body if isinstance(n, ast.FunctionDef)} | {
                t.id for n in ast.parse(copy).body if isinstance(n, ast.Assign) for t in n.targets}
            self.assertEqual(defined, set(names), f"{file}.py holds definitions not listed in EXTRACTS")


if __name__ == "__main__":
    unittest.main()
