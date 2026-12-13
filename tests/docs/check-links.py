#!/usr/bin/env python3
"""Relative links and #anchors in README.md, CHANGELOG.md, CONTRIBUTING.md, SECURITY.md, docs/ and skills/ must resolve.

GitHub-style anchors: lower case, punctuation dropped, spaces to hyphens. Code blocks are
ignored. Exits 1 with one line per broken link.
"""
import glob, os, re, sys

def slug(h):
    h = re.sub(r'[^\w\- ]', '', h.strip().lower())
    return h.replace(' ', '-')

files = ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', '.github/pull_request_template.md'] + glob.glob('docs/*.md') + glob.glob('skills/*/*.md')
strip = lambda t: re.sub(r'```.*?```', '', t, flags=re.S)
anchors = {f: {slug(m) for m in re.findall(r'^#+ (.*)$', strip(open(f).read()), flags=re.M)} for f in files}
bad = 0
for f in files:
    for link in re.findall(r'\]\(([^)\s]+)\)', strip(open(f).read())):
        if re.match(r'^[a-z]+:', link):
            continue
        path, _, anc = link.partition('#')
        tgt = os.path.normpath(os.path.join(os.path.dirname(f), path)) if path else f
        if not os.path.exists(tgt):
            print(f'{f}: missing {link}'); bad += 1
        elif anc and tgt.endswith('.md') and anc not in anchors.get(tgt, set()):
            print(f'{f}: no anchor {link}'); bad += 1
print(f'{bad} broken link(s) in {len(files)} file(s)')
sys.exit(1 if bad else 0)
