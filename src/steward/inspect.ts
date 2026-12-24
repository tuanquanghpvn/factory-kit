// What an open pull request of the factory needs to stay ready. This only looks: factory steward acts on
// it, and the run looks again before it starts.
import { config } from '../lib/config.ts';
import { utc } from '../lib/files.ts';
import { issueEvents, type PullRequest } from '../lib/github.ts';
import { mergeTree } from '../lib/merges.ts';
import { git, gitMust, gitOk } from '../lib/proc.ts';
import { prMarkerField } from '../lib/queue.ts';
import { attemptsOf, checksOf, judgeCi, verdictOf, type Check, type Ci } from './checks.ts';
import { memoryOf, roundsSaid } from './memory.ts';
import { changesRequested, factorySaid, handedOverAt, reviewingNow, talkOn, type Talk } from './people.ts';

export interface Watched { number: number; url: string; body: string; createdAt: string; branch: string; base: string; issue: number }
export const WATCHED_FIELDS = ['number', 'url', 'body', 'createdAt', 'headRefName', 'baseRefName', 'isCrossRepository'] as const;
/** Null for one that the factory did not open. */
export function watched(p: Pick<PullRequest, (typeof WATCHED_FIELDS)[number]>): Watched | null {
  const prefix = [config.FEATURE_BRANCH_PREFIX, config.BUG_BRANCH_PREFIX].find((x) => p.headRefName.startsWith(x) && /^[0-9]+$/.test(p.headRefName.slice(x.length)));
  const body = p.body ?? '';
  if (prefix === undefined || p.isCrossRepository || !body.includes('<!-- factory-pr:v1 ')) return null;
  return { number: p.number, url: p.url, body, createdAt: p.createdAt, branch: p.headRefName, base: p.baseRefName, issue: Number(p.headRefName.slice(prefix.length)) };
}

export interface Look {
  head: string; tip: string;    // the last commits of its branch and of its base
  said: string[];               // the factory's own comments on it
  asked: string;                // who requested changes, or ''
  reviewing: string;            // who reviews it now, or ''
  conflicts: string[];          // with the base; of a stacked one factory restack takes care
  ci: Ci | null;                // null with a conflict: its checks say nothing then
  rounds: number;               // of the steward so far
}
/** The checks of commits that were read already. */
export type Seen = Map<string, Check[] | null>;

/** Looks at one; a text says why that is not possible now. */
export function look(repo: string, pr: Watched, seen: Seen = new Map()): Look | string {
  const at = (branch: string): string => `refs/remotes/origin/${branch}`;
  if (!gitOk(['fetch', '-q', 'origin', ...[pr.base, pr.branch].map((b) => `+refs/heads/${b}:${at(b)}`)])) return `could not fetch ${pr.branch} and ${pr.base}`;
  const [head, tip] = [gitMust(['rev-parse', at(pr.branch)]), gitMust(['rev-parse', at(pr.base)])];
  const talk = talkOn(repo, pr.number);
  const events = issueEvents(pr.issue);
  if (!talk || !events) return 'could not read what people did on it';
  const said = factorySaid(talk);
  const found = { head, tip, said, asked: changesRequested(talk, handedOverAt(events, pr.createdAt)), reviewing: reviewingSince(talk, head),
    rounds: Math.max(memoryOf(pr.number, head).rounds, roundsSaid(said)) };
  if (!prMarkerField(pr.body, 'stacked_on')) {
    const merged = mergeTree(head, tip);
    if (!merged) return 'git could not tell whether it conflicts with its base (that needs git 2.38 or newer)';
    if (!merged.clean) return { ...found, conflicts: merged.conflicts, ci: null };
  }
  const checksAt = (sha: string): Check[] | null => {
    if (!seen.has(sha)) seen.set(sha, checksOf(repo, sha));
    return seen.get(sha) ?? null;
  };
  const checks = checksOf(repo, head);
  if (!checks) return 'could not read its checks';
  const base = baseCommits(head, tip);
  const ci = judgeCi(checks, {
    onBase: (name) => { for (const sha of base) { const v = verdictOf(checksAt(sha) ?? [], name); if (v) return v; } return null; },
    reruns: memoryOf(pr.number, head).reruns,
    ranTwice: (run) => attemptsOf(repo, run) > 1,
  });
  return { ...found, conflicts: [], ci };
}
/** A review or comment since the commit HEAD. */
export const reviewingSince = (talk: Talk, head: string): string => reviewingNow(talk, utc(Number(gitMust(['log', '-1', '--format=%ct', head]))));

/** Where a check of the base branch may have a result: its last commits, then the one the branch has. */
function baseCommits(head: string, tip: string): string[] {
  const last = (git(['rev-list', '--first-parent', '-n', '5', tip]) ?? '').split('\n');
  return [...new Set([...last, git(['merge-base', tip, head]) ?? ''])].filter(Boolean);
}

/** What an agent has to do for it now: resolve the conflict, or repair the checks that fail because of it. */
export function needs(l: Look): 'conflict' | 'ci' | null {
  if (l.conflicts.length) return 'conflict';
  return l.ci && !l.ci.waiting && !l.ci.again.length && l.ci.ours.length ? 'ci' : null;
}
export const atLimit = (l: Look): boolean => l.rounds >= config.STEWARD_ROUNDS;
