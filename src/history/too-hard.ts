// What the factory gave up as too hard: the issues with the label factory:too-hard whose last hand-back says so,
// with the model that failed. On GitHub, so every machine sees the list; a person offers one again.
import { knowAccounts } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import { readJson, writeJson } from '../lib/files.ts';
import { ghJson, hasLabel, prOfBranch, viewIssue, type Issue } from '../lib/github.ts';
import { fcmd, inData, kit, LABEL, repoOfKey } from '../lib/kit.ts';
import { branchOf, KINDS, type Kind } from '../lib/kinds.ts';
import { notify } from '../lib/news.ts';
import { lastHandback } from '../lib/parked.ts';
import type { ClaudeCall } from '../lib/run-json.ts';
import { cleanControls, plural } from '../lib/text.ts';
import { readHistory } from './records.ts';

const REASONS = ['rounds_exhausted', 'goal_no_gain'];
export const isTooHard = (category: string): boolean => REASONS.includes(category);

/** asked: as the settings name it, or "default"; ran: the id that Claude Code reported, '' when it is not known. */
export interface Model { asked: string; ran: string }
const WRITERS = ['implementer', 'fixer', 'investigator'];
/** The model that wrote last in these calls. */
export function writerIn(calls: readonly ClaudeCall[]): Model | null {
  const call = calls.findLast((c) => WRITERS.includes(c.role));
  return call ? { asked: call.model, ran: call.model_id ?? '' } : null;
}
const word = (text: string): string => text.replace(/[^\w.:@/[\]-]/g, '') || '-';
/** Ends the comment of such a hand-back. */
export const tooHardMark = (reason: string, model: Model | null): string =>
  `<!-- factory-too-hard:v1 reason=${reason} asked=${word(model?.asked ?? '')} ran=${word(model?.ran ?? '')} -->`;
export function readMark(comment: string): { reason: string; model: Model } | null {
  const m = /^<!-- factory-too-hard:v1 reason=([a-z_]+) asked=(\S+) ran=(\S+) -->\r?$/m.exec(comment);
  const known = (text: string): string => (text === '-' ? '' : text);
  return m && { reason: m[1]!, model: { asked: known(m[2]!), ran: known(m[3]!) } };
}

/** What writes code on this machine now; null for a repository that is not here. */
export function modelNow(): Model | null {
  if (kit.remote) return null;
  const asked = config.IMPLEMENT_MODEL || 'default';
  const last = readHistory().runs.map((r) => writerIn(r.claude?.calls ?? [])).findLast((m) => m?.asked === asked && m.ran);
  return last ?? { asked, ran: '' };
}
/** Without its [1m]: that is the same model. */
const bare = (name: string): string => name.replace(/\[.*\]$/, '');
/** By what ran, where both are known; else no name of one is a name of the other. */
export function isOther(then: Model, now: Model): boolean {
  if (then.ran && now.ran) return bare(then.ran) !== bare(now.ran);
  const names = [now.asked, now.ran].filter(Boolean).map(bare);
  return ![then.asked, then.ran].some((n) => n && names.includes(bare(n)));
}

export interface TooHard {
  issue: number; title: string; url: string; kind: Kind; closed: boolean; reason: string; since: string;
  model: string;                 // that gave up; '' when it is not known
  other_model: boolean | null;   // another one writes here now; null when that is not known
  next: string;                  // the commands that offer it again, from the start
}
type Listed = Pick<Issue, 'number' | 'title' | 'url' | 'state' | 'labels'>;
const MOVED_ON = [LABEL.ready, LABEL.progress, LABEL.review, LABEL.changes, LABEL.fixReview];

/** The list, the latest issue first; null when GitHub could not be asked. */
export function tooHardOnes(): TooHard[] | null {
  const list = ghJson<Listed[]>(['issue', 'list', '--state', 'all', '--label', LABEL.tooHard, '--limit', '100', '--json', 'number,title,url,state,labels']);
  if (!list?.length) return list && [];
  knowAccounts();
  const now = modelNow();
  const found: TooHard[] = [];
  for (const i of list.sort((a, b) => b.number - a.number)) {
    const closed = i.state !== 'OPEN';
    if (!closed && MOVED_ON.some((l) => hasLabel(i, l))) continue;
    const issue = viewIssue(i.number, ['comments']);
    if (!issue) return null;
    const back = lastHandback(issue);
    const mark = readMark(back?.body ?? '');
    const kind = KINDS.find((k) => hasLabel(i, LABEL[k]));
    if (!back || !mark || !kind) continue;
    const pr = closed ? prOfBranch(branchOf(kind, i.number), ['state']) : null;
    if (pr === undefined) return null;
    if (pr?.state === 'MERGED') continue;
    const at = ` --repo ${repoOfKey(kit.key)}`;
    found.push({
      issue: i.number, title: cleanControls(i.title), url: cleanControls(i.url), kind, closed, reason: mark.reason, since: back.createdAt,
      model: mark.model.ran || mark.model.asked, other_model: now && isOther(mark.model, now),
      next: `${closed ? `gh issue reopen ${i.number}${at}; ` : ''}${fcmd('release')} ${i.number} --to ready${at}`,
    });
  }
  return found;
}
export function tooHardLines(all: readonly TooHard[]): string[] {
  if (!all.length) return ['Nothing was given up as too hard.'];
  return ['Given up as too hard (a release starts each from the beginning):', ...all.flatMap((t) => [
    `  #${t.issue}  ${t.title.replace(/\s+/g, ' ')}  (${t.kind}, ${t.closed ? 'closed' : 'open'}, ${t.reason}, ${t.since.slice(0, 10)}, ${t.model || 'model not known'})${t.other_model ? '  <- another model writes here now' : ''}`,
    `      ${t.next}`,
  ])];
}

/** Suggests to try some again when another model writes here than at the last look, once. The first look only notes
 *  which one it is, and GitHub is asked only after a change. */
export function suggestTooHard(): void {
  const file = inData('model-seen.json');
  const now = modelNow();
  const before = readJson<Model>(file);
  if (!now || (before && before.asked === now.asked && before.ran === now.ran)) return;
  const changed = before !== null && (before.asked !== now.asked || (before.ran !== '' && now.ran !== ''));
  const list = changed ? tooHardOnes() : [];
  if (!list) return;
  writeJson(file, now);
  const some = list.filter((t) => t.other_model);
  if (some.length) {
    notify(`Factory: ${plural(some.length, 'issue')} could be tried again with ${now.ran || now.asked}`,
      `given up as too hard by another model: ${some.map((t) => `#${t.issue}`).join(', ')}. Look: ${fcmd('status')} --too-hard`);
  }
}
