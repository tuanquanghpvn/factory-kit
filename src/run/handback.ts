// Stopping: hands an issue back with its work saved, or refuses it before it is claimed.
import fs from 'node:fs';
import path from 'node:path';
import { isTooHard, tooHardMark, writerIn } from '../history/too-hard.ts';
import { allowed, writesForFactory } from '../lib/accounts.ts';
import { byAi } from '../lib/ai-comment.ts';
import type { Distrust } from '../lib/approval.ts';
import { inContainers } from '../container/settings.ts';
import { config, readEnv } from '../lib/config.ts';
import { isFile, parseJson, readText, remove, utc, writeAtomic } from '../lib/files.ts';
import { commentOn, gh, setLabel, type Comment } from '../lib/github.ts';
import { exit, log } from '../lib/io.ts';
import { handbackHeadline, stripMarkerLines } from '../lib/issues.ts';
import { fcmd, LABEL, PARK_MARK, REFUSED_MARK } from '../lib/kit.ts';
import { ensureLabel } from '../lib/labels.ts';
import { notify } from '../lib/news.ts';
import { stoppedAbout, stoppedWhat, stoppedYou, tooHardWhat } from '../lib/news-text.ts';
import { dropParked, questionRegion, saveEnv, savedStateOf, worktreePrint } from '../lib/parked.ts';
import { git } from '../lib/proc.ts';
import { detailsBlock, linesOf, sanitizeAgentText, scrubSecrets, trimBlankLines } from '../lib/text.ts';
import { isDirIn, removeIn } from '../lib/worktree-files.ts';
import { endLabel, reviewStatesOn } from './labels.ts';
import { allMissing } from './missing.ts';
import { dropWork, sharedMark, sharedNote, shareWork } from './shared.ts';
import { dropRound, rememberAsked, sayStopped, stewardHandback } from './steward.ts';
import { bugDir, inContext, inRun, inWorktree, outcome, parkedDir, record, textOf, type Run } from './run.ts';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** What to tell the human when no agent asked something. */
export function handbackQuestion(category: string): string {
  if (/^check:(protected_path|investigation_protected_path|proposed_fix_protected|.*too_large)$/.test(category)) {
    return 'An answer cannot allow this: change the setting or narrow the work. You can still give guidance, or put the label back to continue.';
  }
  if (category === 'not_approved') return 'Read the issue as it is now on GitHub, and put the label back there: that approves it, and the work continues.';
  if (category === 'auto_mode_stopped') return 'Say how to go on without the refused action, or put the label back to try again.';
  return ['budget_exceeded', 'stopped_by_user', 'runner_crashed', 'container_lost', 'worktree_tampered', 'usage_limit', 'claude_call_failed'].includes(category)
    ? 'Nothing to decide: put the label back to continue.'
    : 'Give guidance on how to go on, or put the label back to continue.';
}

/** Before the claim: the issue goes from ready to needs-info. run.json says so only when GitHub took the label; else
 *  the issue is still ready, and the next run says it again. */
function noLongerReady(r: Run): void {
  if (setLabel(r.issue, LABEL.ready, LABEL.needsInfo)) record(r, { back_to_human: true });
}
/** When this issue has saved work, `refused` next to it says that it did not continue: the run id,
 *  then the reason. */
function writeRefused(r: Run, reason: string): void {
  const state = savedStateOf(r.issue);
  if (!state) return;
  const f = path.join(path.dirname(state), 'refused');
  try { writeAtomic(f, `${r.id}\n${reason}\n`); } catch { log(`could not write ${f}`); }
}
function comment(r: Run, name: string, text: string): void {
  fs.writeFileSync(inRun(r, name), byAi('note', text));
  commentOn(r.issue, inRun(r, name));
}
/** The hand-back at the end of a claimed run: what GitHub does not take is kept for later. So is the comment of a label that is
 *  still to come: it belongs after that. */
function lastComment(r: Run, name: string, text: string): void {
  const file = inRun(r, name);
  fs.writeFileSync(file, byAi('question', text));
  if (!r.owed) {
    if (commentOn(r.issue, file)) return;
    log(`GitHub did not take the comment on #${r.issue}: the loop posts it at its next check`);
  }
  r.owed = { remove: [], add: null, since: utc(), ...r.owed, comment: file };
}
export const signature = (r: Run): string => `<sub>run ${r.id}</sub>\n`;

// ---- before the claim ------------------------------------------------------------------
/** The issue itself is not valid. */
export function refuseIssue(r: Run, reason: string, category = 'invalid_issue'): never {
  log(`parking #${r.issue}: ${reason}`);
  outcome(r, 'invalid_issue', category, reason);
  if (r.dry) exit(6);
  writeRefused(r, reason);
  comment(r, 'park.md', `<!-- factory-invalid:v1 -->\n**Factory could not start this issue.**\n\n${reason}\n\n`
    + `Fix the issue (or recreate it with \`${fcmd('feature')}\` or \`${fcmd('bug')}\`), then put the \`${LABEL.ready}\` label back.\n\n${signature(r)}`);
  noLongerReady(r);
  notify(`Factory: #${r.issue} could not start`, r.title,
    { link: r.url, about: stoppedAbout(r, 'the issue is not valid', `fix the issue, then put ${LABEL.ready} back`) });
  return exit(6);
}

const NOT_APPROVED = '<!-- factory-not-approved:v1 -->';
/** A review round waits until a person approves what the issue says now. Its label stays, so the loop comes
 *  by again: the issue says it once for each change. */
export function askApproval(r: Run, { why, since }: Distrust, comments: readonly Comment[]): void {
  const said = comments.some((c) => (c.body ?? '').includes(NOT_APPROVED) && c.createdAt > since && (allowed(c.author?.login ?? '') || writesForFactory(c.author?.login ?? '')));
  if (r.dry || said) return;
  comment(r, 'not-approved.md', `${NOT_APPROVED}\n**Factory has not addressed your review yet.**\n\n${why} Leave \`${LABEL.changes}\` on it as well: the round then starts.\n\n${signature(r)}`);
  notify(`Factory: #${r.issue} waits for your approval`, r.title,
    { link: r.url, about: { issue: r.issue, title: r.title, state: 'turn', what: 'approve the issue as it is now', you: 'read the comment on the issue' } });
}

/** The saved work cannot continue. Nothing is claimed and the state stays, with the refusal next to
 *  it. The issue says why, and is no longer ready, or the loop would try it again at every check. The
 *  label goes first, as in parkClaimed. */
export function refuseResume(r: Run, why: string, category: string): never {
  const reason = scrubSecrets(why);   // it may hold a command and its output
  log(`#${r.issue} cannot continue: ${reason}`);
  outcome(r, 'refused', category, reason);
  if (r.dry) exit(6);
  writeRefused(r, reason);
  noLongerReady(r);
  comment(r, 'refused.md', `${REFUSED_MARK}\n**Factory could not continue this issue.**\n\n${reason}\n\n${signature(r)}`);
  notify(`Factory: #${r.issue} could not continue`, r.title,
    { link: r.url, about: stoppedAbout(r, 'the saved work cannot continue', 'read the comment on the issue') });
  return exit(6);
}
export const startOver = (r: Run): string => `\`${fcmd('release')} ${r.issue} --to ready\``;

// ---- saving where the work stopped -------------------------------------------------------
/** The working agent's Claude session. A run stopped inside its first call has it only in that call's
 *  transcript. */
function parkedSession(r: Run): string {
  const known = r.agent.session || r.agent.lastSession;
  if (known) return known;
  const newest = fs.readdirSync(r.dir).filter((n) => /^(implementer|fixer)-.*\.stream\.jsonl$/.test(n))
    .map((n) => ({ n, at: fs.statSync(inRun(r, n)).mtimeMs })).sort((a, b) => b.at - a.at)[0]?.n;
  for (const line of newest ? linesOf(textOf(inRun(r, newest))) : []) {
    const id = parseJson<{ session_id?: string } | null>(line)?.session_id;
    if (id) return id;
  }
  return '';
}

/** What both kinds of saved state share, plus VALUES, with the question, the reason and the summary
 *  next to it. The first hand-back's run and time are kept: answers count from there. False when it
 *  could not be saved. */
function saveHandback(r: Run, file: string, phase: string, category: string, values: Record<string, string>): boolean {
  const head = inWorktree(r, ['rev-parse', 'HEAD']);
  const tree = head && worktreePrint(r.worktree);
  if (!head || !tree) return false;
  const at = utc();
  const dir = path.dirname(file);
  const earlier = savedStateOf(r.issue);
  const first = earlier ? readEnv(earlier, ['FIRST_RUN', 'FIRST_AT', 'PARKED_RUN', 'PARKED_AT']) : null;
  const { question, summary, feedback } = r.agent;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'question.md'), question + '\n');
    // A run that ended before its agent replied keeps the earlier summary, and the earlier reason: no
    // agent has dealt with the findings in it yet.
    if (summary || !isFile(path.join(dir, 'summary.md'))) fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
    if (summary || feedback || !isFile(path.join(dir, 'reason.md'))) {
      // Feedback that is still set was never answered (readReply clears it): it goes along.
      const reason = r.agent.reason.includes(feedback) ? r.agent.reason
        : `${r.agent.reason}\n\nFindings of the round before, not dealt with yet:\n\n${feedback}`;
      fs.writeFileSync(path.join(dir, 'reason.md'), sanitizeAgentText(reason) + '\n');
    }
    saveEnv(file, {
      PARKED_PHASE: phase, PARKED_RUN: r.id, PARKED_AT: at,
      // A state saved by an older version has no FIRST_*: its own hand-back is the first known.
      FIRST_RUN: first ? first.FIRST_RUN || first.PARKED_RUN : r.id, FIRST_AT: first ? first.FIRST_AT || first.PARKED_AT : at,
      PARKED_SHA: head, PARKED_TREE: tree, PARKED_REASON: category, ...values,
    });
    remove(path.join(dir, 'refused'));
    return true;
  } catch (e) {
    log(`could not save where the work stopped: ${message(e)}`);
    return false;
  }
}

/** Where a handed-back investigation continues. */
function saveInvestigation(r: Run, category: string): boolean {
  const head = inWorktree(r, ['rev-parse', 'HEAD']);
  if (!head) return false;
  removeProbes(r);
  const saved = saveHandback(r, path.join(bugDir(r), 'investigation.env'), 'investigate', category,
    { INVESTIGATE_BASE: r.bug.investigateBase || head, SAVED_BASE_SHA: r.baseSha });
  if (saved) shareWork(r);
  return saved;
}

/** Where a handed-back feature or fix continues. False when nothing is saved: a review round, nothing
 *  built yet, or a worktree that cannot be trusted (then an older state must not resume it either). The
 *  findings go last: without the latest ones their judges repeat themselves, but no answer is there
 *  without its commit. */
export function saveParked(r: Run, category: string): boolean {
  if (r.phase === 'review' || !r.implBase) return false;
  if (category === 'verifier_changed_branch' || category === 'check:prove_restore_failed') { dropParked(r.issue); dropWork(r); return false; }
  const dir = parkedDir(r);
  const saved = saveHandback(r, path.join(dir, 'state.env'), r.phase, category, {
    // After a turn that auto mode ended, a new session: the old one would go on from its refusals.
    // And that of a container ended with it.
    PARKED_SESSION: category === 'auto_mode_stopped' || inContainers() ? '' : parkedSession(r), SAVED_BASE: r.base, SAVED_BASE_SHA: r.baseSha, SAVED_IMPL_BASE: r.implBase, SAVED_TRUNK: r.trunk,
    SAVED_STACKED_ON: r.stackedOn, SAVED_STACKED_PR: r.stackedPr, SAVED_HASH: r.task.hash, SAVED_SPEC_IN_PR: String(config.SPEC_IN_PR),
    SAVED_ROOTCAUSE_STATUS: r.bug.status, SAVED_HANDED_BACK_AT: r.handedBackAt, SAVED_REVIEWED_SHA: r.reviewers.sha, SAVED_JUDGED_SHA: r.judgedSha,
  });
  const store = readText(r.reviewers.store);
  if (saved && store !== null) {
    try { writeAtomic(path.join(dir, 'findings.json'), store); } catch { log(`could not save the findings in ${dir}`); }
  }
  if (saved) shareWork(r, category === 'worktree_tampered' ? 'its `.git` file was replaced, so look at it here first' : '');
  return saved;
}

/** Deletes untracked *.factory-probe.* files, the name the investigator gives a probe that must sit in
 *  the test tree to run (it may not delete files itself). */
export function removeProbes(r: Run): void {
  for (const f of (git(['ls-files', '-z', '--others', '--exclude-standard'], r.worktree) ?? '').split('\0')) {
    if (!/\.factory-probe\./.test(path.basename(f))) continue;
    removeIn(path.join(r.worktree, f));
    log(`  removed probe file ${f}`);
  }
}

/** Deletes what the investigator left in CONTEXT_DIR/scratch: git ignores it, but the project's lint may not. */
export function clearScratch(r: Run): void {
  const dir = inContext(r, 'scratch');
  if (!isDirIn(dir)) return;
  removeIn(dir);
  log(`  removed the scratch files in ${config.CONTEXT_DIR}/scratch`);
}

// ---- after the claim -------------------------------------------------------------------
/** Hands the issue back (REASON is markdown) and saves where it stopped, with the agent's question (a
 *  text by category when no agent asked) and its summary. */
export function parkClaimed(r: Run, reason: string, category: string): void {
  const asked = r.agent.question;
  log(`handing #${r.issue} back to a human`);
  outcome(r, 'parked', category, reason);
  // The label first: the queue reads it, and whatever ends this run early must not leave the issue in
  // progress.
  // A request for changes that a person made meanwhile stays.
  const states = reviewStatesOn(r.issue).filter((l) => l !== LABEL.changes);
  const ours = endLabel(r, [LABEL.progress, ...(r.steward ? [LABEL.review] : []), ...states, ...r.alsoOn], LABEL.needsInfo) !== 'other';
  r.stage = 'parked';
  if (r.steward || r.merge) rememberAsked(r);
  if (r.steward && ours) sayStopped(r.pr, r.issue, r.steward.round, r.human!.head);
  if (r.steward) dropRound(r);   // the pull request stays as it is, and the next round starts from it
  r.agent.question ||= handbackQuestion(category);
  r.agent.reason = reason;
  const investigation = r.task.kind === 'bug' && r.phase === 'investigate';
  const saved = investigation ? saveInvestigation(r, category) : saveParked(r, category);
  const missing = allMissing(r.missing.said, r.missing.refused);
  if (missing.length) record(r, { missing });
  if (saved) record(r, { question: r.agent.question });
  // An older state stays with the run before: who has seen that one must hear of this one.
  else writeRefused(r, scrubSecrets(`It went on, and stopped again:\n\n${reason}\n\nWhere it stopped could not be saved. The hand-back comment on the issue says how to go on.`));
  if (!ours) {
    notify(`Factory: a run of #${r.issue} ended`, `${r.title}. Another run has claimed the issue since, so nothing was changed on it. What this one did is on this machine: ${r.dir}`,
      { link: r.url, about: stoppedAbout(r, 'another run claimed the issue', 'nothing was changed on it; what this run did is on this machine') });
    return;
  }
  // A review round has its pull request: that is no work that was given up.
  const tooHard = isTooHard(category) && r.phase !== 'review';
  const writer = writerIn(r.json.claude.calls);
  lastComment(r, 'park.md', scrubSecrets(handbackComment(r, reason, category, asked, saved, investigation)) + (tooHard ? `\n${tooHardMark(category, writer)}\n` : ''));
  if (tooHard && !(ensureLabel(LABEL.tooHard) && gh(['issue', 'edit', String(r.issue), '--add-label', LABEL.tooHard]) !== null)) log(`could not put ${LABEL.tooHard} on #${r.issue}`);
  // Only whether it asked something, never what: this leaves the machine. An answer and the ready label go on only from
  // saved work; after a round of the steward, or without that work, the comment says other steps.
  const about = tooHard ? stoppedAbout(r, tooHardWhat(writer), 'read the comment; another model may do it')
    : stoppedAbout(r, stoppedWhat(category, asked !== ''), stoppedYou(saved && !r.steward && asked !== ''));
  notify(`Factory: #${r.issue} needs you`, r.title, { link: r.url, about });
}
/** The same, and the run ends. */
export function handBack(r: Run, reason: string, category: string, code = 6): never {
  parkClaimed(r, reason, category);
  return exit(code);
}

/** How short an answer can be, when the options have letters. */
function letters(question: string): string {
  if (!/^(> )?\*\*A\. /m.test(question)) return '';
  const [first, second] = [...question.matchAll(/^### Question (F[0-9]+)|^(?:> )?\*\*([0-9]+)\. /gm)].map((m) => m[1] ?? m[2]);
  return `: ${second ? `the letters, such as \`${first}: A, ${second}: B\`` : 'a letter, such as `A`'}, or your own words`;
}

function handbackComment(r: Run, fullReason: string, category: string, asked: string, saved: boolean, investigation: boolean): string {
  // The reason comes after the question region, and readers take the last begin marker: factory marker
  // lines an agent quoted in it are dropped.
  const reason = stripMarkerLines(fullReason);
  if (r.steward) return [`${PARK_MARK}\n${stewardHandback(r, reason)}`, detailsBlock('Where the work is', `- Logs and what was done (\`work.patch\`): \`${r.dir}\``)].join('\n\n') + '\n';
  const headline = handbackHeadline(reason);
  // Not saved and nothing asked, or a review round: the reason stands open.
  const plain = !saved && (r.phase === 'review' || !asked);
  const decision = saved && category === 'spec_question';
  const lead = `${PARK_MARK}\n**${decision ? 'Factory needs your decision.' : 'Factory handed this issue back to you.'}**`;
  const parts = [plain ? `${lead}\n\n${reason}` : `${lead} ${headline}`];
  if (saved) {
    const goesOn = investigation ? 'the investigation resumes from its branch with your answers' : 'the work continues from where it stopped';
    parts.push(`${decision ? '' : '**What it needs from you:**\n\n'}${questionRegion(r.agent.question)}`,
      `### How to answer\n\n1. Comment on this issue${letters(r.agent.question)}.\n2. Put \`${LABEL.ready}\` back.\n3. Run \`${fcmd('run')} ${r.issue}\`: ${goesOn}.`,
      `Or in one step, on ${r.shared?.commit ? 'any machine that shares saved work' : 'this machine'}: \`${fcmd('batch')} answer ${r.issue} "your answer"\`, or \`/factory:run\` in Claude Code.`);
  } else {
    if (!plain) parts.push(`**What it asked:**\n\n${asked}`);   // no region: there is nothing to resume
    parts.push(`**To retry:** Retry after fixing the cause: ${startOver(r)} then \`${fcmd('run')} ${r.issue}\``);
  }
  // The full reason, unless it is open above or the headline already says all of it.
  const more: string[] = [];
  if (!plain && headline !== trimBlankLines(linesOf(reason.replaceAll('\r', ''))).join('\n')) more.push(detailsBlock('Why it stopped', reason));
  // The Logs line holds the run id: handbackAt finds this comment by it.
  more.push(detailsBlock('Where the work is', [
    `- Branch \`${r.branch}\` (${config.REMOTE_CLAIM ? 'pushed to origin' : 'local only'}) and worktree \`${r.worktree}\` were kept for inspection.`,
    `- Logs: \`${r.dir}\``,
    ...(saved && r.shared ? [`- ${sharedNote(r)}`] : []),
    ...(saved ? [`- To start over instead: ${startOver(r)}.`] : []),
  ].join('\n')));
  if (saved && investigation) {
    // A resumed run that ends before its own report keeps the earlier one: the next resume reads the
    // questions from this comment.
    const report = textOf(inContext(r, 'rootcause.md')) || textOf(inContext(r, 'previous-rootcause.md'));
    if (report) more.push(detailsBlock('Investigation report', sanitizeAgentText(report)));
  }
  return `${[...parts, more.join('\n')].join('\n\n')}\n${sharedMark(r)}`;
}
