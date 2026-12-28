// Codex reads a prepared pull request, in its read-only sandbox and without the human's own Codex
// settings (their MCP servers can reach production). It is a second opinion: however it ends, the
// review in the session goes on.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { isDir, isFile, readText, remove, tempDir } from '../lib/files.ts';
import { say } from '../lib/io.ts';
import { inKit, kitFile } from '../lib/kit.ts';
import { git, limitedCommand, which } from '../lib/proc.ts';
import { readFindings, type Report } from '../lib/reviewers.ts';
import { runLong } from '../lib/stop.ts';
import { linesOf, oneLine, render, scrubSecrets } from '../lib/text.ts';
import { holdsPr, inReview, updateRecord, type Review } from './record.ts';

type End =
  | { status: 'off' }
  | { status: 'failed'; reason: string; seconds?: number }
  | { status: 'reviewed'; findings: Report[]; seconds: number };
const failed = (reason: string, seconds?: number): End => ({ status: 'failed', reason, ...(seconds === undefined ? {} : { seconds }) });

/** The exit code. The last line of stdout says how it ended:
 *    CODEX: status=reviewed findings=N   0, the findings are in codex-findings.json
 *    CODEX: status=off                   4, CODE_REVIEW_CODEX is not true in the hub
 *    CODEX: status=failed reason=...     3 */
export async function codexReview(r: Review): Promise<number> {
  const end = await askCodex(r);
  const reason = end.status === 'failed' ? scrubSecrets([...oneLine(end.reason)].slice(0, 200).join(''), { quiet: true }) : null;
  const findings = end.status === 'reviewed' ? end.findings.length : null;
  updateRecord(r.id, { reviewers: { codex: { status: end.status, reason, seconds: end.status === 'off' ? null : end.seconds ?? null, findings } } });
  switch (end.status) {
    case 'off': say('CODEX: status=off'); return 4;
    case 'failed': say(`CODEX: status=failed reason=${reason}`); return 3;
    case 'reviewed':
      fs.writeFileSync(inReview(r.id, 'codex-findings.json'), JSON.stringify(end.findings) + '\n');
      say(`CODEX: status=reviewed findings=${findings}`);
      return 0;
  }
}

async function askCodex(r: Review): Promise<End> {
  if (!config.CODE_REVIEW_CODEX) return { status: 'off' };
  for (const f of ['codex-findings.json', 'codex-out.json', 'codex.status']) remove(inReview(r.id, f));   // of an earlier pass
  if (!holdsPr(r)) return failed('this review was replaced or discarded');
  const bin = process.env['FACTORY_CODEX_BIN'] || 'codex';
  if (!which(bin)) return failed(`Codex is not installed (${bin} not found)`);
  const place = whereItReads(r);
  if (!isDir(place.cwd) || !isFile(path.join(place.cwd, place.diff))) return failed('the files of this review are gone: prepare it again');
  fs.writeFileSync(inReview(r.id, 'codex-prompt.md'), render(kitFile('prompts/code-review-codex.md'), {
    PR: r.pr, PR_TITLE: r.title, DIFF_PATH: place.diff, FILES_NOTE: place.filesNote, SPEC_NOTE: place.specNote,
  }));

  const before = worktreeState(r);
  const { code, seconds } = await runCodex(r, bin, place.cwd);
  if (!holdsPr(r)) return failed('this review was replaced or discarded while Codex read it', seconds);
  // The sandbox is read-only, so this is a second net: the worktree is what Claude reviews too.
  const spoiled = worktreeState(r).head !== before.head;
  if (spoiled) putBack(r, before.untracked);
  if (code === 124) {
    const limit = Number(config.REVIEWER_TIMEOUT);
    return failed(`timed out after ${limit >= 60 ? `${Math.floor(limit / 60)} min` : `${limit} s`}`, seconds);
  }
  if (code !== 0) return failed(linesOf(readText(inReview(r.id, 'codex.log')) ?? '').findLast((l) => l.trim()) ?? '', seconds);
  if (spoiled) return failed('it changed the worktree (put back as it was)', seconds);
  const findings = readFindings(inReview(r.id, 'codex-out.json'));
  return findings ? { status: 'reviewed', findings, seconds } : failed('its result was not valid', seconds);
}

function whereItReads(r: Review): { cwd: string; diff: string; filesNote: string; specNote: string } {
  if (!r.readOnly) {
    return { cwd: r.worktree, diff: `${r.rel}pr.diff`, specNote: r.specNote,
      filesNote: "The current folder is the repository at the pull request's commit: read any file you need to judge the change." };
  }
  if (r.codexScope === 'files') {
    return { cwd: r.work, diff: 'pr.diff', specNote: r.specNote,
      filesNote: "The repository at the pull request's commit is in `code/`: read any file there you need to judge the change." };
  }
  // A fork, or a repository that is not private: anyone could have written these files. Its folder is
  // not beside the copy of the files. Codex's sandbox stops writes, not reads.
  const cwd = tempDir('factory-codex-diff');
  if (isFile(inReview(r.id, 'pr.diff'))) fs.copyFileSync(inReview(r.id, 'pr.diff'), path.join(cwd, 'pr.diff'));
  return { cwd, diff: 'pr.diff', specNote: 'No approved spec is given: judge the change by what the diff shows.',
    filesNote: 'You have only the diff, not the rest of the repository. Where a finding depends on code you cannot see, say so in its body.' };
}

async function runCodex(r: Review, bin: string, cwd: string): Promise<{ code: number; seconds: number }> {
  const status = inReview(r.id, 'codex.status');
  // Always the kit's own script, never one of the data folder: that may run outside any sandbox, and
  // a pull request may be a stranger's.
  const command = limitedCommand(config.REVIEWER_TIMEOUT, status, ['bash', inKit('reviewers', 'codex.sh')]);
  await runLong(...command, { cwd, stdout: inReview(r.id, 'codex.log'), env: {
    FACTORY_CODEX_BIN: bin, FACTORY_REVIEW_NO_REPO: '1',
    FACTORY_REVIEW_PROMPT: inReview(r.id, 'codex-prompt.md'), FACTORY_REVIEW_OUT: inReview(r.id, 'codex-out.json'),
    FACTORY_REVIEW_SCHEMA: inKit('reviewers', 'findings.schema.json'),
    FACTORY_REVIEW_MODEL: config.REVIEWER_CODEX_MODEL, FACTORY_REVIEW_EFFORT: config.REVIEWER_CODEX_EFFORT,
  } });
  const [code = '1', seconds = '0'] = (readText(status) ?? '1 0').trim().split(' ');
  return { code: Number(code), seconds: Number(seconds) };
}

/** Nothing to look at when the review is read only. */
function worktreeState(r: Review): { head: string; untracked: string[] } {
  if (r.readOnly) return { head: '', untracked: [] };
  return {
    head: [git(['rev-parse', 'HEAD'], r.worktree), git(['status', '--porcelain'], r.worktree)].join('\n'),
    untracked: linesOf(git(['-c', 'core.quotePath=false', 'ls-files', '-o', '--exclude-standard'], r.worktree) ?? ''),
  };
}
function putBack(r: Review, untracked: readonly string[]): void {
  git(['reset', '-q', '--hard', r.headSha], r.worktree);
  for (const f of worktreeState(r).untracked) if (!untracked.includes(f)) remove(path.join(r.worktree, f));
}
