// Whether the process that wrote a file still lives. Its id alone does not say: after a restart of the
// machine or of a container the same number soon belongs to another process. So the id is kept with
// "who" it was: the boot, and when the process started. Files of older versions have only the id.
import { readText, writeAtomic } from './files.ts';
import { capture, exists, pidRunning } from './proc.ts';

/** Linux counts it in clock ticks since the boot: field 22 of /proc/PID/stat, whose second one, the
 *  name, can hold spaces and brackets. */
const linuxStart = (pid: number): string => readText(`/proc/${pid}/stat`)?.replace(/^.*\) /s, '').split(' ')[19] ?? '';
function startOf(pid: number): string {
  if (process.platform === 'linux') return linuxStart(pid);
  const at = capture('ps', ['-o', 'lstart=', '-p', String(pid)], { stderr: 'drop', env: { LC_ALL: 'C', TZ: 'UTC' } });
  return at?.trim().replace(/\s+/g, '_') ?? '';
}
/** This boot of the machine. A container shares the boot id of its host and gets new process ids when
 *  it restarts, so the start of its first process belongs to it. '' when it cannot be read. */
function readBoot(): string {
  if (process.platform === 'linux') return linuxBoot(readText('/proc/sys/kernel/random/boot_id')?.trim() ?? '', linuxStart(1));
  return capture('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { stderr: 'drop' })?.trim() ?? '';
}
/** Without the start of the first process, which /proc mounted with hidepid does not show to every user,
 *  the boot id alone would call another container's boot this one. */
export const linuxBoot = (id: string, first: string): string => (id && first ? `${id}/${first}` : '');
let boot: string | null = null;
const thisBoot = (): string => (boot ??= readBoot());

/** Who the process is, for stillRuns later; '' when the system does not tell. */
export function whoIs(pid = process.pid): string {
  const start = startOf(pid);
  return start && thisBoot() ? `${thisBoot()} ${start}` : '';
}
/** WHO is of an earlier boot: nothing of it lives any more, neither the process nor what it started. */
export const beforeThisBoot = (who: string): boolean => who !== '' && thisBoot() !== '' && who.split(' ')[0] !== thisBoot();
/** The id of the process WHO belongs to another one now. Not known is no. */
export function replaced(pid: number, who: string): boolean {
  if (beforeThisBoot(who)) return true;
  const start = who && startOf(pid);
  return start !== '' && who.split(' ')[1] !== start;
}
/** The process PID runs, and is still WHO; without WHO its id has to do. */
export const stillRuns = (pid: number | string | null | undefined, who = ''): boolean =>
  !beforeThisBoot(who) && pidRunning(pid) && !replaced(Number(pid), who);

/** The process group of a process; null when it cannot be read. */
export function groupOf(pid = process.pid): number | null {
  const group = Number(capture('ps', ['-o', 'pgid=', '-p', String(pid)], { stderr: 'drop' })?.trim());
  return group > 0 ? group : null;
}
/** The process is gone, and so is all that it started in its GROUP (undefined: not recorded). An agent
 *  works on in there when only its run was killed. When either number may belong to them: not gone. */
export function allGone(pid: number, who: string, group?: number): boolean {
  if (beforeThisBoot(who)) return true;
  if (group !== undefined && exists(-group)) return false;
  // An id is not given out again while a process group has it: replaced, then its group is gone too.
  return replaced(pid, who) || (!pidRunning(pid) && !exists(pid) && !exists(-pid));
}

/** Writes this process's id to FILE, and with that id who it is to FILE.who: once an older version, which
 *  knows only FILE, puts another id there, the two do not match and FILE.who counts for nothing. */
export function writePid(file: string): void {
  writeAtomic(`${file}.who`, `${process.pid} ${whoIs()}\n`);
  writeAtomic(file, `${process.pid}\n`);
}
/** Who the process PID was when it wrote FILE; '' when that is not known. */
export function whoIn(file: string, pid: number | string): string {
  const [id, ...who] = (readText(`${file}.who`) ?? '').trim().split(' ');
  return id === String(pid) ? who.join(' ') : '';
}
/** The process id in FILE, when that process still runs. */
export function runningPid(file: string): number | null {
  const pid = readText(file)?.trim() ?? '';
  return stillRuns(pid, whoIn(file, pid)) ? Number(pid) : null;
}
