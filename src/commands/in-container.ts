// in-container VERB ... - what src/container/there.ts asks for, in the container of a run. Not for people.
//
//   print DIR                 worktreePrint of it
//   keep DIR SKIP COPIES      keepIgnored; what it remembers goes into the folder COPIES
//   restore COPIES            puts them back; the paths that it could not, as JSON
//   snapshot DIR              snapshot of it: a tree in the repository in there
//   ignored DIR               ignoredHere, as JSON
//   put-tree DIR TREE         putTree
//   put-back DIR              the approved files of a goal, from its standard input
//   end-marked NAME VALUE     endMarked; prints how many
//   app DIR LOG SECONDS       the app of the repository until TERM; one JSON object per line: its port and
//                             what is wrong ("" when it is ready), then its exit code when it ended by itself
import fs from 'node:fs';
import path from 'node:path';
import { startApp } from '../lib/app.ts';
import { putBack } from '../lib/approved-files.ts';
import { loadConfig } from '../lib/config.ts';
import { keptOf, remember, type Memory } from '../lib/ignored.ts';
import { parseJson, readJson, writeJson } from '../lib/files.ts';
import { die, say } from '../lib/io.ts';
import { endMarked } from '../lib/marked.ts';
import { worktreePrint } from '../lib/parked.ts';
import { sleep } from '../lib/proc.ts';
import { ignoredHere, putTree, snapshot } from '../lib/saved-pack.ts';

export default async function inContainer([verb, dir = '', ...rest]: string[]): Promise<number> {
  const memory = (copies: string): string => path.join(copies, 'memory.json');
  switch (verb) {
    case 'print': return answer(worktreePrint(dir));
    case 'keep': {
      const [skip = '', copies = ''] = rest;
      fs.mkdirSync(copies, { recursive: true });
      writeJson(memory(copies), remember(dir, skip, copies));
      return 0;
    }
    case 'restore': {
      const known = readJson<Memory>(memory(dir)) ?? die(`nothing is remembered in ${dir}`);
      say(JSON.stringify(keptOf(known).restore()));
      writeJson(memory(dir), known);
      return 0;
    }
    case 'snapshot': return answer(snapshot(dir));
    case 'ignored': {
      const files = ignoredHere(dir);
      return answer(files && JSON.stringify(files));
    }
    case 'put-tree': return putTree(rest[0] ?? '', dir) ? 0 : 1;
    case 'put-back': {
      const { roots, entries } = parseJson<{ roots: string[]; entries: { path: string; mode: number; data: string | null; link: string }[] }>(fs.readFileSync(0, 'utf8')) ?? die('no files');
      return putBack(dir, { roots, entries: entries.map((e) => ({ ...e, data: e.data === null ? null : Buffer.from(e.data, 'base64') })) }) ? 0 : 1;
    }
    case 'end-marked': say(String(endMarked(dir, rest[0] ?? ''))); return 0;
    case 'app': return app(dir, rest[0] ?? '', Number(rest[1]));
    default: return die(`unknown: ${verb ?? ''}`);
  }
}

/** Null: it failed. */
function answer(text: string | null): number {
  if (text !== null) say(text);
  return text === null ? 1 : 0;
}

async function app(cwd: string, log: string, seconds: number): Promise<number> {
  loadConfig();
  let over = false;
  const { promise: stopped, resolve } = Promise.withResolvers<void>();
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(name, () => { over = true; resolve(); });
  const running = await startApp({ cwd, log, seconds, stopped });
  say(JSON.stringify({ port: running.port, problem: running.problem }));
  while (!running.problem && !over && running.ended() === null) await Promise.race([sleep(200), stopped]);
  if (!running.problem && !over) say(JSON.stringify({ ended: running.ended() }));
  await running.stop();
  return 0;
}
