"""Which functions of a Lambda each part of the app reaches (common/README.md).

    python3 common/tools/callgraph.py backend/functions/sites " /platform" plans codes ...

Seeds are the handler's routes and jobs (@api.route, @api.job): a route whose
text contains the marker is "platform", any other route or job "other". Each
function listed is "platform" (only platform routes reach it), "other", or
"both" (shared: it belongs in common/backend). With no modules named, every
module but the handler is listed. Calls are followed within the folder only
(`name(...)` in the same module, `module.name` across); backend/common isn't.
"""
import ast
import collections
import os
import sys


def graph(root, marker):
    mods = [f[:-3] for f in os.listdir(root) if f.endswith(".py")]
    defs, seeds = {}, {}
    for mod in mods:
        with open(os.path.join(root, f"{mod}.py")) as f:
            tree = ast.parse(f.read())
        for node in tree.body:
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            defs[(mod, node.name)] = node
            for d in node.decorator_list:
                if isinstance(d, ast.Call) and getattr(d.func, "attr", "") in ("route", "job"):
                    arg = d.args[0].value if d.args and isinstance(d.args[0], ast.Constant) else ""
                    seeds[(mod, node.name)] = "platform" if marker in str(arg) else "other"
    refs = collections.defaultdict(set)
    for (mod, name), node in defs.items():
        for sub in ast.walk(node):
            if isinstance(sub, ast.Name) and (mod, sub.id) in defs and sub.id != name:
                refs[(mod, name)].add((mod, sub.id))
            elif isinstance(sub, ast.Attribute) and isinstance(sub.value, ast.Name) and (sub.value.id, sub.attr) in defs:
                refs[(mod, name)].add((sub.value.id, sub.attr))
    reach = collections.defaultdict(set)
    for seed, tag in seeds.items():
        stack = [seed]
        while stack:
            f = stack.pop()
            if tag not in reach[f]:
                reach[f].add(tag)
                stack.extend(refs.get(f, ()))
    callers = collections.defaultdict(set)
    for f, rs in refs.items():
        for r in rs:
            callers[r].add(f"{f[0]}.{f[1]}")
    return mods, defs, reach, callers


def kind(tags):
    return "both" if len(tags) == 2 else (next(iter(tags)) if tags else "unreached")


def main(root, marker, *targets):
    mods, defs, reach, callers = graph(root, marker)
    targets = targets or sorted(m for m in mods if m != "handler")
    for mod in targets:
        rows = [(n, kind(reach.get((m, n), set()))) for (m, n) in sorted(defs) if m == mod]
        print(f"\n## {mod}.py  {dict(collections.Counter(k for _, k in rows))}")
        for name, k in rows:
            print(f"  {k:9} {name:28} <- {', '.join(sorted(callers[(mod, name)])[:6])}")


if __name__ == "__main__":
    main(*sys.argv[1:])
