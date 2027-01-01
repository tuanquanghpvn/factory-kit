// What is reviewed: the pull request, its diff and its approved spec; and where the reviewer works.
import fs from 'node:fs';
import path from 'node:path';
import { inContainers } from '../container/settings.ts';
import { allowed, isFactoryAccount } from '../lib/accounts.ts';
import { checkedByTriage, distrusted, personApproval, taskDoubt } from '../lib/approval.ts';
import { config } from '../lib/config.ts';
import { remove, writeJson } from '../lib/files.ts';
import { isFactoryBranch, issueOfPr, repoName, viewIssue, viewPr } from '../lib/github.ts';
import { die, exit, log } from '../lib/io.ts';
import { block, contentHash, handoffField, hasBlock } from '../lib/issues.ts';
import { inKit, installDeps, kit, makeSelfIgnoring } from '../lib/kit.ts';
import { isKind } from '../lib/kinds.ts';
import { git, gitMust, gitOk, must } from '../lib/proc.ts';
import { runLong } from '../lib/stop.ts';
import { aiOpenIn, linesOf, stillOpenIn } from '../lib/text.ts';
import { proposalOf } from '../routines/marker.ts';
import { CHECKED_BY } from '../routines/proposals.ts';
import { inReview, updateRecord, type Review } from './record.ts';

export interface Subject extends Omit<Review, 'work' | 'rel' | 'specNote' | 'gatesLine' | 'codexScope'> {
  author: string; base: string; mergeBase: string; fork: boolean;
  diffStats: string; sizeNote: string;
  factoryIssue: number | null;   // the issue that the factory opened it for
  linkedIssue: string;    // the issue the pull request says it closes, a factory issue or not
  specFiles: string[];    // of the approved spec, in the folder of the review
  specDoubt: string;      // what its reviewer is told when no person approved that spec, else ''
  stillOpen: string;      // what a pull request of the factory lists as still open, from the AI review and from its run; '' when there is nothing
}

/** Reads and records it; ends the command when it cannot be reviewed. */
export function readSubject(id: string, pr: string): Subject {
  const p = viewPr(pr, ['number', 'title', 'body', 'author', 'state', 'isCrossRepository', 'headRefName', 'headRefOid', 'baseRefName', 'url'], { stderr: 'show' })
    ?? die(`no pull request #${pr}`);
  writeJson(inReview(id, 'pr.json'), p);
  if (p.state !== 'OPEN') {
    log(`PR #${pr} is not open`);
    updateRecord(id, { outcome: 'refused', reason: 'not_open' });
    exit(6);
  }
  const body = p.body ?? '';
  fs.writeFileSync(inReview(id, 'pr-body.md'), body + '\n');
  const author = p.author?.login ?? 'ghost';   // as GitHub names an account that is gone
  const repo = repoName();
  const readOnly = config.CODE_REVIEW_RUN_CODE === 'never' ? 'CODE_REVIEW_RUN_CODE=never'
    // It has no container: so nothing of the PR runs here.
    : inContainers() ? 'RUN_IN=container'
    : p.isCrossRepository ? 'the PR comes from a fork'
      // What the factory's own account opened from a branch of the factory was built and tested here.
      : allowed(author) || (isFactoryAccount(author) && isFactoryBranch(p.headRefName)) ? '' : `@${author} is not in ALLOWED_AUTHORS`;
  updateRecord(id, {
    title: p.title, author, head_sha: p.headRefOid, mode: readOnly ? 'read-only' : 'ran-gates', read_only_reason: readOnly || null, pr_url: p.url,
  });
  const short = p.headRefOid.slice(0, 12);
  log(`PR #${pr} "${p.title}" by @${author} at ${short}: ${readOnly ? `read-only (${readOnly})` : 'may run its code'}`);

  gitMust(['fetch', '-q', 'origin', `+refs/heads/${p.baseRefName}:refs/remotes/origin/${p.baseRefName}`]);
  git(['fetch', '-q', 'origin', `refs/pull/${pr}/head`]);
  if (!gitOk(['cat-file', '-e', `${p.headRefOid}^{commit}`])) die(`could not fetch the PR's commit ${short} (refs/pull/${pr}/head)`);
  const mergeBase = gitMust(['merge-base', `refs/remotes/origin/${p.baseRefName}`, p.headRefOid]);
  const diff = saveDiff(id, mergeBase, p.headRefOid);
  updateRecord(id, { diff: diff.diffStats });

  const linkedIssue = /(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #([0-9]+)/i.exec(body)?.[1] ?? '';
  const { specFiles, specFrom, specDoubt } = linkedIssue ? approvedSpec(id, linkedIssue) : NO_SPEC;
  updateRecord(id, { spec_issue: specFiles.length ? Number(linkedIssue) : null });
  return {
    id, pr, title: p.title, url: p.url, repo, headSha: p.headRefOid, readOnly, author, base: p.baseRefName, mergeBase, fork: p.isCrossRepository,
    factoryIssue: issueOfPr(p),
    ...diff, linkedIssue, specIssue: specFiles.length ? linkedIssue : '', specFiles, specFrom, specDoubt,
    stillOpen: !p.isCrossRepository && isFactoryBranch(p.headRefName) ? [aiOpenIn(body), stillOpenIn(body)].filter(Boolean).join('\n\n') : '',
    worktree: readOnly ? '' : path.join(kit.worktrees, `review-pr-${pr}`),
  };
}

const NO_LOCKFILES = ['--', '.', ...['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].map((f) => `:(glob,exclude)**/${f}`)];
/** What changed since the commit FROM, without lockfiles; null when the repository does not have that commit any more. */
export const changedSince = (from: string, s: Subject): string | null =>
  (gitOk(['cat-file', '-e', `${from}^{commit}`]) ? gitMust(['diff', from, s.headSha, ...NO_LOCKFILES]) : null);
/** pr.diff, without lockfiles; the numbers count them. */
function saveDiff(id: string, from: string, to: string): { diffStats: string; sizeNote: string } {
  gitMust(['diff', `--output=${inReview(id, 'pr.diff')}`, from, to, ...NO_LOCKFILES]);
  const files = linesOf(gitMust(['diff', '--numstat', from, to])).map((l) => l.split('\t'));
  const sum = (column: 0 | 1): number => files.reduce((n, f) => n + (Number(f[column]) || 0), 0);   // "-" for a binary file
  const [added, deleted] = [sum(0), sum(1)];
  const max = config.CODE_REVIEW_MAX_LINES;
  return {
    diffStats: `${files.length} file(s), +${added}/-${deleted}`,
    sizeNote: added + deleted > max
      ? `The diff is large (${added + deleted} changed lines, over CODE_REVIEW_MAX_LINES=${max}): review the riskiest parts first, and say in the summary what you did not cover.`
      : 'The diff is within the size the review covers in full.',
  };
}

type Spec = Pick<Subject, 'specFiles' | 'specFrom' | 'specDoubt'>;
const NO_SPEC: Spec = { specFiles: [], specFrom: '', specDoubt: '' };
/** A factory issue whose content the human approved, or triage checked, and that nobody changed since; else null. UNREAD: when GitHub
 *  does not show it. */
export function approvedIssue(issue: string, unread: () => null = () => null) {
  const i = viewIssue(issue, ['number', 'title', 'body', 'author']) ?? unread();
  const body = i?.body ?? '';
  const author = i?.author?.login ?? '';
  if (!i || !hasBlock('handoff', body) || (isFactoryAccount(author) || proposalOf(body) ? distrusted(issue, i) !== null : !allowed(author))) return null;
  const handoff = block('handoff', body);
  const kind = handoffField('kind', handoff) || 'feature';
  return isKind(kind) && handoffField('content_sha256', handoff) === contentHash(kind, body) ? { issue: i, body, handoff, kind } : null;
}
/** Saves what was approved in it. */
function approvedSpec(id: string, issue: string): Spec {
  const found = approvedIssue(issue);
  if (!found) return NO_SPEC;
  const { issue: i, body, handoff, kind } = found;
  const blocks = kind === 'feature' ? ['spec', 'plan'] as const : [kind];
  const specFiles = blocks.map((name) => {
    fs.writeFileSync(inReview(id, `${name}.md`), block(name, body) + '\n');
    return `${name}.md`;
  });
  if (handoffField('checked_by', handoff) !== CHECKED_BY) return { ...NO_SPEC, specFiles };
  const person = personApproval(issue, i);
  return { specFiles, specFrom: checkedByTriage(kind, person), specDoubt: taskDoubt(person) };
}

/** Where the reviewer works, with the diff and the spec: a worktree in which the gates ran, or a copy
 *  of the files that is no repository. */
export async function makeWorkplace(s: Subject): Promise<Review> {
  const at = s.readOnly ? copyFiles(s) : { work: s.worktree, rel: `${config.CONTEXT_DIR}/`, gatesLine: await checkOut(s) };
  for (const f of ['pr.diff', 'pr-body.md', ...s.specFiles]) fs.copyFileSync(inReview(s.id, f), path.join(at.work, at.rel, f));
  const note = (what: string, where: string): string => (s.specFrom ? `The ${what} of issue #${s.specIssue}, ${s.specFrom}` : `Approved ${what} of issue #${s.specIssue}`)
    + `, binding: ${where} (pinned by the issue's hash).${s.specDoubt}`;
  const specNote = !s.specIssue ? 'No approved spec: the PR does not close a factory issue. Judge it against its description.'
    : s.specFiles.includes('bug.md') ? note('bug report', `\`${at.rel}bug.md\``)
      : note('spec', `\`${at.rel}spec.md\`, and its plan \`${at.rel}plan.md\``);
  return { ...s, ...at, specNote, codexScope: 'diff' };
}
function copyFiles(s: Subject): { work: string; rel: string; gatesLine: string } {
  const work = inReview(s.id, 'review');
  const tar = inReview(s.id, 'code.tar');
  fs.mkdirSync(path.join(work, 'code'), { recursive: true });
  gitMust(['archive', '--output', tar, s.headSha]);
  must('tar', ['-x', '-f', tar, '-C', path.join(work, 'code')]);
  remove(tar);
  return { work, rel: '', gatesLine: '' };
}
/** The verdict of the gates in a new worktree. */
async function checkOut(s: Subject): Promise<string> {
  git(['worktree', 'remove', '--force', s.worktree]);
  gitMust(['worktree', 'add', '-q', '--detach', s.worktree, s.headSha]);
  makeSelfIgnoring(path.join(s.worktree, config.CONTEXT_DIR));
  const line = await runGates(s);
  log(`  ${line}`);
  return line;
}
async function runGates(s: Subject): Promise<string> {
  const { command, ok } = await installDeps(s.worktree, inReview(s.id, 'setup.log'), config.SETUP_CMD);
  if (!ok) return `dependency install failed (${command}); gates not run`;
  if (command) log(`setup: ${command}`);
  const out = inReview(s.id, 'gates.log');
  await runLong('bash', [inKit('scripts', 'gates.sh'), 'full'], { cwd: s.worktree, stdout: out });
  return linesOf(fs.readFileSync(out, 'utf8')).findLast((l) => l.startsWith('FACTORY_GATES:')) ?? 'FACTORY_GATES: no verdict (see the gates log)';
}
