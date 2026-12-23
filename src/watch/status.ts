// factory-watch status: who runs the loop, pause, budget, the last check per repository.
import path from 'node:path';
import { config } from '../lib/config.ts';
import { readJson, readText, utc } from '../lib/files.ts';
import { out, say } from '../lib/io.ts';
import { kit } from '../lib/kit.ts';
import { activeIn, hubRepos, loopRunner, loopsIn, spentLastDay, type HubRepo } from '../lib/loop.ts';
import { inWatch, pausedNow } from './control.ts';

/** What a check found in one repository; last-tick.json keeps the latest one of each. */
export interface Check { key: string; state: string; started?: string[]; at?: string }
export interface LastCheck { at: string; skipped: string | null; repos: Check[] }
export const lastCheck = (): LastCheck | null => readJson<LastCheck>(inWatch('last-tick.json'));

export interface Runner { pid: number; since: string; interval: number | null; folder: string }
/** The session or terminal that makes the checks of a repository. */
export function runnerOf(data: string): Runner | null {
  const pid = loopRunner(data);
  if (pid === null) return null;
  const [since = '', interval, folder = ''] = (readText(path.join(data, 'loop-runner', 'info')) ?? '').split('\n');
  return { pid, since, interval: interval ? Number(interval) : null, folder };
}

const dollars = (limit: string): number | null => (limit === '' ? null : Number(limit));
const repoStatus = ({ key, checkout, data }: HubRepo) => ({ key, checkout, watched: loopsIn(key), runner: runnerOf(data), active: activeIn(data) });
function watchStatus() {
  const paused = pausedNow();
  return {
    here: kit.key || null,
    paused_until: paused ? utc(paused.until) : null,
    pause_reason: paused?.reason || null,
    budget: { spent_last_24h: spentLastDay(), max_per_day: dollars(config.MAX_COST_PER_DAY), max_per_run: dollars(config.MAX_COST_PER_RUN) },
    max_active: config.WATCH_MAX_ACTIVE,
    repositories: hubRepos().map(repoStatus),
    last_check: lastCheck(),
  };
}

export function printWatchStatus(asJson: boolean): void {
  const s = watchStatus();
  if (asJson) { say(JSON.stringify(s, null, 2)); return; }
  const on = s.repositories.filter((r) => r.watched).length;
  const { spent_last_24h: spent, max_per_day: day, max_per_run: each } = s.budget;
  const lines = [
    `Loop: ${on ? `on in ${on} repositor${on === 1 ? 'y' : 'ies'}` : 'off'}`
      + (s.paused_until ? `  PAUSED until ${s.paused_until}${s.pause_reason ? ` (${s.pause_reason})` : ''}` : ''),
    `Budget: $${Math.round(spent * 100) / 100} in the last 24 h${day === null ? ' (no daily limit)' : ` of $${day}`}${each === null ? '' : `, $${each} per run`}`,
    `Repositories (at most ${s.max_active} running at once):`,
  ];
  for (const r of s.repositories) {
    lines.push(`  ${r.key}  ${r.watched ? 'on' : 'off'}${r.active ? `, ${r.active} running` : ''}`
      + (r.runner ? `, a check every ${r.runner.interval} s (pid ${r.runner.pid}, in ${r.runner.folder})` : ''));
    if (r.watched && !r.runner) {
      lines.push('    NOT RUNNING: nothing makes its checks, the session that did is closed. /factory:loop start there, or factory loop run');
    }
  }
  const last = s.last_check;
  lines.push(last ? `Last check: ${last.at}${last.skipped ? `  (${last.skipped})` : ''}` : 'Last check: never');
  for (const r of last?.repos ?? []) {
    lines.push(`  ${r.key}: ${r.state}${r.at ? ` (${r.at})` : ''}${r.started?.length ? `  started: ${r.started.join(', ')}` : ''}`);
  }
  out(lines.join('\n') + '\n');
}
