// What the runner asks this kit to do in a run's container (src/commands/in-container.ts), because it reads or
// changes many files of the worktree, or needs its localhost.
import path from 'node:path';
import type { App, AppOptions } from '../lib/app.ts';
import type { Approved } from '../lib/approved-files.ts';
import { parseJson, readJsonLines, tempDir } from '../lib/files.ts';
import type { Kept } from '../lib/ignored.ts';
import { inKit } from '../lib/kit.ts';
import { placeOf, sleep, start, type Elsewhere } from '../lib/proc.ts';

const command = (...args: string[]): string[] => [inKit('src', 'boot.cjs'), 'in-container', ...args];
/** What it printed, or null when it failed. */
const ask = (there: Elsewhere, ...args: string[]): string | null => tell(there, undefined, ...args);
function tell(there: Elsewhere, input: string | undefined, ...args: string[]): string | null {
  const r = there.exec(['node', ...command(...args)], input);
  return r.code === 0 ? r.stdout.toString('utf8').trim() : null;
}

export const printThere = (there: Elsewhere, dir: string): string | null => ask(there, 'print', dir) || null;

/** As snapshot: the tree is here too, checked by git. */
export function snapshotThere(there: Elsewhere, dir: string): string | null {
  const tree = ask(there, 'snapshot', dir);
  return tree && there.takeTree(tree) ? tree : null;
}
export const ignoredThere = (there: Elsewhere, dir: string): string[] | null => parseJson<string[]>(ask(there, 'ignored', dir));
/** As putTree, of a tree that is here. */
export const putTreeThere = (there: Elsewhere, tree: string, dir: string): boolean => there.giveTree(tree) && ask(there, 'put-tree', dir, tree) !== null;

/** As putBack: what was approved comes from here each time. */
export const putBackThere = (there: Elsewhere, dir: string, { roots, entries }: Approved): boolean =>
  tell(there, JSON.stringify({ roots, entries: entries.map((e) => ({ ...e, data: e.data?.toString('base64') ?? null })) }), 'put-back', dir) !== null;
export const endMarkedThere = (there: Elsewhere, name: string, value: string): number => Number(ask(there, 'end-marked', name, value) ?? 0);

let memories = 0;
/** As keepIgnored; what it remembers stays in there. */
export function keepThere(there: Elsewhere, root: string, skip: string): Kept {
  const copies = `/tmp/factory-ignored-${++memories}`;
  const kept = ask(there, 'keep', root, skip, copies) !== null;
  return {
    copies,
    restore: () => (kept ? parseJson<string[]>(ask(there, 'restore', copies)) : null) ?? ['(all of them: they could not be read)'],
    drop: () => { there.exec(['rm', '-rf', copies]); },
  };
}

interface Said { port?: number; problem?: string; ended?: number }
/** As startApp: the app, its port and who looks whether it is ready are all in there. */
export async function startAppThere({ cwd, log, seconds, stopped }: AppOptions): Promise<App> {
  const out = path.join(tempDir('factory-app'), 'said');
  const app = start(process.execPath, command('app', cwd, log, String(seconds)), { cwd, stdout: out, stderr: `${out}.err`,
    container: { take: placeOf(log) ? [] : [log] } });
  let over = false;
  const gone = app.done.then(() => { over = true; });
  const interrupted = stopped.then(() => { over = true; });
  const said = (): Said => Object.assign({}, ...readJsonLines<Said>(out)) as Said;
  while (said().problem === undefined && !over) await Promise.race([sleep(200), gone, interrupted]);
  const { port = 0, problem = 'it was stopped' } = said();
  return {
    port, problem, ended: () => said().ended ?? null,
    stop: async () => {
      if (app.child.exitCode === null && app.child.signalCode === null) app.child.kill('SIGTERM');
      await app.done;
    },
  };
}
