// The screen of factory stats.
import type { Overview } from '../commands/stats.ts';
import { rounded } from './numbers.ts';

type Value = number | null;
const or = (value: Value): string => String(value ?? '-');
const issues = (list: readonly number[]): string => list.map((n) => `#${n}`).join(' ') || '-';
const money = (value: Value): string => (value === null ? '-' : `$${value.toFixed(2)}`);
const tops = (list: readonly { k: string | null; n: number }[]): string => list.map(({ k, n }) => `${k} ×${n}`).join(' · ') || '-';
const duration = (s: number): string => (s >= 3600 ? `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`);
function bar(value: number, max: number, width: number): string {
  const full = max > 0 ? Math.floor((Math.min(value, max) * width) / max) : 0;
  return '█'.repeat(full) + '░'.repeat(width - full);
}
function change(value: Value, before: Value | undefined, unit = ''): string {
  if (value === null || before === null || before === undefined) return '';
  const d = rounded(value - before, 2);
  return d === 0 ? '= same' : d > 0 ? `▲ +${d}${unit}` : `▼ ${d}${unit}`;
}
const row = (label: string, value: string | number, compared = ''): string => `  ${label.padEnd(26)}${String(value).padEnd(28)}${compared}`;

type Now = NonNullable<Overview['now']>;
const waiting = (n: Now): number => n.prs.length + n.root_causes.length + n.questions.length;

function nowLines(n: Now, max: number): string[] {
  const running = n.running.map((r) =>
    `  Running                   #${r.issue} ${[...(r.title ?? '')].slice(0, 34).join('')} · ${r.stage ?? 'starting'} (${duration(r.stage_elapsed_s ?? 0)})`);
  return [
    'Now',
    ...(running.length ? running : ['  Running                   nothing']),
    ...(n.queued.length ? [`  Queued                    ${issues(n.queued)}`] : []),
    `  Waiting for you           ${bar(waiting(n), max, 10)}  ${waiting(n)} / ${max}  (draft PRs: ${issues(n.prs)} · root causes: ${issues(n.root_causes)} · questions: ${issues(n.questions)})`,
    `  Ready ${n.ready.length} · AI review ${n.ai_reviews.length} · review changes ${n.changes.length} · handed back ${n.needs_info.length}`,
    '',
  ];
}

/** What to do now. */
function nextSteps(o: Overview): string[] {
  const steps: string[] = [];
  const n = o.now;
  if (n?.prs.length) steps.push(`Review the draft PRs of ${issues(n.prs)}: merge, or comment and add factory:changes-requested`);
  if (n?.root_causes.length) steps.push(`Approve or reject the root causes posted on ${issues(n.root_causes)}`);
  if (n?.changes.length && !n.running.length) steps.push(`Review changes waiting: /factory:run ${n.changes.join(' ')}`);
  if (n?.needs_info.length) steps.push(`Handed back to you: ${issues(n.needs_info)} (read the factory comment on each)`);
  if (n?.ready.length && !n.running.length && waiting(n) < o.max_review) steps.push(`${n.ready.length} ready to run: /factory:run N, or /factory:loop start`);
  if (o.runs_since_review >= o.remind_after) {
    steps.push(`${o.runs_since_review} runs since ${o.last_review ? `the review of ${o.last_review}` : 'the start, never reviewed'}: /factory:improve`);
  }
  if ((o.synced_hours_ago ?? 0) >= 24) steps.push(`GitHub results are ${o.synced_hours_ago}h old: factory history sync`);
  return steps.length ? steps.map((s) => `  • ${s}`) : ['  Nothing needs you.'];
}

export function overviewText(o: Overview): string {
  const [c, p, { since, days }, hours] = [o.current, o.previous, o.period, o.synced_hours_ago];
  return [
    `Factory · ${o.repo} · ${since === null ? 'all time' : days ? `last ${days} days (since ${since})` : `since ${since}`}`,
    '',
    ...(o.now ? nowLines(o.now, o.max_review) : []),
    'Delivered'.padEnd(56) + (p ? `vs previous ${days} days` : ''),
    row('Runs', `${c.runs} (${c.issues} issue(s))`),
    row('Draft PRs opened', c.opened, change(c.opened, p?.opened)),
    row('PRs updated after review', c.updated, change(c.updated, p?.updated)),
    row('Root causes posted', c.root_causes, change(c.root_causes, p?.root_causes)),
    row('Handed back', `${c.handed_back} (${or(c.handed_back_pct)}%)`, change(c.handed_back_pct, p?.handed_back_pct, ' pts')),
    row('Accepted in round 1', `${or(c.first_round_pct)}%`, change(c.first_round_pct, p?.first_round_pct, ' pts')),
    row('Rounds, time per run', `${or(c.avg_rounds)} rounds · ${or(c.avg_minutes)} min`),
    '',
    `On GitHub${hours === null ? ' (not synced yet)' : hours === 0 ? ' (synced within the hour)' : ` (synced ${hours}h ago)`}`,
    row('Merged', `${c.merged} of ${c.closed} closed (${or(c.merge_pct)}%)`, change(c.merge_pct, p?.merge_pct, ' pts')),
    row('Hours to merge', or(c.hours_to_merge)),
    row('You added commits', `${c.reworked} PR(s) · reverted ${c.reverted}`),
    row('Revised after your review', `${c.revised} PR(s)`),
    ...(c.triaged.opened ? [row('Started by triage', `${c.triaged.opened} PR(s) · ${c.triaged.merged} merged · ${c.triaged.closed_unmerged} closed unmerged · ${c.triaged.revised} revised`)] : []),
    row('Root causes', `${c.rc_approved} approved · ${c.rc_rejected} rejected · ${c.rc_pending} pending`),
    '',
    'Usage (Claude Code estimate)',
    row('Cost', `${money(c.cost)} · ${money(c.cost_per_merged)} per merged PR`, change(c.cost_per_merged, p?.cost_per_merged, ' $')),
    row('Claude sessions', `${c.sessions} · ${c.turns} turns`),
    // Only when there is something to compare with the default.
    ...(c.by_permission_mode.some((m) => m.mode !== 'dontAsk') ? c.by_permission_mode.map((m) =>
      row(`Permission mode ${m.mode}`, `${m.runs} run(s) · ${or(m.handed_back_pct)}% handed back · ${money(m.cost_per_run)} per run`)) : []),
    '',
    'Top problems',
    `  Handed back               ${tops(c.top_back)}`,
    `  Check failures            ${tops(c.top_checks)}`,
    `  Denied tools              ${tops(c.top_denied)}`,
    '',
    'Next',
    ...nextSteps(o),
  ].join('\n');
}
