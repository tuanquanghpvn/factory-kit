// factory-history - what the factory did over time, for debugging and for reviews.
//
//   factory history list [--last N]          recent runs, one line each
//   factory history show RUN_ID              one run's run.json and its files
//   factory history sync [--quiet]           fetch what happened next on GitHub:
//                                            PR merged/closed, review feedback, commits
//                                            you added, reverts, root causes approved
//                                            or rejected -> history/outcomes.jsonl
//                                            (PRs settled for SYNC_SETTLE_DAYS are kept as is)
//   factory history hub                      every repository in the hub
//   factory history share DIR [--with-text]  a copy of every repository's history to
//                                            send or compare: numbers and categories
//                                            only, unless --with-text (titles, review
//                                            text, overrides with a diff, scrubbed)
//   factory history stats [--hub] [--since DATE] [--json]
//                                            success rates, rounds, PRs opened with something still
//                                            open, important findings that you still made in
//                                            /factory:code-review, failure categories,
//                                            verifier rejections, reviewers, denied tools, cost,
//                                            time to merge, rework, reverts;
//                                            --hub: every repo in the hub, by repo,
//                                            by kit version, failures shared by repos
//   factory history prune [--days N]         keep only run.json in the folders of runs and routines older than
//                                            N days (default RUN_RETENTION_DAYS)
//   factory history prune --orphans          what nothing uses any more: data of
//                                            repositories whose checkout is gone, folders
//                                            in WORKTREE_ROOT git does not know (it only lists)
// AUTO_SYNC=true (the default) runs sync after every run.
//
// Files, in the hub (~/.factory-hub/repos/<owner__repo>/, never committed):
//   runs/<run-id>/              everything a run saw and produced, incl. full transcripts
//   runs/<run-id>/run.json      structured summary of that run
//   history/runs.jsonl          one line per run (copy of run.json), kept forever
//   history/outcomes.jsonl      what happened on GitHub afterwards (rewritten by sync)
// And at the hub's top: kit-decisions.md, changes made to the kit itself (/factory:improve kit).
import fs from 'node:fs';
import path from 'node:path';
import type { ReviewRecord } from '../code-review/record.ts';
import { config, loadConfig } from '../lib/config.ts';
import { isDir, isFile, names, readJson, readText, remove } from '../lib/files.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { enterRepo, inData, kit } from '../lib/kit.ts';
import { git, requireCommands, succeeds } from '../lib/proc.ts';
import { plural } from '../lib/text.ts';
import { rounded } from '../history/numbers.ts';
import { hubHistories, readHistory, readReviews, runsFile, type History } from '../history/records.ts';
import { historyStats, hubStats, statsText } from '../history/report.ts';
import { share } from '../history/share.ts';
import { sync } from '../history/sync.ts';

const wholeNumber = (option: string, text = ''): number => (/^[0-9]+$/.test(text) ? Number(text) : die(`${option} needs a number`));
const hasGit = (checkout: string): boolean => fs.existsSync(path.join(checkout, '.git'));
const checkoutOf = (data: string): string => readText(path.join(data, 'checkout'))?.trim() ?? '';
/** The folders in one, as a shell lists them: links to folders too, hidden ones not. */
const folders = (dir: string): string[] => names(dir).filter((n) => !n.startsWith('.')).map((n) => path.join(dir, n)).filter(isDir);
const repoFolders = (): string[] => folders(path.join(kit.hub, 'repos'));

function list(args: string[]): void {
  const last = args[0] === '--last' ? wholeNumber('--last', args[1] ?? '20') : 20;
  const { runs } = kit.data ? readHistory() : { runs: [] };
  if (!runs.length) { say('no runs recorded yet'); return; }
  const row = ([id = '', issue = '', kind = '', phases = '', outcome = '', reason = '', rounds = '', cost = '']: string[]): string =>
    [id.padEnd(24), issue.padStart(6), kind.padEnd(8), phases.padEnd(18), outcome.padEnd(18), reason.padEnd(30), rounds.padStart(6), cost.padStart(8)].join(' ');
  say(row(['RUN', 'ISSUE', 'KIND', 'PHASES', 'OUTCOME', 'REASON', 'ROUNDS', 'COST']));
  for (const r of last ? runs.slice(-last) : []) {
    const rounds = (r.rounds ?? []).filter((x) => x.turn !== 'findings').length;
    say(row([r.run_id ?? '-', String(r.issue ?? '-'), r.kind ?? '-', r.phases?.join('>') || '-', r.outcome ?? '-', r.reason_category ?? '-',
      String(rounds), `$${rounded(r.claude?.cost_usd ?? 0, 2)}`]));
  }
}

function show(id = ''): void {
  if (!id) die('usage: factory-history show RUN_ID');
  const dir = inData('runs', id);
  const run = readJson(path.join(dir, 'run.json')) ?? die(`no run.json for ${id}`);
  say(JSON.stringify(run, null, 2));
  say(`\nfiles in ${dir}:`);
  for (const n of names(dir)) if (!n.startsWith('.')) say(`  ${n}`);
  say(`\nread a transcript: gzip -dc ${dir}/<role>-<n>.stream.jsonl.gz | jq -c 'select(.type == "assistant")'`);
}

/** What nothing uses any more. It only lists: a person decides. */
function listOrphans(): void {
  const found = repoFolders().filter((d) => checkoutOf(d) && !hasGit(checkoutOf(d)))
    .map((d) => `gone      ${path.basename(d)}: checkout ${checkoutOf(d)} no longer exists; data kept in ${d} (delete it by hand if unwanted)`);
  for (const r of folders(config.WORKTREE_ROOT)) {
    const checkout = checkoutOf(path.join(kit.hub, 'repos', path.basename(r)));
    const known = (checkout && hasGit(checkout) && git(['worktree', 'list', '--porcelain'], checkout)) || '';
    const worktrees = known.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
    for (const w of folders(r)) {
      if (!worktrees.includes(w) && !worktrees.includes(fs.realpathSync(w))) found.push(`stray     ${w}: not a worktree git knows; check it and delete it by hand`);
    }
  }
  say(found.join('\n') || 'nothing orphaned');
}

function prune(args: string[]): void {
  let days = config.RUN_RETENTION_DAYS;
  let [quiet, orphans] = [false, false];
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--days') days = wholeNumber('--days', args.shift());
    else if (a === '--quiet') quiet = true;
    else if (a === '--orphans') orphans = true;
    else die(`unknown argument: ${a}`);
  }
  if (orphans) { listOrphans(); return; }
  if (!kit.data) return;
  const old = ['runs', 'routines/runs'].flatMap((dir) => names(inData(dir)).map((n) => inData(dir, n))).filter((d) => {
    const s = fs.lstatSync(d);
    return s.isDirectory() && s.mtimeMs < Date.now() - days * 86_400_000;
  });
  for (const d of old) for (const n of names(d)) if (n !== 'run.json') remove(path.join(d, n));
  if (!quiet) log(`pruned ${old.length} run folder(s) older than ${days} days (run.json kept)`);
}

function syncHistory(quiet: boolean): void {
  const tell = quiet ? (): void => {} : log;
  requireCommands('gh');
  enterRepo();
  if (!readText(runsFile())) { tell('no runs recorded yet'); return; }
  if (!succeeds('gh', ['auth', 'status'])) die('gh is not authenticated (gh auth login)');
  sync(tell);
}

function shareHistory([to, option]: string[]): void {
  if (!to) die('usage: factory history share DIR [--with-text]');
  const withText = option === '--with-text';
  if (fs.existsSync(to) && (!isDir(to) || names(to).length)) die(`${to} exists and is not empty`);
  log(`shared ${plural(share(to, withText), 'repository', 'repositories')} to ${to}${withText ? '' : ' (numbers and categories only)'}`);
}

function hub(): void {
  say(`hub: ${kit.hub}`);
  if (!isDir(path.join(kit.hub, 'repos'))) { say('(empty: run /factory:init in a repository)'); return; }
  const row = (repo: string, runs: string, outcomes: string, last: string, checkout: string): string =>
    [repo.padEnd(40), runs.padStart(6), outcomes.padStart(9), last.padEnd(20), checkout].join(' ');
  say(row('REPO', 'RUNS', 'OUTCOMES', 'LAST-RUN', 'CHECKOUT'));
  for (const d of repoFolders()) {
    const { runs, outcomes } = readHistory(d);
    const checkout = checkoutOf(d);
    say(row(path.basename(d), String(runs.length), String(outcomes.length), runs.length ? (runs.at(-1)?.started_at ?? '-').slice(0, 16) : '-',
      checkout ? checkout + (hasGit(checkout) ? '' : ' (gone)') : '-'));
  }
  const decisions = path.join(kit.hub, 'kit-decisions.md');
  if (isFile(decisions)) say(`kit decisions: ${decisions}`);
}

function stats(args: string[]): void {
  let since = '';
  let [json, everywhere] = [false, false];
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--since') since = args.shift() ?? die('--since needs a date');
    else if (a === '--json') json = true;
    else if (a === '--hub') everywhere = true;
    else die(`unknown argument: ${a}`);
  }
  let history: History;
  let reviews: ReviewRecord[];
  if (everywhere) {
    const all = hubHistories().filter((h) => h.runs.length);
    history = { runs: all.flatMap((h) => h.runs), outcomes: all.flatMap((h) => h.outcomes) };
    reviews = all.flatMap((h) => readReviews(h.data));
    if (!history.runs.length) { say(`the hub ${kit.hub} has no runs yet`); return; }
  } else {
    if (!kit.data) die('not inside a repository (use --hub for every repository)');
    history = readHistory();
    reviews = readReviews();
    if (!history.runs.length) { say('no runs recorded yet'); return; }
  }
  const numbers = historyStats(history, reviews, since);
  const compared = everywhere ? hubStats(history, since) : null;
  if (json) { say(JSON.stringify({ ...numbers, ...compared }, null, 2)); return; }
  say(statsText(numbers, compared));
  if (!history.outcomes.length) say('\n(no GitHub outcomes yet: run factory history sync)');
}

export default function history([command = 'list', ...args]: string[]): void {
  if (['-h', '--help', 'help'].includes(command)) { out(usage(import.meta.filename)); return; }
  loadConfig();
  switch (command) {
    case 'list': return list(args);
    case 'show': return show(args[0]);
    case 'prune': return prune(args);
    case 'sync': return syncHistory(args[0] === '--quiet');
    // Kept for one release: the data already lives in the hub.
    case 'export': return log(`nothing to export: the history already lives in the hub (${kit.data}). To send a copy: factory history share DIR`);
    case 'share': return shareHistory(args);
    case 'hub': return hub();
    case 'stats': return stats(args);
    default: die(`unknown command: ${command} (see --help)`);
  }
}
