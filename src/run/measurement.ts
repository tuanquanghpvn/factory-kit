// Phase 1 of a goal that the repository cannot measure yet: an agent writes the measurement, the runner tries
// it, and a person approves it before anything is attempted.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { remove, utc } from '../lib/files.ts';
import { commentOn } from '../lib/github.ts';
import { gain, lockablePath, lockedBy, newJournal, noiseBetween, reaches, showNumber, targetFor, targetText, withoutCovered, type Point } from '../lib/goal.ts';
import { exit, log } from '../lib/io.ts';
import { mdSection } from '../lib/issues.ts';
import { fcmd, LABEL, MEASUREMENT_MARK } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { dropParked, saveEnv } from '../lib/parked.ts';
import { gitMust } from '../lib/proc.ts';
import { investigatedMarker } from '../lib/saved-marks.ts';
import { detailsBlock, fence, sanitizeAgentText, scrubSecrets } from '../lib/text.ts';
import { isFileIn, moveIn, writeIn } from '../lib/worktree-files.ts';
import { agentTurn, prompt, recordRound, statusOf, stopBuild } from './agent.ts';
import { changes, checkCommitted, checkGates, checking, fatal, fix, passes, pathsOf, protectedOnes, stopWhenFatal } from './checks.ts';
import { handBack } from './handback.ts';
import { contextFile, giveAnswers } from './inputs.ts';
import { goalOf, readJournal, saveJournal } from './journal.ts';
import { endLabel, sayMove } from './labels.ts';
import { measureAt } from './measure.ts';
import { FINAL_IMPLEMENT } from './rules.ts';
import { sharedNote, shareWork } from './shared.ts';
import { bugDir, endWith, headOf, inContext, inRun, inWorktree, lastLine, parkedDir, step, stopPoint, tail, textOf, type Checks, type INVESTIGATED_KEYS, type Run } from './run.ts';

const REPORT = 'measurement.md';
const SECTIONS = ['What it measures', 'How it works', 'What it does not show'];

/** Always ends the run: a person approves the measurement, whatever the settings say about bugs. */
export async function writeMeasurement(r: Run): Promise<never> {
  // What earlier runs of this phase have cost counts for the goal too, and what this one costs, however it ends.
  r.goal.journal = { ...newJournal(goalOf(r)), costs: readJournal(r)?.costs ?? {} };
  let point: Point;
  try { point = await untilAccepted(r); } finally { saveJournal(r); }
  save(r, point);
  await post(r, point);
  const ended = endLabel(r, [LABEL.progress], LABEL.fixReview);
  await stopPoint(r);
  r.stage = 'done';
  sayMove(r, ended, LABEL.fixReview, `read the measurement, comment to steer the attempts, put ${LABEL.ready} back to approve.`);
  notify('Factory: measurement ready', `#${r.issue} ${r.title}`, { link: r.url });
  return endWith(r, 0, 'measurement_posted', 'none', 'waiting for approval');
}

async function untilAccepted(r: Run): Promise<Point> {
  r.agent.role = 'measurer';
  // A fresh report is required: the earlier one must not pass for it.
  if (isFileIn(inContext(r, REPORT))) moveIn(inContext(r, REPORT), inContext(r, `previous-${REPORT}`));
  if (r.parked) giveAnswers(r);
  const files = goalOf(r).files.map((f) => `\`${f}\``).join(', ');
  const values = { TEST_RULE: r.notes.lockedTestRule, GOAL_PATH: contextFile('goal.md'), REPORT_PATH: contextFile(REPORT), MEASURE_FILES: files };
  for (r.round = 1; r.round <= config.MAX_ROUNDS; r.round++) {
    await step(r, `5.${r.round} write the measurement (round ${r.round}/${config.MAX_ROUNDS})`);
    const name = `measurer-${r.round}.prompt.md`;
    const file = r.round === 1 ? prompt(r, 'goal-measure.md', name, { ...values, PREVIOUS_NOTE: previousNote(r) })
      : prompt(r, 'revise.md', name, { ...values, ROUND: r.round, FEEDBACK: r.agent.feedback, GATE_LEVEL: 'fast', GATE_NOTE: ' (types and lint)', FINAL_LINES: FINAL_IMPLEMENT,
        INPUTS: `the goal \`${contextFile('goal.md')}\`; only new files and \`${contextFile(REPORT)}\` may change` });
    const call = await agentTurn(r, 'measurer', file, inRun(r, `measurer-${r.round}.json`));
    const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
    log(`  ${line || 'no FACTORY_IMPLEMENT line'}`);
    if (line.includes('status=blocked')) stopBuild(r, call, line);

    await step(r, `6.${r.round} measurement checks`);
    const point = await checkMeasurement(r);
    recordRound(r, statusOf(line) || 'none');
    stopWhenFatal(r);
    if (point && passes(r.checks)) return point;
    log('  not accepted; feeding the findings back');
    r.agent.feedback = r.checks.report;
  }
  return handBack(r, `The measurement was not accepted after ${config.MAX_ROUNDS} round(s). The last findings were:\n\n${r.agent.feedback}`, 'rounds_exhausted');
}
function previousNote(r: Run): string {
  if (!r.parked) return '';
  writeIn(inContext(r, 'handback.md'), fs.readFileSync(path.join(parkedDir(r), 'reason.md')));
  return `## Earlier work

This branch already holds work on this measurement, handed back to the human on ${r.parked.PARKED_AT}.
Why: \`${contextFile('handback.md')}\`. What the human wrote since: \`${contextFile('guidance.md')}\`; its answers are
binding. Its commits:

${fence(inWorktree(r, ['log', '--oneline', '-n', '30', `${r.implBase}..HEAD`]) ?? '', 'text')}

Go on from there; you may still change what these commits added. ${r.treeNote}`;
}

// ---- its checks -------------------------------------------------------------------------------
async function checkMeasurement(r: Run): Promise<Point | null> {
  let point: Point | null = null;
  await checking(r, async (c) => {
    r.bug.locked = [];
    checkCommitted(r, c, 'Commit the measurement and discard the rest:', 'No measurement was committed.');
    if (!passes(c)) return;
    const files = checkFiles(r, c);
    checkReport(r, c);
    if (!passes(c)) return;
    const gates = await checkGates(r, c, 'fast');
    if (gates === 'misconfigured') fatal(c, 'gates_misconfigured', `Gates are misconfigured in the worktree: \`${c.gates}\`.`);
    if (gates === 'red') fix(c, 'types_or_lint_red', `Types or lint fail: \`${c.gates}\`. Last output:\n${fence(tail(textOf(inRun(r, `gates-${r.round}.log`)), 40))}`);
    if (gates !== 'green') return;
    r.bug.locked = files;
    point = await tryIt(r, c);
    if (!passes(c)) r.bug.locked = [];   // the agent may still change them
  });
  return point;
}

/** What is locked from now on: what the goal names, as whole folders, all that was added, and what the commands run. */
function checkFiles(r: Run, c: Checks): string[] {
  const list = changes(r);
  const prot = protectedOnes(pathsOf(list));
  if (prot) fatal(c, 'protected_path', `The measurement touches protected paths:${prot}.`);
  const other = list.filter((f) => f.status !== 'A').map((f) => f.to ?? f.path);
  if (other.length) fix(c, 'measurement_touched_product', `The measurement may only add new files. Undo these: ${other.join(' ')}. What would make the number better belongs to the attempts.`);
  const added = list.filter((f) => f.status === 'A').map((f) => f.path);
  const missing = goalOf(r).files.filter((name) => !added.some((f) => f === name || f.startsWith(`${name}/`)));
  if (missing.length) fix(c, 'measuring_file_missing', `The approved goal names these files, and they are not there: ${missing.join(' ')}.`);
  const odd = added.filter((f) => !lockablePath(f));
  if (odd.length) fix(c, 'file_name', `Use only letters, digits and . _ + @ - in the names of these files: ${odd.join(' ')}.`);
  const lines = (inWorktree(r, ['diff', '--numstat', r.implBase, 'HEAD']) ?? '').split('\n').reduce((n, l) => n + (Number(l.split('\t')[0]) || 0), 0);
  c.diff = `${added.length} file(s), +${lines}`;
  if (lines > config.MAX_TEST_LINES) fix(c, 'measurement_too_large', `The measurement has ${lines} lines; the limit is ${config.MAX_TEST_LINES} (MAX_TEST_LINES). A person has to read it: make it smaller, for example generate its data.`);
  return withoutCovered([...lockedBy(goalOf(r)), ...added]);
}
function checkReport(r: Run, c: Checks): void {
  const report = textOf(inContext(r, REPORT));
  const missing = SECTIONS.filter((s) => !mdSection(s, report));
  if (missing.length) fix(c, 'measurement_report', `The report ${contextFile(REPORT)} has nothing under: ${missing.map((s) => `"## ${s}"`).join(' ')}.`);
}
async function tryIt(r: Run, c: Checks): Promise<Point | null> {
  const goal = goalOf(r);
  const point = await measureAt(r, headOf(r), `measurement-${r.round}`, headOf(r));
  if ('what' in point) {
    fix(c, `measure_${point.what}`, `The runner tried the measurement, and it failed: ${point.report}`);
    return null;
  }
  const target = targetFor(goal, point.median);
  if (target === null) {
    fatal(c, 'goal_target_unclear', `The target is ${goal.target}, and the baseline is ${showNumber(point.median)}: that says nothing. The goal needs a number as its target.`);
  } else if (reaches(goal, target, point.median)) {
    fatal(c, 'goal_met_already', `The target is met already: ${showNumber(point.median)}, target ${showNumber(target)}. Either the goal is done, or this does not measure what it means.`);
  } else if (gain(goal, point.median, target) <= noiseBetween(goal, point, point)) {
    fix(c, 'too_noisy', `The samples lie too far apart for this target: ${point.samples.map(showNumber).join(', ')} (the target is ${showNumber(target)}). Make the measurement quieter: more repetitions inside it, a warm-up, fixed data, no network.`);
  }
  return point;
}

// ---- accepted ---------------------------------------------------------------------------------
/** Where the attempts start, once a person has approved it. */
function save(r: Run, point: Point): void {
  const { bug } = r;
  bug.sha = headOf(r);
  bug.at = utc();
  fs.mkdirSync(bugDir(r), { recursive: true });
  r.goal.journal = { ...r.goal.journal!, baseline: point, now: point, target: targetFor(goalOf(r), point.median) };
  saveJournal(r);
  saveEnv(path.join(bugDir(r), 'state.env'), {
    INVESTIGATED_SHA: bug.sha, INVESTIGATED_AT: bug.at, INVESTIGATE_BASE: r.implBase, SAVED_BASE_SHA: r.baseSha,
    LOCKED_TESTS: bug.locked.join('\n'), REPRO_LINE: '', ASKED_RUN: r.parked?.FIRST_RUN ?? '', ASKED_AT: r.answersFrom,
  } satisfies Record<(typeof INVESTIGATED_KEYS)[number], string>);
  dropParked(r.issue);
  if (config.REMOTE_CLAIM) gitMust(['push', '-q', 'origin', `HEAD:refs/heads/${r.branch}`], r.worktree);
  shareWork(r);
}

async function post(r: Run, point: Point): Promise<void> {
  await stopPoint(r);
  const goal = goalOf(r);
  const target = r.goal.journal!.target!;
  const report = sanitizeAgentText(textOf(inContext(r, REPORT))).trim();
  const diff = inWorktree(r, ['diff', '--no-ext-diff', '--no-textconv', `${r.implBase}..HEAD`]) ?? '';
  const file = inRun(r, 'measurement-comment.md');
  const where = r.shared ? `\n${sharedNote(r)}\n` : '';
  fs.writeFileSync(file, scrubSecrets(`${MEASUREMENT_MARK}
${investigatedMarker(r.bug.sha)}
**Factory wrote the measurement for this goal. Your decision is needed.**

- **${goal.metric}** is **${showNumber(point.median)}** now, measured by the runner (${point.samples.map(showNumber).join(', ')})
- Target: ${targetText(goal)}, so **${showNumber(target)}**
- Counts as no difference: up to ${showNumber(noiseBetween(goal, point, point))}
- Command: \`${goal.command}\`
- Files, locked from now on: ${r.bug.locked.map((f) => `\`${f}\``).join(', ')}

${report}

**Your decision**
- Approve: put \`${LABEL.ready}\` back and run \`${fcmd('run')} ${r.issue}\`. The attempts start then.
- Steer: comment on this issue first; your comments go to every attempt.
- Not the right measurement: \`${fcmd('release')} ${r.issue} --to info\`, and create the goal again with what it must measure.
${where}
${detailsBlock('The measurement itself', fence(diff, 'diff', 40_000))}
`));
  if (!commentOn(r.issue, file)) exit(1);
  log(`measurement posted on #${r.issue}`);
  await stopPoint(r);
  remove(inContext(r, REPORT));
}
