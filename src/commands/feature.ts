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
//   --project N                         a task of the project whose tracking issue is N (factory project):
//                                       --contract is then its task id, taken as approved from there.
//                                       With an issue for it already, prints that one and creates nothing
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
import { contractYaml, problemLines, readContract, type Contract } from '../lib/contracts.ts';
import { withLock } from '../lib/files.ts';
import { die, err, log, say, usage } from '../lib/io.ts';
import { docText, existingFile, fillTemplate, issueTemplate, refuseMarkers, testChangesBlock, testsForPeople } from '../lib/issues.ts';
import { BLOCK, inData, kit } from '../lib/kit.ts';
import { enterRepoWith, gateLevel, handoffBlock, overviewSection, publish, readOptions, termsOf } from '../lib/new-issue.ts';
import { chomp, oneLine } from '../lib/text.ts';
import { taskOfProject } from '../project/state.ts';

/** Where a document lands in the PR when SPEC_IN_PR=true: files inside the repository keep their own
 *  path. Those kept out of git (in the data folder's docs/specs, or under .git/) go to FOLDER. */
function pathInPr(file: string, folder: string): string {
  const own = path.relative(kit.repo, file);
  const inGit = !own.startsWith('../') && !own.startsWith('.git/') && !file.startsWith(`${kit.dir}/`);
  return inGit ? own : `${folder}/${path.basename(file)}`;
}

/** The task contract, valid, and where it lands in the PR. */
function contractFrom(name: string): { contract: Contract; file: string } {
  const [, file, id] = /^([^#]*)#([^]*)$/.exec(name) ?? die('--contract needs PLAN#ID, like docs/plans/export.md#export-t01');
  const plan = existingFile(file!, kit.repo);
  const found = readContract(plan, id!);
  err(problemLines(found));
  if (!found.contract) die(`--contract ${name} is not a valid task contract (factory plan validate)`);
  refuseMarkers(plan, fs.readFileSync(plan, 'utf8'));
  return { contract: found.contract, file: pathInPr(plan, 'docs/plans') };
}
const contractSection = (contract: Contract, file: string): string => `## Task contract

\`${contract.id}\` in \`${file}\`. The verifier checks each acceptance criterion; the runner runs each verification command.

${BLOCK.contract[0]}
\`\`\`yaml
${contractYaml(contract)}\`\`\`
${BLOCK.contract[1]}`;

interface Glance { project: string; doneWhen: string; given: boolean; contract: Contract | null; settings: string; needsTest: string; tests: string }
/** What a person has to know to approve the issue. */
function atAGlance({ project, doneWhen, given, contract, settings, needsTest, tests }: Glance): string {
  const items = (list: readonly string[]): string => list.map((x) => `- ${x}`).join('\n');
  const acceptance = contract ? items(contract.acceptance) : '';
  return [
    ...(project ? [project] : []),
    `**Done when**\n${acceptance && !given ? acceptance : `- ${doneWhen}`}`,
    ...(acceptance && given ? [`**Acceptance (task contract)**\n${acceptance}`] : []),
    ...(contract?.non_goals.length ? [`**Not in scope**\n${items(contract.non_goals)}`] : []),
    (contract ? `**Risk:** ${contract.risk} · **Depends on:** ${contract.depends_on.join(', ') || 'none'} · ` : '') + settings,
    `**New test required:** ${needsTest}`,
    tests,
  ].join('\n\n');
}

export default function feature(args: string[]): void {
  loadConfig();
  const help = usage(import.meta.filename);
  const options = readOptions(args, ['--spec', '--plan', '--execution', '--contract', '--project'], ['--no-test'], help);
  const [spec, plan, contractName, given] = [options.value('--spec'), options.value('--plan'), options.value('--contract'), options.value('--done-when')];
  if (!spec || !plan || !options.value('--title') || !(given || contractName)) {
    err(help);
    die('--spec, --plan, --title and --done-when (or --contract) are required');
  }
  const project = options.value('--project').replace(/^#/, '');
  if (project && !/^[1-9][0-9]*$/.test(project)) die('--project must be the number of the tracking issue of a project');
  if (project && !contractName) die('--project needs --contract with the id of the task');
  const gate = gateLevel(options);
  const execution = options.value('--execution') || 'subagent-driven';
  if (execution !== 'subagent-driven' && execution !== 'native') die('--execution must be subagent-driven or native');

  const [specFile = '', planFile = ''] = enterRepoWith([spec, plan]);
  if (!project) { create(contractName ? { ...contractFrom(contractName), at: '' } : null); return; }
  // One at a time on this machine, from the look to the issue: a second call finds what the first one created.
  withLock(inData(`project-${project}`), () => {
    const { contract, milestone, built } = taskOfProject(Number(project), contractName);
    if (built) { log(`#${built.issue} builds ${contract.id} already: nothing was created`); say(built.url); return; }
    create({ contract, file: `project #${project}`, at: `**Project:** #${project}, milestone ${milestone.n} (${oneLine(milestone.title)})` });
  });

  /** AT: where in a project it stands, '' without one. */
  function create(task: { contract: Contract; file: string; at: string } | null): void {
    const specPath = pathInPr(specFile, 'docs/superpowers/specs');
    const planPath = pathInPr(planFile, 'docs/superpowers/plans');
    const contract = task?.contract ?? null;
    const title = oneLine(options.value('--title'));
    const doneWhen = oneLine(given || (contract?.acceptance.join('; ') ?? ''));
    for (const f of [specFile, planFile]) refuseMarkers(f, fs.readFileSync(f, 'utf8'));
    const terms = termsOf(options);
    const needsTest = !options.on('--no-test');
    const section = task ? contractSection(task.contract, task.file) : '';

    // The layout comes from templates/issue-feature.md (or its override in the data folder); the handoff
    // block, the spec and plan between their markers, and the hash do not.
    const needsTestText = needsTest ? 'yes' : 'no (no behavior change)';
    const body = fillTemplate(issueTemplate('issue-feature.md', ['HANDOFF', 'SPEC', 'PLAN']), {
      HANDOFF: handoffBlock({
        kind: 'feature', spec_path: specPath, plan_path: planPath, done_when: doneWhen, gate_level: gate, execution,
        requires_test: String(needsTest), base_branch: terms.base,
        ...(task ? { task_id: task.contract.id, depends_on: task.contract.depends_on.join(','), contract_path: task.file, ...(project ? { project } : {}) } : {}),
      }),
      SPEC: `${BLOCK.spec[0]}\n${docText(specFile)}${BLOCK.spec[1]}`,
      PLAN: `${BLOCK.plan[0]}\n${docText(planFile)}${BLOCK.plan[1]}`,
      TITLE: title, DONE_WHEN: doneWhen, GATE: gate, EXECUTION: execution, REQUIRES_TEST: needsTestText,
      BASE_BRANCH: terms.base, SPEC_PATH: specPath, PLAN_PATH: planPath, TESTS: testChangesBlock(terms.tests), CONTRACT: section,
      OVERVIEW: overviewSection(options),
      AT_A_GLANCE: chomp(atAGlance({
        project: task?.at ?? '', doneWhen, given: given !== '', contract, needsTest: needsTestText, tests: testsForPeople(terms.tests),
        settings: `**Gate:** ${gate} · **Execution:** ${execution} · **Base:** ${terms.base}`,
      })),
    });
    // A template without {{CONTRACT}} (an override from before contracts) gets it at the end.
    publish('feature', options, title, body, terms, section && !body.split('\n').includes(BLOCK.contract[0]) ? `\n${section}\n` : '');
  }
}
