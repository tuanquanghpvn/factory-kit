// Puts results on GitHub: one comment and one label for each pull request that the human chose.
import fs from 'node:fs';
import { byAi } from '../lib/ai-comment.ts';
import { knowAccounts } from '../lib/accounts.ts';
import { readJson, tempDir } from '../lib/files.ts';
import { gh, ghJson, type Comment, type Named } from '../lib/github.ts';
import { die, log } from '../lib/io.ts';
import { LABEL, QA_LABELS } from '../lib/kit.ts';
import { ensureLabel } from '../lib/labels.ts';
import { scrubSecrets } from '../lib/text.ts';
import path from 'node:path';
import { markerLine, markersIn, openOf, type Marker } from './marker.ts';
import { detailLines, writeReport } from './report.ts';
import { LABEL_OF, renewed, type Outcome } from './result.ts';
import { inSession, lastSession, resultOf, results, save, saveResult, type Session, type Tested } from './session.ts';
import { hasProblem, readAccounts, scrubber } from './setup.ts';

const SAYS: Record<Exclude<Outcome, 'not_tested'>, string> = {
  passed: 'Works on DEV', failed: 'Does not work on DEV', manual: 'A person has to test a part of it on DEV', skipped: 'Nothing of it can be seen on DEV, so it was not tested',
};
const MAX_COMMENT = 60_000;   // GitHub takes 65536 characters

interface OnGitHub { labels: Named[]; comments: Comment[] }
const look = (n: number): OnGitHub | null => ghJson<OnGitHub>(['pr', 'view', String(n), '--json', 'labels,comments']);

/** The label, and none of the others; false when GitHub did not take it. */
function setQaLabel(n: number, label: string, has: readonly Named[]): boolean {
  const off = has.map((l) => l.name).filter((l) => QA_LABELS.includes(l) && l !== label);
  if (has.some((l) => l.name === label) && !off.length) return true;
  return ensureLabel(label) && gh(['pr', 'edit', String(n), ...off.flatMap((l) => ['--remove-label', l]), '--add-label', label]) !== null;
}
/** Comment first, label last: one without its label is found again, and gets no second comment. */
function publish(n: number, marker: Marker, text: (max: number) => string): boolean {
  const there = look(n);
  if (!there) { log(`#${n}: GitHub did not show it`); return false; }
  const accounts = readAccounts();
  const clean = hasProblem(accounts) ? scrubSecrets : scrubber(accounts);
  if (!markersIn(there.comments).some((m) => m.session === marker.session && m.result === marker.result)) {
    const body = [400, 200, 80].map((max) => byAi('note', `${markerLine({ ...marker, open: marker.open.map((o) => ({ ...o, text: clean(o.text) })) })}\n${clean(text(max))}`, 'QA on DEV', marker.result)).find((b) => b.length < MAX_COMMENT) ?? die(`#${n}: the comment is too long`);
    const file = path.join(tempDir('factory-qa'), 'comment.md');
    fs.writeFileSync(file, body);
    if (gh(['pr', 'comment', String(n), '--body-file', file]) === null) { log(`#${n}: GitHub did not take the comment`); return false; }
  }
  if (!setQaLabel(n, LABEL_OF[marker.result]!, there.labels)) { log(`#${n}: GitHub did not take the label ${LABEL_OF[marker.result]}`); return false; }
  log(`#${n}: ${marker.result}`);
  return true;
}

interface Approved { post: number[]; issues?: Record<string, number[]> }
function readApproved(s: Session): Approved {
  const a = readJson<Partial<Approved>>(inSession(s, 'approved.json'));
  const numbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n > 0);
  if (!a || !numbers(a.post) || !Object.values(a.issues ?? {}).every(numbers)) return die(`${inSession(s, 'approved.json')} must be {"post": [1701], "issues": {"1701": [1750]}}`);
  const unknown = a.post.filter((n) => !s.inputs.some((i) => i.number === n));
  if (unknown.length) die(`not in this session: ${unknown.map((n) => `#${n}`).join(', ')}`);
  const without = a.post.filter((n) => (resultOf(s, n)?.outcome ?? 'not_tested') === 'not_tested');
  if (without.length) die(`not tested, so there is nothing to post: ${without.map((n) => `#${n}`).join(', ')}`);
  return { post: [...new Set(a.post)], ...(a.issues ? { issues: a.issues } : {}) };
}
function comment(t: Tested, issues: readonly number[]): (max: number) => string {
  return (max) => [
    `**${SAYS[t.outcome as keyof typeof SAYS]}.**${t.note && ` ${t.note}`}`, '', detailLines(t, max),
    ...(t.again.length ? ['', `It fixes ${t.again.map((a) => `#${a.from}`).join(', ')}, which was tested again with it.`] : []),
    ...(issues.length ? ['', `Bug: ${issues.map((n) => `#${n}`).join(', ')}`] : []),
  ].join('\n').trimEnd();
}

/** 0 when GitHub has all of it; else 1, and the same command again writes what is missing. */
export function postResults(s: Session): number {
  knowAccounts();
  const { post, issues = {} } = readApproved(s);
  const session = s.id;
  let ok = true;
  for (const n of post) {
    const t = resultOf(s, n)!;
    ok = publish(n, { session, result: t.outcome, open: openOf(t.seen) }, comment(t, issues[String(n)] ?? [])) && ok;
  }
  // The ones that a fix was made for go with it.
  for (const r of renewed(results(s))) {
    // One that was tested itself in this session has its own result.
    if (!r.fixes.some((f) => post.includes(f)) || s.inputs.some((i) => i.number === r.number)) continue;
    ok = publish(r.number, { session, result: r.outcome, open: openOf(r.seen) }, (max) => [
      `**${SAYS[r.outcome as keyof typeof SAYS]}**, tested again with ${r.fixes.map((f) => `#${f}`).join(', ')}.`, '', detailLines({ seen: r.seen, left_out: [], costly: { planned: [], done: [] } }, max)].join('\n').trimEnd()) && ok;
  }
  if (ok) save({ ...s, state: 'posted' });
  return ok ? 0 : 1;
}

/** A person tested what QA could not. */
export function confirm(n: number): number {
  const there = look(n) ?? die(`#${n} is not a pull request that can be read`);
  if (!there.labels.some((l) => l.name === LABEL.qaManual)) die(`#${n} does not wait for a person: it has no label ${LABEL.qaManual}`);
  const session = `${markersIn(there.comments).at(-1)?.session ?? 'none'}-confirmed`;
  if (!publish(n, { session, result: 'passed', open: [] }, () => 'A person tested what QA could not check, and said that it works.')) return 1;
  const s = lastSession();
  const t = s && resultOf(s, n);
  if (s && t?.outcome === 'manual') saveResult(s, { ...t, outcome: 'passed', note: 'A person tested the rest' });
  else if (s?.open.some((o) => o.number === n)) save({ ...s, open: s.open.map((o) => (o.number === n ? { ...o, outcome: 'passed' } : o)) });
  if (s && s.state !== 'discarded') writeReport(lastSession()!);
  return 0;
}
