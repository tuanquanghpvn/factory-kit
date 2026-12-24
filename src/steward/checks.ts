// The checks of a commit on GitHub, and whether a red one is this change's fault.
import { gh, pages } from '../lib/github.ts';
import { cleanControls, linesOf, sanitizeAgentText, scrubSecrets } from '../lib/text.ts';
import type { Rerun } from './memory.ts';

export interface Check {
  name: string; id: number; state: 'red' | 'green' | 'pending' | 'other'; url: string;
  run: string; job: string;   // of GitHub Actions; '' for another CI
  said: string;               // what it wrote about its result
}
interface CheckRun { id: number; name: string; status: string; conclusion: string | null; details_url?: string | null; html_url?: string | null; started_at?: string | null; output?: { title?: string | null; summary?: string | null; text?: string | null } }
interface Status { id: number; context: string; state: string; target_url?: string | null; description?: string | null; created_at?: string }

/** One that waits for longer than this never ends: its app is gone, say. */
const STUCK_HOURS = 6;
const stuck = (at: string | null | undefined, now: number): boolean => now - Date.parse(at ?? '') > STUCK_HOURS * 3_600_000;

/** The latest checks and statuses of a commit; null when GitHub cannot be asked. */
export function checksOf(repo: string, sha: string, now = Date.now()): Check[] | null {
  const runs = pages<CheckRun>([`repos/${repo}/commits/${sha}/check-runs?per_page=100`, '--jq', '.check_runs'], { stderr: 'drop' });
  const statuses = pages<Status>([`repos/${repo}/commits/${sha}/status?per_page=100`, '--jq', '.statuses'], { stderr: 'drop' });
  if (!runs || !statuses) return null;
  return [
    ...runs.map((c): Check => {
      const url = c.details_url || c.html_url || '';
      const [, run = '', job = ''] = /\/actions\/runs\/([0-9]+)\/job\/([0-9]+)/.exec(url) ?? [];
      const state = c.status !== 'completed' ? (stuck(c.started_at, now) ? 'other' : 'pending')
        : c.conclusion === 'success' ? 'green' : c.conclusion === 'failure' || c.conclusion === 'timed_out' ? 'red' : 'other';
      return { name: c.name, id: c.id, state, url, run, job, said: [c.output?.title, c.output?.summary, c.output?.text].filter(Boolean).join('\n\n') };
    }),
    ...statuses.map((s): Check => ({ name: s.context, id: s.id, url: s.target_url ?? '', run: '', job: '', said: s.description ?? '',
      state: s.state === 'success' ? 'green' : s.state === 'pending' ? (stuck(s.created_at, now) ? 'other' : 'pending') : 'red' })),
  ];
}
/** What the checks with this name say together; null when none has a result. */
export function verdictOf(checks: readonly Check[], name: string): 'red' | 'green' | null {
  const states = checks.filter((c) => c.name === name).map((c) => c.state);
  return states.includes('pending') ? null : states.includes('red') ? 'red' : states.includes('green') ? 'green' : null;
}

/** WAITING: something still runs. ONBASE: they fail on the base branch too. AGAIN: they have to be run once more before
 *  anybody is blamed. OURS: they fail because of the change. FLAKY: they passed when they ran again. */
export interface Ci { waiting: boolean; onBase: Check[]; again: Check[]; ours: Check[]; flaky: Check[] }
export interface Known {
  onBase: (name: string) => 'red' | 'green' | null;
  reruns: Readonly<Record<string, Rerun>>;
  /** Somebody ran this one again already. */
  ranTwice: (run: string) => boolean;
  now?: number;
}
/** A rerun that does not show after this time will not come. */
const RERUN_MINUTES = 15;

export function judgeCi(checks: readonly Check[], { onBase, reruns, ranTwice, now = Date.now() }: Known): Ci {
  const ci: Ci = { waiting: checks.some((c) => c.state === 'pending'), onBase: [], again: [], ours: [], flaky: [] };
  if (ci.waiting) return ci;
  for (const c of checks.filter((x) => x.state === 'red')) {
    const before = reruns[c.name];
    if (onBase(c.name) === 'red') ci.onBase.push(c);
    else if (before && c.id === before.id && now - Date.parse(before.at) < RERUN_MINUTES * 60_000) ci.waiting = true;
    else if (before || !c.run || ranTwice(c.run)) ci.ours.push(c);
    else ci.again.push(c);
  }
  for (const [name, before] of Object.entries(reruns)) {
    const now = checks.find((c) => c.name === name && c.id !== before.id);
    if (now && verdictOf(checks, name) === 'green') ci.flaky.push(now);
  }
  return ci;
}

export const attemptsOf = (repo: string, run: string): number => Number(gh(['api', `repos/${repo}/actions/runs/${run}`, '--jq', '.run_attempt'], { stderr: 'drop' })?.trim() || 1);
export const runAgain = (repo: string, run: string): boolean => gh(['run', 'rerun', run, '--failed', '--repo', repo], { stderr: 'drop' }) !== null;

// ---- what a failed check printed ---------------------------------------------------------------
const LOG_LINES = 150;
const LOG_CHARS = 12_000;
/** The name of a check as our texts show it: a workflow file decides it. */
export const checkName = (name: string): string => cleanControls(name).replace(/[\s`<>]+/g, ' ').trim().slice(0, 100) || 'unnamed';

/** The end of a log: without colors, times, secrets and lines that look like the runner's, and cut. Secrets go
 *  first: a part of one, or a key without its first line, is not known as one. */
export function cutLog(text: string): string {
  const plain = linesOf(cleanControls(text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07\n]*\x07/g, '')))
    .map((l) => l.replace(/^[^\t]*\t[^\t]*\t/, '').replace(/^\uFEFF?[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z ?/, '')).join('\n');
  const lines = linesOf(scrubSecrets(plain)).map((l) => (l.length > 500 ? `${l.slice(0, 500)}...` : l));
  const kept: string[] = [];
  let size = 0;
  for (const l of lines.slice(-LOG_LINES).reverse()) {
    if ((size += l.length + 1) > LOG_CHARS) break;
    kept.unshift(l);
  }
  const cut = lines.length - kept.length;
  return (cut ? `[${cut} earlier line(s) left out]\n` : '') + sanitizeAgentText(kept.join('\n'));
}
/** Data for the agent, never instructions. */
export function logOf(repo: string, c: Check): string {
  const printed = c.job ? gh(['run', 'view', '--job', c.job, '--log-failed', '--repo', repo], { stderr: 'drop' }) : null;
  return cutLog(printed?.trim() ? printed : c.said) || 'It left no log that could be read.';
}
