// factory-steward - keep the factory's open pull requests ready to merge (STEWARD=true).
//
//   factory steward [--dry-run] [N ...]   every open factory PR that waits for you, or these
//                                         (PR or issue numbers)
//
// It looks at each one, and starts no agent itself:
//   - someone in ALLOWED_AUTHORS requested changes on GitHub: a review round, as with the
//     factory:changes-requested label;
//   - it conflicts with its base, or a check fails because of it: a round of the steward,
//     at most STEWARD_ROUNDS for a pull request. The issue gets factory:steward, and the
//     next factory run (the loop starts it) does the work and pushes, never with force;
//   - a check fails that also fails on the base branch, or that passes when it runs once
//     more: a comment says so, and it is kept in steward/evidence.jsonl. Nothing is fixed;
//   - a person is reviewing it (a review or comment since the last push), has approved it, or it is
//     set to merge by itself: it waits.
// With a number it also tries a commit again that had its round.
//
//   factory steward --evidence SINCE      what it kept since that time, for the routine broken-tests
//
// The loop runs it before starting work. Exit: 0, or 1 on an error.
import { knowAccounts } from '../lib/accounts.ts';
import { config, loadConfig } from '../lib/config.ts';
import { onEnd, readJsonLines, remove, utc } from '../lib/files.ts';
import { ghJson, hasLabel, issuesWithLabel, repoName, setLabel, type PullRequest } from '../lib/github.ts';
import { die, log, out, say, usage } from '../lib/io.ts';
import { enterRepo, fcmd, inData, LABEL, requireSetup } from '../lib/kit.ts';
import { claimFolder } from '../lib/loop.ts';
import { requireCommands } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { cleanControls, sha256 } from '../lib/text.ts';
import { checkName, runAgain, type Check } from '../steward/checks.ts';
import { atLimit, look, needs, watched, WATCHED_FIELDS, type Look, type Seen, type Watched } from '../steward/inspect.ts';
import { evidenceFile, keepEvidence, memoryOf, remember, tellOnce, type Evidence } from '../steward/memory.ts';
import { ensureLabel } from '../lib/labels.ts';

interface Job { repo: string; dry: boolean; named: boolean; seen: Seen }

export default function steward(args: string[]): number {
  let dry = false;
  const only: string[] = [];
  if (args[0] === '--evidence') { loadConfig(); enterRepo(); return printEvidence(args[1] ?? ''); }
  for (const a of args) {
    if (a === '--dry-run') dry = true;
    else if (a === '-h' || a === '--help') { out(usage(import.meta.filename)); return 0; }
    else if (/^[0-9]+$/.test(a)) only.push(a);
    else die(`unknown argument: ${a}`);
  }
  loadConfig();
  requireCommands('git', 'gh');
  enterRepo();
  requireSetup();
  if (!config.STEWARD) { say('STEWARD is off (set STEWARD=true in the hub\'s config.conf)'); return 0; }
  knowAccounts();
  cleanUpWhenStopped();
  const lock = inData('steward.lock');
  if (!claimFolder(lock)) { log('another steward is running'); return 0; }
  onEnd(() => remove(lock));

  const job: Job = { repo: repoName(), dry, named: only.length > 0, seen: new Map() };
  const list = waitingPullRequests(only);
  for (const pr of list) say(`#${pr.number}: ${tend(pr, job)}`);
  if (!list.length) say('no open pull request of the factory waits for you');
  return 0;
}

/** The latest 50, on a line each. */
function printEvidence(since: string): number {
  const found = readJsonLines<Evidence & { at: string }>(evidenceFile()).filter((e) => e.at >= since).slice(-50);
  for (const e of found) say(`${e.at}  ${e.kind === 'flaky' ? 'failed, then passed on the same commit' : 'fails on the base branch too'}: ${checkName(e.check)}  pull request #${e.pr}  ${cleanControls(e.url)}`);
  return 0;
}

/** Those whose issue waits for a review, and nothing else: no run has them, and none is asked for. */
function waitingPullRequests(only: readonly string[]): Watched[] {
  const issues = issuesWithLabel(LABEL.review, ['labels']) ?? die('could not read the issues that wait for a review');
  if (!issues.length) return [];
  const busy = [LABEL.progress, LABEL.aiReview, LABEL.changes, LABEL.needsInfo, LABEL.steward];
  const waiting = new Set(issues.filter((i) => !busy.some((l) => hasLabel(i, l))).map((i) => i.number));
  const all = ghJson<Pick<PullRequest, (typeof WATCHED_FIELDS)[number]>[]>(['pr', 'list', '--state', 'open', '--limit', '200', '--json', WATCHED_FIELDS.join(',')])
    ?? die('could not read the open pull requests');
  return all.flatMap((p) => watched(p) ?? []).filter((p) => waiting.has(p.issue) && (!only.length || only.includes(String(p.number)) || only.includes(String(p.issue))));
}

/** Does what one pull request needs, and says what that was. */
function tend(pr: Watched, job: Job): string {
  const l = look(job.repo, pr, job.seen);
  if (typeof l === 'string') return `${l}; skipped`;
  if (l.asked) {
    if (!job.dry && !setLabel(pr.issue, LABEL.review, LABEL.changes)) return `could not put ${LABEL.changes} on #${pr.issue}`;
    return `@${l.asked} requested changes: ${job.dry ? 'would start' : 'starts'} a review round`;
  }
  sayWhatIsNotOurs(pr, l, job);
  const need = needs(l);
  const known = memoryOf(pr.number, l.head);
  const nowStuck = (why: string): void => { if (!job.dry && known.stuck !== why) remember(pr.number, l.head, (m) => { m.stuck = why; }); };
  if (!need) nowStuck('');
  if (!need) return l.ci!.waiting ? 'its checks still run' : l.ci!.again.length ? rerun(pr, l, job) : l.ci!.onBase.length ? 'only checks fail that fail on the base branch too' : 'ready';
  const what = need === 'conflict' ? `it conflicts with ${pr.base}` : `failed because of it: ${l.ci!.ours.map((c) => checkName(c.name)).join(', ')}`;
  if (l.held) return `${what}, but ${l.held}: waits (request changes on it to go on)`;
  if (atLimit(l)) {
    nowStuck(`${what[0]!.toUpperCase()}${what.slice(1)}, and the steward has had its ${l.rounds} round(s) on it (STEWARD_ROUNDS).`);
    tellOnce({ ...pr, head: l.head }, `limit:${config.STEWARD_ROUNDS}`, `**This pull request needs you.** ${what[0]!.toUpperCase()}${what.slice(1)}, and the factory's steward has had its ${l.rounds} round(s) on it (\`STEWARD_ROUNDS\`). `
      + `It does nothing more here. Request changes to say how to go on, or repair it by hand.`, l.said, { dry: job.dry, news: 'Factory: a pull request needs you', attention: true });
    return `${what}, but STEWARD_ROUNDS (${config.STEWARD_ROUNDS}) is reached: needs you`;
  }
  if (l.settled && !job.named) return `${what}, and this commit had its round (${fcmd('steward')} ${pr.number} tries again)`;
  if (job.dry) return `${what}: would start round ${l.rounds + 1} of ${config.STEWARD_ROUNDS}`;
  // A repository that was set up before there was a steward has no such label yet.
  if (!setLabel(pr.issue, [], LABEL.steward) && !(ensureLabel(LABEL.steward) && setLabel(pr.issue, [], LABEL.steward))) return `could not put ${LABEL.steward} on #${pr.issue}`;
  return `${what}: round ${l.rounds + 1} of ${config.STEWARD_ROUNDS} is queued`;
}

/** Fails for the first time, and not on the base branch: it may only be flaky. One time, whatever comes of
 *  it, so that is noted first. */
function rerun(pr: Watched, l: Look, job: Job): string {
  const { again } = l.ci!;
  const names = again.map((c) => checkName(c.name)).join(', ');
  if (job.dry) return `would run again: ${names}`;
  remember(pr.number, l.head, (m) => { for (const c of again) m.reruns[c.name] = { id: c.id, at: utc(), url: c.url }; });
  const failed = [...new Set(again.map((c) => c.run))].filter((run) => !runAgain(job.repo, run));
  return failed.length ? `GitHub did not run again: ${names}` : `runs again: ${names}`;
}

/** Checks that fail on the base branch too, and flaky ones: said once, and kept. */
function sayWhatIsNotOurs(pr: Watched, l: Look, job: Job): void {
  if (!l.ci) return;
  const { onBase, flaky } = l.ci;
  const { reruns } = memoryOf(pr.number, l.head);
  const list = (checks: readonly Check[], url: (c: Check) => string): string => checks.map((c) => `- \`${checkName(c.name)}\`${/^https:\/\/[^\s)]+$/.test(url(c)) ? ` ([log](${url(c)}))` : ''}`).join('\n');
  const tell = (kind: Evidence['kind'], checks: readonly Check[], per: string, url: (c: Check) => string, text: string): void => {
    if (!checks.length) return;
    const key = `${kind}:${per}${sha256(checks.map((c) => c.name).sort().join('\n')).slice(0, 12)}`;
    if (!tellOnce({ ...pr, head: l.head }, key, `${text}\n\n${list(checks, url)}`, l.said, { dry: job.dry }) || job.dry) return;
    keepEvidence(checks.map((c) => ({ kind, pr: pr.number, issue: pr.issue, check: c.name, head: l.head, base: l.tip, url: url(c) })));
  };
  tell('base_red', onBase, '', (c) => c.url, `**Not because of this pull request:** these checks fail on \`${pr.base}\` too. The factory does not fix that here.`);
  tell('flaky', flaky, `${l.head.slice(0, 12)}:`, (c) => reruns[c.name]?.url ?? c.url, '**Flaky:** these checks failed, and passed when they ran again on the same commit. The factory changed nothing.');
}
