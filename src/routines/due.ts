// What the loop asks at each check: which routine is due, and whether one has to stop or could start.
// Only files of this machine are read.
import { isFile } from '../lib/files.ts';
import { fcmd } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { autoRefusal } from './auto.ts';
import { findRoutine, repoFileOf, routineNames, templateNames, type Routine } from './file.ts';
import { unmet } from './needs.ts';
import { clock, lastTime } from './schedule.ts';
import { isChanged, namesOn, readState, saveFitting, stateOf, updateState } from './state.ts';

/** Turned on with --auto before triage: that choice did not cover what --auto does now, so it only proposes. */
function tellOldAuto(r: Routine): void {
  updateState(r.name, { toldAuto: true });
  const refusal = autoRefusal(r);
  notify(`Factory: routine ${r.name} only proposes now`, refusal ? `--auto is refused for it: ${refusal}`
    : `--auto works in another way: a session checks each finding first, and what is clear starts without you. To let it: ${fcmd('routines')} on ${r.name} --auto`, { attention: true });
}
/** The routines that are on and may run, with the human told of those that may not: once for each text. */
function runnable(): Routine[] {
  return namesOn().flatMap((name) => {
    const found = findRoutine(name);
    const s = stateOf(name);
    if (found?.routine && !isChanged(found.routine, s)) {
      if (s.mode === 'auto' && !s.toldAuto) tellOldAuto(found.routine);
      return [found.routine];
    }
    const now = found?.routine?.sha ?? found?.problem ?? 'gone';
    if (s.told !== now) {
      updateState(name, { told: now });
      notify(`Factory: routine ${name} stopped`, !found ? 'its file is gone'
        : `${found.routine ? 'its text changed' : `its text cannot be used: ${found.problem}`}. Look at it, then: ${fcmd('routines')} on ${name}`, { attention: true });
    }
    return [];
  });
}
/** The one whose time passed first. However many times passed meanwhile, it runs once for them. A
 *  time later than now was noted while the clock was ahead, and does not count. */
export function dueRoutine(): string | null {
  const at = clock();
  return runnable().map((r) => ({ r, s: stateOf(r.name) }))
    .map(({ r, s }) => ({ name: r.name, from: [s.slot, s.enabledAt].find((t) => t > 0 && t <= at) ?? 0, last: lastTime(r.schedule, at) }))
    .filter(({ from, last }) => last > from)
    .sort((a, b) => a.from - b.from || (a.name < b.name ? -1 : 1))[0]?.name ?? null;
}

/** Those that could be turned on here: nothing they need is missing. */
export const fitting = (): string[] => routineNames().filter((name) => { const r = findRoutine(name)?.routine; return r && !unmet(r).length; });
/** Suggests a routine when something that it needs has appeared, once: at most one look a day, and the
 *  first one only notes how things are. */
export function suggestRoutines(): void {
  const { fitting: before, lookedAt = 0 } = readState();
  const at = clock();
  if (lookedAt <= at && at - lookedAt < 86_400) return;
  const now = fitting();
  saveFitting([...new Set([...before ?? [], ...now])], at);
  if (!before) return;
  // A template that a new version of the kit brings has not begun to fit: only one with a need, or a file
  // of the repository.
  const fresh = now.filter((n) => !before.includes(n) && !stateOf(n).on && (isFile(repoFileOf(n)) || (templateNames().includes(n) && findRoutine(n)!.routine!.needs.length > 0)));
  if (!fresh.length) return;
  notify(`Factory: ${fresh.length === 1 ? `the routine ${fresh[0]} fits` : `${fresh.length} routines fit`} this repository now`,
    `${fresh.join(', ')}: what ${fresh.length === 1 ? 'it needs' : 'they need'} is there. Look without creating anything: ${fcmd('routines')} preview ${fresh[0]}`);
}
