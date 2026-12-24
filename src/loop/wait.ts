// factory-loop wait: blocks until there is something to tell.
import fs from 'node:fs';
import { batchStatus, statusLines } from '../batch/status.ts';
import { whoIs } from '../lib/alive.ts';
import { onEnd, remove } from '../lib/files.ts';
import { log, out, say } from '../lib/io.ts';
import { inData, kit } from '../lib/kit.ts';
import { activeIn, loopRunner, loopsIn, runnerOf } from '../lib/loop.ts';
import { markNewsTold, newsAfter, newsCount, newsTold } from '../lib/news.ts';
import { questionsText, questionWatch, type Question } from '../lib/parked.ts';
import { sleep } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { pollMs } from './run.ts';

/** TIMEOUT in seconds, 0: none. SEEN: the runs whose questions were told. */
export interface Waiting { timeout: number; seen: string[] }
const endOf = ({ timeout }: Waiting): number => (timeout ? Date.now() + timeout * 1000 : Infinity);

/** Until an issue waits for an answer, or the loop is off here. */
export async function waitForQuestion(w: Waiting, asJson: boolean): Promise<void> {
  const end = endOf(w);
  const look = questionWatch();
  for (;;) {
    const on = loopsIn(kit.key);   // before the look: a question that came just before the end is told
    const found = look(w.seen, !on);
    if (found.length) {
      if (asJson) say(JSON.stringify(found, null, 2));
      else out(questionsText(found) + statusLines(batchStatus()).join('\n') + '\n');
      return;
    }
    const why = Date.now() >= end ? `(still on after ${w.timeout}s)` : on ? null : `loop: off in ${kit.key}`;
    if (why !== null) {
      if (asJson) { say('[]'); log(why); } else say(why);
      return;
    }
    await sleep(pollMs());
  }
}

/** Until there is news or a question, the loop ended, or nothing makes its checks any more; prints it as
 *  JSON. AFTER: the news up to that id was told. ATONCE: does not wait. */
export async function waitForNews(w: Waiting, after: number | null, atOnce: boolean): Promise<void> {
  if (after !== null) markNewsTold(kit.data, after);
  const told = after ?? newsTold(kit.data);
  if (!atOnce) listen();
  const end = endOf(w);
  const look = questionWatch();
  for (let hadRunner = false; ;) {
    // Off, and what ran has finished: looked at before the news, so that the last news is told.
    const on = loopsIn(kit.key);
    const ended = !on && activeIn(kit.data) === 0;
    const running = loopRunner(kit.data) !== null;
    const closed = on && hadRunner && !running;   // the session that made the checks was closed
    hadRunner ||= running;
    const tell = atOnce || ended || closed || newsCount(kit.data) > told || Date.now() >= end;
    const found = look(w.seen, tell);
    if (tell || found.length) { printNews(told, found, on, ended); return; }
    await sleep(pollMs());
  }
}
/** While it waits, <data>/listeners/PID says that a session listens. */
function listen(): void {
  const file = inData('listeners', String(process.pid));
  fs.mkdirSync(inData('listeners'), { recursive: true });
  fs.writeFileSync(file, whoIs() + '\n');
  onEnd(() => remove(file));
  cleanUpWhenStopped();
}
/** At most the last 20 pieces of news; "older" counts those left out. */
function printNews(after: number, found: Question[], on: boolean, ended: boolean): void {
  const news = newsAfter(kit.data, after);
  const runner = runnerOf(kit.data);
  say(JSON.stringify({
    loop: {
      on,
      runner: runner && { pid: runner.pid, folder: runner.folder },
      running: batchStatus().running.map(({ issue, title, stage, elapsed_s }) => ({ issue, title, stage, elapsed_s })),
    },
    older: Math.max(news.length - 20, 0), news: news.slice(-20), questions: found,
    cursor: news.at(-1)?.id ?? after, ended,
  }, null, 2));
}
