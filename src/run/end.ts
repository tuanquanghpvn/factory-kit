// The end of every run, however it ends: what it leaves behind is tidy, and GitHub tells the truth.
import { closeContainer } from '../container/container.ts';
import { containerFailure } from '../container/for-run.ts';
import { remove } from '../lib/files.ts';
import { Exit, log } from '../lib/io.ts';
import { git, shieldPrograms } from '../lib/proc.ts';
import { parkClaimed } from './handback.ts';
import { resetWorktree, stopReviewers } from './review.ts';
import { TAMPERED, writeActive } from './worktree.ts';
import { dropSide } from './side.ts';
import { stewardRefused } from './steward.ts';
import { finalize, hearSignals, inRun, outcome, removeWorktree, type Run } from './run.ts';

/** Gives the exit code: that of the signal when the run was asked to stop. */
export async function end(r: Run, result: number): Promise<number> {
  await hearSignals();
  const stopped = r.stop.code !== 0;
  const code = stopped ? r.stop.code : result;
  // A second stop signal must not cut the hand-back short.
  r.stop.ending = true;
  shieldPrograms();
  let failure = '';
  await step(async () => { failure = await containerFailure(r); });
  // First of all: what reviewers leave behind must not be saved as the agent's work.
  const reading = r.reviewers.reading;
  if (reading) await step(async () => { await stopReviewers(r); resetWorktree(r, reading); });
  for (const f of ['mcp.json', 'tester-mcp.json']) await step(() => remove(inRun(r, f)));   // may hold tokens
  if (code !== 0) await step(() => tidyUp(r, code, stopped, failure));
  await step(() => dropSide(r));
  await step(closeContainer);   // before anybody else may have the worktree
  // Stopped before the claim: nothing was written to GitHub, the issue is still ready.
  if (stopped) await step(() => outcome(r, 'stopped', 'stopped_by_user', 'stopped before the issue was claimed; it is still ready'));
  if (r.active) await step(() => { if (r.owed) writeActive(r); else remove(r.active); });
  if (r.lock) await step(() => remove(r.lock));   // after what only its holder writes
  await step(() => finalize(r, code));
  return code;
}
/** One that fails does not keep the next ones from running. */
async function step(what: () => void | Promise<void>): Promise<void> {
  try { await what(); } catch (e) {
    if (!(e instanceof Exit)) log(`while the run ended: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function tidyUp(r: Run, code: number, stopped: boolean, failure: string): void {
  if (r.steward && r.stage === 'none' && code === 6 && !stopped && !r.dry) { stewardRefused(r); return; }
  if (r.stage === 'local') {
    log('cleaning up local worktree and branch');
    removeWorktree(r);
    git(['branch', '-D', r.branch]);
  } else if (r.stage === 'remade') removeWorktree(r);
  else if (r.stage === 'claimed') {
    if (stopped) parkClaimed(r, 'Stopped while it was working: by you (factory batch stop --now), or with the machine or container it ran on. The worktree and branch are kept.', 'stopped_by_user');
    else if (failure === 'worktree_tampered') parkClaimed(r, `${TAMPERED} Look at what the agent did before you go on.`, failure);
    else if (failure) parkClaimed(r, 'The container that this run worked in ended under it: the engine was restarted, it ran out of memory (`RUN_MEMORY`), or somebody removed it. The commits and files that were there are kept.', 'container_lost');
    else parkClaimed(r, `The runner stopped unexpectedly (exit ${code}). See the log.`, 'runner_crashed');
  }
}
