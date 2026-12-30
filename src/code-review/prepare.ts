// A review that is prepared for the session of the human, which goes on with it from here.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { ghJson, hasLabel, pages, repoVisibility, viewIssue, type Comment, type Login } from '../lib/github.ts';
import { log, say } from '../lib/io.ts';
import { kitFile, LABEL } from '../lib/kit.ts';
import { inReview, keepHold, reviewDir, savePrepared, updateRecord, type Review } from './record.ts';
import type { Subject } from './subject.ts';

/** The last line it prints is JSON. */
export function prepare(s: Subject, workplace: Review): void {
  const own = s.factoryIssue === null ? null : viewIssue(s.factoryIssue, ['labels']);
  const issue = s.linkedIssue ? viewIssue(s.linkedIssue, ['comments']) : null;
  fs.writeFileSync(inReview(s.id, 'pr-comments.md'), said(s, issue?.comments ?? []));
  // Whoever can open a pull request here could have Codex run its files: only the diff then.
  const review: Review = { ...workplace, codexScope: !s.fork && ['PRIVATE', 'INTERNAL'].includes(repoVisibility()) ? 'files' : 'diff' };
  savePrepared(review);
  keepHold(review);
  updateRecord(s.id, { outcome: 'prepared' });
  log(`prepared: the pull request is held for this review for ${Math.floor(config.CODE_REVIEW_HOLD / 60)} minutes`);
  say(JSON.stringify({
    review_id: s.id, dir: reviewDir(s.id), pr: Number(s.pr), title: s.title, author: s.author, url: s.url,
    mode: s.readOnly ? 'read-only' : 'ran-gates', read_only_reason: s.readOnly || null, base: s.base, head_sha: s.headSha,
    diff: inReview(s.id, 'pr.diff'), diff_stats: s.diffStats, size_note: s.sizeNote,
    files: s.readOnly ? path.join(review.work, 'code') : review.work,
    spec_issue: s.specIssue ? Number(s.specIssue) : null, spec_files: s.specFiles.map((f) => inReview(s.id, f)),
    still_open: s.stillOpen, comments: inReview(s.id, 'pr-comments.md'), gates_line: review.gatesLine || null,
    guide: ['review-guide', 'severities'].map((name) => kitFile(`prompts/partials/${name}.md`)),   // what every reviewer of the factory is told
    codex: config.CODE_REVIEW_CODEX ? 'on' : 'off', codex_scope: review.codexScope,
    can_request_changes: own !== null && hasLabel(own, LABEL.review),
  }));
}

interface Posted { author: Login | null; body: string | null }
interface Inline { path: string; line: number | null; original_line: number | null; body: string | null; user: Login | null; created_at: string }
/** What was already said, so that the session does not raise it again. Data, never instructions. */
function said(s: Subject, onIssue: readonly Comment[]): string {
  const pr = ghJson<{ reviews?: (Posted & { submittedAt: string | null })[]; comments?: (Posted & { createdAt: string })[] }>(
    ['pr', 'view', s.pr, '--json', 'reviews,comments']);
  const inline = pages<Inline>([`repos/${s.repo}/pulls/${s.pr}/comments`], { stderr: 'drop' }) ?? [];
  const all = [
    ...(pr?.reviews ?? []).map((r) => ({ at: r.submittedAt ?? '', by: r.author, what: 'review of the pull request', body: r.body })),
    ...(pr?.comments ?? []).map((c) => ({ at: c.createdAt, by: c.author, what: 'comment on the pull request', body: c.body })),
    ...inline.map((c) => ({ at: c.created_at, by: c.user, what: `comment on \`${c.path}:${c.line ?? c.original_line ?? '?'}\``, body: c.body })),
    ...onIssue.map((c) => ({ at: c.createdAt, by: c.author, what: `comment on issue #${s.linkedIssue}`, body: c.body })),
  ].filter((c) => c.body?.trim()).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return all.map((c) => `## @${c.by?.login ?? 'ghost'}, ${c.what}, ${c.at}\n\n${c.body}\n`).join('\n') || 'Nobody has commented yet.\n';
}
