// Whether the text of an issue may be acted on: who wrote it, who edited it last, and for an issue of the
// factory's own account, or one that a routine proposed, who approved it. And what the people still ask for with a label.
import { allowed, allowedAuthors, isFactoryAccount, knowAccounts } from './accounts.ts';
import { config } from './config.ts';
import { isLabeled, issueEdit, issueEvents, viewIssue, type Edit, type Issue, type IssueEvent } from './github.ts';
import { Exit, exit, log } from './io.ts';
import type { Kind } from './kinds.ts';
import { LABEL } from './kit.ts';
import { isAutoReady, isTriaged, madeHere, proposalOf } from '../routines/marker.ts';

/** SINCE: when what is not approved came to be, '' for from the start. */
export interface Distrust { category: 'untrusted_author' | 'untrusted_editor' | 'not_approved'; by: string; why: string; since: string }
type Text = Pick<Issue, 'author' | 'title' | 'body'>;

/** The factory takes a label off with the one that says it claimed the issue, in one command: GitHub has the
 *  two within seconds, in either order. */
const CLAIM_SECONDS = 10;
const isClaim = (events: readonly IssueEvent[], off: IssueEvent): boolean => events.some((e) => isLabeled(e, LABEL.progress)
  && e.actor?.login === off.actor?.login && Math.abs(Date.parse(e.created_at) - Date.parse(off.created_at)) <= CLAIM_SECONDS * 1000);
/** Who in ALLOWED_AUTHORS last put LABEL on after the time AFTER, unless one of them took it off again
 *  since: that takes back what it said. A claim does not, also when gh is signed in as a person. */
export function askedBy(events: readonly IssueEvent[], label: string, after = ''): { by: string; tookBack: string } {
  let [by, tookBack] = ['', ''];
  for (const e of events) {
    const who = e.actor?.login ?? '';
    if (e.label?.name !== label || !allowed(who)) continue;
    if (e.event === 'labeled' && e.created_at > after) [by, tookBack] = [who, ''];
    else if (e.event === 'unlabeled' && by && !isClaim(events, e)) [by, tookBack] = ['', e.created_at];
  }
  return { by, tookBack };
}

/** Someone in ALLOWED_AUTHORS took LABEL off, whoever had put it on. */
const takenOff = (events: readonly IssueEvent[], label: string): boolean =>
  events.some((e) => e.event === 'unlabeled' && e.label?.name === label && allowed(e.actor?.login ?? '') && !isClaim(events, e));

/** Its last edit, when only people who decide, or the factory in its own issue, wrote and edited it. A text: why it
 *  cannot be told. */
function trustedEdit(n: number | string, issue: Text): Edit | Distrust | string {
  const author = issue.author?.login ?? '';
  const own = isFactoryAccount(author);
  if (!own && !allowed(author)) return { category: 'untrusted_author', by: author, since: '', why: `#${n} was written by '${author}', who is not in ALLOWED_AUTHORS` };
  const edit = issueEdit(n);
  if (!edit) return `could not read who edited #${n}`;
  if (edit.by && !allowed(edit.by) && !(own && isFactoryAccount(edit.by))) {
    return { category: 'untrusted_editor', by: edit.by, since: edit.at, why: `#${n} was last edited by '${edit.by}', who is not in ALLOWED_AUTHORS` };
  }
  return edit;
}
/** What happened to it, when its text is still the one that was read. A text: why it cannot be told. */
function eventsOfText(n: number | string, issue: Text, edit: Edit): IssueEvent[] | string {
  // Changed since it was read: a label that came after that approves another text than this one.
  if (edit.body !== (issue.body ?? '') || edit.title !== issue.title) return `#${n} was edited while it was read`;
  return issueEvents(n) ?? `could not read who approved #${n}`;
}
/** A text: why it cannot be told. */
function judge(n: number | string, issue: Text): Distrust | null | string {
  const edit = trustedEdit(n, issue);
  if (typeof edit === 'string' || 'category' in edit) return edit;
  const author = issue.author?.login ?? '';
  const own = isFactoryAccount(author);
  // The text of a routine is nobody's own, also where the factory works in the name of a person.
  const proposal = proposalOf(issue.body ?? '') !== null;
  if (!own && !proposal) return null;
  const events = eventsOfText(n, issue, edit);
  if (typeof events === 'string') return events;
  // GitHub's times are in whole seconds: a label of the same second may be from before the change.
  const changed = [edit.at, ...events.filter((e) => e.event === 'renamed').map((e) => e.created_at)].sort().at(-1) ?? '';
  const { by, tookBack } = askedBy(events, LABEL.ready, changed);
  // --auto: the person here chose, once for this routine, that what it finds may start.
  if (by || (proposal && isAutoReady(n, issue) && !takenOff(events, LABEL.ready))) return null;
  return { category: 'not_approved', by: author, since: tookBack || changed,
    why: `${own ? `The factory's own account (\`${author}\`) created` : 'A routine of the factory proposed'} this issue, and what it says now has not been approved: `
      + (tookBack ? `someone in \`ALLOWED_AUTHORS\` took \`${LABEL.ready}\` off again (${tookBack})`
        : `nobody in \`ALLOWED_AUTHORS\` has put \`${LABEL.ready}\` on it since its title or text was last written${changed && ` (${changed})`}`)
      + '. Putting that label on it approves it.' };
}
/** Why the text of issue N may not be acted on; null when it may. ISSUE is as it was read before this
 *  is called. The command ends when that cannot be told. */
export function distrusted(n: number | string, issue: Text): Distrust | null {
  const found = judge(n, issue);
  if (typeof found !== 'string') return found;
  log(`${found}, so nothing was started. Run it again.`);
  return exit(1);
}
/** Before the factory puts the ready label on for somebody: why that would approve what nobody approved,
 *  or null. Only an issue of the factory's own account needs the approval; nothing is asked without one. */
export function notApproved(n: number | string): string | null {
  if (!config.FACTORY_ACCOUNT) return null;
  knowAccounts();
  const issue = viewIssue(n, ['author', 'title', 'body']);
  if (!issue) return `Could not read #${n}, so whether it is approved is not known.`;
  if (!isFactoryAccount(issue.author?.login ?? '')) return null;
  const found = judge(n, issue);
  return typeof found === 'string' ? `Whether #${n} is approved is not known: ${found}.` : found?.why ?? null;
}

/** Why the text of an issue of the factory's own account, or of a routine, waits for a person; null when it
 *  does not, and for any other issue. */
export function waitsForApproval(n: number | string, issue: Text): string | null {
  knowAccounts();
  if (!isFactoryAccount(issue.author?.login ?? '') && !proposalOf(issue.body ?? '')) return null;
  const found = judge(n, issue);
  return typeof found === 'string' ? `Whether #${n} is approved is not known: ${found}.` : found?.why ?? null;
}

/** Whether what triage started still holds: issue N was started on this machine, its text is unchanged and nobody took the
 *  label off. ISSUE is as it was read before this is called. Who put the label on since is not asked. */
function triageState(n: number | string, issue: Text): 'holds' | 'does not hold' | 'unknown' {
  if (!proposalOf(issue.body ?? '') || !isTriaged(n, issue)) return 'does not hold';
  // Without anybody who decides, nobody's word against it would be heard.
  if (!allowedAuthors().length) return 'unknown';
  try {
    const edit = trustedEdit(n, issue);
    if (typeof edit === 'string') return 'unknown';
    if ('category' in edit) return 'does not hold';
    const events = eventsOfText(n, issue, edit);
    if (typeof events === 'string') return 'unknown';
    return takenOff(events, LABEL.ready) ? 'does not hold' : 'holds';
  } catch (e) {
    if (e instanceof Exit) return 'unknown';   // GitHub did not say which repository this is
    throw e;
  }
}
/** False also when that cannot be told: only what holds is trusted. */
export const triageHolds = (n: number | string, issue: Text): boolean => triageState(n, issue) === 'holds';
/** The settings with which it could not be told who decides: that is said once, not for each issue of a list. */
let nobodyWith: string | null = null;
const whoDecides = (): string => JSON.stringify([config.FACTORY_ACCOUNT, config.ALLOWED_AUTHORS]);
/** The same for a list that shows it, which may not have asked yet who decides. It is only a mark there: when that cannot
 *  be told there is none, and the list goes on. */
export function startedByTriage(n: number | string, issue: Text): boolean {
  if (!isTriaged(n, issue) || nobodyWith === whoDecides()) return false;   // before anything is asked
  try { knowAccounts(); } catch (e) {
    if (!(e instanceof Exit)) throw e;
    nobodyWith = whoDecides();   // as they are now: knowAccounts may have filled in who is signed in
    return false;
  }
  return triageHolds(n, issue);
}
export type PersonApproval = 'none' | 'possible' | 'unknown';
/** Whether a person approved an issue that triage cleared and that may run. unknown: GitHub could not be read, or another
 *  machine started it. There the ready label of the factory looks like a person's, unless the factory has its own account. */
export function personApproval(n: number | string, issue: Text): PersonApproval {
  const state = triageState(n, issue);
  if (state !== 'does not hold') return state === 'holds' ? 'none' : 'unknown';
  return madeHere(n) || isFactoryAccount(issue.author?.login ?? '') ? 'possible' : 'unknown';
}

/** Whether a person approved, as well, what triage checked; '' when one may have. */
const personSaid = (person: PersonApproval): string =>
  (person === 'none' ? 'no person approved it' : person === 'unknown' ? 'whether a person approved it is not known here' : '');
/** Who wrote and checked the text of an issue when it was no person: a routine wrote the report of a bug, triage a spec. */
export function checkedByTriage(kind: Kind, person: PersonApproval): string {
  const said = personSaid(person);
  return `${kind === 'bug' ? 'written by a routine and checked by triage' : 'written and checked by triage'}${said && ` (${said})`}`;
}
/** For who judges such work, after a sentence; '' when a person may have approved it. */
export const taskDoubt = (person: PersonApproval): string =>
  (person === 'none' ? ' No person approved this task. It is the task all the same, but a doubt about the task itself is worth a finding.' : '');

/** Who approved a root cause, as the state of its fix keeps it. */
export const approvedBy = (login: string): string => `approved by @${login}`;
export const NOT_REVIEWED = 'not reviewed by a human (BUG_FIX_REVIEW=auto)';
/** STATUS says that a person approved it, or that this machine's settings ask nobody. */
export const rootCauseApproved = (status: string): boolean => status.startsWith(approvedBy('')) || (status === NOT_REVIEWED && config.BUG_FIX_REVIEW === 'auto');
