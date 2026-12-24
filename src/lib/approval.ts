// Whether the text of an issue may be acted on: who wrote it, who edited it last, and for an issue of the
// factory's own account who approved it.
import { allowed, isFactoryAccount } from './accounts.ts';
import { config } from './config.ts';
import { issueEdit, timesLabeled, type Issue } from './github.ts';
import { exit, log } from './io.ts';
import { LABEL } from './kit.ts';

export interface Distrust { category: 'untrusted_author' | 'untrusted_editor' | 'not_approved'; by: string; why: string }

/** Why the text of issue N may not be acted on; null when it may. ISSUE is as it was read before this
 *  is called. The command ends when GitHub cannot be asked. */
export function distrusted(n: number | string, issue: Pick<Issue, 'author' | 'body'>): Distrust | null {
  const author = issue.author?.login ?? '';
  const own = isFactoryAccount(author);
  if (!own && !allowed(author)) return { category: 'untrusted_author', by: author, why: `#${n} was written by '${author}', who is not in ALLOWED_AUTHORS` };
  const edit = issueEdit(n) ?? exit(1);
  if (edit.by && !allowed(edit.by) && !(own && isFactoryAccount(edit.by))) {
    return { category: 'untrusted_editor', by: edit.by, why: `#${n} was last edited by '${edit.by}', who is not in ALLOWED_AUTHORS` };
  }
  if (!own) return null;
  // Edited since it was read: a label that came after that edit approves another text than this one.
  if (edit.body !== (issue.body ?? '')) { log(`#${n} was edited while it was read, so nothing was started. Run it again.`); return exit(1); }
  // GitHub's times are in whole seconds: a label of the same second may be from before the edit.
  if (timesLabeled(n, LABEL.ready).some((l) => allowed(l.by) && l.at > edit.at)) return null;
  return { category: 'not_approved', by: author,
    why: `The factory's own account (\`${author}\`) created this issue, and nobody in \`ALLOWED_AUTHORS\` has put \`${LABEL.ready}\` on it since its text was last written${edit.at && ` (${edit.at})`}. Putting that label on it approves it.` };
}

/** Who approved a root cause, as the state of its fix keeps it. */
export const approvedBy = (login: string): string => `approved by @${login}`;
export const NOT_REVIEWED = 'not reviewed by a human (BUG_FIX_REVIEW=auto)';
/** STATUS says that a person approved it, or that this machine's settings ask nobody. */
export const rootCauseApproved = (status: string): boolean => status.startsWith(approvedBy('')) || (status === NOT_REVIEWED && config.BUG_FIX_REVIEW === 'auto');
