// How an issue shows that a routine proposed it and what a person has to decide, and which ones the human let it make
// ready. Whether one is approved: lib/approval.ts.
import { readJson, withLock, writeJson } from '../lib/files.ts';
import { inData } from '../lib/kit.ts';
import { cleanControls, sha256 } from '../lib/text.ts';
import { KINDS, type ProposalKind } from './file.ts';

export interface Marked { routine: string; kind: ProposalKind; key: string }
export const markerLine = ({ routine, kind, key }: Marked): string => `<!-- factory-proposal:v1 routine=${routine} kind=${kind} key=${key} -->`;
/** Null for an issue that no routine proposed. */
export function proposalOf(body: string): Marked | null {
  const m = /^<!-- factory-proposal:v1 routine=([a-z0-9-]+) kind=([a-z]+) key=([a-z0-9-]+) -->\r?$/m.exec(body);
  const kind = KINDS.find((k) => k === m?.[2]);
  return m && kind ? { routine: m[1]!, kind, key: m[3]! } : null;
}

/** The line above the overview of a proposal that triage made wait. */
export const decisionLine = (decision: string): string => `**Your decision:** ${decision}`;
/** What a person has to decide about it, as triage wrote it; '' when triage said nothing, or for an issue that no routine
 *  proposed. Others may have edited it. In the text of a session no line starts with "##", so it cannot pass for this. */
export const triageQuestion = (body: string): string =>
  (proposalOf(body) ? cleanControls(/^\*\*Your decision:\*\* (.+)\r?\n\r?\n## Overview\r?$/m.exec(body)?.[1] ?? '') : '');

// The issues that the factory made ready by itself, as the human here allowed with --auto, each with its text:
// {"12": {"hash": SHA-256, "triaged": true}}, or null when it did not become ready after all. A version before triage
// wrote only the hash: "12": SHA-256.
// That choice holds for what the routine wrote, not for a later text.
interface Triaged { hash: string; triaged: true }
type Entry = string | Triaged;
const autoFile = (): string => inData('routines', 'auto.json');
const autoReady = (): Record<string, Entry | null> => readJson<Record<string, Entry | null>>(autoFile()) ?? {};
interface Text { title: string; body?: string | null }
const hashOf = ({ title, body }: Text): string => sha256(`${title}\n${(body ?? '').replaceAll('\r', '').trimEnd()}`);
/** Triage cleared this issue. */
export const noteAutoReady = (issue: number, text: Text): void => {
  const entry: Triaged = { hash: hashOf(text), triaged: true };
  withLock(autoFile(), () => writeJson(autoFile(), { ...autoReady(), [issue]: entry }));
};
/** It did not become ready after all: who approves it later is a person. */
export const dropAutoReady = (issue: number): void => withLock(autoFile(), () => writeJson(autoFile(), { ...autoReady(), [issue]: null }));
/** This machine made it ready, or tried to. */
export const madeHere = (issue: number | string): boolean => Object.hasOwn(autoReady(), issue);
/** The factory made it ready with exactly this text, whether triage cleared it or a version before triage did it. */
export const isAutoReady = (issue: number | string, text: Text): boolean => autoReady()[issue] === hashOf(text) || isTriaged(issue, text);
/** Triage cleared it with exactly this text. */
export function isTriaged(issue: number | string, text: Text): boolean {
  const entry = autoReady()[issue];
  return typeof entry === 'object' && entry?.triaged === true && entry.hash === hashOf(text);
}
