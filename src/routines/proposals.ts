// What a routine's session proposes: read, checked against what is known and against the limits, and
// written as an issue.
import { parseJson, utc } from '../lib/files.ts';
import { bugIssueBody, missingSection } from '../lib/bug-issue.ts';
import { finishedBody } from '../lib/issues.ts';
import { LABEL } from '../lib/kit.ts';
import { chomp, fenceAfter, lastJsonBlock, linesOf, oneLine, sanitizeAgentText, scrubSecrets, sha256, shorten } from '../lib/text.ts';
import type { Known } from './earlier.ts';
import { openOf } from './earlier.ts';
import type { ProposalKind, Routine } from './file.ts';
import { decisionLine, markerLine } from './marker.ts';
import type { Fate } from './record.ts';
import type { Verdict } from './triage-answer.ts';

interface Part { field: string; heading: string; optional?: true }
/** What each kind has to say, and the heading above it. */
export const PARTS: Record<ProposalKind, readonly Part[]> = {
  bug: [
    { field: 'expected', heading: 'Expected behavior' }, { field: 'actual', heading: 'Actual behavior' }, { field: 'steps', heading: 'Steps to reproduce' },
    { field: 'evidence', heading: 'Evidence' }, { field: 'scope', heading: 'Scope', optional: true },
  ],
  feature: [
    { field: 'problem', heading: 'Problem' }, { field: 'proposal', heading: 'Proposal' }, { field: 'evidence', heading: 'Evidence' },
    { field: 'value', heading: 'What it is worth', optional: true },
  ],
};

export interface Proposal {
  key: string; title: string; overview: string; doneWhen: string; security: boolean;
  parts: { heading: string; text: string }[];
}

/** As fenceAfter, for what must not come alive: four spaces make no fence, and one can start in an item of
 *  a list. */
function fenceOnGitHub(line: string, fence: string): string {
  const l = fence ? line : line.replace(/^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]) {1,4})+/, '');
  return /^ {0,3}\S/.test(l) ? fenceAfter(l, fence) : fence;
}
/** Code in a sentence ends at as many backticks as it began with. */
const CODE_OR_MENTION = /(?<![`\\])(`+)(?!`)(?:.*?[^`])\1(?!`)|@(?=[\w-])/g;
/** One line outside a code block, which then mentions nobody. */
export const quietLine = (line: string): string => line.replace(CODE_OR_MENTION, (found) => (found === '@' ? '@\u200b' : found));
/** TEXT with each line outside its code blocks changed. A block that is still open at the end is closed: it would take in what follows. */
function outsideFences(text: string, change: (line: string) => string): string {
  let fence = '';
  const lines = linesOf(text).map((l) => {
    const inFence = fence !== '';
    fence = fenceOnGitHub(l, fence);
    return inFence || fence ? l : change(l);
  });
  return [...lines, ...(fence ? [fence] : [])].join('\n');
}
/** A whole document that mentions nobody outside code; the rest stays as it is. */
export const quietMentions = (text: string): string => outsideFences(text, quietLine);
const MAX_TEXT = 4000;   // characters
/** Text of a session as it may stand in an issue: no secrets, no line that passes for one of the kit's, no
 *  HTML comment, nobody mentioned, no heading of its own, and every code fence closed. */
export function plainText(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== 'string') return Array.isArray(value) ? plainText(value.map((v) => `- ${String(v)}`).join('\n'), max) : '';
  // Scrubbed as a whole, then cut: half a key would not be known as one.
  const text = [...sanitizeAgentText(value.replaceAll('\r', ''))].slice(0, max).join('').replaceAll('<!--', '&lt;!--');
  return outsideFences(text, (l) => quietLine(l.replace(/^(\s*)#/, '$1\\#'))).trim();
}
/** Whether plainText leaves out more of it than secrets: a line that passes for one of the kit's, or the end of a long text. */
export function plainTextCuts(value: string): boolean {
  const text = scrubSecrets(value.replaceAll('\r', ''), { quiet: true });
  return [...chomp(text)].length > MAX_TEXT || sanitizeAgentText(text) !== chomp(text);
}
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** A short name that stays the same; one that is long, or has no Latin letter, is told apart by its hash. */
function keyOf(text: string): string {
  const key = slug(text);
  return key && key.length <= 80 ? key : `${key.slice(0, 70).replace(/-+$/, '') || 'x'}-${sha256(text).slice(0, 8)}`;
}

export interface Reply { summary: string; proposals: Proposal[]; invalid: { title: string; why: string }[] }
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The json block that ends the reply; null without a valid one. A proposal that lacks a part is not used. */
export function readReply(reply: string, kind: ProposalKind): Reply | null {
  const raw = parseJson(lastJsonBlock(reply));
  if (!isObject(raw) || !Array.isArray(raw['proposals'])) return null;
  const found: Reply = { summary: shorten(oneLine(plainText(raw['summary'])), 500), proposals: [], invalid: [] };
  for (const p of raw['proposals']) {
    const title = shorten(oneLine(plainText(isObject(p) ? p['title'] : '')).replace(/^\\#+\s*/, ''), 120);
    if (!isObject(p) || !title) { found.invalid.push({ title: title || '(no title)', why: 'it has no title' }); continue; }
    const parts = PARTS[kind].map((part) => ({ ...part, text: plainText(p[part.field]) }));
    const missing = parts.find((part) => !part.optional && !part.text);
    const named = typeof p['key'] === 'string' ? p['key'] : '';
    const key = keyOf(slug(named) && scrubSecrets(named) === named ? named : title);
    if (missing) { found.invalid.push({ title, why: `it does not say: ${missing.field}` }); continue; }
    found.proposals.push({
      key, title, overview: plainText(p['overview'], 1500), security: p['security'] !== undefined && p['security'] !== false,   // "true" is a yes too
      doneWhen: oneLine(plainText(p['done_when'], 500)) || 'a new regression test fails on the base branch and passes after the fix; every gate is green',
      parts: parts.filter((part) => part.text).map(({ heading, text }) => ({ heading, text })),
    });
  }
  return found;
}

export const plainTitle = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const WEEK = 7 * 86_400;
/** kept: the findings that were kept private before. problem: why no issue can be made of one, or ''. */
export interface Limits { weekly: number; at: number; isPrivate: () => boolean; kept?: readonly { key: string; title: string }[]; problem?: (p: Proposal) => string }
export interface Judged { proposal: Proposal; fate: Exclude<Fate, 'preview' | 'invalid'>; why: string }

/** What becomes of each proposal, in their order: the first ones get what room is left. */
export function judge(proposals: readonly Proposal[], r: Pick<Routine, 'name' | 'maxOpen' | 'security'>, known: Known, limits: Limits): Judged[] {
  let open = openOf(known, r.name);
  let week = known.earlier.filter((e) => Date.parse(e.createdAt) / 1000 > limits.at - WEEK).length;
  const seen = new Set<string>();
  // Once a security finding, always one: the session may name it otherwise, or not see it, the next time.
  const secret = [...limits.kept ?? [], ...proposals.filter((p) => p.security)];
  const isSecret = (p: Proposal): boolean => r.security || secret.some((s) => s.key === p.key || plainTitle(s.title) === plainTitle(p.title));
  return proposals.map((p): Judged => {
    const proposal = isSecret(p) ? { ...p, security: true } : p;
    const { key } = proposal;
    const title = plainTitle(proposal.title);
    const is = (fate: Judged['fate'], why: string): Judged => ({ proposal, fate, why });
    if (seen.has(key) || seen.has(title)) return is('duplicate', 'proposed twice in this reply');
    seen.add(key).add(title);
    if (proposal.security && !limits.isPrivate()) return is('private', 'a security finding, and others can read the issues of this repository');
    const before = known.earlier.filter((e) => e.state !== 'built' && ((e.routine === r.name && e.key === key) || plainTitle(e.title) === title));
    const waiting = before.find((e) => e.state === 'open') ?? known.open.find((i) => plainTitle(i.title) === title);
    if (waiting) return is('duplicate', `#${waiting.number} is open`);
    if (before[0]) return is('rejected', `#${before[0].number} was closed without being built`);
    const problem = limits.problem?.(proposal);
    if (problem) return is('digest', problem);   // before the limits: it takes no place
    if (open >= r.maxOpen) return is('digest', `${open} proposals of this routine are open (max_open_issues)`);
    if (week >= limits.weekly) return is('digest', `${week} proposals in the last 7 days (ROUTINES_MAX_WEEKLY)`);
    open++;
    week++;
    return is('created', '');
  });
}

/** The proposal as Markdown, for the digest and a preview. */
export const proposalText = (p: Proposal): string =>
  [p.overview, ...p.parts.map((part) => `### ${part.heading}\n\n${part.text}`)].filter(Boolean).join('\n\n');

const REJECT = 'Close it to reject it: a proposal that was closed without being built is not made again.';
const HOW: Record<ProposalKind, string> = {
  bug: `**To approve it**, check that the expected behavior is right, then put the \`${LABEL.ready}\` label on. ${REJECT}`,
  feature: `It has no approved spec, so the \`${LABEL.ready}\` label does not start it. **To approve it**, plan it with \`/factory:new N\` in Claude Code (N is the number of this issue): that makes the issue that is built. ${REJECT}`,
};
const STARTED: Record<ProposalKind, string> = {
  bug: 'You still approve the root cause (unless BUG_FIX_REVIEW is auto), and you merge.', feature: 'You merge its pull request.',
};
/** Who stands for a proposal that starts by itself, in the handoff block of its issue. */
export const CHECKED_BY = 'triage';
type From = Pick<Routine, 'name' | 'kind'>;
const proposedBy = (r: From, how: string): string => `> **Proposed by the \`${r.name}\` routine of the factory on ${utc().slice(0, 10)}.** ${how}`;
type Started = Extract<Verdict, { starts: true }>;
/** Why triage cleared it, and where that can be seen: five places at most. */
function reasonOf({ why, evidence }: Started): string {
  const said = why.replace(/[\s.]+$/, '');
  return `Why: ${said}${/[?!]$/.test(said) ? '' : '.'} Evidence: ${[...new Set(evidence)].slice(0, 5).map((e) => `\`${e}\``).join(', ')}.`;
}
/** What people read first of one that starts by itself. */
export const startedOverview = (p: Proposal, r: From, verdict: Started): string => [
  p.overview || p.title,
  `> **Checked by triage, not by a person.** ${reasonOf(verdict)} It runs by itself while \`${LABEL.ready}\` is on; to stop it, take that label off before the run starts.\n>\n${proposedBy(r, STARTED[r.kind])}`,
].join('\n\n');
/** What a person has to decide about one that waits. */
export const decisionOf = (v: Verdict): string => (v.starts ? '' : v.question || v.why);
export const markOf = (p: Proposal, r: From): string => markerLine({ routine: r.name, kind: r.kind, key: p.key });
/** The body of the issue of one that waits, and of a bug that starts: VERDICT is that of triage, null when it was not asked.
 *  A problem: no issue can be made of it. */
export function proposalBody(p: Proposal, r: From, base: string, verdict: Verdict | null): { body: string } | { problem: string } {
  const started = r.kind === 'bug' && verdict?.starts ? verdict : null;
  const decision = verdict ? decisionOf(verdict) : '';
  const lead = started ? `## Overview\n\n${startedOverview(p, r, started)}`
    : [...(decision ? [decisionLine(decision)] : []), '## Overview', p.overview || p.title, proposedBy(r, HOW[r.kind])].join('\n\n');
  const mark = markOf(p, r);
  if (r.kind !== 'bug') return { body: [lead, ...p.parts.map((part) => `## ${part.heading}\n\n${part.text}`), mark].join('\n\n') + '\n' };
  const format = missingSection(reportOf(p));
  if ('problem' in format) return format;
  const report = `# ${p.title}\n\n${reportOf(p)}`;
  const made = bugIssueBody({
    title: p.title, report, doneWhen: p.doneWhen, gate: 'full', terms: { base, tests: [] }, origin: '', overview: lead,
    confirmed: started ? 'proposed by a routine, checked by triage' : 'proposed by a routine; the ready label confirms it, and then it is binding',
    ...(started ? { checkedBy: CHECKED_BY } : {}),
  });
  return 'problem' in made ? made : finishedBody(`${made.body.trimEnd()}\n\n${mark}\n`, 'bug');
}
const reportOf = (p: Proposal): string => p.parts.map((part) => `## ${part.heading}\n${part.text}`).join('\n\n');
/** Why a bug proposal does not follow the report format of this repository, or ''. When that format cannot be read, proposalBody says so. */
export function reportProblem(p: Proposal): string {
  const found = missingSection(reportOf(p));
  const missing = 'missing' in found ? found.missing : undefined;
  return missing ? `the bug report of this repository also needs '${missing}'` : '';
}
