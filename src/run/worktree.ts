// The lock of the issue, its worktree and branch, and the claim on GitHub.
import fs from 'node:fs';
import path from 'node:path';
import type { Active } from '../batch/state.ts';
import { groupOf, whoIs } from '../lib/alive.ts';
import { giveCommits } from '../container/container.ts';
import { enterContainer, withoutFiles } from '../container/for-run.ts';
import { mendGitFile, wasContained } from '../container/own-git.ts';
import { inContainers } from '../container/settings.ts';
import { config } from '../lib/config.ts';
import { isDir, now, readJson, remove, withLock, writeJson } from '../lib/files.ts';
import { hasLabel, labelEvents, setLabel, viewIssue } from '../lib/github.ts';
import { exit, log } from '../lib/io.ts';
import { branchExists, dropBaseWorktree, dropSideWorktree, fcmd, inData, installDeps, kitVersion, LABEL, REVIEW_STATES } from '../lib/kit.ts';
import { changeStart } from '../lib/merges.ts';
import { newsStarted, notify } from '../lib/news.ts';
import type { About } from '../lib/news-text.ts';
import { claimIssueLock, savedStateOf, worktreePrint } from '../lib/parked.ts';
import { git, gitMust, gitOk, run, sleep } from '../lib/proc.ts';
import { restoreFiles } from '../lib/saved.ts';
import { fence, linesOf, sanitizeAgentText, sha256 } from '../lib/text.ts';
import { clearScratch, refuseResume, removeProbes, startOver } from './handback.ts';
import { showOnPr } from '../watch/mirror.ts';
import { patiently, retryUnit } from './labels.ts';
import { conflictItem, planMerge } from './merge.ts';
import { isCleanPrint } from './plan.ts';
import { claimWork } from './shared.ts';
import { askedBefore, callOff, roundStarted } from './steward.ts';
import { endWith, head, headOf, inRun, inWorktree, removeWorktree, show, runGates, sha12, step, stopPoint, tail, textOf, uncommitted, type Merge, type Parked, type Run } from './run.ts';

/** One run at a time works on an issue. TAKEOVER, also from a run that was killed: for one that then checks
 *  what is there, that the worktree is as it was saved or that there is none. */
function takeLock(r: Run, takeOver = r.parked !== null): void {
  const lock = inData('bugs', `${r.issue}.lock`);
  if (withLock(inData('bugs', '.take-lock'), () => claimIssueLock(lock, takeOver))) {
    r.lock = lock;
    // Visible to factory batch status and factory status while this run works on the issue. Only with the
    // lock: a run that is refused must not write over the one that works.
    r.active = inData('active', `${r.issue}.json`);
    writeActive(r);
    return;
  }
  log(`another run is working on #${r.issue} (${lock} exists). If none is, ${fcmd('release')} ${r.issue} removes the lock, and says what else it removes`);
  endWith(r, 4, 'claimed_elsewhere', 'lock', lock);
}

/** With what the run has claimed, and what it still owes. */
export function writeActive(r: Run): void {
  const mine: Active = { issue: r.issue, run_id: r.id, run_dir: r.dir, pid: process.pid, who: whoIs(), group: groupOf(), started_at: r.json.started_at,
    ...(r.claim ? { claim: r.claim } : {}), ...(r.owed ? { owed: r.owed } : {}) };
  writeJson(r.active, mine);
}

/** r.worktree on its branch, at the commit this phase starts from; r.baseSha and what is known of
 *  r.implBase. */
export async function openWorktree(r: Run): Promise<void> {
  await step(r, '3. worktree');
  checkContained(r);
  if (r.phase === 'review') await openReviewed(r);
  else if (r.parked) await openSaved(r, r.parked);
  else if (r.bug.sha) await openInvestigated(r);
  else await makeWorktree(r);
  giveCommits([r.baseSha, r.implBase, r.bug.investigateBase, r.merge?.tip ?? '']);   // the prompts name them
  // Of a run that was killed; the issue is this run's by now.
  dropBaseWorktree(r.worktree);
  dropSideWorktree(r.worktree);
  await stopPoint(r);
}

export const TAMPERED = 'The `.git` file of the worktree was replaced while an agent worked there: git run by hand would have followed it to a repository of the agent, with its settings. The factory did not follow it, and the original is back.';
/** A worktree that a container had: with its own .git file, and never worked in on this machine. */
function checkContained(r: Run): void {
  if (!wasContained(r.worktree)) return;
  const refuse = (why: string, category: string): void => {
    log(`${why}${r.parked ? '' : ` ${fcmd('release')} ${r.issue} removes the worktree.`}`);
    if (r.parked) refuseResume(r, `${why} Then put \`${LABEL.ready}\` back, or start over: ${startOver(r)}.`, category);
    endWith(r, 6, 'refused', category, r.worktree);
  };
  if (mendGitFile(r.worktree)) refuse(`${TAMPERED} Look at the other files in \`${r.worktree}\` first.`, 'worktree_tampered');
  if (!inContainers() && isDir(r.worktree)) refuse(`An agent worked in \`${r.worktree}\` in a container, and with \`RUN_IN=host\` what it left there would run on this machine. Set \`RUN_IN=container\` again.`, 'worktree_of_container');
}

const remoteRef = (branch: string): string => `refs/remotes/origin/${branch}`;
const refspec = (branch: string): string => `+refs/heads/${branch}:${remoteRef(branch)}`;
/** The base branch as it is on origin now; null when it cannot be fetched. Tried twice: a network that is away for a
 *  moment must not become a line in the pull request. */
export async function baseTip(r: Run): Promise<string | null> {
  const fetched = (): boolean => gitOk(['fetch', '-q', 'origin', refspec(r.base)]);
  if (!fetched()) {
    await sleep(3 * retryUnit());
    await stopPoint(r);
    if (!fetched()) return null;
  }
  return git(['rev-parse', remoteRef(r.base)]);
}

async function openReviewed(r: Run): Promise<void> {
  const human = r.human!;
  takeLock(r);
  // Start from the PR as it is on origin, including any commits you pushed to it.
  gitMust(['fetch', '-q', 'origin', refspec(r.base), refspec(r.branch)]);
  const planned = human.head;
  const reviewed = human.head = gitMust(['rev-parse', remoteRef(r.branch)]);
  if (r.steward && planned !== reviewed) callOff(r, 'someone pushed to it meanwhile');
  const onPr = (commit: string): boolean => gitOk(['merge-base', '--is-ancestor', commit, reviewed]);
  if (isDir(r.worktree)) {
    await enterContainer(r, false);
    giveCommits([reviewed]);
    if (uncommitted(r) || !onPr(headOf(r))) {
      log(`${r.worktree} has local changes or commits that are not on the PR. Clean it up, or release the issue (the PR is kept).`);
      endWith(r, 6, 'refused', 'worktree_changed', r.worktree);
    }
    gitMust(['reset', '-q', '--hard', reviewed], r.worktree);
  } else {
    if (branchExists(r.branch) && !onPr(`refs/heads/${r.branch}`)) {
      log(`the local branch ${r.branch} has commits that are not on the PR. Push or delete them first.`);
      endWith(r, 6, 'refused', 'worktree_changed', r.branch);
    }
    gitMust(['worktree', 'add', '-q', ...withoutFiles(), '-B', r.branch, r.worktree, reviewed]);
    await enterContainer(r, true);
    await setUp(r);
  }
  // Where the change starts, from the PR marker; for a PR without one, its merge base.
  const tip = gitMust(['rev-parse', remoteRef(r.base)]);
  const based = git(['merge-base', tip, reviewed]);   // null: the base has another history now
  let start = human.markImplBase;
  if (!start || !onPr(start)) {
    start = based ?? endWith(r, 6, 'refused', 'no_merge_base', `${r.branch} and ${r.base} have no commit in common`);
    log(`no factory marker in the PR body: measuring the change from the merge base ${sha12(start)}`);
  }
  const base = human.markBaseSha && gitOk(['cat-file', '-e', `${human.markBaseSha}^{commit}`]) ? human.markBaseSha : start;
  r.merge = mergeFor(r, tip, start, base);
  // What the base brought by a merge is not part of the change, whoever merged it.
  const from = r.merge ?? (based === null ? { implBase: start, baseSha: base } : changeStart(start, base, based));
  if (!from) log(`${r.base} was merged into the branch and changed what the work was built on: what it brought counts as part of the change`);
  ({ implBase: r.implBase, baseSha: r.baseSha } = from ?? { implBase: start, baseSha: base });
  log(`revising PR ${r.pr} from ${sha12(reviewed)} (change starts at ${sha12(r.implBase)})`);
}

/** The merge of the base that this round starts with, after the claim. */
function mergeFor(r: Run, tip: string, start: string, base: string): Merge | null {
  const human = r.human!;
  const m = planMerge(r, human.head, tip, start, base);
  if (r.steward?.kind === 'conflict') {
    if (typeof m === 'string') endWith(r, 6, 'refused', 'conflict_for_human', m);
    if (!m) callOff(r, 'the conflict is gone');
  } else if (typeof m === 'string') { log(`${r.base} is not merged into the branch: ${m}`); return null; }
  if (m?.conflicts.length) {
    human.items.push({ id: `R${human.items.length + 1}`, kind: `conflict with \`${r.base}\``, by: '', assoc: '', bot: true, trusted: false, at: '', where: null, hunk: null,
      body: conflictItem(r, m, human.head, r.steward ? '' : askedBefore(r, human.head)) });
    writeJson(inRun(r, 'review-items.json'), human.items);
  }
  return m;
}

/** The fix starts where the investigation ended. */
async function openInvestigated(r: Run): Promise<void> {
  takeLock(r);
  r.baseSha = r.bug.baseSha;
  if (!branchExists(r.branch)) {
    log(`the investigated branch ${r.branch} is gone. Release the issue and investigate again.`);
    endWith(r, 6, 'refused', 'branch_gone', r.branch);
  }
  if (!isDir(r.worktree)) {
    gitMust(['worktree', 'add', '-q', ...withoutFiles(), r.worktree, r.branch]);
    await enterContainer(r, true);
    await setUp(r);
  }
  await enterContainer(r, false);
  if (headOf(r) !== r.bug.sha || uncommitted(r)) {
    log(`${r.worktree} is not at the approved commit ${sha12(r.bug.sha)}, or has local changes. Clean it up, or release and start again.`);
    endWith(r, 6, 'refused', 'worktree_changed', r.worktree);
  }
  log(`resuming the approved worktree ${r.worktree} at ${sha12(r.bug.sha)}`);
}

async function openSaved(r: Run, p: Parked): Promise<void> {
  const commitsSince = (base: string, tip: string): string => gitMust(['rev-list', '--count', `${base}..${tip}`]);
  if (r.phase === 'investigate') {
    takeLock(r);
    r.baseSha = p.SAVED_BASE_SHA || r.bug.investigateBase;
    if (isDir(r.worktree)) { await enterContainer(r, false); removeProbes(r); clearScratch(r); }
    await openParkedWorktree(r, p);
    log(`resuming the parked investigation in ${r.worktree} at ${sha12(p.PARKED_SHA)} (${commitsSince(r.bug.investigateBase, p.PARKED_SHA)} commit(s) so far)`);
    return;
  }
  if (!r.finishOnly && !branchExists(r.branch)) {
    refuseResume(r, `The local branch \`${r.branch}\` with the work so far is gone, so there is nothing to continue. To start over: ${startOver(r)}.`, 'branch_gone');
  }
  takeLock(r);
  // Known before the claim: a run that stops at any point from there saves them again.
  r.baseSha = p.SAVED_BASE_SHA;
  r.implBase = p.SAVED_IMPL_BASE;
  r.agent.session = inContainers() ? '' : p.PARKED_SESSION;   // it is not in there
  // A finished one goes away at the end: not with something in it that is not in the pull request.
  if (!r.finishOnly || isDir(r.worktree)) await openParkedWorktree(r, p);
  if (!r.finishOnly) {
    log(`continuing in ${r.worktree} at ${gitMust(['rev-parse', '--short=12', 'HEAD'], r.worktree)} (${commitsSince(r.implBase, r.branch)} commit(s) so far)`);
  }
}

async function makeWorktree(r: Run): Promise<void> {
  gitMust(['fetch', '-q', 'origin', r.base]);
  r.baseSha = gitMust(['rev-parse', `origin/${r.base}`]);
  if (gitOk(['ls-remote', '--exit-code', '--heads', 'origin', r.branch])) {
    log(`origin already has ${r.branch}: another run owns #${r.issue}`);
    endWith(r, 4, 'claimed_elsewhere', 'remote_branch', r.branch);
  }
  takeLock(r, r.parked !== null || r.task.kind !== 'bug');
  if (fs.existsSync(r.worktree) || run('git', ['worktree', 'add', '-q', ...withoutFiles(), '-b', r.branch, r.worktree, r.baseSha]).code !== 0) {
    log(`a local worktree or branch for #${r.issue} already exists: another run owns it`);
    endWith(r, 4, 'claimed_elsewhere', 'local_worktree', r.worktree);
  }
  r.stage = 'local';
  log(`worktree ${r.worktree} at ${r.base}@${sha12(r.baseSha)}`);
  await enterContainer(r, true);
  await installDependencies(r);
  if (config.BASELINE_GATES !== 'none') await checkBaseline(r);
  refuseLeftovers(r);
}
/** The base commit and all that decides what its gates run: the same key gives the same verdict. */
const baselineKey = (r: Run): string => sha256([r.baseSha, kitVersion(), ...(['BASELINE_GATES', 'LANGUAGE', 'SETUP_CMD', 'REQUIRED_FAST', 'REQUIRED_FULL',
  'GATE_CMD_TYPES', 'GATE_CMD_LINT', 'GATE_CMD_TEST', 'GATE_CMD_BUILD', 'GATES_PARALLEL', 'CHECK_TIMEOUT', 'RUN_IN', 'RUN_IMAGE'] as const).map((k) => String(config[k]))].join('\0'));
/** The last green baseline is remembered: the runs of a batch start from the same commit, and check it once. */
async function checkBaseline(r: Run): Promise<void> {
  const file = inData('baseline.json');
  const key = baselineKey(r);
  const green = readJson<{ key: string; at: number; run: string }>(file);
  if (green?.key === key && now() - green.at < config.BASELINE_REUSE) {
    log(`baseline: green in run ${green.run}, at this commit and with these checks: not checked again (BASELINE_REUSE)`);
    return;
  }
  const verdict = await runGates(r, config.BASELINE_GATES, inRun(r, 'baseline.log'));
  log(`baseline: ${verdict}`);
  if (verdict.includes('status=GREEN')) { writeJson(file, { key, at: now(), run: r.id }); return; }
  show(tail(textOf(inRun(r, 'baseline.log')), 30));
  log(`${r.base} is not green before any change. Fix the base branch first: every verdict would be measured against a broken baseline.`);
  notify('Factory stopped', `Baseline gates not green on ${r.base}`, { attention: true });
  endWith(r, 5, 'baseline_red', 'baseline', verdict);
}

// ---- setup ---------------------------------------------------------------------------
async function setUp(r: Run): Promise<void> {
  await installDependencies(r);
  refuseLeftovers(r);
}
async function installDependencies(r: Run): Promise<void> {
  const logFile = inRun(r, 'setup.log');
  const { command, ok } = await installDeps(r.worktree, logFile, config.SETUP_CMD);
  await stopPoint(r);
  if (ok) { if (command) log(`setup: ${command}`); return; }
  if (r.stage === 'remade') {
    refuseRemade(r, `the setup command \`${command}\` failed`, tail(textOf(logFile), 20), 'setup_failed',
      'Fix the cause on this machine (tools, network, sign-in), or set `SETUP_CMD` to a command that works on this branch.');
  }
  show(tail(textOf(logFile), 30));
  log('dependency install failed');
  endWith(r, 5, 'setup_failed', 'dependency_install', command);
}
function refuseLeftovers(r: Run): void {
  const left = uncommitted(r);
  if (!left) return;
  if (r.stage === 'remade') {
    refuseRemade(r, 'setup changed files in it', head(left, 20), 'setup_failed', 'Set `SETUP_CMD` to a command that leaves no changes on this branch.');
  }
  show(head(left, 20));
  log(`setup or gates changed the worktree (above). Commit the lockfile to ${r.base}, add build output to .gitignore, or set SETUP_CMD.`);
  endWith(r, 5, 'setup_failed', 'leftovers', linesOf(left).slice(0, 3).join(' '));
}
/** The worktree of saved work could not be made again. That can be due to this one issue's branch, so it
 *  must not halt a batch (exit 5). */
function refuseRemade(r: Run, what: string, output: string, category: string, advice: string): never {
  return refuseResume(r, `The worktree was deleted, and making it again from the branch \`${r.branch}\` did not work: ${what}.\n\n${fence(sanitizeAgentText(output), 'text')}\n\n`
    + `${advice} Then put \`${LABEL.ready}\` back. Do not commit to the branch: only the commit the work stopped at continues. To start over: ${startOver(r)}.`, category);
}

// ---- the worktree of saved work ----------------------------------------------------------
/** r.worktree on its branch, with the commit and the uncommitted changes of the hand-back, or a refusal.
 *  A deleted one is made again from the branch: its uncommitted changes are lost, so only the commit is
 *  compared. Sets r.treeNote, for the agent. */
async function openParkedWorktree(r: Run, p: Parked): Promise<void> {
  const there = isDir(r.worktree);
  if (there) await enterContainer(r, false);
  const clean = isCleanPrint(p.PARKED_TREE);
  const problem = parkedProblem(r, p, there);
  if (problem) {
    if (there) show(head(inWorktree(r, ['status', '--short']) ?? '', 20));
    refuseResume(r, `${there ? `The worktree \`${r.worktree}\`` : `The branch \`${r.branch}\``} is not as the hand-back left it: ${problem}. `
      + `Undo what changed since, then put \`${LABEL.ready}\` back. To start over: ${startOver(r)}.`, 'worktree_changed');
  }
  if (!there) {
    removeWorktree(r);   // deleted by hand: git still lists it
    r.stage = 'remade';
    const made = run('git', ['worktree', 'add', '-q', ...withoutFiles(), r.worktree, r.branch], { stderr: 'keep' });
    if (made.code !== 0) {
      refuseRemade(r, 'git refused', tail(made.stderr, 20), 'worktree_changed', 'If the branch is checked out somewhere else, switch that checkout to another branch.');
    }
    await enterContainer(r, true);
    await setUp(r);
    r.treeNote = 'The worktree was deleted and has been made again from the branch; nothing was uncommitted.';
    const files = clean ? 'none' : restoreFiles(r.issue, r.worktree);
    if (files === 'failed') {
      refuseResume(r, `Its uncommitted changes, which were shared on origin, could not be put into a new worktree here as they were. Nothing was claimed, and they are still on origin. `
        + `Something on this machine changes files that git checks out (a filter, line endings, a file system that does not tell a.txt from A.txt), or its setup made one of them. To start over: ${startOver(r)}.`, 'saved_files');
    }
    if (files === 'done') {
      r.treeNote = 'The worktree has been made again, with the uncommitted changes it stopped with (`git status`, `git diff`). Commit what belongs to the change and discard the rest.';
      log(`${r.worktree} made from ${r.branch}, with the uncommitted changes from the saved work on origin`);
    } else if (!clean) {
      r.treeNote = 'The worktree was deleted and has been made again from the branch: its uncommitted changes are lost.';
      log(`${r.worktree} was deleted: made again from ${r.branch}, its uncommitted changes are lost`);
    }
  } else {
    r.treeNote = clean ? 'The worktree has no uncommitted changes.'
      : 'The worktree still has the uncommitted changes it stopped with (`git status`, `git diff`). Commit what belongs to the change and discard the rest.';
  }
  const state = savedStateOf(r.issue);
  if (state) remove(path.join(path.dirname(state), 'refused'));   // it goes on now
}
function parkedProblem(r: Run, p: Parked, there: boolean): string {
  if (!there) {
    const at = gitMust(['rev-parse', `refs/heads/${r.branch}`]);
    return at === p.PARKED_SHA ? '' : wrongCommit(at, p);
  }
  const at = inWorktree(r, ['rev-parse', 'HEAD']);
  const tree = worktreePrint(r.worktree);
  const ref = inWorktree(r, ['symbolic-ref', '-q', 'HEAD']) ?? '';   // '': detached
  if (!at || !tree) return 'git cannot read it';
  if (ref !== `refs/heads/${r.branch}`) return `it is not on its branch \`${r.branch}\` but on \`${ref || 'a detached HEAD'}\``;
  if (at !== p.PARKED_SHA) return wrongCommit(at, p);
  const same = isCleanPrint(p.PARKED_TREE) ? isCleanPrint(tree) : tree === p.PARKED_TREE;
  return same ? '' : 'its uncommitted changes are not the ones the work stopped with';
}
const wrongCommit = (at: string, p: Parked): string => `it is at commit \`${sha12(at)}\`, the work stopped at \`${sha12(p.PARKED_SHA)}\``;

// ---- the claim -------------------------------------------------------------------------
export const claimSubject = (issue: number, run: string): string => `factory: claim #${issue} (run ${run})`;
/** What a claim starts, for the news. The order counts: a steward's round is a review too, and an approved
 *  fix can continue saved work. */
export function startedAbout(r: Run): About {
  const about = (state: 'running' | 'again', what: string, when: string): About =>
    ({ issue: r.issue, title: r.title, state, what, you: 'nothing to do', next: `a message when ${when}, or when it needs you` });
  if (r.steward) return about('again', 'repairing the pull request', 'it is repaired');
  if (r.phase === 'review') return about('again', 'addressing your review', 'the answers are on the PR');
  if (r.phase === 'fix') return about('again', 'fixing the bug', 'the draft PR is ready');
  if (r.parked) return about('again', 'going on where it stopped', 'the step ends');
  if (r.phase === 'investigate') return about('running', 'looking for the root cause', 'the root cause is posted');
  return about('running', 'building the feature', 'the draft PR is ready');
}
export async function claim(r: Run): Promise<void> {
  await step(r, '4. claim');
  const from = r.steward ? LABEL.steward : r.phase === 'review' ? LABEL.changes : LABEL.ready;
  // Getting here took minutes: another machine can have taken the issue, or you took the label away. Adding
  // a label that is there leaves no event, so this run could not tell its claim from the other's.
  const before = viewIssue(r.issue, ['labels'], { stderr: 'show' }) ?? exit(1);
  if (!hasLabel(before, from)) {
    log(`#${r.issue} is not labeled ${from} any more: another run has it, or you took it back`);
    endWith(r, 4, 'claimed_elsewhere', 'label_gone', from);
  }
  if (r.phase !== 'review' && !r.bug.sha && !r.parked) {
    if (config.REMOTE_CLAIM) {
      // The first non-forced push of this branch wins; a label alone is not a lock.
      gitMust(['commit', '-q', '--allow-empty', '-m', claimSubject(r.issue, r.id)], r.worktree);
      if (run('git', ['push', '-q', 'origin', `HEAD:refs/heads/${r.branch}`], { cwd: r.worktree }).code !== 0) {
        log(`lost the claim race for #${r.issue}`);
        endWith(r, 4, 'claimed_elsewhere', 'claim_race', r.branch);
      }
    } else log('REMOTE_CLAIM=false: claimed locally only');
  }
  claimWork(r);
  // No stop between the push and the label: from the push on GitHub shows the claim.
  r.stage = 'claimed';
  // Ready next to a review round is the approval of an edit (approval.ts), or left over: not more work.
  // Of the review states only one is on at a time; a round of the steward leaves the one of the human.
  const states = r.steward ? [] : REVIEW_STATES.filter((l) => hasLabel(before, l));
  r.alsoOn = [...new Set([from, ...(r.phase === 'review' && !r.steward ? [LABEL.ready, ...r.leftLabels] : []), ...states])];
  if (!patiently(() => setLabel(r.issue, r.alsoOn, LABEL.progress))) exit(1);
  r.alsoOn = [];
  if (r.steward) roundStarted(r);
  await stopPoint(r);
  const now = viewIssue(r.issue, ['labels'], { stderr: 'show' });
  if (!now || !hasLabel(now, LABEL.progress)) { log(`could not confirm ${LABEL.progress}`); exit(1); }
  // Proof that the claim on GitHub is this run's, for labels.ts and watch/. Without it that changes nothing.
  // GitHub can still show the events of before: one from before this run is the claim of another.
  patiently(() => {
    const event = labelEvents(r.issue, LABEL.progress)?.findLast((e) => e.event === 'labeled');
    r.claim = event && event.created_at >= r.json.started_at ? event.id ?? null : null;
    return r.claim !== null;
  });
  if (r.claim) writeActive(r);
  if (r.pr) showOnPr(r.pr, LABEL.progress);
  log(`claimed: ${r.branch}, #${r.issue} -> ${LABEL.progress}`);
  newsStarted(`Factory: #${r.issue} started`, r.title, r.url, startedAbout(r));
}
