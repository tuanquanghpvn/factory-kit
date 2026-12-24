// factory-loop wait --news --all: blocks until there is something to tell of any repository of the hub:
// a piece of news on this machine, or a decision that waits for the human, which GitHub shows also for a
// repository whose loop runs on another machine.
//
// <hub>/desk/ remembers what a session told: told.json the decisions that were told and still wait, and
// for each answer CURSOR.json what is told once a session confirms it with --after CURSOR.
import fs from 'node:fs';
import { hubState, type HubState } from '../desk/all.ts';
import type { Decision } from '../desk/order.ts';
import { whoIs } from '../lib/alive.ts';
import { config } from '../lib/config.ts';
import { names, now, onEnd, readJson, remove, utc, writeJson } from '../lib/files.ts';
import { die, say } from '../lib/io.ts';
import { inHub, repoOfKey } from '../lib/kit.ts';
import { hubRepos, type HubRepo } from '../lib/loop.ts';
import { markNewsTold, newsAfter, newsCount, newsTold } from '../lib/news.ts';
import { sleep } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { pollMs } from './run.ts';

/** NEWS: the last id told of each repository (its key); DECISIONS: see idOf. */
interface Told { news: Record<string, number>; decisions: string[] }
const KEPT = 20;
const NEWS = 20;

/** The same issue that waits again, after it went on in between, is a new decision. */
const idOf = (d: Pick<Decision, 'repo' | 'issue' | 'kind' | 'run_id'>): string => `${d.repo}#${d.issue} ${d.kind} ${d.run_id}`.trimEnd();
/** What is told once this answer was: all that waits now. A repository that could not be read keeps what
 *  was told of it. */
export const toldAfter = (told: readonly string[], { decisions, errors }: Pick<HubState, 'decisions' | 'errors'>): string[] =>
  [...told.filter((id) => errors.some((e) => id.startsWith(`${e.repo}#`))), ...decisions.map(idOf)];
export const newDecisions = (told: readonly string[], decisions: readonly Decision[]): Decision[] => decisions.filter((d) => !told.includes(idOf(d)));

/** The news that this session told: others may have told more, or less. */
function confirm(cursor: string): Told['news'] {
  const told = /^[A-Za-z0-9-]+$/.test(cursor) ? readJson<Told>(inHub('desk', `${cursor}.json`)) : null;
  if (!told) { die('--after with --all needs the .cursor of the news you told'); return {}; }
  for (const r of hubRepos()) if (told.news[r.key]) markNewsTold(r.data, told.news[r.key]!);
  writeJson(inHub('desk', 'told.json'), { decisions: told.decisions });
  return told.news;
}

/** TIMEOUT in seconds, 0: none. AFTER: what that answer said was told. ATONCE: does not wait. */
export async function waitForAll({ timeout, after, atOnce }: { timeout: number; after: string; atOnce: boolean }): Promise<void> {
  fs.mkdirSync(inHub('desk'), { recursive: true });
  const mine = after ? confirm(after) : {};
  // Its file can have been removed since: then from the start.
  const from = (r: HubRepo): number => { const n = mine[r.key]; return n !== undefined && n <= newsCount(r.data) ? n : newsTold(r.data); };
  const told = readJson<{ decisions: string[] }>(inHub('desk', 'told.json'))?.decisions ?? [];
  if (!atOnce) listen();
  const end = timeout ? Date.now() + timeout * 1000 : Infinity;
  for (let next = 0; ;) {
    // The files of this machine at every look; GitHub as often as the loop asks it.
    const news = hubRepos().some((r) => newsCount(r.data) > from(r));
    const over = atOnce || Date.now() >= end;
    if (news || over || now() >= next) {
      next = now() + config.WATCH_INTERVAL;
      const state = await hubState();
      if (news || over || newDecisions(told, state.decisions).length) { print(state, told, from); return; }
    }
    await sleep(pollMs());
  }
}
/** While it waits, each repository knows that a session listens (loopListening). */
function listen(): void {
  for (const { data } of hubRepos()) {
    const file = `${data}/listeners/${process.pid}`;
    fs.mkdirSync(`${data}/listeners`, { recursive: true });
    fs.writeFileSync(file, whoIs());
    onEnd(() => remove(file));
  }
  cleanUpWhenStopped();
}

/** At most the last 20 pieces of news; "older" counts those left out. */
function print(state: HubState, told: readonly string[], from: (r: HubRepo) => number): void {
  const ids: Record<string, number> = {};
  const news = hubRepos().flatMap((r) => {
    const own = newsAfter(r.data, from(r));
    ids[r.key] = own.at(-1)?.id ?? from(r);
    return own.map(({ id: _, ...n }) => ({ repo: repoOfKey(r.key), ...n }));
  }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const cursor = `${utc().replace(/[-:]/g, '')}-${process.pid}`;
  writeJson(inHub('desk', `${cursor}.json`), { news: ids, decisions: toldAfter(told, state) } satisfies Told);
  for (const old of names(inHub('desk')).filter((f) => f !== 'told.json').slice(0, -KEPT)) remove(inHub('desk', old));
  say(JSON.stringify({
    cursor, older: Math.max(news.length - NEWS, 0), news: news.slice(-NEWS),
    decisions: newDecisions(told, state.decisions), waiting: state.decisions.length,
    repos: state.repos.map(({ repo, running, held, loop }) => ({ repo, running: running.map(({ issue, title, stage }) => ({ issue, title, stage })), held, loop })),
    errors: state.errors,
  }, null, 2));
}
