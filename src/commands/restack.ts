// factory-restack - keep stacked pull requests right while the ones they build on change.
//
//   factory restack [--dry-run] [N ...]   every open stacked factory PR, or these (PR or issue numbers)
//
// A stacked PR was built while the PR of a task it depends on was still open: it targets
// that PR's branch and shows only its own changes. When the PR it builds on:
//   - gets more commits (a review round), its own commits are replayed on top of them;
//   - is merged with a merge commit, it targets the trunk; nothing is rewritten;
//   - is merged by squash or rebase, its own commits are replayed onto the trunk
//     (git rebase --onto: the squashed commit is not replayed twice), and it targets the trunk;
//   - is closed without merging, a comment says so; nothing changes.
// After a replay the gates run again on the new head; the branch is force-pushed with a
// lease (never over a push by someone else), the PR's factory marker is updated, and a
// comment says what moved and the gates' verdict. A replay that conflicts changes nothing:
// the PR gets one comment and the decision is yours.
// It also warns once about a stacked PR merged into a branch whose own PR had already
// merged: its changes never reached the trunk.
//
// The watch runs it before starting work. Exit: 0, or 1 on an error.

import fs from 'node:fs';
import path from 'node:path';
import { byAi } from '../lib/ai-comment.ts';
import { config, loadConfig } from '../lib/config.ts';
import { onEnd, remove, tempDir } from '../lib/files.ts';
import { gh, ghJson, isFactoryBranch, prOfBranch, viewPr, type PullRequest } from '../lib/github.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { defaultBaseBranch, enterRepo, inData, inKit, LABEL, requireSetup } from '../lib/kit.ts';
import { claimFolder } from '../lib/loop.ts';
import { notify } from '../lib/news.ts';
import { git, gitOk, requireCommands, run } from '../lib/proc.ts';
import { prMarkerField } from '../lib/queue.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { scrubSecrets } from '../lib/text.ts';
import { refreshVerified, withVerified } from '../lib/verified.ts';
import { replay, type Range, type Replayed } from '../restack/replay.ts';

type Listed = Pick<PullRequest, 'number' | 'url' | 'headRefName' | 'baseRefName' | 'body'>;
interface Stacked extends Range { number: number; url: string; body: string; parent: string; trunk: string }
interface Job { dry: boolean; temp: string }

export default async function restack(args: string[]): Promise<number> {
  let dry = false;
  const only: string[] = [];
  for (const a of args) {
    if (a === '--dry-run') dry = true;
    else if (a === '-h' || a === '--help') { out(usage(import.meta.filename)); return 0; }
    else if (/^[0-9]+$/.test(a)) only.push(a);
    else die(`unknown argument: ${a}`);
  }
  loadConfig();
  requireCommands('git', 'gh');
  process.env['PATH'] = `${inKit('bin')}:${process.env['PATH'] ?? ''}`;   // TEST_FILES_CMD can name a command of the kit
  enterRepo();
  requireSetup();
  cleanUpWhenStopped();
  const lock = inData('restack.lock');
  if (!claimFolder(lock)) { log('another restack is running'); return 0; }
  onEnd(() => remove(lock));
  const job: Job = { dry, temp: tempDir('factory-restack') };

  // Up to a few passes: a PR whose base moved in this pass is seen again in the next.
  let changed = 0;
  for (let pass = 0; pass < 8; pass++) {
    const before = changed;
    for (const pr of stackedPullRequests(only)) if (await restackOne(pr, job)) changed++;
    if (changed === before || dry) break;
  }
  warnOfLost(job);
  if (!changed) say('nothing to restack');
  return 0;
}

/** The open ones that build on another; ONLY: with these numbers, of the pull request or its issue. */
function stackedPullRequests(only: readonly string[]): Listed[] {
  const all = ghJson<Listed[]>(['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'number,url,headRefName,baseRefName,body']) ?? [];
  const prefix = config.FEATURE_BRANCH_PREFIX;
  return all.filter((p) => p.headRefName.startsWith(prefix) && /<!-- factory-pr:v1 [^>]*stacked_on=[^ >]/.test(p.body ?? '')
    && (!only.length || only.includes(String(p.number)) || only.includes(p.headRefName.slice(prefix.length))));
}

/** Brings one up to date, and says what it did. True when it changed something. */
async function restackOne(p: Listed, job: Job): Promise<boolean> {
  const skip = (why: string): false => { say(`#${p.number}: ${why}`); return false; };
  const body = p.body ?? '';
  const parent = prMarkerField(body, 'stacked_on');
  const base = prMarkerField(body, 'base_sha');
  const trunk = prMarkerField(body, 'trunk') || defaultBaseBranch();
  if (!parent) return false;
  if (!base) return skip('no base_sha in its factory marker; skipped');
  const below = prOfBranch(parent, ['url', 'state', 'baseRefName']);
  if (below === undefined) return skip(`could not read the pull request of ${parent}; skipped`);
  if (!below) return skip(`no pull request for ${parent}; skipped`);
  // Not to be fetched is not the end: the others can still move.
  run('git', ['fetch', '-q', 'origin', ...[p.headRefName, trunk].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)]);
  const head = tip(p.headRefName);
  if (!head) return skip(`could not fetch ${p.headRefName}; skipped`);
  const pr: Stacked = { number: p.number, url: p.url, body, parent, trunk, branch: p.headRefName, head, base, implBase: prMarkerField(body, 'impl_base') };

  if (below.state === 'CLOSED') return baseClosed(pr, below.url, job);
  if (below.state === 'OPEN') {
    if (!gitOk(['fetch', '-q', 'origin', `+refs/heads/${parent}:refs/remotes/origin/${parent}`])) return skip(`${parent} is gone; skipped`);
    const onto = tip(parent);
    return onto !== null && onto !== base && move(pr, parent, onto, `${below.url} has new commits`, job);
  }
  if (isFactoryBranch(below.baseRefName)) return skip(`${parent} was merged into ${below.baseRefName}, not ${trunk}; waits for that one`);
  const onto = tip(trunk);
  if (!onto) return skip(`could not fetch ${trunk}; skipped`);
  // A merge commit: what this PR was built on is in the trunk, commit for commit.
  if (gitOk(['merge-base', '--is-ancestor', base, onto])) return onlyRetarget(pr, below.url, job);
  return move(pr, trunk, onto, `${below.url} was merged by squash or rebase`, job);
}
const tip = (branch: string): string | null => git(['rev-parse', '--verify', `refs/remotes/origin/${branch}`]);

function onlyRetarget({ number, url, parent, trunk, base }: Stacked, belowUrl: string, job: Job): boolean {
  if (job.dry) { say(`#${number}: would target ${trunk} (${parent} merged with a merge commit)`); return true; }
  if (gh(['pr', 'edit', url, '--base', trunk], { stderr: 'drop' }) === null) { say(`#${number}: could not change its base to ${trunk}`); return false; }
  changeBody(url, (body) => unstacked(body, `_Was stacked on \`${parent}\`; it merged, so this PR targets \`${trunk}\` now (\`factory restack\`)._`), job);
  comment(url, `<!-- factory-restack -->
**Factory moved this PR onto \`${trunk}\`.** ${belowUrl} merged with a merge commit, so the commits this PR was built on are in \`${trunk}\` as they were: nothing was rewritten, only the base changed. The gates ran on \`${base.slice(0, 12)}\`; \`${trunk}\` may have more since, which CI checks.`, job);
  say(`#${number}: now targets ${trunk} (${parent} merged with a merge commit)`);
  return true;
}

/** Onto TO: the branch it is stacked on, or the trunk, which it then targets. */
async function move(pr: Stacked, to: string, onto: string, why: string, job: Job): Promise<boolean> {
  const toTrunk = to !== pr.parent;
  if (job.dry) {
    say(`#${pr.number}: would replay its commits onto ${to} (${onto.slice(0, 12)})${toTrunk ? ' and target it' : ''}: ${why}`);
    return true;
  }
  const moved = await replay(pr.number, pr, onto, job.temp);
  if (moved.status !== 'done') { reportNotMoved(pr, to, onto, why, moved, job); return false; }
  if (toTrunk && gh(['pr', 'edit', pr.url, '--base', to], { stderr: 'drop' }) === null) log(`  (could not change the base of ${pr.url} to ${to})`);
  changeBody(pr.url, (now) => {
    const body = verifiedAfter(setMarker(setMarker(now, 'base_sha', onto), 'impl_base', moved.implBase), pr, moved);
    return toTrunk ? unstacked(body, `_Was stacked on \`${pr.parent}\`; it merged, so this PR was moved onto \`${to}\` (\`factory restack\`)._`) : body;
  }, job);
  reportMoved(pr, to, why, moved, job);
  return true;
}

type Moved = Extract<Replayed, { status: 'done' }>;
const isGreen = (moved: Moved): boolean => moved.gates.includes('status=GREEN');
/** What the verifier accepted is the same change on another base: with green gates it stays accepted. */
const verifiedAfter = (body: string, { head }: Stacked, moved: Moved): string =>
  !isGreen(moved) ? withVerified(body, '') : prMarkerField(body, 'verified') === head ? withVerified(body, moved.head) : body;

function reportMoved({ number, url, head }: Stacked, to: string, why: string, moved: Moved, job: Job): void {
  const green = isGreen(moved);
  const verdict = green ? 'green' : 'NOT green';
  if (!green) {
    refreshVerified(url, '');
    notify('Factory: gates not green after a restack', `#${number}`, { link: url, attention: true });
  }
  comment(url, `<!-- factory-restack -->
**Factory moved this PR onto \`${to}\`** because ${why}. Its own commits were replayed with \`git rebase --onto\`: \`${head.slice(0, 12)}\` → \`${moved.head.slice(0, 12)}\`.

\`\`\`text
${moved.gates}
\`\`\`

The gates on the new head are ${verdict}.${green ? '' : ` The \`${LABEL.verified}\` label was removed: look before merging.`}`, job);
  say(`#${number}: moved onto ${to} (${moved.head.slice(0, 12)}), gates ${verdict}`);
}
function reportNotMoved({ number, url }: Stacked, to: string, onto: string, why: string, failed: Exclude<Replayed, { status: 'done' }>, job: Job): void {
  if (failed.status === 'branch-moved') { say(`#${number}: its branch moved on origin meanwhile; nothing pushed, tried again next time`); return; }
  if (failed.status === 'no-worktree') { say(`#${number}: could not make a worktree for it; nothing pushed, tried again next time`); return; }
  const files = failed.files.join(' ');
  say(`#${number}: conflicts moving onto ${to}: ${files}`);
  const mark = `factory-restack:conflict ${onto}`;
  if (hasComment(url, mark)) return;
  comment(url, `<!-- ${mark} -->
**Factory could not move this PR onto \`${to}\`** (${why}): replaying its commits conflicts in ${files || 'some files'}. Nothing was changed. Rebase it by hand (\`git rebase --onto ${to} <the old base>\`), or close it and run its issue again.`, job);
  notify('Factory: a stacked PR conflicts', `#${number} cannot move onto ${to}`, { link: url, attention: true });
}

function baseClosed({ number, url, parent, trunk }: Stacked, belowUrl: string, job: Job): boolean {
  const mark = `factory-restack:closed ${parent}`;
  if (!hasComment(url, mark)) {
    if (job.dry) { say(`#${number}: would say that ${parent} was closed`); return true; }
    comment(url, `<!-- ${mark} -->
**The pull request this one builds on was closed without merging** (${belowUrl}). This PR still targets \`${parent}\` and contains its commits. Close this one too, or rebase it onto \`${trunk}\` by hand.`, job);
    notify('Factory: a stack lost its base', `#${number} builds on a closed PR`, { link: url, attention: true });
  }
  say(`#${number}: ${parent} was closed without merging`);
  return false;
}

/** Stacked PRs merged into a branch whose own PR had merged before: lost. */
function warnOfLost(job: Job): void {
  const merged = ghJson<Pick<PullRequest, 'number' | 'url' | 'headRefName' | 'baseRefName' | 'mergedAt'>[]>(
    ['pr', 'list', '--state', 'merged', '--limit', '100', '--json', 'number,url,headRefName,baseRefName,mergedAt'])
    ?? die('could not read the merged pull requests');
  for (const m of merged) {
    if (![m.headRefName, m.baseRefName].every((b) => b.startsWith(config.FEATURE_BRANCH_PREFIX))) continue;
    const below = prOfBranch(m.baseRefName, ['url', 'state', 'mergedAt']);
    if (!below || below.state === 'OPEN') continue;
    if (below.state === 'MERGED' && (below.mergedAt ?? '') > (m.mergedAt ?? '')) continue;
    if (hasComment(m.url, 'factory-restack:lost')) continue;
    if (job.dry) { say(`#${m.number}: would warn that its changes never reached the trunk`); continue; }
    comment(m.url, `<!-- factory-restack:lost -->
**These changes never reached the trunk.** This PR was merged into \`${m.baseRefName}\` after that branch's own PR (${below.url}) had already merged or closed. Open a new PR from \`${m.headRefName}\` to the trunk, or cherry-pick its commits.`, job);
    notify('Factory: merged changes did not reach the trunk', `#${m.number}`, { link: m.url, attention: true });
    say(`#${m.number}: merged into a branch that had already merged; warned`);
  }
}

// ---- the pull request on GitHub ------------------------------------------------------
const hasComment = (url: string, mark: string): boolean => {
  const pr = ghJson<{ comments?: { body: string | null }[] }>(['pr', 'view', url, '--json', 'comments']);
  return pr?.comments?.some((c) => c.body?.includes(mark)) ?? false;
};
function comment(url: string, text: string, { temp }: Job): void {
  const file = path.join(temp, 'comment.md');
  fs.writeFileSync(file, byAi('note', scrubSecrets(text)) + '\n');
  if (gh(['pr', 'comment', url, '--body-file', file], { stderr: 'drop' }) === null) log(`  (could not comment on ${url})`);
}
/** Read again right before: an AI review can have written in it since. */
function changeBody(url: string, change: (body: string) => string, { temp }: Job): void {
  const file = path.join(temp, 'body.md');
  const now = viewPr(url, ['body']);
  if (now) fs.writeFileSync(file, change(now.body ?? ''));
  if (!now || gh(['pr', 'edit', url, '--body-file', file], { stderr: 'drop' }) === null) log(`  (could not update the marker of ${url})`);
}
/** Changes one value of the factory-pr:v1 marker. */
const setMarker = (body: string, key: string, value: string): string =>
  body.replace(new RegExp(`(<!-- factory-pr:v1 [^>]*?\\b${key}=)\\S*`), (_, start: string) => start + value);
const unstacked = (body: string, note: string): string =>
  setMarker(body, 'stacked_on', '').replace(/^\*\*Stacked on [^\n]*$/m, () => note);
