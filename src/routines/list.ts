// factory routines list: every routine there is here, and how it is.
import { cleanControls } from '../lib/text.ts';
import { say } from '../lib/io.ts';
import { autoRefusal } from './auto.ts';
import { digest } from './digest.ts';
import { findRoutine, routineNames, type Need } from './file.ts';
import { needsText, unmet } from './needs.ts';
import { activeRoutine, OUTCOMES } from './record.ts';
import { clock, nextTime } from './schedule.ts';
import { isChanged, namesOn, stateOf, type Last, type Mode } from './state.ts';

export interface Listed {
  name: string; on: boolean; mode: Mode; source: 'kit' | 'repository' | null; summary: string; schedule: string; kind: string;
  /** on: runs when due. stopped: on, and its text changed or cannot be used. fits: could be turned on. */
  state: 'on' | 'stopped' | 'fits' | 'needs something' | 'not usable';
  /** Why it only proposes although it is on with --auto, or ''. */
  refused: string;
  problem: string; needs: Need[]; next: string | null; last: Last | null;
}
export function listRoutines(): { routines: Listed[]; running: string | null; digest: number } {
  // One that is on and whose file is gone is still listed.
  const routines = [...new Set([...routineNames(), ...namesOn()])].sort().map((name): Listed => {
    const s = stateOf(name);
    const found = findRoutine(name);
    const r = found?.routine;
    const needs = r ? unmet(r) : [];
    const problem = !found ? 'its file is gone' : found.problem || (s.on && isChanged(r!, s) ? 'its text changed since you turned it on' : '');
    return {
      name, on: s.on, mode: s.mode, source: found?.source ?? null, summary: r?.summary ?? '', schedule: r?.when ?? '', kind: r?.kind ?? '',
      state: s.on ? (problem ? 'stopped' : 'on') : problem ? 'not usable' : needs.length ? 'needs something' : 'fits',
      refused: s.on && s.mode === 'triage' && r ? autoRefusal(r) ?? '' : '', problem, needs, next: s.on && !problem ? new Date(nextTime(r!.schedule, clock()) * 1000).toISOString() : null, last: s.last,
    };
  });
  return { routines, running: activeRoutine()?.routine ?? null, digest: digest().length };
}

export function printList(): void {
  const { routines, running, digest: kept } = listRoutines();
  const local = (time: string | number): string => new Date(time).toLocaleString('sv').slice(0, 16);
  const lines = (heading: string, list: Listed[], more: (r: Listed) => string[]): string[] => (list.length
    ? ['', `${heading} (${list.length})`, ...list.flatMap((r) => [`  ${r.name}${r.source === 'repository' ? ' [this repository]' : ''}  ${r.summary}`, ...more(r).map((l) => `      ${l}`)])] : []);
  const lastLine = (r: Listed): string[] => (r.last ? [`last look ${local(r.last.at * 1000)}: ${OUTCOMES[r.last.outcome as keyof typeof OUTCOMES] ?? r.last.outcome}${r.last.note && ` - ${r.last.note}`}`] : []);
  const at = (state: Listed['state']): Listed[] => routines.filter((r) => r.state === state);
  say(cleanControls([
    `Routines: ${at('on').length} on${running ? `, ${running} runs now` : ''}${kept ? `, ${kept} kept in the digest (factory routines digest)` : ''}`,
    ...lines('On', at('on'), (r) => [`${r.schedule}, next ${local(r.next!)}${r.refused ? ', only proposes: --auto is refused for it now' : r.mode === 'triage' ? ', runs what triage clears' : ''}`,
      ...(r.refused ? [r.refused] : []), ...lastLine(r)]),
    ...lines('Stopped until you look', at('stopped'), (r) => [r.problem, `look at it and turn it on again: factory routines on ${r.name}`]),
    ...lines('Could be on here', at('fits'), (r) => [`${r.schedule}, proposes ${r.kind}s`, ...lastLine(r)]),
    ...lines('Need something first', at('needs something'), (r) => [needsText(r.needs)]),
    ...lines('Not usable', at('not usable'), (r) => [r.problem]),
    '', 'Look without creating anything: factory routines preview NAME',
  ].join('\n')));
}
