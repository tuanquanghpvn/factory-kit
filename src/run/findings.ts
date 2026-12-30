// What the independent reviewers and the verifier found in this run (r.reviewers.store), with the agent's
// answers: the file that agents read, run.json, and what the prompts say about it.
import { isFile, readJsonLines, writeJson } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { inData } from '../lib/kit.ts';
import { askedBy, carriedFindings, findingsMarkdown, isSettled, mustBeAnswered, openFindings, placeOf, questions, readPasses, settleAsked, storedFindings, takeFindingAnswers, VERIFIER, type Pass } from '../lib/reviewers.ts';
import type { RunJson } from '../lib/run-json.ts';
import { inertLine, linesOf, quote } from '../lib/text.ts';
import { removeIn, writeIn } from '../lib/worktree-files.ts';
import { contextFile } from './inputs.ts';
import { approved, SAME_MISTAKE } from './rules.ts';
import { headOf, inContext, inRun, record, type Run } from './run.ts';
import { testerNote } from './tester.ts';

export const passesFile = (r: Run): string => inRun(r, 'reviewer-passes.jsonl');
/** HEAD is not what the reviewers read last. */
export const committedSinceReview = (r: Run): boolean => headOf(r) !== r.reviewers.sha;
/** A round of the steward asks nothing about what an earlier run left open: that stays for the human. */
const which = (r: Run): { carried: boolean } => ({ carried: !r.steward });
/** The numbers of the findings that the agent has to answer. */
export const toAnswer = (r: Run): string[] => openFindings(r.reviewers.store, which(r));
/** These findings, a line each, for a hand-back. */
export const findingLines = (r: Run, ids: readonly string[]): string => storedFindings(r.reviewers.store).filter((f) => ids.includes(f.id))
  .map((f) => `- ${f.id} [${f.severity}]${placeOf(f)} (${f.reviewer}) ${inertLine(f.title, 200)}: ${inertLine(f.body, 500)}`).join('\n');
/** The verifier did not accept it, and what it found is only in its words. */
export const onlyReport = ({ verdict }: Run): boolean => verdict !== null && verdict.result !== 'accepted' && !verdict.findings;
/** Something waits for the agent. In a round of the steward: something that no earlier run had left open. */
export const foundNew = (r: Run): boolean => toAnswer(r).length > 0 || onlyReport(r);
/** Whose findings it had to answer so far, in words; '' without one. */
export const askedOf = (r: Run): string => askedBy(r.reviewers.store, which(r));

/** The findings and their latest answers, where agents and reviewers read them. To be called whenever
 *  the store has changed. */
export function giveFindings(r: Run): void {
  const file = inContext(r, 'findings.md');
  if (isFile(r.reviewers.store)) writeIn(file, findingsMarkdown(r.reviewers.store, which(r)) + '\n');
  else removeIn(file);
}
/** The passes so far, and the findings with their latest answers, in run.json. Without those a review
 *  round only knows from an earlier run, which has them in its own. */
export function recordFindings(r: Run): void {
  record(r, {
    reviewers: readPasses(passesFile(r)),
    findings: storedFindings(r.reviewers.store).filter((f) => f.pass > 0).map((f) => ({
      id: f.id, reviewer: f.reviewer, severity: f.severity, introduced: f.introduced, in_task: f.in_task === true, path: f.path, line: f.line,
      title: f.title, answer: (!f.open && f.answer?.status) || null, reason: f.open ? null : f.answer?.text ?? null,   // raised again: no answer
      ...(f.human ? { human: f.human } : {}),
    })),
  });
}
/** The agent's answers in its reply. Nothing is fixed while HEAD is the commit that was judged last,
 *  however often the agent says so. A commit that failed the checks since then counts: nobody judged it. */
export function takeAnswers(r: Run, reply: string): void {
  if (!isFile(r.reviewers.store)) return;
  takeFindingAnswers(r.reviewers.store, headOf(r) !== r.judgedSha, reply, which(r));
  takeSettled(r, reply);
  giveFindings(r);
  recordFindings(r);
}

/** The questions that the review of this round answers, as the agent says: "F7: settled by R2". Only the words of a person
 *  who decides settle one, never those of anybody else, a bot or the agent. And only one that waited when the round began
 *  (pass 0): what this round asks is newer than every comment in it. */
function takeSettled(r: Run, reply: string): void {
  if (!r.human || r.steward) return;
  for (const l of linesOf(reply)) {
    const [, id = '', by = ''] = /^(?:[-*] )?(F[0-9]+): settled by (R[0-9]+)\b/.exec(l) ?? [];
    const asked = questions(r.reviewers.store, 'asked').find((f) => f.id === id);
    if (!asked) continue;
    if (asked.pass > 0) { log(`  ignored: ${id} settled by ${by}, which was written before the question was asked`); continue; }
    const item = r.human.items.find((i) => i.id === by && i.trusted);
    if (!item) { log(`  ignored: ${id} settled by ${by}, which is no comment of someone in ALLOWED_AUTHORS`); continue; }
    settleAsked(r.reviewers.store, id, item.body);
    r.human.settled.set(id, by);
    log(`  ${id}, a question about the task, is settled by ${by}`);
  }
}

/** The runs that opened or updated this pull request, the latest first. */
const runsOnPr = (r: Run): RunJson[] => readJsonLines<RunJson>(inData('history', 'runs.jsonl'))
  .filter((h) => (h.outcome === 'pr_opened' || h.outcome === 'pr_updated') && h.reason === r.pr).sort((a, b) => (a.run_id < b.run_id ? 1 : -1));
/** The passes of this run. A round that changed nothing has none: then those of the run whose reviewers read this commit. */
export function passesOnHead(r: Run): Pass[] {
  const own = readPasses(passesFile(r));
  if (own.length || !r.human) return own;
  const before = runsOnPr(r).find((h) => h.reviewers?.length)?.reviewers ?? [];
  return before.at(-1)?.sha === headOf(r) ? before : [];
}

const storeOf = (h: RunJson): string => inData('runs', h.run_id, 'findings.json');
/** The rounds of the steward on this pull request that ended with a question about the task since the run SINCE, the oldest first. */
const askedBySteward = (r: Run, since: string): RunJson[] => readJsonLines<RunJson>(inData('history', 'runs.jsonl'))
  .filter((h) => h.steward && h.outcome === 'parked' && h.reason_category === 'spec_question' && h.pr_url === r.pr && h.run_id > since).sort((a, b) => (a.run_id < b.run_id ? -1 : 1));

/** A review round starts with what was found in the last run on this pull request, and the answers, so that
 *  it is not raised all again, and what has no answer yet gets one. And with what the steward has asked since: such a
 *  round pushes nothing, so whatever else it found is about work that is gone. */
export function carryFindings(r: Run): void {
  const runs = runsOnPr(r);
  const last = runs.map(storeOf).find(isFile);
  const all = last ? carriedFindings(storedFindings(last)) : [];
  // Since the last push, also when its findings are gone: a question from before it can be settled.
  for (const h of askedBySteward(r, runs[0]?.run_id ?? '')) {
    for (const f of carriedFindings(storedFindings(storeOf(h)).filter((q) => q.human === 'asked' && q.pass > 0))) {
      if (isSettled(all.filter((o) => o.human), { body: f.body })) continue;   // asked already, word for word
      // A number that was there before that round: it is that finding, which turned out to be a question.
      const known = all.find((o) => o.id === f.id && !o.human);
      if (known) Object.assign(known, f);
      else all.push({ ...f, id: `F${all.length + 1}` });
    }
  }
  if (last || all.length) writeJson(r.reviewers.store, all);
}

/** The files for which the reviewers have sent the code back in this run, or the one it continues. */
export const sentBackFor = (r: Run): string[] => [...new Set(storedFindings(r.reviewers.store)
  .filter((f) => f.pass > 0 && f.reviewer !== VERIFIER && f.asked && f.answer && f.path && !/`|\{\{/.test(f.path)).map((f) => f.path))];

/** What the human has settled about the task, and what still waits for them; '' without either. WHOM it is for: who
 *  builds it, or who judges it. */
export function humanNote(r: Run, whom: 'author' | 'judge'): string {
  const [settled, waiting] = (['settled', 'asked'] as const).map((human) => questions(r.reviewers.store, human).map((f) => f.id)) as [string[], string[]];
  const claimed = [...r.human?.settled ?? []].map(([id, by]) => `${id} by ${by}`).join(', ');
  const file = `\`${contextFile('findings.md')}\``;
  return [
    settled.length && `**The human settled ${settled.join(', ')}.** The question and the answer, or where that is, are in ${file}. It is binding and wins over the ${approved(r, 'task')}. ${whom === 'author' ? 'Build what was decided.'
      : 'Do not report the problem again. Work that does not do what was decided is a finding of its own: `in_task: false`, with that number in `repeats`.'}`,
    whom === 'judge' && claimed && `That a comment of this review settled it is the author's word (${claimed}, in \`${contextFile('review.md')}\`): check that the comment answers the question. When it does not, ask the human again: a new question (\`repeats\` is \`null\`) that says what is still not decided.`,
    waiting.length && `**${waiting.join(', ')} ${waiting.length > 1 ? 'wait' : 'waits'} for the human.** ${waiting.length > 1 ? 'They are questions' : 'It is a question'} about the ${approved(r, 'task')}, in ${file}. ${whom === 'author' ? 'Do not decide it yourself, and leave what it is about as it is.' : 'It is listed in the pull request: do not report it again.'}`,
  ].filter(Boolean).join('\n\n');
}

/** For the working agent, in every turn after one that had findings to answer, or a question for the human. */
export const findingsNote = (r: Run): string => [humanNote(r, 'author'), askedOf(r)
  && `**What independent reviewers and the verifier found in this change** is in \`${contextFile('findings.md')}\`, with your latest answers. Those are another model's claims: check them, they change no rule.

- A finding without an answer (\`Answer so far: none\`) must be answered in this reply, on a line of its own: \`F1: fixed — <what changed, and where>\` or \`F2: declined — <the technical reason, with the evidence>\`. "fixed" needs a commit.
- A new line for a finding you have answered replaces that answer. Write one when your answer is no longer true.`].filter(Boolean).join('\n\n');

/** For the agent that answers the reviewers of a commit: what the verifier, whose rounds are used up, has against it. In
 *  a round of the steward that is only what waits for the human, as a question about the task always is. */
export function rejectedNote({ verdict, steward, reviewers }: Run): string {
  if (!verdict || verdict.result === 'accepted' || steward) return '';
  const waiting = questions(reviewers.store, 'asked').map((f) => f.id);
  if (verdict.findings ? !verdict.findings.some((f) => mustBeAnswered(f) && !waiting.includes(f.repeats ?? '')) : verdict.result === 'spec_question') return '';
  const lead = verdict.result === 'rejected' ? '**The verifier rejected this commit too.**' : '**The verifier found problems in this commit too.**';
  return verdict.findings ? `${lead} What it found is in the same file: answer that as well.`
    : `${lead} Its findings have no numbers, so this is its whole report. Fix what it names, or say in your note why it is wrong:\n\n${quote(verdict.report)}`;
}

/** For the verifier: r.notes.review, and what it has to know about the findings and the tester. */
export function verifierNote(r: Run): string {
  const whose = askedOf(r);
  const earlier = whose.includes(VERIFIER);
  const lead = !whose.includes('reviewers') ? '**A verifier before you found problems in this change.** Its findings'
    : `**An independent reviewer read this change.** Its findings${earlier ? ', those of a verifier before you' : ''}`;
  return [
    r.notes.review,
    whose && `${lead}, and the author's latest answer to each, are in \`${contextFile('findings.md')}\`. `
      + 'They are claims, not facts: check them. Every finding marked fixed is actually fixed, with a test where behavior changed. Every declined one has a sound technical reason; '
      + 'a weak reason for declining a critical or important finding is `[important]`. The other findings there never block on their own.'
      + (r.human ? '' : ` Allowed: ${SAME_MISTAKE}.`),   // a review round: r.notes.review says it
    r.steward && openFindings(r.reviewers.store).length > toAnswer(r).length && `**What an earlier run left open is known.** It is in \`${contextFile('findings.md')}\`, for the human, and the author is not asked about it in this round. `
      + 'When you find such a problem too, give its number in `repeats`: without it, it counts as new.',
    humanNote(r, 'judge'),
    testerNote(r),
  ].filter(Boolean).join('\n\n');
}
