// Ends processes that outlived what started them, also in a session of their own: known by a variable in the
// environment that they inherited.
import { names, readText } from './files.ts';
import { endMarkedThere } from '../container/there.ts';
import { placeOf, run } from './proc.ts';

/** The processes with NAME=VALUE in their environment. macOS does not show that of its own programs, such as
 *  /bin/sleep, nor any system that of another user. */
function marked(entry: string): number[] {
  if (process.platform === 'linux') {
    return names('/proc').filter((n) => /^[0-9]+$/.test(n) && environ(n).includes(entry)).map(Number);
  }
  return run('ps', ['-axEww', '-o', 'pid=,command='], { stderr: 'drop' }).stdout.split('\n')
    .filter((l) => `${l} `.includes(` ${entry} `)).map((l) => parseInt(l, 10));
}
function environ(pid: string): string[] {
  try { return (readText(`/proc/${pid}/environ`) ?? '').split('\0'); } catch { return []; }
}

/** How many it ended; VALUE is the folder that they worked in. Again while there are some: one can start another meanwhile. */
export function endMarked(name: string, value: string): number {
  const there = placeOf(value);
  if (there) return endMarkedThere(there, name, value);
  const ended = new Set<number>();
  for (let i = 0; i < 5; i++) {
    const left = marked(`${name}=${value}`).filter((pid) => pid > 1 && pid !== process.pid && !ended.has(pid));
    if (!left.length) break;
    for (const pid of left) { ended.add(pid); try { process.kill(pid, 'SIGKILL'); } catch { /* gone by itself */ } }
  }
  return ended.size;
}
