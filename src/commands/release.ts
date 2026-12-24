// factory-release - undo a claim so an issue can be run again, or parked for good.
//
//   factory-release 42              # back to factory:ready-to-implement
//   factory-release 42 --to info    # park as factory:needs-info instead
//   factory-release 42 --yes        # no confirmation prompt
//   factory-release 42 --claim      # only free the saved work that a machine which is gone has claimed
//   factory-release 42 --repo me/x  # of another repository that is set up on this machine
//
// Removes the local worktree, the local branch and the remote branch
// (factory/feat-42, factory/fix-42 or factory/goal-42), and what a hand-back, an
// investigation or the attempts at a goal saved, here and on origin (SAVED_WORK=remote).
// Commits on that branch are lost unless a PR or another ref holds them.
//
// If the branch has an open pull request (for example after a review run was
// handed back), only the local worktree and lock are removed: the branch and the
// PR stay, and the issue goes back to factory:awaiting-review (or --to info).
//
// --claim removes nothing: the saved work on origin, as it was when it was saved, is free again
// for any machine. What the machine that had claimed it did since is not in it.

import fs from 'node:fs';
import path from 'node:path';
import { isActive } from '../batch/state.ts';
import { notApproved } from '../lib/approval.ts';
import { takeRepo } from '../lib/at-repo.ts';
import { mendGitFile } from '../container/own-git.ts';
import { loadConfig, readEnv } from '../lib/config.ts';
import { isDir, isFile, remove } from '../lib/files.ts';
import { gh, ghMust, prsOfBranch } from '../lib/github.ts';
import { die, exit, log, out, readLine, say, usage } from '../lib/io.ts';
import { baseWorktree, branchExists, defaultBaseBranch, dropBaseWorktree, enterRepo, fcmd, inData, kit, LABEL, requireSetup, worktreeFor } from '../lib/kit.ts';
import { branchOf, folderOf, KINDS } from '../lib/kinds.ts';
import { dropParked } from '../lib/parked.ts';
import { git, gitOk, requireCommands } from '../lib/proc.ts';
import { releaseClaim, releaseSaved, savedOnOrigin, voidSaved } from '../lib/saved.ts';
import { savedRef } from '../lib/saved-ref.ts';

interface Options { issue: string; to: string | null; yes: boolean; claim: boolean }
interface Place { branch: string; worktree: string }

export default function release(args: string[]): number {
  if (!args.includes('--help') && !args.includes('-h')) takeRepo(args);
  const o = parse(args);
  if (!o) { out(usage(import.meta.filename)); return 0; }
  loadConfig();
  requireCommands('git', 'gh');
  enterRepo();
  requireSetup();
  if (o.claim) { freeClaim(o); return 0; }
  const places = KINDS.map((kind): Place => {
    const branch = branchOf(kind, o.issue);
    return { branch, worktree: worktreeFor(branch, path.join(kit.worktrees, folderOf(kind, o.issue))) };
  });
  const pr = openPullRequest(places);
  if (pr) keepPullRequest(o, places, pr);
  else removeAll(o, places);
  return 0;
}

/** Null: --help. */
function parse(args: string[]): Options | null {
  const o: Options = { issue: '', to: null, yes: false, claim: false };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--to') o.to = args.shift() ?? die('--to needs ready or info');
    else if (a === '--yes' || a === '-y') o.yes = true;
    else if (a === '--claim') o.claim = true;
    else if (a === '-h' || a === '--help') return null;
    else if (/^[0-9]+$/.test(a)) o.issue = a;
    else die(`unknown argument: ${a}`);
  }
  if (!o.issue) die('usage: factory-release ISSUE [--to ready|info] [--yes] [--claim]');
  if (o.to !== null && o.to !== 'ready' && o.to !== 'info') die('--to must be ready or info');
  return o;
}

/** The issue goes back to the queue with its saved work, for any machine. */
function freeClaim({ issue, to, yes }: Options): void {
  const label = to === 'info' ? LABEL.needsInfo : LABEL.ready;
  say(`This frees the saved work of #${issue} on origin for any machine, as it was when it was saved, and sets #${issue} to ${label}.`);
  say('What the run that claimed it did since is not in it. Do this only when that machine is gone.');
  requireApproved(issue, label);
  if (!yes) confirm();
  const problem = releaseClaim(Number(issue));
  if (problem) die(problem);
  setOnlyLabel(issue, label);
  log(`#${issue}: its saved work is free -> ${label}`);
}

/** An open one on a branch of the issue: deleting that branch would close it. */
function openPullRequest(places: readonly Place[]): string | null {
  for (const { branch } of places) {
    const prs = prsOfBranch(branch, ['url', 'state']) ?? die('could not read the pull requests on GitHub: nothing was removed');
    const url = prs.find((p) => p.state === 'OPEN')?.url;
    if (url) return url;
  }
  return null;
}

function keepPullRequest({ issue, to, yes }: Options, places: readonly Place[], url: string): void {
  const label = to === 'info' ? LABEL.needsInfo : to === 'ready' ? LABEL.ready : LABEL.review;
  say(`#${issue} has an open pull request: ${url}`);
  say('Its branch and the PR are kept. This removes only the local worktree(s) and the lock,');
  say(`and sets #${issue} to ${label}.`);
  sayParked(issue, 'It also removes:');
  requireApproved(issue, label);
  if (!yes) confirm();
  sayReleased(issue);
  for (const { worktree } of places) removeLocal(worktree);
  remove(inData('bugs', `${issue}.lock`));
  forgetKilled(issue);
  dropParked(issue);
  releaseSaved(Number(issue));
  setOnlyLabel(issue, label);
  log(`#${issue} released -> ${label} (PR kept: ${url})`);
}

function removeAll({ issue, to, yes }: Options, places: readonly Place[]): void {
  const label = to === 'info' ? LABEL.needsInfo : LABEL.ready;
  const bug = inData('bugs', issue);
  say('This will remove, where present:');
  for (const { branch, worktree } of places) {
    for (const w of [worktree, baseWorktree(worktree)]) if (fs.existsSync(w)) say(`  worktree  ${w}`);
    if (branchExists(branch)) say(`  branch    ${branch} (local)${lostCommits(branch)}`);
    if (gitOk(['ls-remote', '--exit-code', '--heads', 'origin', branch])) say(`  branch    origin/${branch}`);
  }
  for (const { branch } of savedOnOrigin(Number(issue))) say(`  saved     ${savedRef(branch)} on origin`);
  if (isFile(path.join(bug, 'investigation.env'))) {
    say(`  bug state ${bug}, with a handed-back investigation (investigation.env).`);
    say(`            To continue it with your answers instead: put ${LABEL.ready} back, then ${fcmd('run')} ${issue}`);
  } else if (isFile(path.join(bug, 'journal.json'))) say(`  goal state ${bug} (the measurement, and the journal of every attempt)`);
  else if (isDir(bug)) say(`  bug state ${bug} (regression test commit and root cause report)`);
  sayParked(issue);
  requireApproved(issue, label);
  say(`and set #${issue} to ${label}.`);
  if (!yes) confirm();
  sayReleased(issue);
  for (const { branch, worktree } of places) {
    removeLocal(worktree);
    git(['branch', '-D', branch]);
    git(['push', '-q', 'origin', '--delete', branch]);
  }
  remove(bug);
  remove(`${bug}.lock`);
  forgetKilled(issue);
  dropParked(issue);
  releaseSaved(Number(issue));
  setOnlyLabel(issue, label);
  log(`#${issue} released -> ${label}`);
}

/** First: from here on no copy of the saved work counts, also one that comes back to origin or that another
 *  machine still has. */
function sayReleased(issue: string): void {
  if (!voidSaved(Number(issue), '**Factory released this issue.** What was saved of its work does not continue anywhere.')) {
    die(`could not say on #${issue} that its saved work is released: nothing was removed. Try again`);
  }
}

/** What a run that was killed left: the loop would hand its issue back. */
function forgetKilled(issue: string): void {
  if (!isActive(Number(issue))) remove(inData('active', `${issue}.json`));
}

/** The worktree, and the one of the base commit that a killed run can leave. */
function removeLocal(worktree: string): void {
  mendGitFile(worktree);   // git removes only what it made
  git(['worktree', 'remove', '--force', worktree]);
  dropBaseWorktree(worktree);
}

function lostCommits(branch: string): string {
  const base = defaultBaseBranch();
  const n = git(['rev-list', '--count', `refs/heads/${branch}`, '--not', `refs/remotes/origin/${base}`]);
  return n === null ? '' : `: ${n} commit(s) not on ${base} will be lost`;
}

/** The saved work of a hand-back, and how to continue it instead. */
function sayParked(issue: string, heading = ''): void {
  const saved = readEnv(inData('parked', issue, 'state.env'), ['PARKED_AT', 'PARKED_REASON']);
  if (!saved) return;
  if (heading) say(heading);
  say(`  saved work, handed back at ${saved.PARKED_AT} (${saved.PARKED_REASON}).`);
  say(`            To continue it instead: answer on the issue, put ${LABEL.ready} back, then ${fcmd('run')} ${issue}`);
}

/** The ready label approves an issue of the factory's own account: not what this person has not seen. */
function requireApproved(issue: string, label: string): void {
  const why = label === LABEL.ready ? notApproved(issue) : null;
  if (why) die(`${why} Nothing was released: read the issue and put the label on it on GitHub, or release it with --to info`);
}

function confirm(): void {
  out('Continue? [y/N] ');
  if (!/^(y|Y|yes)$/.test(readLine())) { say('aborted'); exit(1); }
}

function setOnlyLabel(issue: string, label: string): void {
  for (const l of [LABEL.progress, LABEL.needsInfo, LABEL.review, LABEL.fixReview, LABEL.ready, LABEL.changes, LABEL.steward]) {
    if (l !== label) gh(['issue', 'edit', issue, '--remove-label', l], { stderr: 'drop' });
  }
  ghMust(['issue', 'edit', issue, '--add-label', label]);
}
