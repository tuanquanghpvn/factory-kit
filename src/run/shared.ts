// Saved work on origin (SAVED_WORK=remote), as a run uses it: brought before it is planned, claimed before it
// goes on, pushed when it stops.
import { exit, log } from '../lib/io.ts';
import { bringSaved, share } from '../lib/saved.ts';
import { savedMarker } from '../lib/saved-marks.ts';
import { nameFiles } from '../lib/saved-pack.ts';
import { claimSaved, dropSaved, keptHere, pushProblem, recordOf, savedRef, sharing } from '../lib/saved-ref.ts';
import { refuseResume, startOver } from './handback.ts';
import { endWith, record, type Run } from './run.ts';

/** Work that another machine shared becomes this machine's, before anything here is read. */
export function bringWork(r: Run): void {
  if (r.phase === 'review') return;
  const got = bringSaved(r.issue, r.dry);
  if (got === 'brought' && r.dry) {
    log('dry run: its saved work on origin would continue here; nothing claimed or changed');
    endWith(r, 0, 'dry_run', 'none', 'saved work on origin');
  }
  if (typeof got === 'string') return;
  if (got.not === 'valid') refuseResume(r, `${got.why} To start over: ${startOver(r)}.`, 'saved_work_invalid');
  log(`#${r.issue}: ${got.why}`);
  if (got.not === 'readable') exit(1);
  endWith(r, 4, 'claimed_elsewhere', 'saved_work', got.why);
}

/** Of several machines one gets it. */
export function claimWork(r: Run): void {
  if (r.phase === 'review') return;
  const rec = recordOf(r.issue);
  const elsewhere = rec && !rec.done ? pushProblem() : '';
  if (elsewhere) refuseResume(r, `Its saved work cannot be claimed on origin, so nothing was started: ${elsewhere}. Correct the address, then put the label back.`, 'other_origin');
  const got = claimSaved(r.issue, r.id);
  if (got === 'moved') {
    log(`lost the claim race for the saved work of #${r.issue}`);
    endWith(r, 4, 'claimed_elsewhere', 'saved_claim', r.branch);
  }
  if (got === 'failed') { log(`could not claim the saved work of #${r.issue} on origin, so nothing was started. Run it again.`); exit(1); }
}

/** After the state was saved here: also on origin, when the setting says so. Never fails the hand-back. HELD: why it
 *  has to be looked at here first. */
export function shareWork(r: Run, held = ''): void {
  if (!sharing()) { keepWork(r); return; }
  let done: ReturnType<typeof share>;
  try { done = held ? { category: 'held', why: held } : share(r.issue, r.branch, r.worktree, r.id); } catch (e) {
    done = { category: 'error', why: e instanceof Error ? e.message : String(e) };
  }
  if ('commit' in done) {
    r.shared = { commit: done.commit, why: '', left: done.left };
    r.savedMark = done.commit;
    log(`saved work pushed to ${savedRef(r.branch)}: any machine with SAVED_WORK=remote can continue it`);
    if (done.left.length) log(`  not shared, only this machine's git ignores it: ${nameFiles(done.left)}`);
  } else {
    r.shared = { commit: '', why: done.why, left: [] };
    keepWork(r);
    log(`the saved work stays on this machine: ${done.why}`);
  }
  record(r, { saved_work: { at: 'commit' in done ? 'origin' : 'here', why: 'commit' in done ? '' : done.category } });
}
/** The state here is newer than what was shared before: that one must not go on anywhere. */
export function keepWork(r: Run): void {
  if (recordOf(r.issue)) r.savedMark = 'kept';
  keptHere(r.issue);
}
/** The work may not be continued, also not what was shared of it. */
export function dropWork(r: Run): void {
  if (recordOf(r.issue)) r.savedMark = 'released';
  dropSaved(r.issue);
}
/** What the comment of a run says about it; '' when nothing was to be shared. */
export const sharedNote = (r: Run): string => (!r.shared ? '' : r.shared.commit
  ? `Any machine set up for this repository with \`SAVED_WORK=remote\` can continue it, uncommitted changes included (\`${savedRef(r.branch)}\` on origin).${r.shared.left.length ? ` Not shared, because only the git of this machine ignores it: ${nameFiles(r.shared.left)}. It stays in the worktree here.` : ''}`
  : `It can only continue on this machine: ${r.shared.why}.`);
/** For other machines (saved-marks.ts): what the factory put on origin, or that nothing there counts now. */
export const sharedMark = (r: Run): string => (r.savedMark ? `${savedMarker(r.savedMark)}\n` : '');
