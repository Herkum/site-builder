"""Copy a component's files out of frontend/ and backend/, and switch the app
over to the copies (the refactor's steps 2, 4 and 5; team-manager/architecture.md).

    python3 common/tools/copy_component.py team-manager/copies.json PART copy
    python3 common/tools/copy_component.py team-manager/copies.json PART switch

The manifest names each part's files: frontend files under frontend/src/
(copied to <component>/<part>/frontend/, less the frontend/src/ and
components/ folders) and backend Lambdas (backend/functions/<name>/*.py,
copied whole to <component>/<part>/backend/<name>/).

copy: writes the copies, each with a two-line COPY header, the rest word
for word but for relative import paths, which are made to point from the
copy's folder: at the copy of a file moved by this part or an earlier one in
the manifest, else at the original. Never changes an existing file.

switch: rewrites the import paths of every other frontend file (the editor's,
the scripts' and unit tests', the component folders'), so those that pointed at an original
of this part (or an earlier one) point at its copy. Originals of any copy stay
untouched until step 6 deletes them. Lambdas switch in infra/lambda.tf's
function_sources, by hand.

Both check every relative import resolves to a file, and print what they did.
"""

import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = "frontend/src/"
# Static imports, re-exports, side-effect imports and import() calls.
IMPORT = re.compile(r"""((?:\bfrom|^import|\bimport\()\s*)(["'])(\.{1,2}/[^"']*)\2""", re.M)
COPY_LINE = re.compile(r"^(?://|#) COPY of (\S+?)[:,\s]", re.M)
# Folders whose frontend files may import a moved original (switch).
SCANNED = ["frontend/src", "frontend/scripts", "common/frontend", "platform-admin/frontend",
           "club-manager/frontend", "team-manager"]

JS_HEADER = ("// COPY of {orig} ({doc}): the app builds\n"
             "// from this copy; change both until step 6 deletes the original ({test}).\n")
PY_HEADER = ("# COPY of {orig} ({doc}): the Lambda is\n"
             "# packed from this copy; change both until step 6 deletes the original ({test}).\n")


def load(manifest):
    with open(os.path.join(ROOT, manifest)) as f:
        data = json.load(f)
    return os.path.dirname(manifest), data


def frontend_copy(component, part, orig):
    rel = orig[len(SRC):]
    rel = rel.removeprefix("components/")
    return f"{component}/{part}/frontend/{rel}"


def moved_files(component, data, through):
    """{original: copy} for the frontend files of every part up to `through`."""
    moved = {}
    for part, spec in data["parts"].items():
        for orig in spec.get("frontend", []):
            moved[orig] = frontend_copy(component, part, orig)
        if part == through:
            return moved
    sys.exit(f"no part {through!r} in the manifest")


def resolve(importer, spec):
    path = spec.split("?")[0]
    return os.path.normpath(os.path.join(os.path.dirname(importer), path))


def relative(importer, target, query):
    rel = os.path.relpath(target, os.path.dirname(importer))
    if not rel.startswith("."):
        rel = "./" + rel
    return rel + query


def rewrite(text, reader, writer, moved):
    """Import paths in `text` (read as if at `reader`), pointing at copies
    where moved, written relative to `writer`. Returns (text, [missing])."""
    missing = []

    def one(m):
        line = text[text.rfind("\n", 0, m.start()) + 1:m.start()].lstrip()
        if line.startswith(("//", "*", "/*")):
            return m.group(0)  # an example in a comment
        spec = m.group(3)
        query = spec[len(spec.split("?")[0]):]
        target = resolve(reader, spec)
        target = moved.get(target, target)
        if not os.path.exists(os.path.join(ROOT, target)):
            missing.append(f"{writer}: {spec} -> {target}")
        return m.group(1) + m.group(2) + relative(writer, target, query) + m.group(2)

    return IMPORT.sub(one, text), missing


def write_new(path, text):
    full = os.path.join(ROOT, path)
    if os.path.exists(full):
        sys.exit(f"{path} exists already: copy never overwrites")
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w") as f:
        f.write(text)


def copy(component, data, part):
    spec = data["parts"][part]
    moved = moved_files(component, data, part)
    doc, missing = f"{component}/architecture.md", []
    for orig in spec.get("frontend", []):
        dest = moved[orig]
        with open(os.path.join(ROOT, orig)) as f:
            text, miss = rewrite(f.read(), orig, dest, moved)
        missing += miss
        write_new(dest, JS_HEADER.format(orig=orig, doc=doc, test="tests/drift.test.js") + text)
        print("copied", orig, "->", dest)
    for name in spec.get("backend", []):
        folder = f"backend/functions/{name}"
        for file in sorted(os.listdir(os.path.join(ROOT, folder))):
            if not file.endswith(".py"):
                continue
            with open(os.path.join(ROOT, folder, file)) as f:
                text = f.read()
            dest = f"{component}/{part}/backend/{name}/{file}"
            write_new(dest, PY_HEADER.format(orig=f"{folder}/{file}", doc=doc, test="tests/test_drift.py") + text)
            print("copied", f"{folder}/{file}", "->", dest)
    # A copy may import one written after it: check once all are written.
    return [m for m in missing if not os.path.exists(os.path.join(ROOT, m.rsplit(" -> ", 1)[1]))]


def originals():
    """Every file some component folder holds a COPY of (left untouched)."""
    found = set()
    for base in ["common", "platform-admin", "club-manager", "team-manager"]:
        for d, _, files in os.walk(os.path.join(ROOT, base)):
            for file in files:
                if file.endswith((".js", ".jsx")):
                    with open(os.path.join(d, file)) as f:
                        head = "".join(f.readline() for _ in range(3))
                    found.update(COPY_LINE.findall(head))
    return found


def switch(component, data, part):
    moved = moved_files(component, data, part)
    # Every file the manifest lists, a later part's too, is an original.
    listed = {f for spec in data["parts"].values() for f in spec.get("frontend", [])}
    keep, missing = originals() | listed, []
    for base in SCANNED:
        for d, dirs, files in os.walk(os.path.join(ROOT, base)):
            dirs[:] = [x for x in dirs if x not in ("node_modules", "dist")]
            for file in files:
                path = os.path.relpath(os.path.join(d, file), ROOT)
                if not file.endswith((".js", ".jsx", ".mjs")) or path in keep:
                    continue
                with open(os.path.join(ROOT, path)) as f:
                    text = f.read()
                new, miss = rewrite(text, path, path, moved)
                missing += miss
                if new != text:
                    with open(os.path.join(ROOT, path), "w") as f:
                        f.write(new)
                    print("switched", path)
    return missing


def main():
    if len(sys.argv) != 4 or sys.argv[3] not in ("copy", "switch"):
        sys.exit(__doc__)
    component, data = load(sys.argv[1])
    missing = (copy if sys.argv[3] == "copy" else switch)(component, data, sys.argv[2])
    if missing:
        sys.exit("imports that don't resolve:\n" + "\n".join(missing))


if __name__ == "__main__":
    main()
