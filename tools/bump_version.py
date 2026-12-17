#!/usr/bin/env python3
import argparse
import pathlib
import re
import subprocess
import sys

root = pathlib.Path(__file__).resolve().parent.parent
version_re = re.compile(r"^\d+\.\d+\.\d+$")


def read(path: str) -> str:
    return (root / path).read_text()


def write(path: str, text: str) -> None:
    (root / path).write_text(text)


def replace(path: str, pattern: str, replacement: str, count: int = 1, flags: int = 0) -> None:
    text = read(path)
    new, found = re.subn(pattern, replacement, text, count=count, flags=flags)
    if found != count:
        raise SystemExit(
            f"{path}: expected {count} match(es) for {pattern!r}, found {found}"
        )
    write(path, new)


def replace_optional(path: str, pattern: str, replacement: str, flags: int = 0) -> int:
    text = read(path)
    new, found = re.subn(pattern, replacement, text, flags=flags)
    if found:
        write(path, new)
    return found


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Bump repository version consistently across VERSION, package.json, and docs."
    )
    parser.add_argument("version", help="new version, for example 1.0.0 or v1.0.0")
    parser.add_argument(
        "--allow-dirty",
        action="store_true",
        help="allow tracked files to have uncommitted changes",
    )
    args = parser.parse_args()

    version = args.version.lstrip("v")
    if not version_re.fullmatch(version):
        raise SystemExit(f"invalid version {version!r}; expected X.Y.Z")

    if not args.allow_dirty:
        status = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=root,
            capture_output=True,
            text=True,
        )
        if status.returncode != 0:
            raise SystemExit("git status failed; is this a git checkout?")
        if status.stdout.strip():
            raise SystemExit(
                "working tree has tracked changes; commit or stash them, "
                "or pass --allow-dirty"
            )

    tag = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", f"refs/tags/v{version}"],
        cwd=root,
    )
    if tag.returncode == 0:
        raise SystemExit(f"tag v{version} already exists")

    write("VERSION", version + "\n")
    replace("package.json", r'("version"\s*:\s*")[^"]+(")', rf'\g<1>{version}\g<2>', count=1)
    if (root / "README.md").exists():
        replace_optional("README.md", r"As of v[0-9]+\.[0-9]+\.[0-9]+", f"As of v{version}")

    check = subprocess.run(
        [sys.executable, "tools/check_version.py"],
        cwd=root,
        capture_output=True,
        text=True,
    )
    if check.returncode != 0:
        print(check.stdout, end="")
        print(check.stderr, end="", file=sys.stderr)
        raise SystemExit("version check failed after bump")

    print(check.stdout, end="")
    print("next: review the diff, commit as 'chore(release): " + version + "',")
    print(f"      then create and push tag v{version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
