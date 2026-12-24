// The attempts at a goal: a fresh session changes one thing, the runner checks and measures it, and keeps it
// as one commit or takes it back. And the number after every later change.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { utc } from '../lib/files.ts';
import { attemptsTable, compare, endOf, endText, gain, noiseBetween, reaches, showChange, showNumber, targetFor, type Attempt, type Journal, type Point } from '../lib/goal.ts';
import { log } from '../lib/io.ts';
import { installDeps, LABEL } from '../lib/kit.ts';
import { issueAnswers } from '../lib/parked.ts';
import { git, gitMust, gitOk } from '../lib/proc.ts';
import { addNotes } from '../lib/reviewers.ts';
import { inertLine, linesOf, plural, scrubSecrets } from '../lib/text.ts';
import { agentTurn, checkBudget, prompt, statusOf, stopBuild } from './agent.ts';
import type { Build } from './build.ts';
import { checkBuild, fix, isFatal, passes, stopWhenFatal } from './checks.ts';
import { handBack } from './handback.ts';
import { contextFile } from './inputs.ts';
import { giveJournal, goalOf, journalOf, saveJournal } from './journal.ts';
import { measureAt, type Problem } from './measure.ts';
import { resetWorktree } from './review.ts';
import { headOf, inContext, inRun, inWorktree, lastLine, step, stopPoint, uncommitted, type Run } from './run.ts';

/** The commit that stands: that of the last attempt that was kept, or where the work began. */
const standingAt = (r: Run): string => journalOf(r).kept || r.implBase;

/** Works on the goal until it ends. What the agent's turn of this round gave: 'done', or '' when the
 *  attempts ended in an earlier run, and an agent has to go on from what stopped that one. */
export async function pursue(r: Run, b: Build): Promise<string> {
  const goal = goalOf(r);
  const j = journalOf(r);
  if (j.ended && j.kept) return onlyInterrupted(r) ? 'done' : '';
  // It ended with nothing: the label that a person put back asks for as many attempts again.
  if (j.ended) { j.since = j.attempts.length; j.ended = ''; }
  try {
    discardInterrupted(r);
    await measureStanding(r, j);
    for (j.ended = endOf(goal, j); !j.ended; j.ended = endOf(goal, j)) {
      await attempt(r, b, j);
      checkBudget(r);
    }
  } finally { saveJournal(r); }
  log(`  ${endText(goal, j)}`);
  if (!j.kept) nothingGained(r, j);
  return 'done';
}

/** The run before stopped for a reason that asks nothing of an agent, and nobody wrote anything since. */
function onlyInterrupted(r: Run): boolean {
  const p = r.parked;
  return p !== null && ['budget_exceeded', 'usage_limit', 'stopped_by_user', 'runner_crashed', 'claude_call_failed'].includes(p.PARKED_REASON)
    && !issueAnswers(r.source, p.PARKED_RUN, p.PARKED_AT).some((s) => s.kind === 'answer');
}

/** An attempt that a run did not finish was never judged: the worktree goes back to what stands. The next
 *  session finds the change in a file. */
function discardInterrupted(r: Run): void {
  const at = standingAt(r);
  if (headOf(r) === at && !uncommitted(r)) return;
  fs.writeFileSync(inContext(r, 'interrupted.patch'), changeSince(r, at));
  resetWorktree(r, at);
  log(`  an attempt was interrupted before it was judged: taken back, and kept in ${contextFile('interrupted.patch')}`);
}
/** All that is in the worktree and not in that commit, as a patch. */
function changeSince(r: Run, sha: string): string {
  git(['add', '-A'], r.worktree);
  return `${git(['diff', '--cached', '--binary', sha], r.worktree) ?? ''}\n`;
}

/** Where the number stands before the next attempt; the first time also where it all begins. */
async function measureStanding(r: Run, j: Journal): Promise<void> {
  const goal = goalOf(r);
  await step(r, '7.1 measuring where it stands');
  const point = await measureAt(r, standingAt(r), 'standing');
  if ('what' in point) {
    handBack(r, point.what === 'check' ? `What must not get worse fails already, before any attempt: ${point.report}\n\nThe goal cannot be worked on until it passes on \`${r.base}\`.`
      : `The goal cannot be measured: ${point.report}\n\nThis is about the measurement or this machine, not about an attempt.`, point.what === 'check' ? 'goal_check_fails' : 'goal_not_measurable');
  }
  j.now = point;
  if (!j.attempts.length) j.baseline = point;
  // A target that was approved with a measurement stays the number that the human saw.
  j.target ??= targetFor(goal, j.baseline!.median);
  if (j.target === null) handBack(r, `"${goal.target}" says nothing here: the baseline is ${showNumber(point.median)}. Create the goal again with a number as the target.`, 'goal_target_unclear');
  log(`  target: ${showNumber(j.target)}`);
  if (!j.kept && reaches(goal, j.target, point.median)) {
    handBack(r, `The target is met already, without any change: ${goal.metric} is ${showNumber(point.median)}, the target ${showNumber(j.target)}. Close the issue, or create one with another target.`, 'goal_met_already');
  }
  const noise = noiseBetween(goal, point, point);
  if (!j.attempts.length && gain(goal, point.median, j.target) <= noise) {
    handBack(r, `The measurement is too noisy for this target: from ${showNumber(point.median)} to ${showNumber(j.target)} is not more than what counts as no difference (${showNumber(noise)}). `
      + 'It needs more samples, a quieter measurement or a target further away, so a new issue.', 'goal_too_noisy');
  }
  saveJournal(r);
}

// ---- one attempt --------------------------------------------------------------------------------
async function attempt(r: Run, b: Build, j: Journal): Promise<void> {
  const goal = goalOf(r);
  const n = j.attempts.length + 1;
  const kept = j.attempts.filter((a) => a.result === 'kept').length;
  await step(r, `7.${r.round} attempt ${n} (${kept} kept; now ${showNumber(j.now!.median)}, target ${showNumber(j.target!)})`);
  giveJournal(r);
  const base = standingAt(r);
  const before = r.json.claude.cost_usd;
  // Until it is judged no budget ends the run: the work would be paid for and lost.
  r.goal.trying = n;
  r.agent.session = '';   // a fresh one: the journal tells it what it has to know
  const values = { ...b.values, ATTEMPT: n, STANDS: showNumber(j.now!.median), TARGET: showNumber(j.target!), STANDS_AT: base,
    INTERRUPTED_NOTE: fs.existsSync(inContext(r, 'interrupted.patch')) ? `An attempt was interrupted before it was judged. Its change, taken back since, is in \`${contextFile('interrupted.patch')}\`: use it when it is a good idea.` : '' };
  const call = await agentTurn(r, 'implementer', prompt(r, 'goal-attempt.md', `attempt-${n}.prompt.md`, values), inRun(r, `attempt-${n}.json`));
  const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
  log(`  ${line || 'no FACTORY_IMPLEMENT line'}`);
  if (line.includes('status=blocked')) stopBuild(r, call, line);
  fs.rmSync(inContext(r, 'interrupted.patch'), { force: true });
  const summary = r.agent.summary;
  const what = said(call.result, 'FACTORY_ATTEMPT:', 120) || 'the agent did not say';
  j.next = said(call.result, 'FACTORY_NEXT:', 400) || j.next;

  const a: Attempt = { number: n, run: r.id, at: utc(), what, result: 'dropped', why: '', from: j.now!.median, to: null, spread: null, samples: [], commit: null, cost_usd: 0 };
  const drop = (why: string): void => { a.why = why; };
  if (statusOf(line) === 'no_idea') drop('no idea left');
  else {
    const why = await checked(r, b, base);
    if (why) drop(why);
    else await measured(r, j, a, base);
  }
  if (a.result === 'kept') {
    b.notes = b.notes ? addNotes(b.notes, n, summary) : summary;
    j.kept = a.commit!;
  } else await takeBack(r, base, n);
  a.cost_usd = Math.round((r.json.claude.cost_usd - before) * 100) / 100;
  j.attempts.push(a);
  r.goal.trying = 0;
  // Nothing of this session may be saved as what the next one goes on from.
  Object.assign(r.agent, { session: '', lastSession: '', feedback: '' });
  saveJournal(r);
  giveJournal(r);
  log(`  attempt ${n} ${a.result}${a.why && `: ${a.why}`}${a.to === null ? '' : ` (${showChange(goal, a.from, a.to)})`}`);
}
/** What the agent wrote after PREFIX, as one harmless line. */
const said = (reply: string, prefix: string, max: number): string =>
  scrubSecrets(inertLine(lastLine(reply, prefix).slice(prefix.length).trim().replaceAll('`', "'"), max), { quiet: true });

const DROPPED: Record<string, string> = {
  dirty_tree: 'it left uncommitted changes', gates_red: 'the gates are not green', existing_test_changed: 'it changes existing tests', locked_test_changed: 'it changes what measures',
  check_config_changed: 'it changes what decides the checks', protected_path: 'it changes protected paths', diff_too_large: 'the whole change would be too large',
  test_diff_too_large: 'the tests would be too large', deleted_too_large: 'it deletes too much',
};
/** The checks of every change; one more turn for what the agent can correct. Why it is dropped, or ''. */
async function checked(r: Run, b: Build, base: string): Promise<string> {
  const unchanged = (): boolean => !uncommitted(r) && gitOk(['diff', '--quiet', base, 'HEAD'], r.worktree);
  if (unchanged()) return 'it changed nothing';
  await checkBuild(r);
  if (!passes(r.checks) && !isFatal(r.checks)) {
    log('  not accepted; one more turn for it');
    const n = r.goal.trying;
    const file = prompt(r, 'goal-repair.md', `attempt-${n}-repair.prompt.md`, { ...b.values, FEEDBACK: r.checks.report });
    const call = await agentTurn(r, 'implementer', file, inRun(r, `attempt-${n}-repair.json`));
    const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
    if (line.includes('status=blocked')) stopBuild(r, call, line);
    if (unchanged()) return 'it changed nothing in the end';
    await checkBuild(r);
  }
  if (passes(r.checks)) return '';
  // A problem of the setup is not the attempt's: no other one would do better.
  if (isFatal(r.checks) && !DROPPED[r.checks.fatal]) stopWhenFatal(r);
  const category = r.checks.fatal || r.checks.categories[0] || '';
  return DROPPED[category] ?? category.replaceAll('_', ' ');
}

/** Measures it, and keeps it when it is better beyond the noise. */
async function measured(r: Run, j: Journal, a: Attempt, base: string): Promise<void> {
  const goal = goalOf(r);
  const point = await measureAt(r, headOf(r), `attempt-${a.number}`);
  if ('what' in point) { a.why = notMeasured(point); return; }
  Object.assign(a, { to: point.median, spread: point.spread, samples: point.samples });
  if (compare(goal, j.now!, point) !== 1) {
    a.why = gain(goal, j.now!.median, point.median) > 0 ? `not better beyond the noise (${showNumber(noiseBetween(goal, j.now!, point))})` : 'not better';
    return;
  }
  // The machine may only have become faster since: what stands is measured again, right after it.
  const again = await measureAt(r, base, `attempt-${a.number}-before`);
  if ('what' in again) { a.why = `what stood before could not be measured again: ${again.short}`; return; }
  a.from = again.median;
  if (compare(goal, again, point) !== 1) { a.why = 'not better beyond the noise when what stood before was measured again'; return; }
  a.commit = squash(r, a, base);
  a.result = 'kept';
  j.now = { ...point, sha: a.commit };
}
const notMeasured = (p: Problem): string => ({ setup: 'it cannot be set up: ', check: 'something got worse: ', number: 'no number: ' })[p.what] + p.short.replaceAll('`', "'");

/** One commit for the attempt, with its numbers. The agent's own commits go into it. */
function squash(r: Run, a: Attempt, base: string): string {
  const goal = goalOf(r);
  const message = `perf: ${a.what}\n\n${goal.metric}: ${showChange(goal, a.from, a.to!)}\nMeasured by the factory: attempt ${a.number} for #${r.issue}, ${plural(a.samples.length, 'sample')}, spread ${showNumber(a.spread!)}\n`;
  const sha = gitMust(['commit-tree', 'HEAD^{tree}', '-p', base, '-m', message], r.worktree);
  resetWorktree(r, sha);
  return sha;
}

const DEPENDENCIES = /(?:^|[/._-])(?:lock|lockfile|package|go|cargo|gemfile|requirements|pyproject|setup|build)[._-]?[^/]*$/i;
/** The worktree goes back to what stands; the change stays in the run's folder. */
async function takeBack(r: Run, base: string, n: number): Promise<void> {
  const patch = changeSince(r, base);
  if (patch.trim()) fs.writeFileSync(inRun(r, `attempt-${n}.patch`), patch);
  const files = linesOf(inWorktree(r, ['diff', '--cached', '--name-only', base]) ?? '');
  resetWorktree(r, base);
  if (headOf(r) !== base) handBack(r, `Attempt ${n} could not be taken back: see \`git status\` in \`${r.worktree}\`.`, 'goal_not_restored');
  if (!files.some((f) => DEPENDENCIES.test(f))) return;
  await installDeps(r.worktree, inRun(r, 'setup.log'), config.SETUP_CMD);   // its dependencies may be others
  await stopPoint(r);
  resetWorktree(r, base);
}

function nothingGained(r: Run, j: Journal): never {
  const goal = goalOf(r);
  const again = j.ended === 'cost' ? 'Its cost limit is used up: to go on, create a new goal with another limit or another target.'
    : `Put \`${LABEL.ready}\` back for up to ${goal.maxStalled} more attempts, best with an idea in a comment, or close the issue.`;
  return handBack(r, `No attempt made it better, so there is no pull request. ${endText(goal, j)} ${again}\n\n`
    + `${goal.metric}: ${showNumber(j.now!.median)}, target ${showNumber(j.target!)}.\n\n${attemptsTable(goal, j.attempts)}${j.next && `\n\n**What more would take**, in the words of the agent: ${j.next}`}`, 'goal_no_gain');
}

// ---- after the attempts -----------------------------------------------------------------------------
/** A fix for a check, a reviewer, the verifier or the human can cost what was gained: the number is measured
 *  again whenever the commit is another one. Only for a change that passed the checks before it. */
export async function checkGoal(r: Run): Promise<void> {
  const goal = r.task.goal;
  if (!goal || !passes(r.checks)) return;
  const c = r.checks;
  const broken = (p: Problem): void => fix(c, 'goal_broken', `The runner measured the goal again at this commit, and that failed: ${p.report}`);
  const worse = (from: Point, to: Point): void => {
    if (compare(goal, from, to) === -1) c.note += `\n\n**The number got worse with the last changes**, as the runner measured it: ${showChange(goal, from.median, to.median)}. Is what they fix worth it? Say so in "What to check".`;
  };
  const head = headOf(r);
  if (r.human) {
    if (head === r.human.head || head === r.goal.review?.after.sha) return;
    const before = r.goal.review?.before ?? await measureAt(r, r.human.head, 'before-review');
    if ('what' in before) { log('  the pull request could not be measured as it was before this review, so there is nothing to compare with'); return; }
    const after = await measureAt(r, head, `round-${r.round}`);
    if ('what' in after) { broken(after); return; }
    r.goal.review = { before, after };
    worse(before, after);
    return;
  }
  const j = journalOf(r);
  if (head === j.now?.sha) return;
  const point = await measureAt(r, head, `round-${r.round}`);
  if ('what' in point) { broken(point); return; }
  if (compare(goal, j.baseline!, point) !== 1) {
    fix(c, 'goal_lost', `With the last changes nothing is left of what the attempts gained: ${goal.metric} ${showChange(goal, j.baseline!.median, point.median)}, against the state before any attempt. Correct them so that the gain stays.`);
    return;
  }
  worse(j.now!, point);
  j.now = point;
  saveJournal(r);
  giveJournal(r);
}
