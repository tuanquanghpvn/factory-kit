// The label factory:verified: the verifier accepted the last commit of a pull request, and neither the run nor the AI review left
// something open. Only refreshVerified changes it.
import { gh, hasLabel, viewPr } from './github.ts';
import { log } from './io.ts';
import { LABEL } from './kit.ts';
import { prMarkerValue } from './queue.ts';
import { aiOpenIn } from './text.ts';

/** The description BODY, whose factory-pr:v1 marker now keeps HEAD: the commit that the verifier accepted in a run that left nothing
 *  open, '' when there is none. Run records stay on one machine, and any machine can review. */
export const withVerified = (body: string, head: string): string =>
  body.replace(/([^]*<!-- factory-pr:v1)([^>\n]*-->)/, (_, before: string, fields: string) =>
    before + fields.replace(/ verified=\S*/, '').replace(/(?= base_sha=| ?-->)/, () => ` verified=${head}`));

/** Puts the label on or takes it off. ACCEPTED: such a commit, which was pushed just now, or ''. Without it the marker says which one it
 *  was, and that has to be the last one. A marker of an older version does not say it: only something open takes the label off then. */
export function refreshVerified(pr: number | string, accepted?: string): void {
  const now = viewPr(pr, ['body', 'headRefOid', 'labels']);
  if (!now && accepted !== '') { log(`  (could not read the pull request ${pr}: its label ${LABEL.verified} stays as it is)`); return; }
  const body = now?.body ?? '';
  const open = aiOpenIn(body) !== '';
  const head = accepted ?? prMarkerValue(body, 'verified');
  if (head === undefined && !open) return;
  const on = !open && !!head && (accepted !== undefined || head === now?.headRefOid);
  if (now && hasLabel(now, LABEL.verified) === on) return;
  if (gh(['pr', 'edit', String(pr), on ? '--add-label' : '--remove-label', LABEL.verified], { stderr: 'drop' }) === null) {
    log(`  (could not ${on ? 'add' : 'remove'} the label ${LABEL.verified} of the PR)`);
  }
}
