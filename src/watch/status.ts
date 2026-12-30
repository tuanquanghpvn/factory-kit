// factory-loop status: who runs the loop, pause, budget, the last check per repository.
import { config } from '../lib/config.ts';
import { readJson, utc } from '../lib/files.ts';
import { out, say } from '../lib/io.ts';
import { kit } from '../lib/kit.ts';
import { activeIn, goneRepos, hubRepos, loopsIn, runnerOf, spentLastDay, type HubRepo } from '../lib/loop.ts';
import { inWatch, pausedNow } from './control.ts';
import { checkoutGone, checksStopped } from './health.ts';

/** What a check found in one repository; last-tick.json keeps the latest one of each. */
export interface Check { key: string; state: string; started?: string[]; at?: string }
export interface LastCheck { at: string; skipped: string | null; repos: Check[] }
export const lastCheck = (): LastCheck | null => readJson<LastCheck>(inWatch('last-tick.json'));

const dollars = (limit: string): number | null => (limit === '' ? null : Number(limit));
function repoStatus(repo: HubRepo, gone: boolean) {
  const { key, checkout, data } = repo;
  const watched = loopsIn(key);
  return { key, checkout, watched, runner: runnerOf(data), stopped: watched ? (gone ? checkoutGone : checksStopped)(repo) : null, active: activeIn(data), gone };
}
function watchStatus() {
  const paused = pausedNow();
  return {
    here: kit.key || null,
    paused_until: paused ? utc(paused.until) : null,
    pause_reason: paused?.reason || null,
    budget: { spent_last_24h: spentLastDay(), max_per_day: dollars(config.MAX_COST_PER_DAY), max_per_run: dollars(config.MAX_COST_PER_RUN) },
    max_active: config.WATCH_MAX_ACTIVE,
    // One that is gone matters only while its loop is on.
    repositories: [...hubRepos().map((r) => repoStatus(r, false)), ...goneRepos().filter((r) => loopsIn(r.key)).map((r) => repoStatus(r, true))],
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
    `Repositories (at most ${s.max_active} running at once${s.max_active > 0 ? ', and one AI review beside them' : ''}):`,
  ];
  for (const r of s.repositories) {
    lines.push(`  ${r.key}  ${r.watched ? 'on' : 'off'}${r.active ? `, ${r.active} running` : ''}`
      + (r.runner ? `, a check every ${r.runner.interval} s (pid ${r.runner.pid}, in ${r.runner.folder})` : ''));
    if (r.watched && !r.runner && !r.gone) {
      lines.push('    NOT RUNNING: nothing makes its checks, the session that did is closed. /factory:loop start there, or factory loop run');
    } else if (r.stopped) lines.push(`    CHECKS STOPPED: ${r.stopped}`);
  }
  const last = s.last_check;
  lines.push(last ? `Last check: ${last.at}${last.skipped ? `  (${last.skipped})` : ''}` : 'Last check: never');
  for (const r of last?.repos ?? []) {
    lines.push(`  ${r.key}: ${r.state}${r.at ? ` (${r.at})` : ''}${r.started?.length ? `  started: ${r.started.join(', ')}` : ''}`);
  }
  out(lines.join('\n') + '\n');
}
