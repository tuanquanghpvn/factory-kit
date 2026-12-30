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
import { bugIssueBody, missingSection } from '../lib/bug-issue.ts';
import { docText, refuseMarkers } from '../lib/issues.ts';
import { kit, kitFile } from '../lib/kit.ts';
import { enterRepoWith, gateLevel, overviewSection, publish, readOptions, termsOf } from '../lib/new-issue.ts';
import { oneLine } from '../lib/text.ts';

/** Expected behavior is the one field that the factory cannot invent. */
function checkReport(report: string): void {
  const found = missingSection(report);
  if ('problem' in found) die(found.problem);
  const section = found.missing;
  if (section === undefined) return;
  die(`the report needs a filled-in '${section}' section (see ${kitFile('templates/bug-report.md').replace(`${kit.repo}/`, '')})${
    section.toLowerCase() === 'expected behavior' ? ": what correct looks like is your call, not the agent's" : ''}`);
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
  const report = docText(reportFile);
  refuseMarkers(reportFile, report);
  const terms = termsOf(options);
  checkReport(report);
  const made = bugIssueBody({ title, report, doneWhen, gate, terms, origin, overview: overviewSection(options.value('--overview')), confirmed: 'confirmed by you, binding' });
  if ('problem' in made) die(made.problem);
  publish('bug', options, title, made.body, terms);
}
