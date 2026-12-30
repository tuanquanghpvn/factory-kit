// The label change that ends a run. GitHub can refuse it or be away, and the issue would then stay in progress with
// nobody to go on. So it is tried a few times, and what is left is kept with the run's record for settleOwed
// (watch/owed.ts). Only while the run still holds the issue: another one can have taken it meanwhile.
import type { Active, Owed } from '../batch/state.ts';
import { hasLabel, isLabeled, issueEvents, labelEvents, setLabel, unlabel, viewIssue, type IssueEvent } from '../lib/github.ts';
import { config } from '../lib/config.ts';
import { utc } from '../lib/files.ts';
import { log, sleepSync } from '../lib/io.ts';
import { fcmd, LABEL, REVIEW_STATES } from '../lib/kit.ts';
import { ensureLabel } from '../lib/labels.ts';
import { notify } from '../lib/news.ts';
import { stoppedAbout } from '../lib/news-text.ts';
import { showOnPr } from '../watch/mirror.ts';
import { record, type Run } from './run.ts';

/** What is to change, and what this machine's own failed tries did of it. */
export type Change = Pick<Owed, 'remove' | 'add' | 'half' | 'tried'>;
/** The run that claimed: the event of that, when it is known, and its start. */
export type Claim = Pick<Active, 'claim' | 'started_at'>;
export const claimOf = (r: Run): Claim => ({ started_at: r.json.started_at, ...(r.claim ? { claim: r.claim } : {}) });
/** Whose turn it is on an issue that a run has claimed:
 *    ours       its claim is the last one
 *    unproven   in progress, and which event its claim was is not known
 *    unclaimed  not in progress and as before the claim, which GitHub may never have taken
 *    done       the labels are as they should be
 *    moved      its claim is the last one, and somebody has changed the labels since
 *    other      another run has claimed it since
 *    closed, unknown (GitHub cannot be asked) */
export type Standing = 'ours' | 'unproven' | 'unclaimed' | 'done' | 'moved' | 'other' | 'closed' | 'unknown';
const STATES = [LABEL.ready, LABEL.progress, LABEL.needsInfo, LABEL.fixReview, ...REVIEW_STATES];
/** The label of who looks next at a pull request that a run opened or updated: the AI, when the loop is there to start it. */
export const reviewStateAfterRun = (): string => (config.AI_REVIEW && config.WATCH ? LABEL.aiReview : LABEL.review);
/** The review states that an issue has now, for the change that takes them off. Only those: gh refuses a label that the repository
 *  does not have. */
export function reviewStatesOn(issue: number): string[] {
  let on: string[] = [];
  patiently(() => {
    const now = viewIssue(issue, ['labels']);
    if (now) on = REVIEW_STATES.filter((l) => hasLabel(now, l));
    return now !== null;
  });
  return on;
}

export function standing(issue: number, { claim, started_at }: Claim, wanted: Change): Standing {
  const { remove, add } = wanted;
  const now = viewIssue(issue, ['state', 'labels']);
  const events = labelEvents(issue, LABEL.progress);
  if (!now || !events) return 'unknown';
  if (claim && events.findLast((e) => e.event === 'labeled')?.id !== claim) return 'other';
  if (now.state !== 'OPEN') return 'closed';
  if (!remove.some((l) => hasLabel(now, l)) && (add === null || hasLabel(now, add))) return 'done';
  if (hasLabel(now, LABEL.progress)) return claim ? 'ours' : 'unproven';
  if (STATES.some((l) => l !== add && !remove.includes(l) && hasLabel(now, l))) return 'moved';
  const last = events.at(-1);
  if (!last || (!claim && last.created_at < started_at)) return 'unclaimed';
  // The claim is gone. GitHub can have taken half of the change; otherwise somebody took it off.
  if (last.event !== 'unlabeled') return 'unknown';   // GitHub does not list that yet
  return ownDoing(last, wanted) ? 'ours' : 'moved';
}
/** GitHub's clock and this machine's may differ by so much. */
const APART = 10_000;
const ownDoing = (off: IssueEvent, { half, tried }: Change): boolean => (off.id !== undefined && off.id === half)
  || (tried !== undefined && Date.parse(off.created_at) >= Date.parse(tried[0]) - APART && Date.parse(off.created_at) <= Date.parse(tried[1]) + APART);

/** Makes the change. When it fails, notes in WANTED whether factory:in-progress went by it, or else when it was tried. S: what
 *  standing said just before. */
export function change(issue: number, wanted: Change, s: Standing): boolean {
  const { remove, add } = wanted;
  if (add === LABEL.aiReview && !ensureLabel(add)) return false;
  const from = utc();
  if (add === null ? unlabel(issue, ...remove) : setLabel(issue, remove, add)) return true;
  if (s === 'moved') return false;   // it was off before
  const now = viewIssue(issue, ['labels']);
  if (now && hasLabel(now, LABEL.progress)) return false;
  const last = labelEvents(issue, LABEL.progress)?.at(-1);
  if (last?.event === 'unlabeled' && last.id !== undefined) wanted.half = last.id;
  else wanted.tried = [from, utc()];
  return false;
}

/** One second between tries; less in the tests. */
export const retryUnit = (): number => Number(process.env['FACTORY_RETRY_MS'] || 1000);
/** Until it works, three times within a few seconds. */
export function patiently(what: (attempt: number) => boolean): boolean {
  return [0, 1, 4].some((wait, i) => { if (wait) sleepSync(wait * retryUnit()); return what(i); });
}

/** At most one claim of the issue since SINCE: null when GitHub does not say. */
export function claimedOnce(issue: number, since: string): boolean | null {
  const events = issueEvents(issue);
  return events ? events.filter((e) => isLabeled(e, LABEL.progress) && e.created_at >= since).length <= 1 : null;
}

/** set: the labels are as they should be; owed: the next command does it; other: another run has the issue; moved: somebody
 *  has changed its labels. With the last two nothing is changed. */
export type Ended = 'set' | 'owed' | 'other' | 'moved';
/** Changes the label at the end of a run, or leaves that to the next command. */
export function endLabel(r: Run, remove: readonly string[], add: string | null): Ended {
  const wanted: Change = { ...triesOf(r.owed), remove: [...new Set(remove)].filter((l) => l !== add), add };
  let ended = 'owed' as Ended;
  r.owed = null;
  patiently((i) => {
    const s = standing(r.issue, claimOf(r), wanted);
    // Labels that you changed while it worked count for nothing at first, but for all after its own change failed.
    if (s === 'other' || (s === 'moved' && i > 0)) ended = s;
    else if (s === 'done') ended = 'set';
    else if (s === 'unknown' || (s === 'unproven' && !claimedOnce(r.issue, r.json.started_at))) return false;
    else if (change(r.issue, wanted, s)) ended = 'set';
    return ended !== 'owed';
  });
  if (ended === 'other') { log(`another run has claimed #${r.issue} since: its labels stay as they are`); return ended; }
  r.alsoOn = add ? [add] : [];   // a stop right after it hands the issue back
  if (ended === 'moved') { log(`somebody has changed the labels of #${r.issue}: they stay as they are`); return ended; }
  if (ended === 'set') {
    if (add === LABEL.needsInfo) record(r, { back_to_human: true });
    // A round of the steward adds none: the state from before it is back.
    const state = r.pr ? add ?? reviewStatesOn(r.issue)[0] : null;
    if (state) showOnPr(r.pr, state);
    return ended;
  }
  r.owed = { ...wanted, comment: '', since: utc() };
  const what = add ? `put ${add} on #${r.issue}` : `take ${LABEL.progress} off #${r.issue}`;
  log(`GitHub did not ${what}: the loop does it at its next check, or ${fcmd('run')} or ${fcmd('batch')} before it starts`);
  notify(`Factory: #${r.issue} has the wrong label`, `${r.title}. The run has ended, and GitHub did not ${what}. The loop on this machine tries again at each check; without it, the next ${fcmd('run')} or ${fcmd('batch')} here.`,
    { link: r.url, about: stoppedAbout(r, 'GitHub did not take the label', `nothing while the loop is on; without it, run ${fcmd('run')} or ${fcmd('batch')} here`) });
  return ended;
}
const triesOf = (o: Owed | null): Pick<Owed, 'half' | 'tried'> => ({ ...(o?.half ? { half: o.half } : {}), ...(o?.tried ? { tried: o.tried } : {}) });
/** Says who does what next, and the label only when it is there. */
export const sayNext = (r: Run, ended: Ended, label: string, next: string): void => log(`${ended === 'set' ? `issue #${r.issue} -> ${label}. ` : ''}${next}`);
