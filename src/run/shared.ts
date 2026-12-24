// Saved work on origin (SAVED_WORK=remote), as a run uses it: brought before it is planned, claimed before it
// goes on, pushed when it stops.
import { exit, log } from '../lib/io.ts';
import { bringSaved, savedMarker, share } from '../lib/saved.ts';
import { claimSaved, keptHere, savedRef, sharing } from '../lib/saved-ref.ts';
import { refuseResume, startOver } from './handback.ts';
import { endWith, record, type Run } from './run.ts';

/** Work that another machine shared becomes this machine's, before anything here is read. */
export function bringWork(r: Run): void {
  if (r.phase === 'review') return;
  const got = bringSaved(r.issue, r.source.comments ?? [], r.dry);
  if (got === 'brought' && r.dry) {
    log('dry run: its saved work on origin would continue here; nothing claimed or changed');
    endWith(r, 0, 'dry_run', 'none', 'saved work on origin');
  }
  if (typeof got === 'string') return;
  if (got.not === 'valid') refuseResume(r, `${got.why} It continues on the machine that saved it. To start over: ${startOver(r)}.`, 'saved_work_invalid');
  log(`#${r.issue}: ${got.why}`);
  if (got.not === 'readable') exit(1);
  endWith(r, 4, 'claimed_elsewhere', 'saved_work', got.why);
}

/** Of several machines one gets it. */
export function claimWork(r: Run): void {
  if (r.phase === 'review') return;
  const got = claimSaved(r.issue, r.id);
  if (got === 'moved') {
    log(`lost the claim race for the saved work of #${r.issue}`);
    endWith(r, 4, 'claimed_elsewhere', 'saved_claim', r.branch);
  }
  if (got === 'failed') { log(`could not claim the saved work of #${r.issue} on origin, so nothing was started. Run it again.`); exit(1); }
}

/** After the state was saved here: also on origin, when the setting says so. Never fails the hand-back. */
export function shareWork(r: Run): void {
  if (!sharing()) { keptHere(r.issue); return; }
  let done: ReturnType<typeof share>;
  try { done = share(r.issue, r.branch, r.worktree, r.id); } catch (e) {
    keptHere(r.issue);
    done = { category: 'error', why: e instanceof Error ? e.message : String(e) };
  }
  if ('tree' in done) {
    r.shared = { tree: done.tree, why: '' };
    log(`saved work pushed to ${savedRef(r.branch)}: any machine with SAVED_WORK=remote can continue it`);
  } else {
    r.shared = { tree: '', why: done.why };
    log(`the saved work stays on this machine: ${done.why}`);
  }
  record(r, { saved_work: { at: 'tree' in done ? 'origin' : 'here', why: 'tree' in done ? '' : done.category } });
}
/** What the comment of a run says about it; '' when nothing was to be shared. The marker is how another
 *  machine knows that the factory put the work there. */
export const sharedNote = (r: Run): string => (!r.shared ? '' : r.shared.tree
  ? `Any machine set up for this repository with \`SAVED_WORK=remote\` can continue it, uncommitted changes included (\`${savedRef(r.branch)}\` on origin).`
  : `It can only continue on this machine: ${r.shared.why}.`);
export const sharedMark = (r: Run): string => (r.shared?.tree ? `${savedMarker(r.shared.tree)}\n` : '');
