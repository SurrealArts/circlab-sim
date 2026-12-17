#!/usr/bin/env python3
import json
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parent.parent
errors = []


def read(path: str) -> str:
    return (root / path).read_text()


def expect(label: str, value: str | None, want: str) -> None:
    if value != want:
        errors.append(f"{label}: {value!r} != {want!r}")


want = read("VERSION").strip()
if not re.fullmatch(r"\d+\.\d+\.\d+", want):
    errors.append(f"VERSION is not X.Y.Z: {want!r}")

pkg = json.loads(read("package.json"))
expect("package.json version", pkg.get("version"), want)

readme_path = root / "README.md"
if readme_path.exists():
    m = re.search(r"As of v([0-9]+\.[0-9]+\.[0-9]+)", readme_path.read_text())
    if m:
        expect("README.md version", m.group(1), want)

if errors:
    print("version check FAILED:")
    for e in errors:
        print(f"  {e}")
    sys.exit(1)

print(f"version OK: {want}")
