// What this run does with the issue: build it, investigate or fix a bug, answer a review, or go on
// where an earlier run stopped.
import fs from 'node:fs';
import path from 'node:path';
import { chosenFindings, postedFindings, reviewMarks, type Posted } from '../code-review/ai.ts';
import { allowed, isFactoryAccount, writesForFactory } from '../lib/accounts.ts';
import { parseAgentAnswer } from '../lib/agent-answers.ts';
import { byAi } from '../lib/ai-comment.ts';
import { approvedBy, askedBy, rootCauseApproved } from '../lib/approval.ts';
import { config, readEnv } from '../lib/config.ts';
import { isFile, remove, writeJson } from '../lib/files.ts';
import { commentEditor, commentOn, gh, ghJson, isLabeled, issueEvents, lastLabeled, repoName, repoVisibility, setLabel, type Comment, type PullRequest } from '../lib/github.ts';
import { exit, log } from '../lib/io.ts';
import { branchOf, folderOf } from '../lib/kinds.ts';
import { branchExists, defaultBaseBranch, kit, LABEL, worktreeFor } from '../lib/kit.ts';
import { ensureLabel } from '../lib/labels.ts';
import { answersFrom, byAgent, handbackAt, issueAnswers, lastPosted, validAnswersRange } from '../lib/parked.ts';
import { dependencyState, prMarkerField } from '../lib/queue.ts';
import { questions, settleAsked } from '../lib/reviewers.ts';
import { shownIn } from '../lib/saved-marks.ts';
import { recordOf } from '../lib/saved-ref.ts';
import { sha256 } from '../lib/text.ts';
import { changesRequested, openSince, readUpTo, sentAt, talkOn, cameToReview, withdrawnMark, type Talk } from '../steward/people.ts';
import { reviewStateAfterRun } from './labels.ts';
import { planSteward, sayCalledOff } from './steward.ts';
import { showOnPr } from '../watch/mirror.ts';
import { refuseResume, signature, startOver } from './handback.ts';
import { taskName } from './rules.ts';
import { bugDir, endWith, inRun, INVESTIGATED_KEYS, isResumedBuild, isResumedInvestigation, outcome, PARKED_KEYS, parkedDir, record, type HumanReview, type ReviewItem, type Run } from './run.ts';

/** Sets the phase, the branch, the base and what is known from before; refuses what cannot go on. */
export function plan(r: Run): void {
  const { kind, doneWhen, gateLevel, execution, spec, plan: planPath } = r.task;
  r.base = r.trunk = r.task.base || config.BASE_BRANCH || defaultBaseBranch();
  r.branch = branchOf(kind, r.issue);
  if (r.phase === 'review') planReview(r);
  else if (kind === 'feature') planFeature(r);
  else planBug(r);

  // An existing worktree stays where it is.
  r.worktree = worktreeFor(r.branch, path.join(kit.worktrees, folderOf(kind, r.issue)));
  record(r, { kind, phases: [r.phase], branch: r.branch, base: r.base, worktree: r.worktree });
  log(`kind: ${kind} | phase: ${r.phase} | done_when: ${doneWhen}`);
  log(`gate: ${gateLevel} | execution: ${execution} | base: ${r.base} | branch: ${r.branch}`);
  if (kind === 'feature') log(`spec: ${spec} | plan: ${planPath}`);
  if (r.parked && isResumedInvestigation(r)) log(`resumes the investigation handed back at ${r.parked.PARKED_AT} (run ${r.parked.PARKED_RUN})`);
  if (r.parked && isResumedBuild(r)) log(`continues the work handed back at ${r.parked.PARKED_AT} (run ${r.parked.PARKED_RUN}, ${r.parked.PARKED_REASON})`);
  if (r.phase === 'fix') log(`root cause ${r.bug.status} | locked regression tests: ${r.bug.locked.join(' ')}`);
  if (r.human) record(r, { pr_url: r.pr, review: { items: r.human.items.length } });
  if (isResumedBuild(r)) checkSavedWork(r);
}

// ---- a feature -------------------------------------------------------------------------
function planFeature(r: Run): void {
  if (isFile(path.join(parkedDir(r), 'state.env'))) { loadParked(r); return; }
  if (!r.task.dependsOn) return;
  // The tasks it depends on: merged (build on the trunk), an open PR (build on top of it: a stacked
  // PR), or not ready (wait; nothing is claimed).
  const deps = dependencyState(r.task.dependsOn);
  if (deps.state === 'wait') {
    log(`#${r.issue} waits for the tasks it depends on (${r.task.dependsOn}): ${deps.reason}`);
    endWith(r, 8, 'waiting', 'dependency', deps.reason);
  } else if (deps.state === 'stack') {
    r.stackedOn = r.base = deps.branch;
    r.stackedPr = deps.pr;
    log(`stacked: builds on #${deps.issue}'s open pull request ${deps.pr} (\`${deps.branch}\`); its PR will target that branch`);
  } else if (deps.state === 'merged') log(`the tasks it depends on are merged: builds on ${r.base}`);
}

/** The saved state of a handed-back feature or fix, to continue it on the base it was built on, whatever
 *  its dependencies and the configuration say now. Answers count from SINCE, or from its first
 *  hand-back. */
function loadParked(r: Run, since?: string): void {
  const p = readEnv(path.join(parkedDir(r), 'state.env'), PARKED_KEYS) ?? exit(1);
  r.parked = p;
  r.base = p.SAVED_BASE;
  r.trunk = p.SAVED_TRUNK;
  r.stackedOn = p.SAVED_STACKED_ON;
  r.stackedPr = p.SAVED_STACKED_PR;
  config.SPEC_IN_PR = p.SAVED_SPEC_IN_PR === 'true';
  r.answersFrom = answersFrom(r.source, p.FIRST_RUN, since ?? p.FIRST_AT);
  r.answers = issueAnswers(r.source, '', r.answersFrom);
  // Not answersFrom: that can be the time of the root cause, or from a clock that is behind.
  r.handedBackAt = p.SAVED_HANDED_BACK_AT || handbackAt(r.source, p.PARKED_RUN);
  // The reviewers' passes start over; what they found and what was answered does not.
  r.reviewers.sha = p.SAVED_REVIEWED_SHA;
  r.judgedSha = p.SAVED_JUDGED_SHA || p.SAVED_REVIEWED_SHA;   // an older version saved only that one
  const store = path.join(parkedDir(r), 'findings.json');
  if (isFile(store)) fs.copyFileSync(store, r.reviewers.store);
}

/** Saved work continues only for the approved content it was built from, and a question needs its
 *  answer. Its worktree is compared once the lock is taken (openParkedWorktree). */
function checkSavedWork(r: Run): void {
  const p = r.parked!;
  if (p.SAVED_HASH !== r.task.hash) {
    refuseResume(r, `The approved content is not the one this work was built from. To build the new one, start over: ${startOver(r)}.`, 'content_changed');
  }
  const aboutTask = p.PARKED_REASON === 'spec_question';
  const asked = aboutTask || p.PARKED_REASON.startsWith('agent_blocked');
  if (asked) {
    // It would only ask again. An answer from before its last question does not count. Nor does one that
    // GitHub's times, in whole seconds, put together with that question.
    const said = issueAnswers(r.source, p.PARKED_RUN, p.PARKED_AT);
    if (!said.slice(Math.max(0, said.findLastIndex((s) => s.kind === 'question'))).some((s) => s.kind === 'answer' && !(aboutTask && s.agent))) {
      const agentOff = aboutTask ? ` It is about the ${taskName(r)} itself, so an answer of the agent in the conversation does not count.`
        : config.AGENT_ANSWERS === 'off' && (r.source.comments ?? []).some((c) => parseAgentAnswer(c.body ?? ''))
        ? ' An answer of the agent in the conversation does not count on this machine (`AGENT_ANSWERS` is off).' : '';
      refuseResume(r, `The ${aboutTask ? 'factory' : 'agent'} stopped with a question, and nobody in \`ALLOWED_AUTHORS\` has answered it since.${r.leftOut}${agentOff} Answer in a comment on this issue, then put \`${LABEL.ready}\` back. To start over: ${startOver(r)}.`, 'no_answer');
    }
  }
  // In this run's copy: the saved state keeps the question until the run hands back or has its pull request.
  if (aboutTask) for (const f of questions(r.reviewers.store, 'asked')) settleAsked(r.reviewers.store, f.id, 'the human\'s answer on the issue');
  // The run before may have ended just after it opened the pull request. When that holds the commit the
  // work stopped at, nothing is left for an agent: this run only finishes. Not when the agent had a
  // question: then the answer still has to go in.
  const open = openPrs(r);
  if (!open) { log(`could not read whether ${r.branch} has an open pull request, so nothing was started. Run it again.`); return exit(1); }
  const pr = open[0];
  if (pr && !asked && isCleanPrint(p.PARKED_TREE) && pr.headRefOid === p.PARKED_SHA && pr.body?.includes('<!-- factory-pr:v1 ')) {
    r.finishOnly = true;
    r.pr = pr.url;
    log(`its pull request is open already and holds this work: ${r.pr}. Only what was left is done, without an agent`);
  }
}
/** A saved worktreePrint without uncommitted changes; an older version saved none, and resumed only a
 *  clean worktree. */
export const isCleanPrint = (print: string): boolean => print === '' || print === sha256('');

type OpenPr = Pick<PullRequest, 'number' | 'url' | 'body' | 'headRefOid' | 'isCrossRepository'>;
/** The open pull requests of the branch in this repository: a fork can have a branch of the same name.
 *  Null when GitHub cannot be asked. */
export const openPrs = (r: Run): OpenPr[] | null =>
  ghJson<OpenPr[]>(['pr', 'list', '--head', r.branch, '--state', 'open', '--json', 'number,url,body,headRefOid,isCrossRepository'], { stderr: 'show' })
    ?.filter((p) => !p.isCrossRepository) ?? null;

// ---- a bug -----------------------------------------------------------------------------
function planBug(r: Run): void {
  if (isFile(path.join(bugDir(r), 'state.env'))) { planApproved(r); return; }
  r.phase = 'investigate';
  const saved = path.join(bugDir(r), 'investigation.env');
  if (!isFile(saved)) return;
  if (!branchExists(r.branch)) {
    log(`the branch ${r.branch} of the handed-back investigation is gone: investigating from the start`);
    if (!r.dry) dropInvestigation(r, 'refused');
    return;
  }
  const p = readEnv(saved, PARKED_KEYS) ?? exit(1);
  r.parked = p;
  r.bug.investigateBase = p.INVESTIGATE_BASE;
  r.bug.askedRun = p.FIRST_RUN || p.PARKED_RUN;   // an older version saved no FIRST_*
  r.bug.askedAt = answersFrom(r.source, r.bug.askedRun, p.FIRST_AT || p.PARKED_AT);
}
export function dropInvestigation(r: Run, ...more: string[]): void {
  for (const f of ['investigation.env', 'question.md', 'reason.md', 'summary.md', ...more]) remove(path.join(bugDir(r), f));
}

/** The fix of an investigated bug: only after the root cause was approved, which is the ready label that
 *  someone in ALLOWED_AUTHORS put back after that phase. */
function planApproved(r: Run): void {
  r.phase = 'fix';
  const saved = readEnv(path.join(bugDir(r), 'state.env'), INVESTIGATED_KEYS) ?? exit(1);
  r.bug = {
    investigateBase: saved.INVESTIGATE_BASE, baseSha: saved.SAVED_BASE_SHA, sha: saved.INVESTIGATED_SHA, at: saved.INVESTIGATED_AT,
    locked: saved.LOCKED_TESTS.split('\n').filter(Boolean), repro: saved.REPRO_LINE, status: '', askedRun: saved.ASKED_RUN, askedAt: saved.ASKED_AT,
  };
  let since = r.bug.at;
  if (isFile(path.join(parkedDir(r), 'state.env'))) {
    // The fix was handed back. What steered it before that stays in, so answers count from the root
    // cause; with this Mac's clock ahead, from GitHub's time of the hand-back.
    loadParked(r, r.bug.at);
    since = r.answersFrom;
  }
  const what = 'root cause';
  const shown = shownIn(lastPosted(r.source));
  if (!shown) {
    refuseResume(r, `No ${what} of the factory that counts is on this issue: its comment was deleted, or edited by someone outside \`ALLOWED_AUTHORS\`, so what was approved is not known. To start over: ${startOver(r)}.`, 'approval_missing');
  }
  // Without its commit: from a version that did not say it, and those shared nothing.
  if (shown.sha ? shown.sha !== r.bug.sha : recordOf(r.issue) !== null) {
    refuseResume(r, `The saved ${what} is not the one that the factory last showed on this issue, so nobody approved it. To start over: ${startOver(r)}.`, 'approval_missing');
  }
  // Only now: an answer in the investigation is no approval of the root cause it led to.
  if (r.bug.askedAt) addInvestigationAnswers(r);

  const last = lastLabeled(r.issue, LABEL.ready);
  // What a person approves is what the last comment showed: not before it was there.
  const seen = !shown.sha || r.parked !== null || (last !== null && last.at >= shown.at);
  if (last && last.at > since && seen && (allowed(last.by) || agentContinues(r, last.by))) {
    // Putting back a fix that stopped answers it; who approved the root cause stays as it was.
    r.bug.status = r.parked?.SAVED_ROOTCAUSE_STATUS || approvedBy(last.by);
    return;
  }
  const why = !last ? 'GitHub does not say who put it back'
    : !allowed(last.by) ? `it was put back by \`${last.by}\`, who is not in \`ALLOWED_AUTHORS\`, at ${last.at}`
      : `it was put back by \`${last.by}\` at ${last.at}, before the factory stopped for you (${seen ? since : shown.at})`;
  if (r.parked) {
    refuseResume(r, `This work continues only after someone in \`ALLOWED_AUTHORS\` has put \`${LABEL.ready}\` back, and ${why}. To continue, someone in \`ALLOWED_AUTHORS\` puts it back.`, 'approval_missing');
  }
  log(`#${r.issue} was investigated at ${r.bug.at}, but ${LABEL.ready} was not put back by someone in ALLOWED_AUTHORS since: ${why}. Refusing.`);
  endWith(r, 6, 'refused', 'approval_missing', 'ready label not re-applied by an allowed user');
}

/** The factory's own account put the label back with an answer of the agent (AGENT_ANSWERS). That goes on
 *  with a fix whose root cause was approved before; it approves none. */
const agentContinues = (r: Run, by: string): boolean => r.parked !== null && isFactoryAccount(by) && rootCauseApproved(r.parked.SAVED_ROOTCAUSE_STATUS)
  && byAgent(issueAnswers(r.source, r.parked.PARKED_RUN, r.parked.PARKED_AT)).length > 0;

/** Answers count from the first hand-back of the bug's investigation. r.handedBackAt stays that of the
 *  fix, so they allow no test to change. */
export function addInvestigationAnswers(r: Run): void {
  const from = answersFrom(r.source, r.bug.askedRun, r.bug.askedAt);
  if (!r.answersFrom || from < r.answersFrom) r.answersFrom = from;
  r.answers = issueAnswers(r.source, '', r.answersFrom);
}


// ---- a review of the open pull request ---------------------------------------------------
type ReviewedPr = Pick<PullRequest, 'number' | 'url' | 'body' | 'createdAt' | 'baseRefName'>;
const shaIn = (text: string): string => /^[0-9a-f]*/.exec(text)?.[0] ?? '';

function planReview(r: Run): void {
  if (r.steward) { planSteward(r, (pr) => { r.human = reviewOf(r, { ...pr, baseRefName: pr.base }, { items: [], forHuman: [], from: '' }, ''); return r.human.items; }); return; }
  // Asking for changes is a decision: it counts only from someone in ALLOWED_AUTHORS. The factory may have
  // put the label back since (a usage limit): what a person asked after the last hand-over still stands.
  const events = issueEvents(r.issue) ?? exit(1);
  const last = events.findLast((e) => isLabeled(e, LABEL.changes))?.actor?.login ?? '';
  const reviews = cameToReview(events);
  const handedOver = events.findLastIndex((e) => reviews.has(e));
  let by = allowed(last) ? last : askedBy(events.slice(handedOver + 1), LABEL.changes).by || last;
  const list = ghJson<(ReviewedPr & Pick<PullRequest, 'headRefOid' | 'isCrossRepository'>)[]>(['pr', 'list', '--head', r.branch, '--state', 'open', '--json', 'number,url,body,createdAt,baseRefName,headRefOid,isCrossRepository'], { stderr: 'show' })?.filter((p) => !p.isCrossRepository) ?? exit(1);
  const pr = list[0];
  const talk = pr && talkOn(repoName(), pr.number);
  if (talk === null) { log('could not read what people said on the pull request, so nothing was started. Run it again.'); return exit(1); }
  const since = pr && talk && openSince(talk, events, pr.createdAt);
  // They can put the label on the pull request too, and the factory copies it to the issue. Asked only when the factory put the label on
  // the issue. A label that somebody else put there is copied to the pull request in the factory's name, and is no request.
  if (pr && !allowed(by) && writesForFactory(last)) by = askedBy(issueEvents(pr.number) ?? exit(1), LABEL.changes, events[handedOver]?.created_at).by || by;
  let byReview = false;
  if (pr && talk && since && !allowed(by)) {
    // The steward puts the label on for who requested changes on GitHub.
    if (config.STEWARD) by = changesRequested(talk, since) || by;
    const review = reviewMarks(talk).at(-1);
    if (!allowed(by) && review?.result === 'changes' && review.at >= since) {
      if (review.head !== pr.headRefOid) return withdrawn(r, pr.url, since, `the AI review that asked for changes was of another commit, so ${reviewStateAfterRun() === LABEL.aiReview ? 'it is reviewed again' : 'the next look is yours'}`, reviewStateAfterRun());
      byReview = true;
    } else if (config.STEWARD && isFactoryAccount(by)) return withdrawn(r, pr.url, since, 'the request for changes on it does not stand any more', LABEL.review);
  }
  if (!byReview && !allowed(by)) {
    log(`#${r.issue}: ${LABEL.changes} was not applied by someone in ALLOWED_AUTHORS (by '${by || '?'}'). Refusing.`);
    endWith(r, 6, 'refused', 'untrusted_requester', by || 'unknown');
  }
  if (!pr || !talk || !since) {
    log(`#${r.issue} has no open pull request from ${r.branch}: nothing to revise. Refusing.`);
    return endWith(r, 6, 'refused', 'no_open_pr', r.branch);
  }
  r.pr = pr.url;
  const gathered = readUpTo(talk, since);
  const found = gatherReview(pr, talk, since, gathered);
  const { items, from } = found;
  r.human = reviewOf(r, pr, found, gathered);
  writeJson(inRun(r, 'review-items.json'), items);
  log(`PR ${r.pr}: ${items.length} review item(s) since ${since}, comments from: ${from} (requested by ${byReview ? 'the AI review' : `@${by}`})`);
  if (!items.length) nothingToAddress(r, from, since);
}

/** The request for changes, which was no person's label, does not count any more when its round begins. TO: the label of who has
 *  the next look. */
function withdrawn(r: Run, pr: string, since: string, why: string, to: string): never {
  log(`${why}. Nothing to do.`);
  if (r.dry) endWith(r, 0, 'dry_run', 'none', why);
  if (to === LABEL.aiReview && !ensureLabel(to)) exit(1);
  const f = inRun(r, 'withdrawn.md');
  fs.writeFileSync(f, byAi('note', `${withdrawnMark(since)}\n**No review round:** ${why}. What was said here stays open for the next one.\n`));
  // Without it the label that follows would count as the end of a round, and what people said as dealt with.
  if (gh(['pr', 'comment', pr, '--body-file', f]) === null) { log('could not comment on the PR, so the label stays. Run it again.'); return exit(1); }
  if (!setLabel(r.issue, LABEL.changes, to)) return exit(1);
  showOnPr(pr, to);
  outcome(r, 'called_off', 'none', why);
  sayCalledOff(r, why);
  return exit(0);
}

function reviewOf(r: Run, pr: Omit<ReviewedPr, 'createdAt'>, found: Gathered, gathered: string): HumanReview {
  const body = pr.body ?? '';
  readMarker(r, pr);
  return { ...found, gathered, prBody: body, head: '', markImplBase: shaIn(prMarkerField(body, 'impl_base')), markBaseSha: shaIn(prMarkerField(body, 'base_sha')), answers: new Map(), settled: new Map() };
}

/** The factory wrote in the PR body when it opened it what a review round needs. */
function readMarker(r: Run, pr: Omit<ReviewedPr, 'createdAt'>): void {
  const mark = (key: string): string => prMarkerField(pr.body ?? '', key);
  r.bug.locked = mark('locked_tests').split(',').filter(Boolean);
  // A stacked PR builds on the branch it targets now; the trunk is where it lands.
  if (pr.baseRefName) r.base = pr.baseRefName;
  r.trunk = mark('trunk') || r.trunk;
  r.stackedOn = mark('stacked_on');
  // What the human answered while the PR was built: the same range is read again.
  const range = mark('answers');
  if (validAnswersRange(range)) {
    const [from = '', to = ''] = range.split('..');
    r.answers = issueAnswers(r.source, '', from, to);
    const at = mark('handed_back');
    r.handedBackAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at) ? at : '';
  } else if (range) {
    log(`ignored in the PR's factory marker: answers=${range} is not a range of two times, so this round gets no earlier answers`);
  }
}

type Reviewer = Comment['author'] & { is_bot?: boolean };
interface Reviews {
  reviews?: ({ state: string; submittedAt: string } & Written)[];
  comments?: ({ createdAt: string } & Written)[];
}
interface Written { author: Reviewer | null; authorAssociation?: string; body?: string; id?: string; includesCreatedEdit?: boolean }
/** edited: its GraphQL id when it was changed after it was written, else ''. sure: false when only its times say so: sending
 *  a review changes that of its inline comments too. */
type Found = Omit<ReviewItem, 'id' | 'trusted'> & { edited: string; sure: boolean };
/** The words are those of a person who decides: anyone who can write here can edit their comment. */
function theirWords({ by, at, edited, sure }: Found): boolean {
  if (!allowed(by) || !edited) return allowed(by);
  const editor = commentEditor(edited);
  if (editor ? allowed(editor) : editor === '' && !sure) return true;
  log(`the comment by ${by} of ${at} decides nothing: ${editor === null ? 'who edited it could not be read' : `it was last edited by '${editor || 'an account GitHub does not name'}'`}`);
  return false;
}

type Gathered = Pick<HumanReview, 'items' | 'forHuman' | 'from'>;
/** The review of the open PR by the people that count, sent from SINCE on (openSince) and before GATHERED,
 *  when TALK was read, numbered R1..Rn: review summaries, inline comments and conversation. And what the AI reviews found. */
function gatherReview(pr: ReviewedPr, talk: Talk, since: string, gathered: string): Gathered {
  let from = ['everyone', 'collaborators'].includes(config.REVIEW_COMMENTS_FROM) ? config.REVIEW_COMMENTS_FROM : 'allowed';
  // On a public repository anyone can comment: never take instructions from everyone there.
  if (from === 'everyone' && repoVisibility() === 'PUBLIC') {
    from = 'collaborators';
    log('public repository: review comments from collaborators only (REVIEW_COMMENTS_FROM=everyone applies to private repositories)');
  }
  const onPr = ghJson<Reviews>(['pr', 'view', pr.url, '--json', 'reviews,comments'], { stderr: 'show' }) ?? exit(1);
  const person = (a: Reviewer | null, assoc = 'NONE'): Pick<Found, 'by' | 'assoc' | 'bot'> => ({ by: a?.login ?? '', assoc, bot: a?.is_bot ?? false });
  const change = (c: Written): Pick<Found, 'edited' | 'sure'> => ({ edited: c.includesCreatedEdit ? c.id ?? '' : '', sure: true });
  const found: Found[] = [
    ...(onPr.reviews ?? []).map((v) => ({ kind: v.state === 'CHANGES_REQUESTED' ? 'review, changes requested' : 'review',
      ...person(v.author, v.authorAssociation), at: v.submittedAt, where: null, hunk: null, body: v.body ?? '', ...change(v) })),
    ...(onPr.comments ?? []).map((c) => ({ kind: 'comment', ...person(c.author, c.authorAssociation), at: c.createdAt, where: null, hunk: null, body: c.body ?? '', ...change(c) })),
    ...talk.inline.map((c) => ({ kind: 'inline', by: c.user?.login ?? '', assoc: c.author_association ?? 'NONE', bot: c.user?.type === 'Bot',
      at: sentAt(talk, c), where: `${c.path}:${c.line ?? c.original_line ?? '?'}`, hunk: c.diff_hunk ?? null, body: c.body ?? '',
      edited: c.updated_at && c.updated_at !== c.created_at ? c.node_id ?? '' : '', sure: false })),
  ];
  // Bots ([bot] logins are GitHub Apps, which only repository admins install) count with REVIEW_BOTS=true
  // in any mode; people as REVIEW_COMMENTS_FROM says.
  // The factory's own account reviews nothing.
  const counts = (i: Found): boolean => allowed(i.by)
    || (isFactoryAccount(i.by) ? false : i.bot ? config.REVIEW_BOTS : from === 'everyone' || (from === 'collaborators' && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(i.assoc)));
  const now = (i: { at: string }): boolean => i.at >= since && i.at < gathered;
  const said = found.map((i) => ({ ...i, bot: i.bot || i.by.endsWith('[bot]') }))
    .filter((i) => now(i) && i.body.trim() !== '' && !i.body.includes('<!-- factory-') && counts(i))
    .map((i) => { const { edited: _, sure: __, ...item } = i; return { ...item, trusted: !i.bot && theirWords(i) }; });
  const ai = [...lastReviewFindings(talk), ...chosenFindings(talk)].filter(now);
  const items = [...said, ...ai.filter((f) => f.for === 'agent').map(aiItem)]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map((i, k): ReviewItem => ({ ...i, id: `R${k + 1}` }));
  return { items, forHuman: ai.filter((f) => f.for === 'human').map((f) => ({ ...aiItem(f), id: '' })), from };
}
/** Of the reviews of the loop only the last one counts: it says again what is still open of those before it. */
function lastReviewFindings(talk: Talk): Posted[] {
  const last = reviewMarks(talk).at(-1);
  return last ? postedFindings(talk).filter((f) => f.at >= last.at && f.id.startsWith(`${last.round}.`)) : [];
}
/** Never trusted, whoever posted it: an AI wrote it. */
const aiItem = (f: Posted): Omit<ReviewItem, 'id'> => ({ kind: f.id ? `finding ${f.id}` : 'finding', by: '', assoc: '', bot: true, trusted: false, at: f.at,
  where: f.path ? `${f.path}:${f.line || '?'}` : null, hunk: null, body: f.text, ai: { id: f.id, for: f.for } });

function nothingToAddress(r: Run, from: string, since: string): never {
  log(`nothing to address: no review comments (from: ${from}) since the factory handed the PR over`);
  outcome(r, 'refused', 'no_review_comments', `since ${since}`);
  if (!r.dry) {
    const f = inRun(r, 'no-review.md');
    fs.writeFileSync(f, byAi('note', `<!-- factory-no-review:v1 -->\n**Factory found no review comments to address** on ${r.pr} since it handed the PR over (${since}).\n\n`
      + `Leave your comments on the PR (a review, inline comments or a comment), then put \`${LABEL.changes}\` back.\n\n${signature(r)}`));
    commentOn(r.issue, f);
    setLabel(r.issue, LABEL.changes, LABEL.review);
  }
  return exit(6);
}
