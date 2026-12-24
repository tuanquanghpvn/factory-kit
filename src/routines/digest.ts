// What routines found and did not make an issue of: over a limit, or a security finding that a repository
// others can read must not show. <data>/routines/digest.json, on this machine only.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { cleanControls } from '../lib/text.ts';
import type { ProposalKind } from './file.ts';

export interface Entry { at: string; routine: string; key: string; kind: ProposalKind; title: string; text: string; why: string; private: boolean }
const digestFile = (): string => inData('routines', 'digest.json');
export const digest = (): Entry[] => readJson<Entry[]>(digestFile()) ?? [];

const same = (a: Pick<Entry, 'routine' | 'key'>, b: Pick<Entry, 'routine' | 'key'>): boolean => a.routine === b.routine && a.key === b.key;
/** False when it was there already; its text is the new one then. */
export function keepInDigest(e: Entry): boolean {
  return withLock(digestFile(), () => {
    const all = digest();
    writeJson(digestFile(), [...all.filter((x) => !same(x, e)), e]);
    return !all.some((x) => same(x, e));
  });
}
/** Those of a routine with these keys, or all. */
export const dropFromDigest = (routine?: string, keys: readonly string[] = []): void => withLock(digestFile(), () => {
  if (digest().length) writeJson(digestFile(), routine === undefined ? [] : digest().filter((e) => e.routine !== routine || !keys.includes(e.key)));
});

export function digestText(): string {
  const all = digest();
  if (!all.length) return 'The digest is empty: no routine kept anything back.\n';
  const part = (heading: string, list: Entry[]): string[] => (list.length
    ? [`${heading} (${list.length})`, '', ...list.flatMap((e) => [`## ${e.title}`, `${e.kind}, from ${e.routine}, ${e.at.slice(0, 10)}: ${e.why}`, '', e.text, ''])] : []);
  return cleanControls([
    ...part('Security findings: only here, never in an issue others can read', all.filter((e) => e.private)),
    ...part('Over a limit: proposed again when there is room, if it still holds', all.filter((e) => !e.private)),
  ].join('\n')) + '\n';
}
