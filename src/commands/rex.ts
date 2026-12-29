// rex LOG PID - shows a run while it works, in a tab of the Rex terminal (REX_TABS=true). The worker opens it.
//
// It only reads files: closing the tab does not touch the run, and without Rex there is no tab and nothing else changes.
// To remove it: this file, its call in src/batch/worker.ts, REX_TABS, and tests/suites/rex.sh.
import fs from 'node:fs';
import path from 'node:path';
import { names, parseJson } from '../lib/files.ts';
import { say } from '../lib/io.ts';
import { inKit, kit } from '../lib/kit.ts';
import { loopRexBlock } from '../lib/loop.ts';
import { exists, sleep, start } from '../lib/proc.ts';
import { cleanControls, oneLine } from '../lib/text.ts';

/** Opens the tab next to the session that runs the loop, else next to the one that the worker was started from: a worker
 *  can be older than the loop, and from another session. Not waited for: it may fail. */
export function openRexTab(issue: number, log: string, pid: number): void {
  const block = loopRexBlock(kit.data);   // Rex opens the tab in the session of REX_BLOCK
  start('rex', ['--autostart=false', 'run', '--focus=false', '--label', `#${issue}`, '--shell=none', '--',
    process.execPath, inKit('src', 'boot.cjs'), 'rex', log, String(pid)], block === null ? {} : { env: { REX_BLOCK: block } });
}

/** Prints what the run and its agents write, until the run has ended. LOG: <data>/batch/ID/issue-N.log. */
export default async function rex([log = '', pid = '']: string[]): Promise<void> {
  const runs = path.join(path.dirname(log), '..', '..', 'runs');
  const read = new Map<string, number>();
  let dir = '';
  for (;;) {
    const last = !exists(Number(pid));
    for (const line of newLines(log, read)) {
      dir ||= /^\[factory\] run: ([0-9TZ-]+) /.exec(line)?.[1] ?? '';
      say(cleanControls(line));
    }
    for (const f of dir ? names(path.join(runs, dir)).filter((n) => n.endsWith('.stream.jsonl')) : []) {
      for (const line of newLines(path.join(runs, dir, f), read)) {
        for (const text of shown(line)) say(`  ${f.replace('.stream.jsonl', '')} | ${cleanControls(text)}`);
      }
    }
    if (last) return;
    await sleep(500);
  }
}

/** The whole lines that were added to FILE since the last look. */
function newLines(file: string, read: Map<string, number>): string[] {
  let data: Buffer;
  try { data = fs.readFileSync(file).subarray(read.get(file) ?? 0); } catch { return []; }
  const end = data.lastIndexOf(10);
  if (end < 0) return [];
  read.set(file, (read.get(file) ?? 0) + end + 1);
  return data.subarray(0, end).toString().split('\n');
}

interface Event { type?: string; message?: { content?: { type: string; text?: string; name?: string; input?: Record<string, unknown> }[] } }
/** What an agent said, and the tools it called. */
function shown(line: string): string[] {
  const e = parseJson<Event>(line);
  if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) return [];
  return e.message.content.flatMap((c) => {
    if (c.type === 'text') return (c.text ?? '').split('\n').filter(Boolean);
    if (c.type !== 'tool_use') return [];
    const what = c.input?.['command'] ?? c.input?.['file_path'] ?? c.input?.['description'] ?? JSON.stringify(c.input ?? {});
    return [`> ${c.name} ${oneLine(String(what)).slice(0, 160)}`];
  });
}
