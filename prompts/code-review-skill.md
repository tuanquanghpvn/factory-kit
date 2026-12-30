{{> code-review-inputs}}

## How

Call the Skill tool with `skill: "code-review"` and `args: "{{LEVEL}}"`. The change is `{{DIFF_PATH}}`: review that, whatever the
skill takes as the current diff. Do not pass `--comment` or `--fix`. Then put what it found, and what you find yourself, into
the reply below. Edit nothing: no file, no commit, no branch.

## What to report

{{> review-guide}}

{{> code-review-points}}

## Severities

{{> severities}}

{{> code-review-reply}}

{{> question-layout}}
