// The attempts at a goal: a fresh session changes one thing, the runner checks and measures it, and keeps it
// as one commit or takes it back. And the number after every later change.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { utc } from '../lib/files.ts';
import { attemptsTable, compare, endOf, endText, gain, noiseBetween, reaches, resultIn, showChange, showNumber, targetFor, type Attempt, type Ended, type Goal, type Journal, type Point } from '../lib/goal.ts';
import { log } from '../lib/io.ts';
import { installDeps, LABEL } from '../lib/kit.ts';
import { issueAnswers } from '../lib/parked.ts';
import { git, gitMust, gitOk } from '../lib/proc.ts';
import { addNotes } from '../lib/reviewers.ts';
import { inertLine, linesOf, plural, scrubSecrets } from '../lib/text.ts';
import { isFileIn, removeIn, writeIn } from '../lib/worktree-files.ts';
import { agentTurn, checkBudget, prompt, statusOf, stopBuild } from './agent.ts';
import type { Build } from './build.ts';
import { checkBuild, fix, isFatal, passes, stopWhenFatal } from './checks.ts';
import { handBack, startOver } from './handback.ts';
import { contextFile } from './inputs.ts';
import { giveJournal, goalOf, journalOf, saveJournal } from './journal.ts';
import { measureAt, type Problem } from './measure.ts';
import { resetWorktree } from './review.ts';
import { headOf, inContext, inRun, inWorktree, lastLine, step, stopPoint, sha12, uncommitted, type HumanReview, type Run } from './run.ts';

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
    let ended = endOf(goal, j);
    while (!ended || (j.kept && !await confirmed(r, j, ended))) {
      if (!endOf(goal, j)) {
        await attempt(r, b, j);
        checkBudget(r);
      } else if (!j.kept) b.notes = '';
      ended = endOf(goal, j);
    }
    j.ended = endOf(goal, j);
  } finally { saveJournal(r); }
  log(`  ${endText(goal, j)}`);
  if (!j.kept) nothingGained(r, j);
  return 'done';
}

/** Measures the state before any attempt and what stands, one right after the other: the machine can have become
 *  faster or slower since the first measurement. The numbers of the pull request come from this pair. False when the
 *  work does not end after all: the target is not reached, or nothing is left of the gain. */
async function confirmed(r: Run, j: Journal, ended: Ended): Promise<boolean> {
  const goal = goalOf(r);
  log(`  ${ended === 'target' ? 'the target seems reached' : 'it would end here'}: measuring the state before any attempt and what stands, one after the other`);
  const [before, now] = await pair(r, standingAt(r));
  for (const p of [before, now]) if ('what' in p) return notMeasurable(r, p);
  const [from, to] = [before as Point, now as Point];
  takePair(goal, j, from, to);
  if (compare(goal, from, to) === 1) return ended !== 'target' || endOf(goal, j) === 'target';
  log('  nothing is left of the gain');
  for (const a of j.attempts) if (a.result === 'kept') Object.assign(a, { result: 'dropped', commit: null, why: `no gain when all was measured again at the end (${showChange(goal, from.median, to.median)})` });
  Object.assign(j, { kept: '', now: from });
  await takeBack(r, r.implBase, j.attempts.length, 'kept.patch');
  return false;
}
async function pair(r: Run, sha: string): Promise<[Point | Problem, Point | Problem]> {
  const name = `pair-${sha12(sha)}`;
  const before = await measureAt(r, r.implBase, `${name}-before`);
  return [before, 'what' in before ? before : await measureAt(r, sha, name)];
}
/** A factor such as 10x is one of the state before, as that is measured now. */
function takePair(goal: Goal, j: Journal, before: Point, now: Point): void {
  Object.assign(j, { baseline: before, now, target: targetFor(goal, before.median) ?? j.target });
}
function notMeasurable(r: Run, p: Problem): never {
  return handBack(r, p.what === 'check' ? `What must not get worse failed where it has to pass: ${p.report}`
    : `The goal cannot be measured: ${p.report}\n\nThis is about the measurement or this machine, not about an attempt.`, p.what === 'check' ? 'goal_check_fails' : 'goal_not_measurable');
}

/** The run before stopped for a reason that asks nothing of an agent, and nobody wrote anything since. */
function onlyInterrupted(r: Run): boolean {
  const p = r.parked;
  return p !== null && ['budget_exceeded', 'usage_limit', 'stopped_by_user', 'runner_crashed', 'container_lost', 'claude_call_failed'].includes(p.PARKED_REASON)
    && !issueAnswers(r.source, p.PARKED_RUN, p.PARKED_AT).some((s) => s.kind === 'answer');
}

/** An attempt that a run did not finish was never judged: the worktree goes back to what stands. The next
 *  session finds the change in a file. */
function discardInterrupted(r: Run): void {
  const at = standingAt(r);
  if (headOf(r) === at && !uncommitted(r)) return;
  writeIn(inContext(r, 'interrupted.patch'), changeSince(r, at));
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
    handBack(r, point.what === 'check' ? `What must not get worse fails already, before any attempt: ${point.report}\n\nThe goal cannot be worked on until it passes. When that needs a change on \`${r.base}\`, release the issue after it: ${startOver(r)}. The work that is saved stays on the state it began with.`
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
    INTERRUPTED_NOTE: isFileIn(inContext(r, 'interrupted.patch')) ? `An attempt was interrupted before it was judged. Its change, taken back since, is in \`${contextFile('interrupted.patch')}\`: use it when it is a good idea.` : '' };
  const call = await agentTurn(r, 'implementer', prompt(r, 'goal-attempt.md', `attempt-${n}.prompt.md`, values), inRun(r, `attempt-${n}.json`));
  const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
  log(`  ${line || 'no FACTORY_IMPLEMENT line'}`);
  if (line.includes('status=blocked')) stopBuild(r, call, line);
  removeIn(inContext(r, 'interrupted.patch'));
  const summary = r.agent.summary;
  const what = said(call.result, 'FACTORY_ATTEMPT:', 120) || 'the agent did not say';
  j.next = said(call.result, 'FACTORY_NEXT:', 400) || j.next;

  const a: Attempt = { number: n, run: r.id, at: utc(), what, result: 'dropped', why: '', from: j.now!.median, to: null, spread: null, samples: [], commit: null, cost_usd: 0 };
  const drop = (why: string): void => { a.why = why; };
  if (statusOf(line) === 'no_idea') drop('no idea left');
  else {
    const { why, sha } = await checked(r, b, base);
    if (why) drop(why);
    else await measured(r, j, a, base, sha);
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
  dirty_tree: 'it left uncommitted changes', gates_red: 'the gates are not green', existing_test_changed: 'it changes existing tests', locked_test_changed: 'it changes what measures or checks', name_clash: 'a new file has the name of another one but for upper and lower case', install_script: 'it adds a script that runs at the install',
  check_config_changed: 'it changes what decides the checks', protected_path: 'it changes protected paths', diff_too_large: 'the whole change would be too large',
  test_diff_too_large: 'the tests would be too large', deleted_too_large: 'it deletes too much',
};
/** The checks of every change; one more turn for what the agent can correct. SHA: the commit
 *  that they judged. WHY: it is dropped, or ''. */
async function checked(r: Run, b: Build, base: string): Promise<{ why: string; sha: string }> {
  let sha = '';
  const check = async (): Promise<void> => { sha = headOf(r); await checkBuild(r); };
  return { why: await whyNot(r, b, base, check) || moved(r, sha), sha };
}
/** Something still works in the worktree: what was judged is not what stands there. */
const moved = (r: Run, sha: string): string => (headOf(r) !== sha || uncommitted(r) ? 'it was still being changed while it was judged' : '');
async function whyNot(r: Run, b: Build, base: string, check: () => Promise<void>): Promise<string> {
  const unchanged = (): boolean => !uncommitted(r) && gitOk(['diff', '--quiet', base, 'HEAD'], r.worktree);
  if (unchanged()) return 'it changed nothing';
  await check();
  if (!passes(r.checks) && !isFatal(r.checks)) {
    log('  not accepted; one more turn for it');
    const n = r.goal.trying;
    const file = prompt(r, 'goal-repair.md', `attempt-${n}-repair.prompt.md`, { ...b.values, FEEDBACK: r.checks.report });
    const call = await agentTurn(r, 'implementer', file, inRun(r, `attempt-${n}-repair.json`));
    const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
    if (line.includes('status=blocked')) stopBuild(r, call, line);
    if (unchanged()) return 'it changed nothing in the end';
    await check();
  }
  if (passes(r.checks)) return '';
  // A problem of the setup is not the attempt's: no other one would do better.
  if (isFatal(r.checks) && !DROPPED[r.checks.fatal]) stopWhenFatal(r);
  const category = r.checks.fatal || r.checks.categories[0] || '';
  return DROPPED[category] ?? category.replaceAll('_', ' ');
}

/** Measures it, and keeps it when it is better beyond the noise. */
async function measured(r: Run, j: Journal, a: Attempt, base: string, sha: string): Promise<void> {
  const goal = goalOf(r);
  const point = await measureAt(r, sha, `attempt-${a.number}`);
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
  a.why = moved(r, sha);
  if (a.why) return;
  a.commit = squash(r, a, base, sha);
  a.result = 'kept';
  j.now = { ...point, sha: a.commit };
}
const notMeasured = (p: Problem): string => ({ setup: 'it cannot be set up: ', check: 'something got worse: ', number: 'no number: ' })[p.what] + p.short.replaceAll('`', "'");

/** One commit for the attempt, with its numbers: the files of the commit that was measured. The agent's own commits go
 *  into it. */
function squash(r: Run, a: Attempt, base: string, measuredSha: string): string {
  const goal = goalOf(r);
  const message = `perf: ${a.what}\n\n${goal.metric}: ${showChange(goal, a.from, a.to!)}\nMeasured by the factory: attempt ${a.number} for #${r.issue}, ${plural(a.samples.length, 'sample')}, spread ${showNumber(a.spread!)}\n`;
  const sha = gitMust(['commit-tree', `${measuredSha}^{tree}`, '-p', base, '-m', message], r.worktree);
  resetWorktree(r, sha);
  return sha;
}

const DEPENDENCIES = /(?:^|[/._-])(?:lock|lockfile|package|go|cargo|gemfile|requirements|pyproject|setup|build)[._-]?[^/]*$/i;
/** The worktree goes back to what stands; the change stays in the run's folder. */
async function takeBack(r: Run, base: string, n: number, name = `attempt-${n}.patch`): Promise<void> {
  const patch = changeSince(r, base);
  if (patch.trim()) fs.writeFileSync(inRun(r, name), patch);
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
  if (r.human) return afterReview(r, r.human, head, broken, worse);
  const j = journalOf(r);
  if (head === j.now?.sha) return;
  const [before, point] = await pair(r, head);
  if ('what' in before) return notMeasurable(r, before);
  if ('what' in point) return broken(point);
  if (compare(goal, before, point) !== 1) {
    fix(c, 'goal_lost', `With the last changes nothing is left of what the attempts gained: ${goal.metric} ${showChange(goal, before.median, point.median)}, against the state before any attempt. Correct them so that the gain stays.`);
    return;
  }
  worse(j.now!, point);
  takePair(goal, j, before, point);
  saveJournal(r);
  giveJournal(r);
}
/** The state before any attempt, the pull request as it was and as it is now, one after the other. */
async function afterReview(r: Run, human: HumanReview, head: string, broken: (p: Problem) => void, worse: (from: Point, to: Point) => void): Promise<void> {
  if (head === (r.goal.review?.after.sha ?? human.head)) return;
  const goal = goalOf(r);
  const baseline = await measureAt(r, r.implBase, `round-${r.round}-baseline`);
  const before = await measureAt(r, human.head, `round-${r.round}-before`);
  const after = await measureAt(r, head, `round-${r.round}`);
  if ('what' in after) return broken(after);
  const known = resultIn(human.prBody);
  const from = 'what' in baseline ? known?.baseline : baseline.median;
  if ('what' in before) log('  the pull request could not be measured as it was before this review');
  if (from === undefined) { log('  the state before any attempt could not be measured, and the pull request does not say it'); return; }
  r.goal.review = { baseline: from, target: targetFor(goal, from) ?? known?.target ?? null, before: 'what' in before ? null : before, after };
  if (!('what' in before)) worse(before, after);
  // Nobody asked for this round: without the gain there is no reason for the pull request, and a person decides.
  if (r.steward && !('what' in baseline) && compare(goal, baseline, after) !== 1) {
    fix(r.checks, 'goal_lost', `Nothing is left of what the pull request gained: ${goal.metric} ${showChange(goal, baseline.median, after.median)}, against the same base without it. Repair it so that the gain stays. If \`${r.base}\` itself made the gain needless, stop and say so.`);
  }
}
