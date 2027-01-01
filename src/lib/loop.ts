// What the loop and batches look at: budgets, usage limits, who runs, whether Claude starts.
import path from 'node:path';
import fs from 'node:fs';
import { runningPid, stillRuns, writePid } from './alive.ts';
import { config, readEnv } from './config.ts';
import { names, now, parseJson, readJson, readText, remove, tempDir, withLock } from './files.ts';
import { kit } from './kit.ts';
import { mcpManaged } from './mcp.ts';
import { limitedCommand, run } from './proc.ts';

export { runningPid };

/** AMOUNT (US dollars) is above LIMIT; an empty LIMIT is no limit. */
export const overBudget = (limit: string, amount: number): boolean => limit !== '' && amount > (Number.parseFloat(limit) || 0);

/** The epoch at which a Claude usage limit named in one of these files resets (Claude Code reports
 *  "...limit reached|<epoch>"), an hour from now when it says no time; null without such a limit. */
export function usageLimitReset(...files: string[]): number | null {
  const text = files.map((f) => readText(f) ?? '').join('\n');
  if (!/usage limit|limit reached|rate.limit|rate_limit_error|too many requests|quota/i.test(text)) return null;
  const at = /limit reached[^0-9\n]{0,3}([0-9]{10})/i.exec(text)?.[1];
  return at ? Number(at) : now() + 3600;
}

/** The watch starts nothing before this time. */
export function pauseWatch(until: number, reason: string): void {
  fs.mkdirSync(path.join(kit.hub, 'watch'), { recursive: true });
  fs.writeFileSync(path.join(kit.hub, 'watch', 'paused-until'), `${until}\n${reason}\n`);
}

export interface HubRepo { key: string; checkout: string; data: string }
const registered = (): HubRepo[] => {
  const all = path.join(kit.hub, 'repos');
  return names(all).flatMap((key) => {
    const data = path.join(all, key);
    const checkout = readText(path.join(data, 'checkout'))?.trim();
    return checkout ? [{ key, checkout, data }] : [];
  });
};
const isThere = ({ checkout }: HubRepo): boolean => fs.existsSync(path.join(checkout, '.git'));
/** The repositories set up on this machine. */
export const hubRepos = (): HubRepo[] => registered().filter(isThere);
/** Those whose checkout was moved or deleted, or cannot be read: nothing can work there. */
export const goneRepos = (): HubRepo[] => registered().filter((r) => !isThere(r));
/** Whether the loop is on in that repository, as its config says now. */
export function loopsIn(key: string): boolean {
  const last = [path.join(kit.hub, 'repos', key, 'config.conf'), path.join(kit.hub, 'config.conf')]
    .map((f) => readEnv(f, ['WATCH'])?.WATCH).find(Boolean);
  return last === 'true';
}

/** Takes the folder DIR for this process, whose id is then in DIR/pid, unless the process named there
 *  still runs. PREPARE fills it first: who finds the pid finds the rest too. */
export function claimFolder(dir: string, prepare: () => void = () => {}): boolean {
  return withLock(dir, () => {
    if (runningPid(path.join(dir, 'pid')) !== null) return false;
    remove(dir);
    fs.mkdirSync(dir, { recursive: true });
    prepare();
    writePid(path.join(dir, 'pid'));
    return true;
  });
}
/** The session or terminal that runs the loop of a repository (factory loop run) is named in
 *  <data>/loop-runner/: pid, and info (since when, seconds between checks, its folder), and
 *  rex-block (its place in the Rex terminal, empty outside of it). */
export const loopRunner = (data: string): number | null => runningPid(path.join(data, 'loop-runner', 'pid'));
export interface Runner { pid: number; since: string; interval: number | null; folder: string }
export function runnerOf(data: string): Runner | null {
  const pid = loopRunner(data);
  if (pid === null) return null;
  const [since = '', interval, folder = ''] = (readText(path.join(data, 'loop-runner', 'info')) ?? '').split('\n');
  return { pid, since, interval: interval ? Number(interval) : null, folder };
}
/** The block of the Rex terminal where the loop of a repository runs; null when none runs in Rex. */
export const loopRexBlock = (data: string): string | null =>
  (loopRunner(data) === null ? null : readText(path.join(data, 'loop-runner', 'rex-block'))?.trim() || null);

/** Whether a session waits for the news of a repository (<data>/listeners/PID, which
 *  holds who it is). */
export function loopListening(data: string): boolean {
  const dir = path.join(data, 'listeners');
  return names(dir).some((pid) => {
    if (stillRuns(pid, readText(path.join(dir, pid))?.trim())) return true;
    remove(path.join(dir, pid));
    return false;
  });
}
/** How many code reviews run in one repository's data folder. */
export function reviewsIn(data: string): number {
  const reviews = path.join(data, 'reviews', 'active');
  return names(reviews).filter((pr) => runningPid(path.join(reviews, pr, 'pid')) !== null).length;
}
/** How many batches, code reviews and routines run there. */
export const activeIn = (data: string): number => reviewsIn(data)
  + [path.join(data, 'batch', 'worker.lock', 'pid'), path.join(data, 'routines', 'active', 'pid')].filter((f) => runningPid(f) !== null).length;
/** A code review holds its pull request (DIR is reviews/active/<PR>): one that runs, with its
 *  process (DIR/pid), or one that was prepared for the human's session and waits for their answer
 *  (DIR/prepared: "REVIEW_ID EPOCH"), for CODE_REVIEW_HOLD seconds. */
export function reviewLockHeld(dir: string): boolean {
  if (runningPid(path.join(dir, 'pid')) !== null) return true;
  const at = readText(path.join(dir, 'prepared'))?.trim().split(' ')[1] ?? '';
  return /^[0-9]+$/.test(at) && now() - Number(at) < config.CODE_REVIEW_HOLD;
}

/** US dollars of Claude calls by runs, code reviews, routines and QA that started in the last 24 hours, in every
 *  repository on this machine. */
export function spentLastDay(): number {
  const since = Date.now() - 86_400_000;
  const all = path.join(kit.hub, 'repos');
  let sum = 0;
  for (const key of names(all)) {
    for (const [folder, file] of [['runs', 'run.json'], ['reviews', 'review.json'], ['routines/runs', 'run.json'], ['qa', 'session.json']] as const) {
      for (const id of names(path.join(all, key, folder))) {
        const r = readJson<{ started_at?: string; claude?: { cost_usd?: number } }>(path.join(all, key, folder, id, file));
        if (r && Date.parse(r.started_at ?? '1970-01-01T00:00:00Z') >= since) sum += r.claude?.cost_usd ?? 0;
      }
    }
  }
  return sum;
}

/** One tiny `claude -p` call, to learn before claiming an issue that Claude Code starts here at all
 *  (signed in, within limits, not refused as a nested session). OUT gets its answer. The reason in
 *  one line when it does not, else null. WORKTREE: of a run in a container, to look in there. */
export function claudeProblem(out: string, worktree?: string): string | null {
  const args = ['-p', '--output-format', 'json', '--max-turns', '1',
    ...(config.CLAUDE_PREFLIGHT_MODEL ? ['--model', config.CLAUDE_PREFLIGHT_MODEL] : []),
    ...(mcpManaged() ? [] : ['--strict-mcp-config']),   // no server is needed to say OK
    'This is a connectivity check. Reply with exactly: FACTORY_OK'];
  const r = run(...limitedCommand(120, path.join(tempDir('factory-claude'), 'status'), [config.CLAUDE_BIN, ...args]), { stderr: 'keep', cwd: worktree, container: { signIn: 'claude' } });
  fs.writeFileSync(out, r.stdout);
  fs.writeFileSync(`${out}.err`, r.stderr);
  const answer = parseJson<{ is_error?: boolean; result?: string }>(r.stdout);
  if (r.code === 0 && answer && typeof answer === 'object' && !answer.is_error && answer.result) return null;
  const why = answer?.result?.split('\n')[0] || r.stderr.split('\n').find((l) => l.trim()) || 'no answer within 120s';
  return why.slice(0, 300);
}
