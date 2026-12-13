#!/usr/bin/env python3
"""Release checks for the factory plugin. Standard library only.

  release.py check            CI, every push: the version and CHANGELOG.md agree
  release.py version          print the plugin version
  release.py notes VERSION    print the CHANGELOG.md section of VERSION (release notes)
  release.py tagged VERSION   exit 0 if the tag factory--vVERSION exists locally

The version that users get is the one in .claude-plugin/plugin.json on main, so it must
always be a released version: CHANGELOG.md has a dated section for it. Work not released
yet goes under "## Unreleased" at the top; a release renames that section to
"## X.Y.Z - YYYY-MM-DD" and sets the same version in plugin.json, in one change.
"""
import datetime
import json
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TAG_PREFIX = "factory--v"
SEMVER = r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
RELEASED = re.compile(r"^## (" + SEMVER + r") - (\d{4}-\d{2}-\d{2})$")
UNRELEASED = "## Unreleased"
LEGACY = re.compile(r"^## 0\.x\b")  # the releases before the plugin, untagged


def die(msg):
    print("release: " + msg, file=sys.stderr)
    sys.exit(1)


def key(v):
    return tuple(int(x) for x in v.split("."))


def plugin_version():
    with open(os.path.join(ROOT, ".claude-plugin", "plugin.json")) as f:
        v = json.load(f).get("version", "")
    if not re.fullmatch(SEMVER, v):
        die(f'plugin.json "version" is not X.Y.Z: {v!r}')
    return v


def sections():
    """[(heading, version or None, date or None, body lines)] of the ## sections."""
    out = []
    with open(os.path.join(ROOT, "CHANGELOG.md")) as f:
        for line in f.read().splitlines():
            if line.startswith("## "):
                m = RELEASED.match(line)
                out.append([line, m.group(1) if m else None, m.group(5) if m else None, []])
            elif out:
                out[-1][3].append(line)
    return out


def tags():
    try:
        r = subprocess.run(["git", "-C", ROOT, "tag", "-l", TAG_PREFIX + "*"],
                           capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError):
        return []
    return [t[len(TAG_PREFIX):] for t in r.stdout.split() if re.fullmatch(SEMVER, t[len(TAG_PREFIX):])]


def check():
    v = plugin_version()
    secs = sections()
    if not secs:
        die("CHANGELOG.md has no ## sections")
    errors = []
    seen = []
    for i, (head, ver, date, _) in enumerate(secs):
        if head == UNRELEASED:
            if i != 0:
                errors.append('"## Unreleased" must be the first section')
        elif ver:
            try:
                datetime.date.fromisoformat(date)
            except ValueError:
                errors.append(f"{head}: not a real date")
            seen.append(ver)
        elif not LEGACY.match(head):
            errors.append(f'{head}: expected "## Unreleased" or "## X.Y.Z - YYYY-MM-DD"')
    if len(set(seen)) != len(seen):
        errors.append("a version has two sections")
    if seen != sorted(seen, key=key, reverse=True):
        errors.append("versions are not newest first")
    if v not in seen:
        errors.append(f"plugin.json is {v} but CHANGELOG.md has no dated section for it: "
                      f'add "## {v} - YYYY-MM-DD" (or set plugin.json back to the last release)')
    elif seen[0] != v:
        errors.append(f"CHANGELOG.md's newest release is {seen[0]} but plugin.json is {v}")
    released = tags()
    if released:
        last = max(released, key=key)
        if key(v) < key(last):
            errors.append(f"plugin.json {v} is older than the last release tag {TAG_PREFIX}{last}")
    if errors:
        die("\n  ".join(["CHANGELOG.md and plugin.json disagree:"] + errors))
    state = "released" if v in released else "not tagged yet (the release workflow tags it on main)"
    print(f"release: version {v}, {state}")


def notes(v):
    for head, ver, _, body in sections():
        if ver == v:
            text = "\n".join(body).strip()
            if not text:
                die(f"the CHANGELOG.md section of {v} is empty")
            print(text)
            return
    die(f'CHANGELOG.md has no "## {v} - YYYY-MM-DD" section')


def main(argv):
    if argv[:1] == ["check"] and len(argv) == 1:
        check()
    elif argv[:1] == ["version"] and len(argv) == 1:
        print(plugin_version())
    elif argv[:1] == ["notes"] and len(argv) == 2:
        notes(argv[1])
    elif argv[:1] == ["tagged"] and len(argv) == 2:
        sys.exit(0 if argv[1] in tags() else 1)
    else:
        print(__doc__.strip(), file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv[1:])
