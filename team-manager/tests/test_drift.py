"""python3 -m unittest discover -s team-manager/tests (from the repo root)

Every Lambda team-manager/copies.json lists is copied whole to its sub-part's
backend/<name>/ folder: the same .py files, each its original word for word
under a two-line COPY header. Until step 6 deletes the originals: change
both, or this fails. common/tools/copy_component.py wrote them. Reads text
only.
"""
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
MANIFEST = json.loads((ROOT / "team-manager" / "copies.json").read_text())


def py_files(folder):
    return sorted(p.name for p in folder.glob("*.py")) if folder.is_dir() else []


class LambdaCopies(unittest.TestCase):
    def test_every_lambda_is_copied_whole(self):
        for part, spec in MANIFEST["parts"].items():
            here = ROOT / "team-manager" / part / "backend"
            folders = sorted(p.name for p in here.iterdir() if p.is_dir() and p.name != "__pycache__") if here.is_dir() else []
            self.assertEqual(folders, sorted(spec["backend"]), part)
            for name in spec["backend"]:
                original, copy = ROOT / "backend" / "functions" / name, here / name
                with self.subTest(part=part, name=name):
                    self.assertTrue(py_files(original))
                    self.assertEqual(py_files(copy), py_files(original))
                    for file in py_files(original):
                        lines = (copy / file).read_text().split("\n")
                        self.assertTrue(lines[0].startswith(f"# COPY of backend/functions/{name}/{file} "), file)
                        self.assertEqual("\n".join(lines[2:]), (original / file).read_text(), f"{name}/{file}")

    def test_a_part_switches_only_with_its_copies(self):
        for part, spec in MANIFEST["parts"].items():
            with self.subTest(part=part):
                self.assertIsInstance(spec["switched"], bool)
                if spec["switched"]:
                    for name in spec["backend"]:
                        self.assertTrue((ROOT / "team-manager" / part / "backend" / name / "handler.py").exists(), name)


if __name__ == "__main__":
    unittest.main()
