"""Prepare the public core and examples source for coordinated workspace verification.

GRAMLOT_SOURCE_REF is the default ref of gramlot and gramlot-examples. These variables
override one repository each, when they are not empty: GRAMLOT_REF, GRAMLOT_EXAMPLES_REF,
GENRO_BAG_REF and GENRO_BAG_JS_REF. A ref is a branch, a tag or a commit. genro-bag and
genro-bag-js are fetched only when their variable is set.
"""
from pathlib import Path
import json
import os
import subprocess
ROOT = Path(__file__).resolve().parents[1]
DEPENDENCIES = ROOT / "build/source-dependencies"
SOURCE_REF = os.environ.get("GRAMLOT_SOURCE_REF", "main")
def run(*args, cwd):
    subprocess.run(args, cwd=cwd, check=True)
def ref(variable, default=""):
    return os.environ.get(variable, "").strip() or default
def checkout(org, name, source_ref):
    # Fetch by ref, not clone --branch, so that a commit is accepted as well.
    path = DEPENDENCIES / name
    if not path.exists():
        path.mkdir(parents=True)
        run("git", "init", "--quiet", cwd=path)
        run("git", "remote", "add", "origin", f"https://github.com/{org}/{name}.git", cwd=path)
    run("git", "fetch", "--depth=1", "origin", source_ref, cwd=path)
    run("git", "switch", "--detach", "FETCH_HEAD", cwd=path)
    run("git", "log", "-1", f"--format={name} {source_ref} %H %s", cwd=path)
    return path
def main():
    DEPENDENCIES.mkdir(parents=True, exist_ok=True)
    core = checkout("gramlot-org", "gramlot", ref("GRAMLOT_REF", SOURCE_REF))
    examples = checkout("gramlot-org", "gramlot-examples", ref("GRAMLOT_EXAMPLES_REF", SOURCE_REF))
    # No package of this workspace imports genro-bag (Python): its revision is fetched and logged only.
    if ref("GENRO_BAG_REF"):
        checkout("genro-org", "genro-bag", ref("GENRO_BAG_REF"))
    bag = ()
    if ref("GENRO_BAG_JS_REF"):
        bag = (f"@genrojs/bag@file:{checkout('genro-org', 'genro-bag-js', ref('GENRO_BAG_JS_REF'))}",)
    install = ("npm", "install", "--install-links", "--ignore-scripts", "--package-lock=false", "--no-audit", "--no-fund")
    run(*install, *(("--no-save", *bag) if bag else ()), cwd=core / "js")
    run(*install, cwd=core / "tools/gramlot-builder")
    run("npm", "run", "build", cwd=core / "js")
    core_package = f"@gramlot/gramlot@file:{core / 'js'}"
    run(*install, "--no-save", core_package,
        f"@gramlot/builder@file:{core / 'tools/gramlot-builder'}", *bag, cwd=examples)
    run("npm", "run", "build", cwd=examples)
    run(*install, "--no-save", core_package,
        f"@gramlot/gramlot-examples@file:{examples}",
        f"@gramlot/builder@file:{core / 'tools/gramlot-builder'}", *bag, "playwright", cwd=ROOT)
    for manifest in sorted(ROOT.glob("node_modules/**/@genrojs/bag/package.json")) + [
            ROOT / "node_modules/@gramlot/gramlot/package.json",
            ROOT / "node_modules/@gramlot/gramlot-examples/package.json"]:
        package = json.loads(manifest.read_text())
        print(package["name"], package["version"], manifest.parent.relative_to(ROOT), flush=True)
if __name__ == "__main__":
    main()
