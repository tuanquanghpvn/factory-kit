// How an issue shows that a routine proposed it, and which ones the human let it make ready. Whether one is
// approved: lib/approval.ts.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { sha256 } from '../lib/text.ts';
import { KINDS, type ProposalKind } from './file.ts';

export interface Marked { routine: string; kind: ProposalKind; key: string }
export const markerLine = ({ routine, kind, key }: Marked): string => `<!-- factory-proposal:v1 routine=${routine} kind=${kind} key=${key} -->`;
/** Null for an issue that no routine proposed. */
export function proposalOf(body: string): Marked | null {
  const m = /^<!-- factory-proposal:v1 routine=([a-z0-9-]+) kind=([a-z]+) key=([a-z0-9-]+) -->\r?$/m.exec(body);
  const kind = KINDS.find((k) => k === m?.[2]);
  return m && kind ? { routine: m[1]!, kind, key: m[3]! } : null;
}

// The issues that a routine in mode auto made ready by itself, as the human here allowed, each with its text:
// {"12": SHA-256}. That choice holds for what the routine wrote, not for a later text.
const autoFile = (): string => inData('routines', 'auto.json');
const autoReady = (): Record<string, string> => readJson<Record<string, string>>(autoFile()) ?? {};
interface Text { title: string; body?: string | null }
const hashOf = ({ title, body }: Text): string => sha256(`${title}\n${(body ?? '').replaceAll('\r', '').trimEnd()}`);
export const noteAutoReady = (issue: number, text: Text): void =>
  withLock(autoFile(), () => writeJson(autoFile(), { ...autoReady(), [issue]: hashOf(text) }));
export const isAutoReady = (issue: number | string, text: Text): boolean => autoReady()[issue] === hashOf(text);
