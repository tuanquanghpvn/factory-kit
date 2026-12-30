// What routines found and did not make an issue of: over a limit, one of which no issue can be made, or a
// security finding that a repository others can read must not show. <data>/routines/digest.json, on this machine only.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { cleanControls } from '../lib/text.ts';
import type { ProposalKind } from './file.ts';

export interface Entry { at: string; routine: string; key: string; kind: ProposalKind; title: string; text: string; why: string; private: boolean; cleared?: true }
const digestFile = (): string => inData('routines', 'digest.json');
const all = (): Entry[] => readJson<Entry[]>(digestFile()) ?? [];
export const digest = (): Entry[] => all().filter((e) => !e.cleared);
/** The security findings so far, also those that the human cleared: they never become public. */
export const keptPrivate = (): Entry[] => all().filter((e) => e.private);

const same = (a: Pick<Entry, 'routine' | 'key'>, b: Pick<Entry, 'routine' | 'key'>): boolean => a.routine === b.routine && a.key === b.key;
/** False when it was there already; its text is the new one then. A private one stays private, and stays
 *  known by each title it had. */
export function keepInDigest(e: Entry): boolean {
  return withLock(digestFile(), () => {
    const before = all();
    const known = before.filter((x) => same(x, e));
    const entry = { ...e, private: e.private || known.some((x) => x.private) };
    writeJson(digestFile(), [...before.filter((x) => !same(x, e) || (x.private && x.title !== e.title)), entry]);
    return !known.some((x) => !x.cleared);
  });
}
/** Those of a routine with these keys, but no private one; or all: then of a private one only its key and
 *  title stay, unseen. */
export const dropFromDigest = (routine?: string, keys: readonly string[] = []): void => withLock(digestFile(), () => {
  const before = all();
  if (!before.length) return;
  writeJson(digestFile(), routine === undefined ? before.filter((e) => e.private).map((e) => ({ ...e, text: '', cleared: true as const }))
    : before.filter((e) => e.private || e.routine !== routine || !keys.includes(e.key)));
});

export function digestText(): string {
  const shown = digest();
  if (!shown.length) return 'The digest is empty: no routine kept anything back.\n';
  const part = (heading: string, list: Entry[]): string[] => (list.length
    ? [`${heading} (${list.length})`, '', ...list.flatMap((e) => [`## ${e.title}`, `${e.kind}, from ${e.routine}, ${e.at.slice(0, 10)}: ${e.why}`, '', e.text, ''])] : []);
  return cleanControls([
    ...part('Security findings: only here, never in an issue others can read', shown.filter((e) => e.private)),
    ...part('No issue yet, for the reason given: proposed again when that has changed, if it still holds', shown.filter((e) => !e.private)),
  ].join('\n')) + '\n';
}
