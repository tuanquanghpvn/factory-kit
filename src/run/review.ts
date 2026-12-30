// Those who read the work: the verifier, after the checks, and the independent reviewers (REVIEWERS), last.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.ts';
import { isFile, names, readText, remove } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { inKit } from '../lib/kit.ts';
import { principlesNote } from '../lib/principles.ts';
import { git, limitedCommand, signal, sleep, start, type Started } from '../lib/proc.ts';
import { cleanText, isQuestion, isSettled, mergeFindings, mergeVerdict, mustBeAnswered, parseFindings, questions, readFindings, reviewerNames, reviewerSource, type Finding, type Report, type Severity } from '../lib/reviewers.ts';
import { superpowersFile } from '../lib/superpowers.ts';
import { chomp, linesOf, replyBlock, sanitizeAgentText, withoutBlock, withoutJsonBlock } from '../lib/text.ts';
import { writeIn } from '../lib/worktree-files.ts';
import { containerOf, unlockGit } from '../container/container.ts';
import { callClaude, checkBudget, launch, prompt, readCall, stopForUsageLimit, type Call } from './agent.ts';
import { committedSinceReview, giveFindings, humanNote, passesFile, recordFindings, sentBackFor, toAnswer } from './findings.ts';
import { handBack } from './handback.ts';
import { contextFile } from './inputs.ts';
import { taskName } from './rules.ts';
import { headOf, inContext, inRun, lastLine, sha12, stopPoint, textOf, uncommitted, type Run } from './run.ts';
import { putSide, sideAllowed } from './side.ts';

// ---- the worktree around those who only read -----------------------------------------------------
/** The branch, the commit and what is uncommitted, to compare. */
const worktreeState = (r: Run): string => [['symbolic-ref', '-q', 'HEAD'], ['rev-parse', 'HEAD'], ['status', '--porcelain']]
  .map((args) => git(args, r.worktree)).filter(Boolean).join('\n');

/** The worktree on its branch, at SHA, without anything uncommitted. Ignored files stay (dependencies,
 *  CONTEXT_DIR). Works from any branch, and when the branch was deleted. Only while nothing else works in
 *  it: it removes the lock that a killed git leaves behind. The second f: a folder that is a git
 *  repository of its own goes too. Never ends the run. */
export function resetWorktree(r: Run, sha: string): void {
  if (containerOf(r.worktree)) unlockGit();
  else {
    const gitDir = git(['rev-parse', '--absolute-git-dir'], r.worktree);
    if (gitDir) remove(path.join(gitDir, 'index.lock'));
  }
  git(['symbolic-ref', 'HEAD', `refs/heads/${r.branch}`], r.worktree);
  git(['reset', '-q', '--hard', sha], r.worktree);
  git(['clean', '-q', '-ffd'], r.worktree);
  if (worktreeState(r) !== `refs/heads/${r.branch}\n${sha}`) log(`  could not put the worktree back to ${sha12(sha)}: see git status in ${r.worktree}`);
}

// ---- the reviewers -----------------------------------------------------------------------------
/** There are reviewers, and HEAD is not the commit of their last pass in this run, also when that pass failed. A
 *  review round that changed nothing has nothing to read. */
export function reviewersDue(r: Run): boolean {
  if (!reviewerNames().length) return false;
  return r.reviewers.pass > 0 ? committedSinceReview(r) : r.phase !== 'review' || headOf(r) !== r.human!.head;
}
export const passTitle = (r: Run): string => `pass ${r.reviewers.pass + 1}`;

/** What a reviewer is told about earlier findings and the last pass. */
function passNote(r: Run): string {
  const parts: string[] = [];
  const findings = contextFile('findings.md');
  if (textOf(inContext(r, 'findings.md'))) {
    parts.push(`## Earlier findings\n\n\`${findings}\` holds every earlier finding with its number and the author's latest answer. An answer is a claim, not a fact.

- Check the fixes first: does each one work, and does it bring a new defect? When it does not work, report the finding again with its number in \`repeats\`.
- Do not raise a declined finding again without new evidence. When there is some, set \`repeats\` to its number and say in \`new_evidence\` what is new.
- Do not report any other finding from that file again, unless it is worse than the file says: then set \`repeats\` to its number.`);
  }
  const settled = humanNote(r, 'judge');
  if (settled) parts.push(settled);
  const places = sentBackFor(r);
  if (places.length) {
    parts.push(`**For ${places.map((p) => `\`${p}\``).join(', ')} the reviewers have sent the code back before.** Before a finding there sends it back again, ask first whether the task decides what is right. When it does not, or when it is wrong there, the finding is a question for the human (\`in_task: true\`), and not one more fix.`);
  }
  if (r.reviewers.sha) {
    parts.push(`The last pass was started at commit \`${r.reviewers.sha}\`: \`git diff ${r.reviewers.sha}..HEAD\` shows what changed since. You still judge the whole change.`);
  }
  return parts.join('\n\n');
}

/** What the prompt names, such as findings.md, in the side worktree as it is in the run's: replaced, not added to.
 *  No links: one could lead back into the run's worktree, and the reviewer may run code. */
function giveContext(r: Run, side: string): void {
  const to = path.join(side, config.CONTEXT_DIR);
  remove(to);
  fs.cpSync(inContext(r), to, { recursive: true, filter: (from) => { const f = fs.lstatSync(from); return f.isFile() || f.isDirectory(); } });
}

/** The side worktree at SHA for the reviewer claude, with the context folder in it; what goes wrong is in OUTPUT. */
async function sideForClaude(r: Run, sha: string, output: string): ReturnType<typeof putSide> {
  const side = await putSide(r, sha, output);
  if ('problem' in side) return side;
  try { giveContext(r, side.dir); } catch (e) {
    fs.appendFileSync(output, `${e instanceof Error ? e.message : String(e)}\n`);
    return { problem: `the context folder could not be copied to the side worktree (${path.basename(output)})` };
  }
  return side;
}

/** Every reviewer reads the change at HEAD, all at the same time; what they find goes to the store. One
 *  that fails stops nothing: it is recorded with the reason. Claude works in the side worktree and may run code
 *  there; in a container run it only reads, like the others, in the run's. Needs green checks before it: what is
 *  uncommitted then is only what the gates left behind, and it is removed. Ends the run when Claude is at
 *  its usage limit: the agent would be too. Gives the numbers of the findings that this pass reported and the agent has
 *  to answer; what only the verifier left open is not among them. */
export async function reviewPass(r: Run, inputs: string): Promise<string[]> {
  const sha = headOf(r);
  r.reviewers.reading = sha;
  resetWorktree(r, sha);
  const before = worktreeState(r);
  giveFindings(r);
  const note = passNote(r);
  const pass = ++r.reviewers.pass;
  const dir = inRun(r, 'reviewers', String(pass));
  fs.mkdirSync(dir, { recursive: true });
  const values = { INPUTS: inputs, PRINCIPLES_NOTE: principlesNote('reviewer', r.baseSha, r.worktree, r.task.checkedByTriage), REVIEW_NOTE: r.notes.review, PASS_NOTE: note };
  const promptFile = prompt(r, 'review-change.md', `reviewers/${pass}/prompt.md`, values);

  const claudeOut = inRun(r, `reviewer-${pass}.json`);   // with the other calls of the run
  const all = reviewerNames();
  const side = all.includes('claude') && sideAllowed(r) ? await sideForClaude(r, sha, path.join(dir, 'side-setup.log')) : null;
  await stopPoint(r);
  const status = path.join(dir, 'claude.status');
  let startClaude = (): Started => launch(r, 'reviewer', promptFile, claudeOut, { status });
  const noSide = side !== null && 'problem' in side;
  if (noSide) {   // recorded as a call that failed
    fs.writeFileSync(status, '1 0\n');
    fs.writeFileSync(path.join(dir, 'claude.log'), `${side.problem}\n`);
  } else if (side) {
    const own = prompt(r, 'review-change-claude.md', `reviewers/${pass}/prompt-claude.md`, { ...values, LEVEL: config.REVIEWER_CLAUDE_LEVEL });
    startClaude = () => launch(r, 'reviewer', own, claudeOut, { status, cwd: side.dir, alone: true });
  }
  const started = all.filter((name) => name !== 'claude' || !noSide)
    .map((name) => (name === 'claude' ? startClaude() : startReviewer(r, name, dir, promptFile, sha)));
  for (const s of started) {
    r.reviewers.working.add(s);
    s.done.then(() => r.reviewers.working.delete(s));
  }
  // A stop does not wait for them: the end of the run stops them first.
  await Promise.race([Promise.all(started.map((s) => s.done)), r.stop.signal]);
  await stopPoint(r);
  // A limit that was killed leaves its pid, which can be another process by the next pass.
  for (const n of names(dir)) if (n.endsWith('.pid')) remove(path.join(dir, n));

  const spoiled = worktreeState(r) !== before;
  if (spoiled) resetWorktree(r, sha);
  r.reviewers.reading = '';
  r.reviewers.sha = r.judgedSha = sha;
  let call: Call | null = null;
  if (all.includes('claude') && !noSide) {
    call = readCall(r, 'reviewer', claudeOut, { alone: side !== null });
    fs.writeFileSync(path.join(dir, 'claude.json'), call.result + '\n');
    // The last line is the reason when the call failed.
    fs.writeFileSync(path.join(dir, 'claude.log'), `it gave no reply\n${textOf(`${claudeOut}.err`)}${call.ok ? '' : `${call.result}\n`}`);
  }
  // Code that claude ran in its copy can have reached the worktree of the run: then nobody can tell who changed it.
  const blame = side && !noSide ? 'the worktree of the run changed during the pass' : 'it changed the worktree';
  const reported = all.flatMap((name) => {
    const claude = name === 'claude';
    return takeReview(r, name, dir, sha, spoiled && !(claude && side) ? blame : '', claude ? call : null);
  });
  giveFindings(r);
  recordFindings(r);
  if (call && !call.ok) stopForUsageLimit(r, claudeOut, `${claudeOut}.err`);
  return toAnswer(r).filter((id) => reported.includes(id));
}

function startReviewer(r: Run, name: string, dir: string, promptFile: string, sha: string): Started {
  const codex = name === 'codex';
  const [node, args] = limitedCommand(config.REVIEWER_TIMEOUT, path.join(dir, `${name}.status`), ['bash', reviewerSource(name) ?? '']);
  return start(node, args, { cwd: r.worktree, stdout: path.join(dir, `${name}.log`),
    container: { give: [promptFile, reviewerSource(name) ?? ''].filter(Boolean), take: [path.join(dir, `${name}.json`)], signIn: 'reviewer' }, env: {
    FACTORY_REVIEW_PROMPT: promptFile, FACTORY_REVIEW_SCHEMA: inKit('reviewers', 'findings.schema.json'), FACTORY_REVIEW_OUT: path.join(dir, `${name}.json`),
    FACTORY_REVIEW_BASE: r.implBase, FACTORY_REVIEW_HEAD: sha,
    FACTORY_REVIEW_MODEL: codex ? config.REVIEWER_CODEX_MODEL : '', FACTORY_REVIEW_EFFORT: codex ? config.REVIEWER_CODEX_EFFORT : '',
  } });
}

/** Adds what one reviewer found to the store, or records why it did not review. SPOILED: why its pass does not count, or ''.
 *  Gives what mergeFindings gives. */
function takeReview(r: Run, name: string, dir: string, sha: string, spoiled: string, call: Call | null): string[] {
  const pass = r.reviewers.pass;
  const [status = '1', taken = '0'] = (readText(path.join(dir, `${name}.status`)) ?? '').trim().split(' ').filter(Boolean);
  const seconds = Number(taken);
  // As for every call of Claude Code, the reply counts, not the exit code.
  const code = call && status !== '124' ? (call.ok ? 0 : 1) : Number(status);
  const limit = Number(config.REVIEWER_TIMEOUT);
  let reason = '';
  if (spoiled) reason = spoiled;
  else if (code === 124) reason = `timed out after ${limit < 60 ? `${limit} s` : `${Math.floor(limit / 60)} min`}`;
  else if (code !== 0) {
    const said = cleanText(linesOf(textOf(path.join(dir, `${name}.log`))).findLast((l) => l.trim()) ?? '', 200);
    reason = said.trim() ? said : `exit ${code}`;
  }
  const found = reason ? [] : readFindings(path.join(dir, `${name}.json`));
  if (found === null) reason = 'its result was not valid';
  const due = reason || !found ? [] : mergeFindings(r.reviewers.store, pass, name, found);
  const count = (s: Severity): number => (found ?? []).filter((f) => f.severity === s).length;
  fs.appendFileSync(passesFile(r), JSON.stringify({ name, pass, sha, status: reason ? 'failed' : 'reviewed', reason: reason || null, seconds,
    findings: { critical: count('critical'), important: count('important'), minor: count('minor') } }) + '\n');
  log(reason ? `  ${name} did not review: ${reason}` : `  ${name}: ${found?.length ?? 0} finding(s), ${seconds} s`);
  return due;
}

/** Ends the reviewers that still work, with their process groups: that is what src/limited.cjs does when
 *  TERM goes to the pid in its .pid file. Looks again until none is left: one that has only just been
 *  started has not written its pid yet. */
export async function stopReviewers(r: Run): Promise<void> {
  const root = inRun(r, 'reviewers');
  let left: (number | undefined)[] = [];
  for (let i = 0; i < 100; i++) {
    left = [...r.reviewers.working].map((s) => s.pid);
    for (const f of names(root).flatMap((pass) => names(path.join(root, pass)).filter((n) => n.endsWith('.pid')).map((n) => path.join(root, pass, n)))) {
      const pid = Number(readText(f)?.trim());
      if (pid > 1 && signal(pid, 'SIGTERM')) left.push(pid);
    }
    if (!left.length) return;
    await sleep(100);
  }
  log(`  a reviewer did not stop: process ${left.join(' ')}`);
}

// ---- the verifier -------------------------------------------------------------------------------
/** The code reviewer checklist of superpowers:requesting-code-review, when installed, is copied into the
 *  context folder: the verifier may read only inside the worktree. */
function reviewChecklist(r: Run): string {
  const text = readText(superpowersFile('requesting-code-review/code-reviewer.md'));
  if (text === null) return '';
  writeIn(inContext(r, 'code-reviewer.md'), text);
  log('  verifier also uses superpowers\' code-reviewer checklist');
  return `Also review against the checklist in \`${contextFile('code-reviewer.md')}\` (the code reviewer of \`superpowers:requesting-code-review\`). Use it as a checklist only: reply in the format below, and edit nothing.`;
}

/** report: its words, for people and the agent. findings: null when they cannot be read, or are none that a
 *  rejection needs: then the report is all there is. question: what it asks the human, with spec_question; '' when only
 *  its findings say that. */
export interface Verdict { result: 'accepted' | 'rejected' | 'spec_question'; report: string; findings: Report[] | null; question: string; summary: string }
/** What a reply with this verdict line says. The findings decide where the two contradict each other. SETTLED: the questions
 *  that the human has answered. One of them is not asked again: without a new one the verdict is a rejection, and the
 *  agent gets the question with the report. */
function readVerdict(line: string, reply: string, settled: readonly Finding[], task: string): Verdict {
  const all = withoutBlock('SUMMARY', reply);
  const said = withoutBlock('QUESTION', all);
  const question = cleanText(replyBlock('QUESTION', all).trim(), 4000);
  const asks = question !== '' || line.includes('verdict=spec_question');
  const accepted = line.includes('verdict=accepted');
  const findings = parseFindings(said);
  const blocks = findings?.some(mustBeAnswered) ?? false;
  const report = chomp(sanitizeAgentText(findings ? withoutJsonBlock(said) : said));
  const summary = sanitizeAgentText(replyBlock('SUMMARY', reply));
  const only = '  its findings could not be read: only its report counts';
  if (asks) {
    if (!findings) log(only);
    const inFindings = findings?.filter(isQuestion) ?? [];
    const words = question || (inFindings.length ? '' : cleanText(report, 4000) || `The verifier has a question about the ${task}, but did not write it down. Its report is in the logs of the run.`);
    const fresh = inFindings.filter((f) => !isSettled(settled, f));
    // Its own words stand for its findings: when those only name what is settled, so do the words.
    const known = isSettled(settled, { body: words }) || (inFindings.length > 0 && !fresh.length);
    if ((words && !known) || fresh.length) return { result: 'spec_question', findings, report, summary, question: known ? '' : words };
    log('  it asks only what the human has settled: this counts as rejected');
    return { result: 'rejected', findings: blocks ? findings : null, question: '', report: chomp(sanitizeAgentText(findings ? withoutJsonBlock(all) : all)), summary };
  }
  if (!findings) log(only);
  else if (accepted && blocks) log('  it accepted a change with a finding that has to be fixed first: this counts as rejected');
  else if (!accepted && !blocks) log('  it rejected without a finding that has to be fixed: only its report counts');
  return {
    result: accepted && !blocks ? 'accepted' : 'rejected', findings: accepted || blocks ? findings : null, question: '',
    report, summary,
  };
}
/** A fresh session judges the change, and what it found goes to the store; hands back on anomalies. Needs green checks
 *  before it, as reviewPass. */
export async function verify(r: Run, template: string, values: Record<string, string>): Promise<Verdict> {
  const before = headOf(r);
  if (uncommitted(r)) resetWorktree(r, before);
  const promptFile = prompt(r, template, `verify-${r.round}.prompt.md`, { REVIEW_CHECKLIST: reviewChecklist(r), ...values });
  let line = '';
  let reply = '';
  const outs: string[] = [];
  for (const attempt of [1, 2]) {
    const out = inRun(r, `verify-${r.round}-${attempt}.json`);
    outs.push(out);
    reply = (await callClaude(r, 'verifier', promptFile, out)).result;
    line = lastLine(reply, 'FACTORY_VERIFY:');
    if (line) break;
    log(`  no verdict from the verifier (attempt ${attempt})`);
    checkBudget(r);
  }
  if (headOf(r) !== before || uncommitted(r)) {
    handBack(r, 'The verifier changed the branch or left files behind. That should be impossible; inspect the worktree.', 'verifier_changed_branch');
  }
  if (!line) {
    stopForUsageLimit(r, ...outs, ...outs.map((o) => `${o}.err`));
    handBack(r, 'The verifier produced no verdict twice. See the logs.', 'verifier_no_verdict');
  }
  log(`  ${line}`);
  const verdict = r.verdict = readVerdict(line, reply, questions(r.reviewers.store, 'settled'), taskName(r));
  r.judgedSha = before;
  mergeVerdict(r.reviewers.store, r.round, verdict.findings ?? [], verdict.question, taskName(r));
  giveFindings(r);
  if (isFile(r.reviewers.store)) recordFindings(r);
  // The summary for the PR description is kept apart from the report.
  fs.writeFileSync(inRun(r, `summary-${r.round}.md`), verdict.summary + '\n');
  return verdict;
}
