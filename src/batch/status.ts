// What runs now, and how the last batch goes.
import path from 'node:path';
import { isDir, names, now, readJson, readJsonLines, readText, remove } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { pidRunning } from '../lib/proc.ts';
import { queued } from './queue.ts';
import { currentBatch, fileOf, has, textOf, workerPid, type Finished, type Meta } from './state.ts';

/** <data>/active/N.json, which a run writes. */
interface Active { issue: number; pid: number; run_id: string; run_dir: string; started_at: string; dry_run?: boolean }
interface Running extends Active { title: string; stage: string; elapsed_s: number; stage_elapsed_s: number }
interface BatchStatus extends Meta { state: string; queued: number[]; finished: Finished[]; halted: string | null; ended_at: string | null }
export interface Status { running: Running[]; batch: BatchStatus | null }

const since = (time: string): number => now() - Math.floor((Date.parse(time) || 0) / 1000);

/** The runs working right now, from a batch or started by hand. */
function runningNow(): Running[] {
  return names(inData('active')).filter((f) => f.endsWith('.json')).flatMap((f) => {
    const a = readJson<Active>(inData('active', f));
    if (!a?.pid) return [];   // it ends, or is still being written
    if (!pidRunning(a.pid)) { remove(inData('active', f)); return []; }
    const [at, stage = ''] = (readText(path.join(a.run_dir ?? '', 'stage')) ?? '').split('\n')[0]!.split('\t');
    const title = readJson<{ title?: string }>(path.join(a.run_dir ?? '', 'run.json'))?.title ?? '';
    return [{ ...a, title, stage, elapsed_s: since(a.started_at), stage_elapsed_s: since(at || a.started_at) }];
  });
}
function lastBatch(): BatchStatus | null {
  const b = currentBatch();
  const meta = b && isDir(b.dir) ? readJson<Meta>(fileOf(b, 'meta.json')) : null;
  if (!b || !meta) return null;
  const alive = workerPid() !== null;   // before its state: a worker writes "done" before it is gone
  let state = textOf(b, 'state') || 'unknown';
  if (state !== 'done' && !alive) state = 'died';
  if (state === 'running' && has(b, 'stop')) state = 'stopping';
  return {
    ...meta, state, queued: queued(b), finished: readJsonLines<Finished>(fileOf(b, 'results.jsonl')),
    halted: textOf(b, 'halt') || null, ended_at: textOf(b, 'ended_at') || null,
  };
}
export const batchStatus = (): Status => ({ running: runningNow(), batch: lastBatch() });

function duration(s: number): string {
  if (s >= 3600) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  return s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`;
}
const numbers = (list: readonly number[]): string => list.map((n) => `#${n}`).join(' ');

function finishedLine(f: Finished): string {
  const why = f.reason_category && f.reason_category !== 'none' ? ` (${f.reason_category})` : '';
  return `  #${f.issue}  ${f.outcome}${why}  ${f.pr_url ?? ''}  ${duration(f.duration_s ?? 0)}  $${f.cost_usd ?? 0}`;
}
export function statusLines({ running, batch }: Status): string[] {
  const lines = batch ? [
    `Batch ${batch.id}: ${batch.state}, started ${batch.started_at}, ${batch.all ? 'every ready issue' : `issues ${numbers(batch.issues)}`}`
      + (batch.parallel > 1 ? `, up to ${batch.parallel} at once` : ', one at a time'),
    ...(batch.halted ? [`  stopped starting issues: ${batch.halted}`] : []),
  ] : ['No batch has run in this repository yet.'];

  lines.push('', `Running now (${running.length}):`, ...(running.length ? running.flatMap((r) => [
    `  #${r.issue}  ${r.title}`,
    `      step: ${r.stage || 'starting'} (${duration(r.stage_elapsed_s)})  total ${duration(r.elapsed_s)}  run ${r.run_id}${r.dry_run ? '  [dry run]' : ''}`,
  ]) : ['  (nothing)']));
  if (!batch) return lines;

  const none = batch.all && batch.state === 'running' ? '(none; will pick up issues that become ready)' : '(none)';
  return [...lines, '', `Queued: ${numbers(batch.queued) || none}`, '', `Finished in this batch (${batch.finished.length}):`,
    ...(batch.finished.length ? batch.finished.map(finishedLine) : ['  (none yet)'])];
}
