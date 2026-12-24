// factory-goal - package a goal you approved (a number to reach) as a factory-ready issue.
//
//   factory-goal \
//     --brief ~/.factory-hub/repos/me__app/docs/goals/2026-12-24-loading.md \
//     --title "Load the start page 10 times faster" \
//     --metric "loading time, ms" --measure "node bench/load.mjs" --measure-file bench/load.mjs \
//     --better lower --target 10x --must-pass "npm run e2e" --max-cost 20
//
// The measurement:
//   --brief FILE        what is wanted and why, what may change and what users must not notice
//   --metric TEXT       what the number is, with its unit
//   --measure CMD       prints the number alone on its last line; runs in the root of the repository
//   --measure-file PATH what measures, and the data it reads: a file or a folder (repeatable).
//                       No agent may change it
//   --to-write          these files are not there yet: writing them is the first phase, and you
//                       approve the measurement before any attempt
//   --better lower|higher
//   --target N|Nx       a number, or a factor: 10x is ten times better than the baseline
//   --samples N         how often each state is measured; the median counts (default: 5)
//   --noise N|N%        a difference up to this one counts as none (default: 5%). When the samples
//                       lie further apart than that, their spread counts
// What must not get worse, and the limits:
//   --must-pass CMD     must exit 0 for every attempt that stays (repeatable)
//                       Files of the repository that these commands and --measure name are locked as well
//   --check-file PATH   what they run besides, such as a module of a script or a Makefile (repeatable)
//   --unlock PATH       a file that a command names and that the attempts may change, since it is the
//                       product itself (repeatable)
//   --max-cost USD      no attempt starts once the goal has cost that much
//   --max-stalled N     attempts one after the other without progress (default: 5)
//   --max-lines N       changed lines of code of the whole pull request (default: MAX_CHANGED_LINES)
// The issue:
//   --done-when TEXT    (default: the target, or a limit with an honest account)
//   --overview TEXT     a few plain sentences for people (shown at the top of the issue)
//   --gate fast|full    gate level every attempt that stays must reach (default: full)
//   --test-change "PATH: REASON"
//                       an existing test that may change or go, and why (repeatable)
//   --base BRANCH       branch to build on (default: local.conf or origin HEAD)
//   --hold              create the issue without queueing it
//   --dry-run           print the issue body, create nothing
//
// The goal is pinned by a SHA-256, so editing it on GitHub later invalidates the issue.
import { config, loadConfig, protectedMatch } from '../lib/config.ts';
import { goalYaml, lockablePath, parseGoal, targetText, type Goal } from '../lib/goal.ts';
import { die, err, log, usage } from '../lib/io.ts';
import { docText, fillTemplate, issueTemplate, refuseMarkers, testChangesBlock, testsForPeople } from '../lib/issues.ts';
import { BLOCK } from '../lib/kit.ts';
import { overBudget } from '../lib/loop.ts';
import { namedFiles } from '../lib/named-files.ts';
import { enterRepoWith, gateLevel, handoffBlock, overviewSection, publish, readOptions, termsOf } from '../lib/new-issue.ts';
import { git, gitOk } from '../lib/proc.ts';
import { chomp, oneLine } from '../lib/text.ts';

const NAMES = ['--brief', '--metric', '--measure', '--measure-file', '--better', '--target', '--samples', '--noise', '--must-pass', '--check-file', '--unlock',
  '--max-cost', '--max-stalled', '--max-lines'] as const;
const REQUIRED = ['--brief', '--title', '--metric', '--measure', '--better', '--target', '--max-cost'] as const;

const refOf = (base: string): string => (gitOk(['rev-parse', '-q', '--verify', `origin/${base}^{commit}`]) ? `origin/${base}` : base);
/** Says what the commands run and nobody locks: an attempt could change that instead of the product. */
function namedBy(commands: readonly string[], ref: string, free: readonly string[], toWrite: readonly string[]): string[] {
  const { files, silent, missing } = namedFiles(commands, ref);
  const more = 'Name what it runs with --check-file, or an attempt could change that instead of the product';
  const written = (word: string): boolean => toWrite.some((f) => word === f || word.startsWith(`${f}/`));
  for (const [word, command] of missing) if (!written(word)) log(`warning: \`${command}\` names ${word}, which is not a file on ${ref}. ${more}`);
  for (const command of silent) if (!missing.some(([, c]) => c === command)) log(`warning: \`${command}\` names no file on ${ref}, so nothing that it runs is locked. ${more}`);
  const odd = files.filter((f) => !free.includes(f) && !lockablePath(f));
  if (odd.length) log(`warning: not locked, for the characters in the name: ${odd.join(' ')}`);
  return files.filter((f) => !free.includes(f) && !odd.includes(f));
}

/** What measures is on the base branch, or is not there yet, as the goal says. */
function checkFiles(goal: Goal, ref: string): void {
  for (const file of goal.checkFiles) if (git(['cat-file', '-t', `${ref}:${file}`]) === null) die(`--check-file ${file}: not on ${ref}`);
  for (const file of goal.files) {
    const there = git(['cat-file', '-t', `${ref}:${file}`]) !== null;
    if (goal.toWrite && there) die(`--measure-file ${file}: is on ${ref} already. With --to-write the first phase writes it; leave --to-write out when it measures`);
    if (goal.toWrite && protectedMatch(file)) die(`--measure-file ${file}: a protected path, which no agent may write`);
    if (!goal.toWrite && !there) die(`--measure-file ${file}: not on ${ref}. When the repository cannot measure this yet, add --to-write`);
  }
  if (!goal.files.length) log('warning: no --measure-file: only the files that the commands name are locked. Name the data that the measurement reads too');
}

export default function goal(args: string[]): void {
  loadConfig();
  const help = usage(import.meta.filename);
  const options = readOptions(args, NAMES, ['--to-write'], help);
  const missing = REQUIRED.filter((name) => !options.value(name).trim());
  if (missing.length) { err(help); die(`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} required`); }
  const gate = gateLevel(options);
  const [briefFile = ''] = enterRepoWith([options.value('--brief')]);
  const written = docText(briefFile);
  refuseMarkers(briefFile, written);
  const brief = chomp(written);
  if (!brief.trim()) die(`${briefFile} is empty: say what is wanted, and what must not change for users`);

  const line = (name: (typeof NAMES)[number], fallback = ''): string => oneLine(options.value(name)) || fallback;
  const terms = termsOf(options);
  const ref = refOf(terms.base);
  const paths = (name: '--measure-file' | '--check-file' | '--unlock'): string[] => options.all(name).map((f) => f.replace(/^\.\//, '').replace(/\/$/, ''));
  const [measuring, commands] = [paths('--measure-file'), [line('--measure'), ...options.all('--must-pass').map(oneLine)]];
  // A test that the human lets this goal change is not locked either.
  const free = [...paths('--unlock'), ...terms.tests.map((t) => t.path)];
  const named = namedBy(commands, ref, free, options.on('--to-write') ? measuring : []);
  const yaml = goalYaml({
    metric: line('--metric'), measure_command: line('--measure'), measurement: options.on('--to-write') ? 'to_write' : 'there',
    measuring_file: measuring,
    check_file: [...new Set([...paths('--check-file'), ...named])].filter((f) => !measuring.some((m) => f === m || f.startsWith(`${m}/`))), better: line('--better'), target: line('--target'),
    samples: line('--samples', '5'), noise: line('--noise', '5%'), must_pass: options.all('--must-pass').map(oneLine), max_cost_usd: line('--max-cost'),
    max_attempts_without_progress: line('--max-stalled', '5'), max_changed_lines: line('--max-lines', String(config.MAX_CHANGED_LINES)),
  });
  const g = parseGoal(yaml);
  if ('problem' in g) return die(`the goal is not valid: ${g.problem}`);
  checkFiles(g, ref);
  if (overBudget(config.MAX_COST_PER_RUN, g.maxCost)) {
    log(`warning: MAX_COST_PER_RUN ($${config.MAX_COST_PER_RUN}) is lower than this goal's own limit ($${g.maxCost}): a run stops there and hands the issue back, and goes on when you put the label back`);
  }

  const title = oneLine(options.value('--title'));
  const doneWhen = oneLine(options.value('--done-when'))
    || `${g.metric}: ${targetText(g)}, as the runner measures it; or a limit of the goal is reached, and the pull request says what was reached`;
  const list = (items: readonly string[]): string => items.map((i) => `- \`${i}\``).join('\n');
  const body = fillTemplate(issueTemplate('issue-goal.md', ['HANDOFF', 'GOAL']), {
    HANDOFF: handoffBlock({ kind: 'goal', done_when: doneWhen, gate_level: gate, base_branch: terms.base }),
    GOAL: [BLOCK.goal[0], yaml, '', brief, BLOCK.goal[1]].join('\n'),
    TITLE: title, DONE_WHEN: doneWhen, GATE: gate, BASE_BRANCH: terms.base,
    TESTS: testChangesBlock(terms.tests),
    OVERVIEW: overviewSection(options),
    FIRST_STEP: g.toWrite ? 'The factory writes the measurement, tries it, and posts the baseline here with the label\n   `factory:fix-review`. Read it, and put `factory:ready-to-implement` back to approve.'
      : 'The measurement is there already, and no agent may change it.',
    AT_A_GLANCE: [
      `**Target:** ${g.metric}: ${targetText(g)}`,
      `**Measured with:** \`${g.command}\`, ${g.samples} time(s) for each state; the median counts, and a difference up to ${g.noise} counts as none`,
      `**${g.toWrite ? 'To be written first, then locked' : 'Locked'}:** ${g.files.map((f) => `\`${f}\``).join(', ') || 'nothing (no measuring file was named)'}`,
      ...(g.checkFiles.length ? [`**Locked too, since the commands run them:** ${g.checkFiles.map((f) => `\`${f}\``).join(', ')}`] : []),
      ...(paths('--unlock').length ? [`**Named by a command, and free to change:** ${paths('--unlock').map((f) => `\`${f}\``).join(', ')}`] : []),
      `**Must not get worse:**${g.checks.length ? `\n${list(g.checks)}` : ' only the gates check that'}`,
      `**It ends** at the target, once it has cost $${g.maxCost}, or after ${g.maxStalled} attempts without progress. At most ${g.maxLines} changed lines of code.`,
      `**Gate:** ${gate} · **Base:** ${terms.base}`,
      testsForPeople(terms.tests),
    ].join('\n\n'),
  });
  publish('goal', options, title, body, terms);
}
