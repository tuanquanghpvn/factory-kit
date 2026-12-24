// How an issue shows that a routine proposed it, and whether the human approved it.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { lastLabeled } from '../lib/github.ts';
import { inData, LABEL } from '../lib/kit.ts';
import { allowedAuthors, factoryAccount } from '../lib/parked.ts';
import { KINDS, type ProposalKind } from './file.ts';

export interface Marked { routine: string; kind: ProposalKind; key: string }
export const markerLine = ({ routine, kind, key }: Marked): string => `<!-- factory-proposal:v1 routine=${routine} kind=${kind} key=${key} -->`;
/** Null for an issue that no routine proposed. */
export function proposalOf(body: string): Marked | null {
  const m = /^<!-- factory-proposal:v1 routine=([a-z0-9-]+) kind=([a-z]+) key=([a-z0-9-]+) -->\r?$/m.exec(body);
  const kind = KINDS.find((k) => k === m?.[2]);
  return m && kind ? { routine: m[1]!, kind, key: m[3]! } : null;
}

// The issues that a routine in mode auto made ready by itself, as the human here allowed.
const autoFile = (): string => inData('routines', 'auto.json');
const autoReady = (): number[] => readJson<number[]>(autoFile()) ?? [];
export const noteAutoReady = (issue: number): void => withLock(autoFile(), () => writeJson(autoFile(), [...autoReady(), issue]));

/** The factory's own account writes a proposal, so who wrote it approves nothing: the last one who put
 *  the ready label on does. Why that does not count, or null. */
export function approvalProblem(issue: number): string | null {
  const by = lastLabeled(issue, LABEL.ready)?.by;
  if (by !== undefined && (allowedAuthors().includes(by) || (by === factoryAccount() && autoReady().includes(issue)))) return null;
  return `A routine proposed this issue, so someone in \`ALLOWED_AUTHORS\` has to approve it, by putting the \`${LABEL.ready}\` label on. ${
    by === undefined ? 'GitHub does not say who did.' : `\`${by}\` did, who is not one of them.`}`;
}
