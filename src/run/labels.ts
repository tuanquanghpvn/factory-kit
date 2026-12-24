// The label change that ends a run. GitHub can refuse it or be away, and the issue would then stay in progress with
// nobody to go on. So it is tried a few times, and what is left is kept with the run's record for settleOwed
// (watch/owed.ts). Only while the run still holds the issue: another one can have taken it meanwhile.
import type { Owed } from '../batch/state.ts';
import { hasLabel, isLabeled, issueEvents, lastLabelEvent, setLabel, unlabel, viewIssue } from '../lib/github.ts';
import { utc } from '../lib/files.ts';
import { log, sleepSync } from '../lib/io.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { record, type Run } from './run.ts';

export type Change = Pick<Owed, 'remove' | 'add'>;
/** Whose turn it is on an issue that a run has claimed:
 *    ours       its claim is the last one
 *    unproven   in progress, and which event its claim was is not known
 *    unclaimed  not in progress and as before the claim, which GitHub may never have taken
 *    done       the labels are as they should be
 *    moved      its claim is the last one, and somebody has changed the labels since
 *    other      another run has claimed it since
 *    closed, unknown (GitHub cannot be asked) */
export type Standing = 'ours' | 'unproven' | 'unclaimed' | 'done' | 'moved' | 'other' | 'closed' | 'unknown';
const STATES = [LABEL.ready, LABEL.progress, LABEL.review, LABEL.needsInfo, LABEL.fixReview, LABEL.changes];

export function standing(issue: number, claim: number | null | undefined, { remove, add }: Change): Standing {
  const now = viewIssue(issue, ['state', 'labels']);
  if (!now) return 'unknown';
  const event = claim ? lastLabelEvent(issue, LABEL.progress) : null;
  if (event === undefined) return 'unknown';
  if (claim && event !== claim) return 'other';
  if (now.state !== 'OPEN') return 'closed';
  if (!remove.some((l) => hasLabel(now, l)) && (add === null || hasLabel(now, add))) return 'done';
  if (hasLabel(now, LABEL.progress)) return claim ? 'ours' : 'unproven';
  // GitHub can have taken half of the change: then no other label is there.
  if (STATES.some((l) => l !== add && !remove.includes(l) && hasLabel(now, l))) return 'moved';
  return claim ? 'ours' : 'unclaimed';
}
export const change = (issue: number, { remove, add }: Change): boolean => (add === null ? unlabel(issue, ...remove) : setLabel(issue, remove, add));

const unit = (): number => Number(process.env['FACTORY_RETRY_MS'] || 1000);
/** Until it works, three times within a few seconds. */
export function patiently(what: (attempt: number) => boolean): boolean {
  return [0, 1, 4].some((wait, i) => { if (wait) sleepSync(wait * unit()); return what(i); });
}

/** At most one claim of the issue since SINCE: null when GitHub does not say. */
export function claimedOnce(issue: number, since: string): boolean | null {
  const events = issueEvents(issue);
  return events ? events.filter((e) => isLabeled(e, LABEL.progress) && e.created_at >= since).length <= 1 : null;
}

/** Changes the label at the end of a run, or leaves that to the next command. False when another run has the issue: then
 *  nothing is changed, and nothing is to be said there. */
export function endLabel(r: Run, remove: readonly string[], add: string | null): boolean {
  const wanted: Change = { remove: [...new Set(remove)].filter((l) => l !== add), add };
  let other = false;
  r.owed = null;
  const over = patiently((i) => {
    const s = standing(r.issue, r.claim, wanted);
    other = s === 'other';
    // Labels that you changed while it worked count for nothing at first, but for all after its own change failed.
    if (other || s === 'done' || (s === 'moved' && i > 0)) return true;
    if (s === 'unknown' || (s === 'unproven' && !claimedOnce(r.issue, r.json.started_at))) return false;
    return change(r.issue, wanted);
  });
  if (other) { log(`another run has claimed #${r.issue} since: its labels stay as they are`); return false; }
  r.alsoOn = add ? [add] : [];   // a stop right after it hands the issue back
  if (over) {
    if (add === LABEL.needsInfo) record(r, { back_to_human: true });
    return true;
  }
  r.owed = { ...wanted, comment: '', since: utc() };
  const what = add ? `put ${add} on #${r.issue}` : `take ${LABEL.progress} off #${r.issue}`;
  log(`GitHub did not ${what}: the loop does it at its next check, or ${fcmd('run')} or ${fcmd('batch')} before it starts`);
  notify(`Factory: #${r.issue} has the wrong label`, `${r.title}. The run has ended, and GitHub did not ${what}. The loop on this machine tries again at each check; without it, the next ${fcmd('run')} or ${fcmd('batch')} here.`, { link: r.url });
  return true;
}
