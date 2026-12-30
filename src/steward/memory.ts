// What the steward remembers of a pull request on this machine (<data>/steward/<PR>.json), and what it says
// there once.
import fs from 'node:fs';
import path from 'node:path';
import { byAi, withoutAiPrefix } from '../lib/ai-comment.ts';
import { readJson, tempDir, utc, withLock, writeJson } from '../lib/files.ts';
import { gh } from '../lib/github.ts';
import { log, say } from '../lib/io.ts';
import { inData } from '../lib/kit.ts';
import { notify, type NewsOptions } from '../lib/news.ts';
import { scrubSecrets } from '../lib/text.ts';

/** A failed check that was run again: the failure from before. */
export interface Rerun { id: number; at: string; url: string }
export interface Memory {
  rounds: number;                    // that were started
  told: string[];
  head: string;                      // the commit that the rest is about
  reruns: Record<string, Rerun>;     // by the check's name
  settled: boolean;                  // it had its round: no other one for this commit
  asked: string;                     // what the agent of that round asked
  limits: number;                    // rounds for it that a usage limit ended
  stuck: string;                     // why the steward can do no more for it, for the desk
}
const fileOf = (pr: number): string => inData('steward', `${pr}.json`);
const fresh = (): Memory => ({ rounds: 0, told: [], head: '', reruns: {}, settled: false, asked: '', limits: 0, stuck: '' });

/** As it stands for this HEAD: a new commit starts over, except for the rounds and what was said. */
export function memoryOf(pr: number, head: string): Memory {
  const m = { ...fresh(), ...readJson<Partial<Memory>>(fileOf(pr)) };
  return m.head === head ? m : { ...m, head, reruns: {}, settled: false, asked: '', limits: 0, stuck: '' };
}
export function remember(pr: number, head: string, change: (m: Memory) => void): void {
  withLock(inData('steward', '.memory'), () => {
    const m = memoryOf(pr, head);
    change(m);
    writeJson(fileOf(pr), m);
  });
}

/** What a routine can look at later: checks that fail on the base branch, or only sometimes. A line each in
 *  <data>/steward/evidence.jsonl. */
export interface Evidence { kind: 'base_red' | 'flaky'; pr: number; issue: number; check: string; head: string; base: string; url: string }
export const evidenceFile = (): string => inData('steward', 'evidence.jsonl');
export function keepEvidence(found: readonly Evidence[]): void {
  fs.mkdirSync(path.dirname(evidenceFile()), { recursive: true });
  fs.appendFileSync(evidenceFile(), found.map((e) => JSON.stringify({ at: utc(), ...e }) + '\n').join(''));
}

/** In every comment of the steward. A round's says which one it was: another machine counts them too. */
export const stewardMark = (what: string): string => `<!-- factory-steward:v1 ${what} -->`;
export const roundsSaid = (comments: readonly string[]): number =>
  Math.max(0, ...comments.map((c) => Number(/^<!-- factory-steward:v1 round=([0-9]+) /.exec(c)?.[1] ?? 0)));
/** In the hand-back of a round on the issue, before the text for the human, which ends where the ways to go on begin. */
export const HANDBACK_MARK = stewardMark('handback');
export const stewardStop = (body: string): string | null =>
  (body.includes(HANDBACK_MARK) ? withoutAiPrefix(body.slice(body.indexOf(HANDBACK_MARK))).split(/^(?:\*\*To go on\*\*|<details>|<sub>)/m)[0]!.trim() : null);

/** Whether they say that this commit had its round, or was refused one: on whichever machine. The mark of a round names the
 *  commit it started from (from=), and the one it pushed (head=), which may need the next one. */
export const roundSaidFor = (comments: readonly string[], head: string): boolean =>
  comments.some((c) => /^<!-- factory-steward:v1 round=[0-9]+ (?:head=\S+ )?from=(\S+) -->/.exec(c)?.[1] === head || c.startsWith(stewardMark(`said=refused:${head.slice(0, 12)}`)));

interface About { number: number; url: string; head: string; issue: number }
interface Telling extends Pick<NewsOptions, 'about' | 'attention'> { dry?: boolean; news?: string }
/** Says TEXT on the pull request, once for KEY, and with NEWS to the human too. COMMENTS: the factory's own
 *  on it, since another machine can have said it. True when it was new. */
export function tellOnce(pr: About, key: string, text: string, comments: readonly string[], { dry = false, news = '', ...how }: Telling = {}): boolean {
  const mark = stewardMark(`said=${key}`);
  if (memoryOf(pr.number, pr.head).told.includes(key) || comments.some((c) => c.startsWith(mark))) return false;
  if (dry) { say(`#${pr.number}: would say: ${text.split('\n')[0]}`); return true; }
  const file = path.join(tempDir('factory-steward'), 'comment.md');
  fs.writeFileSync(file, byAi('note', `${mark}\n${scrubSecrets(text)}\n`));
  if (gh(['pr', 'comment', pr.url, '--body-file', file], { stderr: 'drop' }) === null) { log(`could not comment on ${pr.url}`); return false; }
  remember(pr.number, pr.head, (m) => { m.told.push(key); });
  if (news) notify(news, `#${pr.issue}`, { link: pr.url, ...how });
  return true;
}
