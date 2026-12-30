// Which issue this run works on, and whether its text and comments may be acted on.
import fs from 'node:fs';
import { distrusted, personApproval } from '../lib/approval.ts';
import { config } from '../lib/config.ts';
import { writeJson } from '../lib/files.ts';
import { hasLabel, issueNumbers, resolveIssueNumber, viewIssue } from '../lib/github.ts';
import { die, exit, log } from '../lib/io.ts';
import { LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { decisionsWaiting, dropEditedComments } from '../lib/parked.ts';
import { reviewRounds, runnableReadyIssues, wantsRound } from '../lib/queue.ts';
import { continuable, hasSavedWork, settleSaved } from '../lib/saved.ts';
import { proposalOf } from '../routines/marker.ts';
import { askApproval, refuseIssue } from './handback.ts';
import { newSteward } from './steward.ts';
import { endWith, inRun, outcome, record, step, type Run } from './run.ts';

/** ASKED: the issue the human named, or the factory's pull request for it; '' for the next one. */
export async function pick(r: Run, asked: string): Promise<void> {
  const named = asked ? namedIssue(r, asked) : 0;

  await step(r, '1. back-pressure');
  if (!r.dry) settleSaved();
  const waiting = decisionsWaiting();
  log(`decisions waiting for you (PRs, root causes, open questions): ${waiting} (limit ${config.MAX_REVIEW})`);
  // Review changes you asked for, then saved work that is ready again, finish work already in flight:
  // they go first, and the limit does not hold them back.
  const inFlight = named || reviewRounds()[0] || continuable()[0] || 0;
  if (!(inFlight && finishesWork(inFlight)) && waiting >= config.MAX_REVIEW) {
    log('too many decisions are waiting for you. Review PRs, approve root causes or answer questions first; producing more is not progress.');
    notify('Factory stopped', `Decisions waiting: ${waiting}/${config.MAX_REVIEW}`, { attention: true });
    endWith(r, 3, 'queue_full', 'back_pressure', `${waiting} decisions waiting, limit ${config.MAX_REVIEW}`);
  }

  await step(r, '2. pick');
  // None can run: the oldest ready one says why (exit 4 or 8).
  const issue = inFlight || runnableReadyIssues()[0] || issueNumbers(LABEL.ready)[0];
  if (!issue) { log(`nothing labeled ${LABEL.ready}`); return endWith(r, 0, 'nothing_to_do', 'none', ''); }
  r.issue = issue;
  readIssue(r);
}

function namedIssue(r: Run, asked: string): number {
  const issue = resolveIssueNumber(asked);
  if (issue === null) {
    outcome(r, 'refused', 'not_factory_pr', `#${asked}`);
    return die(`#${asked} is a pull request the factory did not open`);
  }
  if (issue !== asked) log(`#${asked} is the factory's pull request for issue #${issue}`);
  return Number(issue);
}
function finishesWork(issue: number): boolean {
  const labels = viewIssue(issue, ['labels']);
  if (!labels) return false;
  if (hasLabel(labels, LABEL.changes)) log(`#${issue}: you requested changes on its PR; that goes first and is not held back by the limit`);
  else if (wantsRound(labels)) log(`#${issue}: its pull request conflicts with its base or a check fails; that goes first and is not held back by the limit`);
  else if (hasLabel(labels, LABEL.ready) && hasSavedWork(issue)) log(`#${issue}: its saved work continues; that goes before new work and is not held back by the limit`);
  else return false;
  return true;
}

function readIssue(r: Run): void {
  const n = r.issue;
  const issue = viewIssue(n, ['number', 'title', 'body', 'author', 'labels', 'state', 'url', 'comments'], { stderr: 'show' }) ?? exit(1);
  r.title = issue.title;
  r.url = issue.url ?? '';
  r.body = issue.body ?? '';
  record(r, { issue: n, title: r.title });
  fs.writeFileSync(inRun(r, 'body.md'), r.body + '\n');
  log(`#${n} ${r.title}`);
  if (issue.state !== 'OPEN') { outcome(r, 'refused', 'not_open', `#${n} is not open`); die(`#${n} is not open`); }
  if (wantsRound(issue)) r.phase = 'review';
  else if (!hasLabel(issue, LABEL.ready)) {
    outcome(r, 'refused', 'not_ready', `not labeled ${LABEL.ready} or ${LABEL.changes}`);
    die(`#${n} is not labeled ${LABEL.ready} or ${LABEL.changes} (claimed, parked, waiting for review, or never queued)`);
  }

  // What a person asked for goes first; that round then takes the steward's label off too.
  if (r.phase === 'review' && !hasLabel(issue, LABEL.changes)) r.steward = newSteward();
  r.leftLabels = [...(config.STEWARD ? [LABEL.steward] : []), LABEL.needsInfo].filter((l) => hasLabel(issue, l));

  // Issue text becomes instructions to an agent with a shell on this Mac. Untrusted authors are refused
  // without the runner writing anything back.
  const doubt = distrusted(n, issue);
  // The factory's own issue that waits for an approval says so, and is ready no longer: the label that
  // approves it can then be put on.
  if (doubt?.category === 'not_approved') {
    if (r.phase !== 'review') refuseIssue(r, doubt.why, doubt.category);
    if (!r.steward) askApproval(r, doubt, issue.comments ?? []);
  }
  if (doubt) {
    log(`${doubt.why.replace(/\.$/, '')}. Refusing.`);
    endWith(r, 6, 'refused', doubt.category, doubt.by);
  }
  if (proposalOf(r.body)) {
    const person = personApproval(n, issue);
    r.triaged = person === 'none';
    r.approvalKnown = person !== 'unknown';
    if (r.triaged) record(r, { triaged: true });
  }
  // Comments become instructions too: from here on only those that count are there.
  const leftOut = dropEditedComments(issue);
  if (leftOut === null) { log(`could not read who edited a comment on #${n}, so nothing was started. Run it again.`); return exit(1); }
  r.leftOut = leftOut;
  r.source = { comments: issue.comments ?? [] };
  writeJson(inRun(r, 'issue.json'), issue);
}
