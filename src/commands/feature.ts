// factory-feature - package an approved superpowers spec + plan as a factory-ready
// feature issue.
//
//   factory-feature \
//     --spec docs/superpowers/specs/2026-12-12-csv-export-design.md \
//     --plan docs/superpowers/plans/2026-12-12-csv-export.md \
//     --title "Add CSV export to the reports page" \
//     --done-when "test/export.test.ts passes and GET /reports.csv returns text/csv with a header row"
//
// Options:
//   --gate fast|full                    gate level the run must reach (default: full)
//   --execution subagent-driven|native  superpowers execution method (default: subagent-driven)
//   --overview TEXT                     a few plain sentences for people: what this changes and why
//                                       (shown at the top of the issue; may span lines)
//   --no-test                           work with no behavior change (skips the new-test rule)
//   --test-change "PATH: REASON"        an existing test the run may change or delete, and why
//                                       (repeatable; every other existing test stays locked)
//   --contract PLAN#ID                  the task contract this issue builds (docs/plans/*.md,
//                                       factory plan validate); pinned with the spec and plan.
//                                       Without --done-when, its acceptance criteria are done_when
//   --base BRANCH                       branch to build on (default: local.conf or origin HEAD)
//   --hold                              create the issue without queueing it
//   --dry-run                           print the issue body, create nothing
//
// The spec and plan go into the issue body between markers, pinned by a SHA-256
// in the handoff block. Editing either one later invalidates the issue, so the
// runner only ever builds what you approved.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/config.ts';
import { problemLines, readContract, type Contract } from '../lib/contracts.ts';
import { featureBody } from '../lib/feature-body.ts';
import { die, err, usage } from '../lib/io.ts';
import { existingFile, refuseMarkers } from '../lib/issues.ts';
import { kit } from '../lib/kit.ts';
import { enterRepoWith, gateLevel, publish, readOptions, termsOf } from '../lib/new-issue.ts';
import { oneLine } from '../lib/text.ts';

/** Where a document lands in the PR when SPEC_IN_PR=true: files inside the repository keep their own
 *  path. Those kept out of git (in the data folder's docs/specs, or under .git/) go to FOLDER. */
function pathInPr(file: string, folder: string): string {
  const own = path.relative(kit.repo, file);
  const inGit = !own.startsWith('../') && !own.startsWith('.git/') && !file.startsWith(`${kit.dir}/`);
  return inGit ? own : `${folder}/${path.basename(file)}`;
}

/** The task contract, valid, and where it lands in the PR. */
function contractFrom(name: string): { contract: Contract; path: string } {
  const [, file, id] = /^([^#]*)#([^]*)$/.exec(name) ?? die('--contract needs PLAN#ID, like docs/plans/export.md#export-t01');
  const plan = existingFile(file!, kit.repo);
  const found = readContract(plan, id!);
  err(problemLines(found));
  if (!found.contract) die(`--contract ${name} is not a valid task contract (factory plan validate)`);
  refuseMarkers(plan, fs.readFileSync(plan, 'utf8'));
  return { contract: found.contract, path: pathInPr(plan, 'docs/plans') };
}

export default function feature(args: string[]): void {
  loadConfig();
  const help = usage(import.meta.filename);
  const options = readOptions(args, ['--spec', '--plan', '--execution', '--contract'], ['--no-test'], help);
  const [spec, plan, contractName, given] = [options.value('--spec'), options.value('--plan'), options.value('--contract'), options.value('--done-when')];
  if (!spec || !plan || !options.value('--title') || !(given || contractName)) {
    err(help);
    die('--spec, --plan, --title and --done-when (or --contract) are required');
  }
  const gate = gateLevel(options);
  const execution = options.value('--execution') || 'subagent-driven';
  if (execution !== 'subagent-driven' && execution !== 'native') die('--execution must be subagent-driven or native');

  const [specFile = '', planFile = ''] = enterRepoWith([spec, plan]);
  const contract = contractName ? contractFrom(contractName) : null;
  const document = (file: string, folder: string): { path: string; text: string } => {
    const text = fs.readFileSync(file, 'utf8');
    refuseMarkers(file, text);
    return { path: pathInPr(file, folder), text };
  };
  const title = oneLine(options.value('--title'));
  const specText = document(specFile, 'docs/superpowers/specs');
  const planText = document(planFile, 'docs/superpowers/plans');
  const terms = termsOf(options);
  const made = featureBody({
    title, overview: options.value('--overview'), spec: specText, plan: planText, contract, doneWhen: given,
    gate, execution, requiresTest: !options.on('--no-test'), terms,
  });
  if ('problem' in made) die(made.problem);
  publish('feature', options, title, made.body, terms);
}
