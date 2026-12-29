---
schedule: daily 6:00
collect: |
  if ! alerts="$(gh api 'repos/{owner}/{repo}/dependabot/alerts?state=open&per_page=100' --jq '.[] | "\(.security_advisory.severity)  \(.dependency.package.ecosystem)/\(.dependency.package.name)  \(.dependency.scope // "?")  in \(.dependency.manifest_path)  affected \(.security_vulnerability.vulnerable_version_range)  fixed in \(.security_vulnerability.first_patched_version.identifier // "nothing yet")  \(.security_advisory.ghsa_id)  \(.security_advisory.summary)  \(.html_url)"' 2> /dev/null)"; then
    echo "the Dependabot alerts of this repository cannot be read: turn them on in its settings, or sign gh in as someone who may see them" >&2
    exit 4
  fi
  printf '%s' "$alerts"
max_open_issues: 3
max_cost: 1
kind: feature
security: true
---
Dependencies with a known weakness.

For each alert find out whether the code reaches the weak part, and what the update changes for the callers. Propose
the smallest update that fixes it, those that can be reached in production first, and what belongs in one update
together. When nothing fixes it yet, propose what avoids the weak part. Set `security` to true in every proposal.

Evidence is the link to each alert, its advisory (GHSA), the version here and the one that fixes it, and the files and
lines that reach the weak part, or what you searched for to know that none does.
