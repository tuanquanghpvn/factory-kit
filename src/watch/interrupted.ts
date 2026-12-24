// Runs that were killed, with the machine, its container or by hand: they could not hand their issue
// back, so GitHub shows it in progress for ever. The loop does it for them at its next check, where GitHub
// proves that the killed run still holds the issue. Where it does not, another machine may work on it: the
// label stays, and the human is told.
import fs from 'node:fs';
import path from 'node:path';
import type { Active } from '../batch/state.ts';
import { mendGitFile } from '../container/own-git.ts';
import { allGone } from '../lib/alive.ts';
import { isFile, names, readJson, readText, remove, tempDir, utc, withLock, writeAtomic, writeJson } from '../lib/files.ts';
import { commentOn, hasLabel, lastLabelEvent, prOfBranch, setLabel, viewIssue } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { branchOf, KINDS } from '../lib/kinds.ts';
import { branchExists, fcmd, inData, kit, LABEL, PARK_MARK, worktreeFor } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { claimIssueLock, savedStateOf } from '../lib/parked.ts';
import { git } from '../lib/proc.ts';
import type { RunJson } from '../lib/run-json.ts';
import { linesOf } from '../lib/text.ts';
import { HANDBACK_MARK } from '../steward/memory.ts';
import { dropKilledRound, sayStopped } from '../run/steward.ts';
import { claimSubject } from '../run/worktree.ts';

/** A run that was killed: its issue, its record and the file of that. */
interface Killed { n: number; a: Active; file: string }

export function handBackKilled(): void {
  for (const name of names(inData('active')).filter((f) => /^[0-9]+\.json$/.test(f))) {
    const file = inData('active', name);
    const a = readJson<Active>(file);
    if (!a?.pid || !allGone(a.pid, a.who ?? '', a.group ?? undefined)) continue;
    const killed: Killed = { n: Number(name.slice(0, -5)), a, file };
    // Holds the issue meanwhile: a new run cannot take it while GitHub is asked. Not to be had: one has.
    const lock = inData('bugs', `${killed.n}.lock`);
    if (!withLock(inData('bugs', '.take-lock'), () => claimIssueLock(lock, true, null))) continue;
    try {
      if (still(killed) && (a.dry_run || lookAfter(killed)) && still(killed)) remove(file);
    } finally { remove(lock); }
  }
}
/** Its record is still there: the human can release the issue at any time. */
const still = ({ file, a }: Killed): boolean => readJson<Active>(file)?.run_id === a.run_id;

/** False: GitHub could not be asked or told, so the next check tries again. */
function lookAfter(k: Killed): boolean {
  const { n, a } = k;
  const issue = viewIssue(n, ['title', 'url', 'state', 'labels']);
  if (!issue) return false;
  if (issue.state !== 'OPEN') return true;
  if (hasLabel(issue, LABEL.progress)) {
    const event = lastLabelEvent(n, LABEL.progress);
    if (event === undefined) return false;
    if (event !== null && event === a.claim) return handBack(k, issue, hasLabel(issue, LABEL.review) ? [LABEL.progress, LABEL.review] : LABEL.progress);   // both: a round of the steward
    tellOnly(k, issue);
    return true;
  }
  // Still ready: it was killed before it set the label. Nothing of an earlier run is there when no work is
  // saved, so the branch and the worktree are its own.
  const step = (readText(path.join(a.run_dir ?? '', 'stage')) ?? '').split('\t')[1] ?? '';
  const branch = KINDS.map((kind) => branchOf(kind, n)).find(branchExists);
  if (!branch || !/^[34]\./.test(step) || !hasLabel(issue, LABEL.ready) || savedStateOf(n) || isFile(inData('bugs', String(n), 'state.env'))) return true;
  const heads = git(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], kit.repo);
  if (heads === null) return false;
  const tip = heads.split('\t')[0];
  if (!tip) removeUnclaimed(k, branch);
  // The branch on origin is the claim, and names the run.
  else if (git(['log', '-1', '--format=%s', tip], kit.repo) === claimSubject(n, a.run_id)) return handBack(k, issue, LABEL.ready);
  return true;
}
/** Killed before it claimed the issue, while it made its worktree: no agent has worked there. In the way
 *  of the next run, which would take them for another run's. */
function removeUnclaimed({ n, a }: Killed, branch: string): void {
  const own = git(['log', '--format=%s', `refs/heads/${branch}`, '--not', '--remotes=origin'], kit.repo);
  if (own === null || linesOf(own).some((subject) => subject !== claimSubject(n, a.run_id))) return;
  const worktree = worktreeFor(branch, '');
  if (worktree) git(['worktree', 'remove', '--force', '--force', worktree], kit.repo);   // twice: also one that git was still making
  git(['branch', '-D', branch], kit.repo);
  log(`#${n}: removed the worktree of a run that was killed before it claimed the issue`);
}

type Told = { title: string; url: string };
/** The label first, as in run/handback.ts. False when GitHub did not take it. */
function handBack(k: Killed, issue: Told, from: string | string[]): boolean {
  const { n, a } = k;
  const how = howToGoOn(k);
  if (!still(k) || !setLabel(n, from, LABEL.needsInfo)) return false;
  const reason = 'The run was killed while it worked, for example because the machine or its container restarted. It could not save where it stopped.';
  const run = readJson<RunJson>(path.join(a.run_dir ?? '', 'run.json'));
  if (run?.steward && run.branch) {
    const head = git(['rev-parse', `refs/remotes/origin/${run.branch}`], kit.repo);
    if (head && run.pr_url) sayStopped(run.pr_url, n, run.steward.round, head);
    dropKilledRound(run.branch, a.run_dir);
  }
  const left = run?.branch ? worktreeFor(run.branch, '') : '';
  if (left && mendGitFile(left)) log(`#${n}: the .git file of ${left} had been replaced; it is the original again`);
  const saved = savedStateOf(n);
  // Who has seen the question before this run must hear of it.
  if (saved) writeAtomic(path.join(path.dirname(saved), 'refused'), `${a.run_id}\n${reason}\n`);
  const comment = path.join(tempDir('factory-killed'), 'comment.md');
  fs.writeFileSync(comment, `${PARK_MARK}\n${run?.steward ? `${HANDBACK_MARK}\n` : ''}**Factory handed this issue back to you.** ${reason}\n\n${how}\n\n<sub>run ${a.run_id}</sub>\n`);
  commentOn(n, comment);
  recordEnd(a, 'parked', reason);
  log(`#${n}: its run ${a.run_id} was killed: handed back`);
  notify(`Factory: #${n} needs you`, issue.title, { link: issue.url });
  return true;
}
function howToGoOn({ n, a }: Killed): string {
  const again = `\`${fcmd('release')} ${n} --to ready\``;
  const run = readJson<RunJson>(path.join(a.run_dir ?? '', 'run.json'));
  if (run?.steward) {
    return `It was a round of the steward, and its pull request is as it was. What it had done is in \`${a.run_dir}\` (\`work.patch\`). `
      + `Put \`${LABEL.review}\` back on this issue; \`${fcmd('steward')} ${n}\` then tries again.`;
  }
  if (run?.phases?.at(-1) === 'review' || (run?.branch && prOfBranch(run.branch, ['state'])?.state === 'OPEN')) {
    return `Its pull request is as it was. \`${fcmd('release')} ${n}\` removes the unfinished worktree and keeps the pull request. Then set \`${LABEL.changes}\` on this issue again to have your review comments worked on.`;
  }
  return savedStateOf(n)
    ? `Put \`${LABEL.ready}\` back to continue from the hand-back before this run. That works only when the worktree is still as it was then; the issue says so when it is not. To start over instead: ${again}.`
    : `Look into the worktree if you want to keep something of it. Then start over, which deletes it: ${again}.`;
}
/** Nothing proves that the killed run holds the issue now. */
function tellOnly({ n, a }: Killed, issue: Told): void {
  recordEnd(a, 'stopped', 'The run was killed. Its issue was not handed back: GitHub does not show that this run was the last to claim it.');
  log(`#${n}: its run ${a.run_id} was killed, and another machine may have the issue: its label stays`);
  notify(`Factory: a run of #${n} was killed`,
    `${issue.title}. Its label stays, as another machine may work on it now. If none does: ${fcmd('release')} ${n}`, { link: issue.url });
}
/** Completes its run.json and gives it its line in the history, as finalize in run/run.ts does. */
function recordEnd(a: Active, outcome: 'parked' | 'stopped', reason: string): void {
  const file = path.join(a.run_dir ?? '', 'run.json');
  const r = readJson<RunJson>(file);
  if (!r || r.ended_at) return;
  const at = Math.floor((fs.statSync(path.join(a.run_dir, 'run.log'), { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) / 1000);
  const ended: RunJson = {
    ...r, outcome, reason_category: 'run_killed', reason, back_to_human: outcome === 'parked', exit_code: 137,
    ended_at: utc(at), duration_s: Math.max(0, at - Math.floor(Date.parse(r.started_at) / 1000)),
  };
  writeJson(file, ended);
  fs.mkdirSync(inData('history'), { recursive: true });
  fs.appendFileSync(inData('history', 'runs.jsonl'), JSON.stringify(ended) + '\n');
}
