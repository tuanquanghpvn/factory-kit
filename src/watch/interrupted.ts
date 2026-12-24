// Runs that were killed, with the machine, its container or by hand: they could not hand their issue
// back, so GitHub shows it in progress for ever. The loop does it for them at its next check.
import fs from 'node:fs';
import path from 'node:path';
import type { Active } from '../batch/state.ts';
import { allGone } from '../lib/alive.ts';
import { config } from '../lib/config.ts';
import { isFile, names, readJson, readText, remove, tempDir, utc, withLock, writeAtomic, writeJson } from '../lib/files.ts';
import { commentOn, hasLabel, setLabel, viewIssue } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { branchExists, fcmd, inData, kit, LABEL, PARK_MARK, worktreeFor } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { lockAbandoned, savedStateOf } from '../lib/parked.ts';
import { git, gitOk } from '../lib/proc.ts';
import type { RunJson } from '../lib/run-json.ts';

export function handBackKilled(): void {
  for (const name of names(inData('active')).filter((f) => /^[0-9]+\.json$/.test(f))) {
    const file = inData('active', name);
    const a = readJson<Active>(file);
    if (!a?.pid || !allGone(a.pid, a.who ?? '', a.group ?? undefined)) continue;
    // One that ended by itself in this moment has removed the file, or another run has taken the issue.
    if (readJson<Active>(file)?.run_id !== a.run_id) continue;
    if (a.dry_run || lookAfter(Number(name.slice(0, -5)), a)) remove(file);
  }
}

/** False: GitHub could not be asked or told, so the next check tries again. */
function lookAfter(n: number, a: Active): boolean {
  const issue = viewIssue(n, ['title', 'url', 'state', 'labels']);
  if (!issue) return false;
  const step = (readText(path.join(a.run_dir ?? '', 'stage')) ?? '').split('\t')[1] ?? '';
  const branch = [config.FEATURE_BRANCH_PREFIX, config.BUG_BRANCH_PREFIX].map((p) => `${p}${n}`).find(branchExists);
  // Nothing of an earlier run is there: the branch and the worktree are this run's own.
  const fresh = !savedStateOf(n) && !isFile(inData('bugs', String(n), 'state.env'));
  const ready = hasLabel(issue, LABEL.ready);
  const claimed = hasLabel(issue, LABEL.progress) ? LABEL.progress : ready && fresh && step.startsWith('4.') ? LABEL.ready : null;

  if (issue.state === 'OPEN' && claimed && branch) {
    const ours = isOurs(branch);
    if (ours === null) return false;
    if (ours && !handBack(n, a, issue, claimed)) return false;
  } else if (branch && ready && fresh && step.startsWith('3.')) removeUnclaimed(n, branch);
  dropLock(n);
  return true;
}
/** Origin has the branch as this machine left it, or does not have it: else the issue was released and
 *  another machine has it now. Null when origin cannot be asked. */
function isOurs(branch: string): boolean | null {
  const heads = git(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], kit.repo);
  if (heads === null) return null;
  const there = heads.split('\t')[0];
  return !there || gitOk(['merge-base', '--is-ancestor', there, `refs/heads/${branch}`], kit.repo);
}
/** Killed before it claimed the issue, while it made its worktree: no agent has worked there. In the way
 *  of the next run, which would take them for another run's. */
function removeUnclaimed(n: number, branch: string): void {
  if (git(['rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes=origin'], kit.repo) !== '0') return;
  const worktree = worktreeFor(branch, '');
  if (worktree) git(['worktree', 'remove', '--force', '--force', worktree], kit.repo);   // twice: also one that git was still making
  git(['branch', '-D', branch], kit.repo);
  log(`#${n}: removed the worktree of a run that was killed before it claimed the issue`);
}
function dropLock(n: number): void {
  const lock = inData('bugs', `${n}.lock`);
  withLock(inData('bugs', '.take-lock'), () => { if (fs.existsSync(lock) && lockAbandoned(lock)) remove(lock); });
}

/** The label first, as in run/handback.ts. False when GitHub did not take it. */
function handBack(n: number, a: Active, issue: { title: string; url: string }, from: string): boolean {
  if (!setLabel(n, from, LABEL.needsInfo)) return false;
  const again = `\`${fcmd('release')} ${n} --to ready\``;
  const reason = 'The run was killed while it worked, for example because the machine or its container restarted. It could not save where it stopped.';
  const saved = savedStateOf(n);
  // Who has seen the question before this run must hear of it.
  if (saved) writeAtomic(path.join(path.dirname(saved), 'refused'), `${a.run_id}\n${reason}\n`);
  const how = saved
    ? `Put \`${LABEL.ready}\` back to continue from the hand-back before this run. That works only when the worktree is still as it was then; the issue says so when it is not. To start over instead: ${again}.`
    : `Look into the worktree if you want to keep something of it. Then start over, which deletes it: ${again}.`;
  const comment = path.join(tempDir('factory-killed'), 'comment.md');
  fs.writeFileSync(comment, `${PARK_MARK}\n**Factory handed this issue back to you.** ${reason}\n\n${how}\n\n<sub>run ${a.run_id}</sub>\n`);
  commentOn(n, comment);
  recordEnd(a, reason);
  log(`#${n}: its run ${a.run_id} was killed: handed back`);
  notify(`Factory: #${n} needs you`, issue.title, { link: issue.url });
  return true;
}
/** Completes its run.json and gives it its line in the history, as finalize in run/run.ts does. */
function recordEnd(a: Active, reason: string): void {
  const file = path.join(a.run_dir ?? '', 'run.json');
  const r = readJson<RunJson>(file);
  if (!r || r.ended_at) return;
  const at = Math.floor((fs.statSync(path.join(a.run_dir, 'run.log'), { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) / 1000);
  const ended: RunJson = {
    ...r, outcome: 'parked', reason_category: 'run_killed', reason, back_to_human: true, exit_code: 137,
    ended_at: utc(at), duration_s: Math.max(0, at - Math.floor(Date.parse(r.started_at) / 1000)),
  };
  writeJson(file, ended);
  fs.mkdirSync(inData('history'), { recursive: true });
  fs.appendFileSync(inData('history', 'runs.jsonl'), JSON.stringify(ended) + '\n');
}
