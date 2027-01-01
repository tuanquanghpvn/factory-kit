// The hidden line in a comment of QA: what it says, for a later QA.
import { allowed, writesForFactory } from '../lib/accounts.ts';
import { parseJson } from '../lib/files.ts';
import { commentEditor, type Comment } from '../lib/github.ts';
import { linesOf } from '../lib/text.ts';
import type { Result } from './plan.ts';
import type { Outcome, Seen } from './result.ts';

export interface Marker { session: string; result: Outcome; open: { text: string; result: Result }[] }
const BEGIN = '<!-- factory-qa:v1 ';
const MAX_TEXT = 1000;

/** Nothing in it can end the HTML comment. */
export const markerLine = (m: Marker): string => `${BEGIN}${JSON.stringify(m).replace(/[<>-]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)} -->`;
export const openOf = (seen: readonly Seen[]): Marker['open'] =>
  [...new Map(seen.filter((s) => s.result !== 'pass').map((s) => [s.text, { text: s.text.slice(0, MAX_TEXT), result: s.result }])).values()];

function parse(body: string): Marker | null {
  const line = linesOf(body.replaceAll('\r', ''))[0] ?? '';
  const m = line.startsWith(BEGIN) && line.endsWith(' -->') ? parseJson<Marker>(line.slice(BEGIN.length, -4)) : null;
  return m && typeof m.session === 'string' && Array.isArray(m.open) && m.open.every((o) => typeof o?.text === 'string') ? m : null;
}
/** Those that this account or a person who decides wrote, and nobody else changed; the last one comes last. */
export function markersIn(comments: readonly Comment[]): Marker[] {
  const trusted = (login: string): boolean => writesForFactory(login) || allowed(login);
  return comments.flatMap((c) => {
    const m = trusted(c.author?.login ?? '') ? parse(c.body ?? '') : null;
    return m && (!c.includesCreatedEdit || trusted(commentEditor(c.id) ?? '')) ? [m] : [];
  });
}
