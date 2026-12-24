// Checks that an answer of the agent is written where it says: the quote must be there, in a text that a
// person approved.
import { config, principles } from '../lib/config.ts';
import { allowed } from '../lib/accounts.ts';
import type { Source } from '../lib/agent-answers.ts';
import { viewIssue, type Comment, type Issue } from '../lib/github.ts';
import { die } from '../lib/io.ts';
import { block, contentHash, handoffField, hasBlock } from '../lib/issues.ts';
import { isKind } from '../lib/kinds.ts';
import { defaultBaseBranch } from '../lib/kit.ts';
import { dropEditedComments, isFactoryComment } from '../lib/parked.ts';
import { principlesAt } from '../lib/principles.ts';
import { git } from '../lib/proc.ts';

const BLOCKS = ['spec', 'plan', 'contract', 'bug', 'goal'] as const;
const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** Stands where something was left out, so that no quote runs over it. */
const GAP = '\u0000';
/** Without HTML comments, which nobody sees on GitHub; one that is never closed hides the rest. */
const visible = (text: string): string => text.replace(/<!--[\s\S]*?(?:-->|$)/g, GAP);

/** --source "WHERE: QUOTE". */
export function parseSource(given: string): Source {
  const at = given.indexOf(': ');
  const [where, words] = at < 0 ? ['', ''] : [given.slice(0, at).trim(), spaced(given.slice(at + 2))];
  if (!where || !words) die(`--source needs "WHERE: QUOTE", got: ${given || 'nothing'}. Nothing was posted`);
  if (/[`\s]/.test(where)) die('--source: WHERE is spec, plan, contract, bug, goal, a principles document (PRINCIPLES), or #N. Nothing was posted');
  if (words.length < 10) die('--source: quote the whole sentence that answers the question (at least 10 characters). Nothing was posted');
  if (words.includes('<!--')) die('--source: the quote holds an HTML comment: quote another part. Nothing was posted');
  return { where, quote: words };
}

/** Ends the command unless the quote is there. N, ISSUE: the issue that is answered; TRUNK: its branch. */
export function checkSource({ where, quote }: Source, n: number, issue: Pick<Issue, 'body' | 'comments'>, trunk: string): void {
  if (!spaced(visible(textAt(where, n, issue, trunk))).includes(quote)) {
    die(`--source: these words are not in ${where}: ${quote}. Nothing was posted. When the answer is not written anywhere, a person has to give it`);
  }
}
function textAt(where: string, n: number, issue: Pick<Issue, 'body' | 'comments'>, trunk: string): string {
  const name = BLOCKS.find((b) => b === where);
  if (name) return approvedBlock(name, issue.body ?? '');
  const other = /^#([0-9]+)$/.exec(where)?.[1];
  if (other) return decisionsOn(Number(other), Number(other) === n ? issue : null);
  return documentAt(where, trunk);
}
function approvedBlock(name: (typeof BLOCKS)[number], body: string): string {
  const handoff = block('handoff', body);
  const kind = handoffField('kind', handoff) || 'feature';
  if (!hasBlock(name, body)) die(`--source: this issue has no ${name}. Nothing was posted`);
  if (!isKind(kind) || handoffField('content_sha256', handoff) !== contentHash(kind, body)) die('--source: the approved content of the issue changed after it was created. Nothing was posted');
  return block(name, body);
}
const QUOTED = /^[\s\0]*(?:(?:[-*+]|\d+[.)])\s+)*>/;   // also in a list
/** What people in ALLOWED_AUTHORS wrote on an issue, without what they quoted: that can be the factory's
 *  question. READ: the issue when its comments were read, and the edited ones dropped, before. */
function decisionsOn(n: number, read: { comments: Comment[] } | null): string {
  const issue = read ?? viewIssue(n, ['comments']) ?? die(`--source: could not read #${n}. Nothing was posted`);
  if (!read && dropEditedComments(issue) === null) die(`--source: could not read who edited a comment on #${n}. Nothing was posted`);
  return issue.comments.filter((c) => allowed(c.author?.login ?? '') && !isFactoryComment(c))
    .map((c) => visible(c.body ?? '').split('\n').map((l) => (QUOTED.test(l) ? GAP : l)).join('\n')).join(`\n${GAP}\n`);
}
/** A principles document as it is on the branch that people merge to, never as an agent left it. */
function documentAt(file: string, trunk: string): string {
  if (!principles().some((p) => p.path === file)) {
    die(`--source ${file}: not spec, plan, contract, bug, goal, #N or a principles document (PRINCIPLES). Nothing was posted`);
  }
  const base = trunk || config.BASE_BRANCH || defaultBaseBranch();
  git(['fetch', '-q', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`]);
  const at = `refs/remotes/origin/${base}`;
  return (principlesAt(at).some((p) => p.path === file) ? git(['show', `${at}:${file}`]) : null) ?? die(`--source ${file}: not a file on origin/${base}. Nothing was posted`);
}
