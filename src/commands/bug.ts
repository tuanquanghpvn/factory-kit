// factory-bug - package a bug report you approved as a factory-ready bug issue.
//
//   factory-bug \
//     --report ~/.factory-hub/repos/me__app/docs/bugs/2026-12-12-add-concatenates.md \
//     --title "add() concatenates numeric strings" \
//     --done-when "a new regression test fails on main and passes after the fix; npm test is green"
//
// Options:
//   --overview TEXT  a few plain sentences for people: what is broken and why it matters
//                    (shown at the top of the issue; may span lines)
//   --origin N       the issue the bug was originally reported in (the PR will say "Fixes #N")
//   --gate fast|full gate level the fix must reach (default: full)
//   --test-change "PATH: REASON"
//                    an existing test the fix may change or delete, and why (repeatable;
//                    for a test that pins the wrong behavior; every other test stays locked)
//   --base BRANCH    branch to build on (default: local.conf or origin HEAD)
//   --hold           create the issue without queueing it
//   --dry-run        print the issue body, create nothing
//
// The report must say what correct behavior is. That is the one judgment the
// factory cannot make for you: everything else (reproducing, finding the root
// cause, fixing) is investigated by the runner. The report is pinned by a
// SHA-256, so editing it on GitHub later invalidates the issue.
import { loadConfig } from '../lib/config.ts';
import { die, err, usage } from '../lib/io.ts';
import { docText, fillTemplate, issueTemplate, mdSection, refuseMarkers, testChangesBlock, testsForPeople } from '../lib/issues.ts';
import { BLOCK, kit, kitFile } from '../lib/kit.ts';
import { enterRepoWith, gateLevel, handoffBlock, overviewSection, publish, readOptions, termsOf } from '../lib/new-issue.ts';
import { chomp, linesOf, oneLine } from '../lib/text.ts';

const isComment = (line: string): boolean => /^\s*<!--.*-->\s*$/.test(line);

/** The headings of the report's template whose guidance comment starts with "required:". */
function requiredSections(template: string): string[] {
  const lines = linesOf(template).filter((l) => l.trim());
  return lines.flatMap((l, i) => {
    const heading = /^##+ +(.*)$/.exec(l)?.[1];
    return heading !== undefined && /^\s*<!--\s*required:/.test(lines[i + 1] ?? '') ? [heading] : [];
  });
}
/** A section of that name, at any level, holds more than guidance comments. */
function isFilledIn(section: string, report: string): boolean {
  let inside = false;
  return linesOf(report).some((l) => {
    const heading = /^#+ +(.*?)\s*$/.exec(l)?.[1];
    if (heading !== undefined) { inside = heading.toLowerCase() === section.toLowerCase(); return false; }
    return inside && l.trim() !== '' && !isComment(l);
  });
}
/** Expected behavior is the one field that the factory cannot invent. */
function checkReport(report: string): void {
  const file = kitFile('templates/bug-report.md');
  for (const section of requiredSections(issueTemplate('bug-report.md', []))) {
    if (isFilledIn(section, report)) continue;
    die(`the report needs a filled-in '${section}' section (see ${file.replace(`${kit.repo}/`, '')})${
      section.toLowerCase() === 'expected behavior' ? ": what correct looks like is your call, not the agent's" : ''}`);
  }
}

export default function bug(args: string[]): void {
  loadConfig();
  const help = usage(import.meta.filename);
  const options = readOptions(args, ['--report', '--origin'], [], help);
  if (!options.value('--report') || !options.value('--title') || !options.value('--done-when')) {
    err(help);
    die('--report, --title and --done-when are required');
  }
  const gate = gateLevel(options);
  const origin = options.value('--origin').replace(/^#/, '');
  if (!/^[0-9]*$/.test(origin)) die('--origin must be an issue number');

  const [reportFile = ''] = enterRepoWith([options.value('--report')]);
  const title = oneLine(options.value('--title'));
  const doneWhen = oneLine(options.value('--done-when'));
  const written = docText(reportFile);
  refuseMarkers(reportFile, written);
  const terms = termsOf(options);
  checkReport(written);
  // The template's guidance comments are dropped from the report on the way in.
  const report = chomp(linesOf(written).filter((l) => !isComment(l)).join('\n'));

  // Expected, Actual and Scope are cut from the same text as the marked block, never summarised.
  const cut = ([
    ['Expected behavior', '**Expected (confirmed by you, binding; the factory reads the copy in the bug report below)**'],
    ['Actual behavior', '**Actual**'],
    ['Scope', '**Must not change**'],
  ] as const).flatMap(([section, label]) => { const text = mdSection(section, report); return text ? [`${label}\n${text}`] : []; });

  const body = fillTemplate(issueTemplate('issue-bug.md', ['HANDOFF', 'BUG_REPORT']), {
    HANDOFF: handoffBlock({ kind: 'bug', origin_issue: origin, done_when: doneWhen, gate_level: gate, base_branch: terms.base }),
    BUG_REPORT: [BLOCK.bug[0], report, BLOCK.bug[1]].join('\n'),
    TITLE: title, DONE_WHEN: doneWhen, GATE: gate, BASE_BRANCH: terms.base, ORIGIN: origin ? `#${origin}` : '—',
    TESTS: testChangesBlock(terms.tests),
    OVERVIEW: overviewSection(options),
    AT_A_GLANCE: [
      `**Done when:** ${doneWhen}`, ...cut,
      `${origin && `**Reported in:** #${origin} · `}**Gate:** ${gate} · **Base:** ${terms.base}`,
      testsForPeople(terms.tests),
    ].join('\n\n'),
  });
  publish('bug', options, title, body, terms);
}
