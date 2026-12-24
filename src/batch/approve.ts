// factory-batch approve: shows what waits for a person's approval, a root cause or an issue, and approves
// exactly that with the ready label. It never approves a pull request.
import { waitsForApproval } from '../lib/approval.ts';
import { commentOn, hasLabel, setLabel, viewIssue, type Issue } from '../lib/github.ts';
import { die, out, say } from '../lib/io.ts';
import { block, contentHash, handoffField, hasBlock } from '../lib/issues.ts';
import { fcmd, kit, LABEL, repoOfKey } from '../lib/kit.ts';
import { dropEditedComments, lastRootcause } from '../lib/parked.ts';
import { cleanControls, sha256 } from '../lib/text.ts';
import { proposalOf } from '../routines/marker.ts';
import { bodyFile, refuseCredentials, requireCounted, requireCountedAuthor, textOption, unknownOption } from './words.ts';

export interface Approval { seen: string; text: string }
type Shown = Pick<Issue, 'state' | 'labels' | 'comments' | 'title' | 'body' | 'author' | 'url'>;
/** TEXT: what is approved; PRINT: its hash, which says that nothing of it changed since it was shown. */
interface Waits { kind: 'root cause' | 'issue'; text: string; print: string }

/** The options after the issue number. FOLDER: where the command was called. */
export function parseApproval(args: string[], folder: string): Approval {
  let seen = '';
  let read: (() => string) | null = null;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--seen') { seen = args.shift() || die(`${a} needs the code that ${fcmd('batch')} approve N printed`); continue; }
    const text = textOption(a, args, folder) ?? unknownOption(a);
    if (read) die('the guidance is one text: put it in quotes, or use --file');
    read = text;
  }
  return { seen, text: read?.() ?? '' };
}

export function approve(n: number, { seen, text }: Approval): void {
  requireCountedAuthor(false);
  const before = view(n);
  const waits = whatWaits(n, before);
  if (/\S/.test(text)) {
    if (waits.kind !== 'root cause') die(`only the fix of a root cause takes guidance: change what #${n} says instead. Nothing was changed`);
    requireCounted(text);
    refuseCredentials(text);
  }
  if (!seen) { show(n, before, waits); return; }
  if (seen !== waits.print) die(`what waits on #${n} is not what was shown (${seen}): it changed since. Read it again with ${fcmd('batch')} approve ${n}. Nothing was changed`);

  if (/\S/.test(text) && !commentOn(n, bodyFile(text))) die(`could not post your guidance on #${n}; nothing is approved`);
  // A label that is there already says nothing about what the issue says now.
  const old = [LABEL.fixReview, LABEL.needsInfo, LABEL.ready].filter((l) => hasLabel(before, l));
  if (old.includes(LABEL.ready) && !setLabel(n, LABEL.ready, waits.kind === 'issue' ? kindLabel(before) : LABEL.fixReview)) die(`could not change the labels of #${n}: nothing is approved`);
  if (!setLabel(n, old.filter((l) => l !== LABEL.ready), LABEL.ready)) die(`could not put ${LABEL.ready} on #${n}: nothing is approved`);
  // Changed between the look and the label: the label would approve that.
  const after = viewIssue(n, ['title', 'body', 'comments', 'labels', 'author', 'url', 'state']);
  if (!after || printOf(waits.kind, after) !== waits.print) {
    const off = setLabel(n, LABEL.ready, waits.kind === 'issue' ? kindLabel(before) : LABEL.fixReview);
    die(`#${n} changed, or could not be read, while it was approved${off ? ', so the approval was taken back' : `. Take ${LABEL.ready} off again: it could not be removed`}. Look at it again`);
  }
  const where = hasLabel(before, LABEL.changes) ? 'its review changes run' : waits.kind === 'issue' ? 'it runs' : 'the fix runs';
  say(`#${n}: ${waits.kind} approved${/\S/.test(text) ? ', with your guidance on the issue' : ''} (${LABEL.ready}); ${where} with the loop, or with ${fcmd('batch')} start ${n} on the machine that has the repository`);
}

function view(n: number): Shown {
  const issue = viewIssue(n, ['state', 'labels', 'comments', 'title', 'body', 'author', 'url'], { stderr: 'show' }) ?? die(`could not read #${n} on GitHub`);
  if (issue.state !== 'OPEN') die(`#${n} is not open on GitHub: nothing was changed`);
  if (dropEditedComments(issue) === null) die(`could not read who edited a comment on #${n}: nothing was changed. Try again`);
  return issue;
}
const kindLabel = (issue: Shown): string => (hasLabel(issue, LABEL.bug) ? LABEL.bug : LABEL.feature);

/** Ends the command when nothing on the issue is for this command to approve. */
function whatWaits(n: number, issue: Shown): Waits {
  const refuse = (why: string): never => die(`#${n} ${why}. Nothing was changed`);
  if (hasLabel(issue, LABEL.progress)) refuse('is being worked on');
  if (hasLabel(issue, LABEL.fixReview)) {
    const report = lastRootcause(issue)?.body ?? refuse('has no root cause of the factory on it that counts: read the issue on GitHub');
    return { kind: 'root cause', text: report, print: printOf('root cause', issue) };
  }
  if (hasLabel(issue, LABEL.review)) refuse(`has a draft pull request: review and merge it on GitHub, or ask for changes with ${fcmd('batch')} review ${n}`);
  const unseen = waitsForApproval(n, issue);
  if (hasLabel(issue, LABEL.needsInfo) && !unseen) refuse(`waits for an answer: ${fcmd('batch')} answer ${n}`);
  if (hasLabel(issue, LABEL.changes) && !unseen) refuse('has review changes that run without another approval');
  if (hasLabel(issue, LABEL.ready) && !unseen) refuse('is approved already');
  const body = issue.body ?? '';
  if (!hasBlock('handoff', body) && proposalOf(body)) refuse(`is a proposal without a spec: plan it with /factory:new ${n}, and approve that`);
  if (!hasBlock('handoff', body)) refuse(`is no issue that the factory can build: ${fcmd('feature')} or ${fcmd('bug')} (/factory:new) makes one`);
  const handoff = block('handoff', body);
  const kind = handoffField('kind', handoff) === 'bug' ? 'bug' : 'feature';
  if (contentHash(kind, body) !== handoffField('content_sha256', handoff)) refuse('was edited after it was created, and the factory would refuse it: create it again');
  return { kind: 'issue', text: body, print: printOf('issue', issue) };
}
const printOf = (kind: Waits['kind'], issue: Shown): string => {
  const cause = kind === 'root cause' ? lastRootcause(issue) : undefined;
  return sha256(JSON.stringify([kind, issue.title, issue.body, cause?.id, cause?.body])).slice(0, 12);
};

/** Without --seen nothing changes. */
function show(n: number, issue: Shown, { kind, text, print }: Waits): void {
  const at = process.env['FACTORY_REPO'] || kit.remote ? ` --repo ${repoOfKey(kit.key)}` : '';
  out(cleanControls(`#${n}  ${issue.title}\n${issue.url}\nWritten by ${issue.author?.login ?? '?'}. What waits for approval, its ${kind}:\n\n${text.replace(/^<!-- factory-[^\n]*-->\n/gm, '')}\n\n`));
  say(`Nothing is approved yet. To approve exactly this: ${fcmd('batch')} approve ${n}${at} --seen ${print}${kind === 'root cause' ? ' ["guidance for the fix"]' : ''}`);
}
