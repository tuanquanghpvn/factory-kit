// Starts and stops a batch.
import fs from 'node:fs';
import path from 'node:path';
import { containerProblem, inContainers } from '../container/settings.ts';
import { config } from '../lib/config.ts';
import { names, readText, remove, tempDir, utc, writeJson } from '../lib/files.ts';
import { say } from '../lib/io.ts';
import { fcmd, inKit, kit, kitVersion } from '../lib/kit.ts';
import { claudeProblem } from '../lib/loop.ts';
import { signal, sleep, start, succeeds, which } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';
import { queueLast } from './queue.ts';
import { batchNamed, currentBatch, fileOf, textOf, workerPid, type Batch, type Meta } from './state.ts';

export interface Order { all: boolean; parallel: number; issues: number[] }

/** Starts a batch in the background. Returns why it did not, or null. */
export async function startBatch(order: Order): Promise<string | null> {
  const missing = ['gh', inContainers() ? 'docker' : config.CLAUDE_BIN].find((c) => !which(c));
  if (missing) return `missing command: ${missing} (macOS: brew install ${missing})`;
  if (!succeeds('gh', ['auth', 'status'])) return 'gh is not authenticated (gh auth login)';
  const other = workerPid();
  if (other !== null) return `batch ${currentBatch()?.id ?? ''} is already running (pid ${other}). Add issues with: ${fcmd('batch')} add N; or stop it first.`;
  // Learn now, in this terminal or Claude session, whether Claude Code starts at all.
  // In a container each run asks it there.
  const engine = inContainers() ? containerProblem() : '';
  if (engine) return `no run in a container (RUN_IN=container): ${engine}\nnothing was started or claimed.`;
  const why = config.CLAUDE_PREFLIGHT && !inContainers() ? claudeProblem(path.join(tempDir('factory-claude-check'), 'answer')) : null;
  if (why !== null) {
    return `Claude Code did not start: ${why}\nnothing was started or claimed. Check \`${config.CLAUDE_BIN}\` in a terminal (sign-in, usage limits), then try again.`;
  }
  const b = createBatch(order);
  const worker = start(inKit('bin', 'factory-batch'), ['__worker', b.id], { stdout: fileOf(b, 'worker.log'), env: { FACTORY_REPO: kit.repo }, detached: true });
  let ended = false;
  void worker.done.then(() => { ended = true; });
  // Until the worker holds the lock, so that an immediate status is accurate.
  for (let i = 0; i < 300 && !ended && workerPid() !== worker.pid; i++) await sleep(100);
  worker.child.unref();
  // Another batch can have taken the lock since the check above.
  if (ended && currentBatch()?.id !== b.id) {
    const last = linesOf(readText(fileOf(b, 'worker.log')) ?? '').at(-1);
    remove(b.dir);
    return `batch ${b.id} did not run: ${last || 'its worker ended at once'}`;
  }
  say(`batch ${b.id} started: ${order.all ? 'every ready issue' : `issues ${order.issues.join(' ')}`}, ${order.parallel === 1 ? 'one at a time' : `up to ${order.parallel} at once`}`);
  say(`follow it with: ${fcmd('batch')} status   (or wait, log N, stop)`);
  return null;
}
function createBatch({ all, parallel, issues }: Order): Batch {
  const b = batchNamed(`${utc().replace(/[-:]/g, '')}-${process.pid}`);
  fs.mkdirSync(fileOf(b, 'running'), { recursive: true });
  for (const f of ['queue', 'results.jsonl']) fs.writeFileSync(fileOf(b, f), '');
  queueLast(b, issues);
  // The kit, repository and data folder are pinned here: the worker and its runs use these, so a
  // plugin update during the batch leaves it on the version it started with.
  const meta: Meta = {
    id: b.id, started_at: utc(), all, parallel, issues,
    kit: kit.dir, kit_version: kitVersion(), repo: kit.repo, data: kit.data, worktrees: kit.worktrees,
  };
  writeJson(fileOf(b, 'meta.json'), meta);
  fs.writeFileSync(fileOf(b, 'state'), 'running\n');
  return b;
}

/** The current batch in this data folder starts nothing new; NOW: its runs hand their issues back too. */
export function stopBatch(b: Batch, now: boolean, data = kit.data): void {
  if (workerPid(data) === null) { say(`batch ${b.id} is not running (${textOf(b, 'state') || 'unknown'})`); return; }
  fs.writeFileSync(fileOf(b, 'stop'), '');
  if (!now) { say(`batch ${b.id} will finish what is running and start nothing new`); return; }
  fs.writeFileSync(fileOf(b, 'stop-now'), '');
  signalRuns(b);
  say(`stopping batch ${b.id} now: running issues are being handed back`);
}
/** Only while its worker lives: else the process ids can belong to others. */
export function signalRuns(b: Batch): void {
  for (const n of names(fileOf(b, 'running'))) {
    const pid = Number(textOf(b, `running/${n}`));
    if (pid > 0) signal(-pid, 'SIGTERM');
  }
}
