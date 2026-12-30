// Which routines are on, and what became of them: <data>/routines/state.json, on this machine only. The
// repository says what a routine is; whether it runs, and with which text, only the human here.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import type { Routine, Source } from './file.ts';

/** auto: --auto as it was before triage. It only proposes until the human turns it on again. */
export type Mode = 'propose' | 'auto' | 'triage';
export interface Last { at: number; outcome: string; note: string }
export interface RoutineState {
  on: boolean; mode: Mode;
  source: Source | ''; sha: string;   // the text that the human turned on
  seen: string;                       // the text of the last preview
  seenTriaged: string;                // the text of the last preview with triage
  enabledAt: number;
  slot: number;                       // the scheduled time that was last taken; 0: none yet
  last: Last | null;
  covered: number;                    // when the last look that worked was: the next one looks from there
  told: string;                       // the changed text that the human was told of
  toldAuto: boolean;                  // the human was told that the old mode auto only proposes
}
interface State {
  routines: Record<string, RoutineState>;
  fitting?: string[];    // those whose needs were met at the last look, for suggestions
  lookedAt?: number;
}
const NEW: RoutineState = { on: false, mode: 'propose', source: '', sha: '', seen: '', seenTriaged: '', enabledAt: 0, slot: 0, last: null, covered: 0, told: '', toldAuto: false };

const stateFile = (): string => inData('routines', 'state.json');
export function readState(): State {
  const s = readJson<Partial<State>>(stateFile());
  return { ...s, routines: s?.routines ?? {} };
}
function change(what: (s: State) => void): void {
  withLock(stateFile(), () => {
    const s = readState();
    what(s);
    writeJson(stateFile(), s);
  });
}
export const stateOf = (name: string): RoutineState => ({ ...NEW, ...readState().routines[name] });
export const updateState = (name: string, values: Partial<RoutineState>): void =>
  change((s) => { s.routines[name] = { ...NEW, ...s.routines[name], ...values }; });
export const saveFitting = (fitting: string[], lookedAt: number): void => change((s) => { Object.assign(s, { fitting, lookedAt }); });
export const namesOn = (): string[] => {
  const { routines } = readState();
  return Object.keys(routines).filter((n) => routines[n]!.on).sort();
};

/** The human has not seen this text: a file of the repository other than the one they turned on, or
 *  one that took the place of the other source. The kit's own texts change with an update that the human
 *  installs. */
export const isChanged = (r: Pick<Routine, 'source' | 'sha'>, s: RoutineState): boolean =>
  r.source !== s.source || (r.source === 'repository' && r.sha !== s.sha);
