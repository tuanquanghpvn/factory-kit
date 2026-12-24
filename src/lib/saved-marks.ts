// What the comments of an issue say about its saved work on origin (SAVED_WORK=remote). A push can put anything
// there. So the last word of the factory on the issue counts, never an older one: which commit is the
// saved work, or that there is none any more.
import { allowed, writesForFactory } from './accounts.ts';
import { commentEditor, ghJson, repoName, viewIssue, type Comment, type Login } from './github.ts';
import { ROOTCAUSE_MARK } from './kit.ts';

/** COMMIT: this is the saved work. kept: it went on, and is only on the machine that has it. released:
 *  finished or released, so nothing that was saved before counts. */
export const savedMarker = (what: string): string => `<!-- factory-saved:v1 ${what} -->`;
const MARKER = /^<!-- factory-saved:v1 ([0-9a-f]{40}|[0-9a-f]{64}|kept|released) -->$/;
/** WHAT: as in savedMarker; edited: someone else changed the comment, so what it said is not known. */
export interface Mark { what: string; at: string }

const ours = (login: string): boolean => login !== '' && (allowed(login) || writesForFactory(login));
/** What the factory and the people in ALLOWED_AUTHORS said, the first one first; null when GitHub cannot be asked. */
export function marksOf(n: number | string): Mark[] | null {
  const comments = viewIssue(n, ['comments'])?.comments;
  if (!comments) return null;
  const marks: Mark[] = [];
  for (const c of [...comments].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))) {
    const by = c.author?.login ?? '';
    if (!ours(by)) continue;
    if (c.includesCreatedEdit !== false) {
      const editor = commentEditor(c.id);
      if (editor === null) return null;
      if (!allowed(editor) && !(editor === by && writesForFactory(editor))) { marks.push({ what: 'edited', at: c.createdAt }); continue; }
    }
    const what = (c.body ?? '').split(/\r?\n/).map((l) => MARKER.exec(l)?.[1]).findLast(Boolean);
    if (what) marks.push({ what, at: c.createdAt });
  }
  return marks;
}

/** The last word: a commit, 'kept', 'released', '' when nothing was said, or WHY it is not known; null when
 *  GitHub cannot be asked. */
export function lastMark(n: number | string, marks = marksOf(n)): { what: string } | { why: string } | null {
  if (!marks) return null;
  const at = marks.findLastIndex((m) => m.what !== 'edited');
  if (at >= 0 && marks.length > at + 1) return { why: 'a comment after the one that names it was edited by someone outside ALLOWED_AUTHORS, and could have said otherwise' };
  const last = marks[at];
  if (!last) return { what: '' };
  const gone = deletedSince(n, last.at);
  return gone === null ? null : gone ? { why: 'someone outside ALLOWED_AUTHORS deleted a comment of the factory after the one that names it, which could have said otherwise' } : { what: last.what };
}
/** Whether someone else deleted a comment of ours after AT: whoever may push may do that too. */
function deletedSince(n: number | string, at: string): boolean | null {
  const [owner, name] = repoName().split('/') as [string, string];
  type Deleted = { createdAt: string; actor: Login | null; deletedCommentAuthor: Login | null } | null;
  const r = ghJson<{ data: { repository: { issue: { timelineItems: { nodes: Deleted[] } } } } }>(['api', 'graphql',
    '-f', 'query=query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){timelineItems(last:100,itemTypes:[COMMENT_DELETED_EVENT]){nodes{... on CommentDeletedEvent{createdAt actor{login} deletedCommentAuthor{login}}}}}}}',
    '-f', `o=${owner}`, '-f', `r=${name}`, '-F', `n=${n}`]);
  const nodes = r?.data?.repository?.issue?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return null;
  // More than can be read, or not known who wrote it, as of an account that is gone: it may have been ours.
  return (nodes.length >= 100 && (nodes[0]?.createdAt ?? at) >= at) || nodes.some((d) => d && d.createdAt >= at && !ours(d.actor?.login ?? '') && (!d.deletedCommentAuthor || ours(d.deletedCommentAuthor.login)));
}
/** After it named COMMIT the factory said that nothing saved before counts. */
export const releasedSince = (marks: readonly Mark[], commit: string): boolean => {
  const named = marks.findLastIndex((m) => m.what === commit);
  return named >= 0 && marks.slice(named + 1).some((m) => m.what === 'released');
};

/** Goes into the comment with a root cause: which investigation a person sees and approves there. */
export const investigatedMarker = (sha: string): string => `<!-- factory-investigated:v1 ${sha} -->`;
/** The last root cause that the factory showed on the issue; sha: '' from a version that did not say it. COMMENTS: only
 *  those that count (dropEditedComments). */
export function shownRootCause(comments: readonly Comment[]): { sha: string; at: string } | null {
  const shown = comments.filter((c) => ours(c.author?.login ?? '') && (c.body ?? '').startsWith(ROOTCAUSE_MARK))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).at(-1);
  return shown ? { sha: /^<!-- factory-investigated:v1 ([0-9a-f]+) -->$/m.exec((shown.body ?? '').replaceAll('\r', ''))?.[1] ?? '', at: shown.createdAt } : null;
}
