// Independent reviewers: which ones a repository uses, where each comes from, and what they and the verifier found.
import fs from 'node:fs';
import { config, words } from './config.ts';
import { isFile, parseJson, readJson, readJsonLines, readText, writeJson } from './files.ts';
import { kit, kitFile } from './kit.ts';
import { inertLine, lastJsonBlock, plural, quote, sanitizeAgentText, scrubSecrets } from './text.ts';

/** Who the findings of the verifier are from, in the store and in run.json: no reviewer has this name. */
export const VERIFIER = 'verifier';
/** The names in REVIEWERS, as written. */
export const reviewerNames = (): string[] => words(config.REVIEWERS);
/** Small letters, digits and - only, so that no name is a path, and none finds another one's script
 *  on a disk that ignores case. */
const isName = (name: string): boolean => /^[a-z0-9-]+$/.test(name);
/** Where this reviewer comes from: "built in", or the path of its script; null when there is none. */
export function reviewerSource(name: string): string | null {
  if (!isName(name)) return null;
  if (name === 'claude') return 'built in';
  const f = kitFile(`reviewers/${name}.sh`);
  return isFile(f) ? f : null;
}
export const reviewerList = (): { name: string; source: string | null }[] => reviewerNames().map((name) => ({ name, source: reviewerSource(name) }));

/** The first problem with the settings of the verifier's rounds and the reviewers, or null. Without reviewers theirs do
 *  not matter. */
export function reviewersProblem(): string | null {
  if (!/^(0|[1-9][0-9]*)$/.test(config.VERIFIER_ROUNDS)) return `VERIFIER_ROUNDS must be a whole number of at least 0, not '${config.VERIFIER_ROUNDS}'`;
  const all = reviewerNames();
  if (!all.length) return null;
  for (const [i, name] of all.entries()) {
    if (!isName(name)) return `REVIEWERS: '${name}' is not a name (small letters, digits and - only)`;
    if (name === VERIFIER) return `REVIEWERS: '${name}' is the factory's own verifier, so no reviewer can have that name`;
    if (all.indexOf(name) < i) return `REVIEWERS names ${name} twice`;
    if (!reviewerSource(name)) return `REVIEWERS: there is no reviewer '${name}' (no reviewers/${name}.sh in ${kit.data} or in the kit)`;
  }
  const whole = (v: string): boolean => /^[1-9][0-9]*$/.test(v);
  if (!whole(config.REVIEWER_ROUNDS)) return `REVIEWER_ROUNDS must be a whole number of at least 1, not '${config.REVIEWER_ROUNDS}'`;
  if (!whole(config.REVIEWER_TIMEOUT)) return `REVIEWER_TIMEOUT must be a whole number of at least 1 (seconds), not '${config.REVIEWER_TIMEOUT}'`;
  if (!/^[a-z]*$/.test(config.REVIEWER_CODEX_EFFORT)) return `REVIEWER_CODEX_EFFORT must be one word in small letters, such as high, not '${config.REVIEWER_CODEX_EFFORT}'`;
  if (all.includes('claude') && !['low', 'medium', 'high', 'xhigh'].includes(config.REVIEWER_CLAUDE_LEVEL)) return `REVIEWER_CLAUDE_LEVEL must be low, medium, high or xhigh, not '${config.REVIEWER_CLAUDE_LEVEL}'`;
  return null;
}

// --- Findings --------------------------------------------------------------------------
export type Severity = 'critical' | 'important' | 'minor';
/** What a reviewer or the verifier reports (reviewers/findings.schema.json). */
export interface Report {
  severity: Severity; introduced: boolean; in_task?: boolean | null; path: string; line: number;
  title: string; body: string; repeats: string | null; new_evidence: string;
}
/** A finding in the store, one JSON file per run; a missing file is an empty store. Findings are never
 *  removed, so F1, F2, ... run on over the whole run. */
export interface Finding {
  id: string;
  reviewer: string;      // VERIFIER: from the verifier
  pass: number;          // of the reviewers, or the verifier's round; 0: from an earlier run on the same pull request (carriedFindings)
  severity: Severity; introduced: boolean;
  in_task: boolean;      // the approved task itself causes it: for the human, the agent is not asked
  path: string; line: number; title: string; body: string; evidence: string;
  asked: boolean;        // the agent has to answer it
  open: boolean;         // an answer is due
  declines: number;
  answer: { status: 'fixed' | 'declined'; text: string } | null;   // the latest one
  human?: 'asked' | 'settled';   // the human was asked about it (a question about the task), or has answered
  settled_by?: string;           // the answer
}

/** What another model wrote, as it is stored: without control characters, scrubbed, sanitized, at
 *  most MAX characters. Scrubbed before the cut, so that no half of a secret is left; cut before
 *  sanitizeAgentText, which drops a line that is too long. */
export const cleanText = (text: string, max: number): string =>
  sanitizeAgentText([...scrubSecrets(text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''))].slice(0, max).join(''));

function isReport(r: unknown): r is Report {
  if (typeof r !== 'object' || r === null) return false;
  const v = r as Record<string, unknown>;
  const keys = Object.keys(v).filter((k) => k !== 'in_task').sort().join();
  return keys === 'body,introduced,line,new_evidence,path,repeats,severity,title'
    && (v['in_task'] === undefined || v['in_task'] === null || typeof v['in_task'] === 'boolean')
    && ['critical', 'important', 'minor'].includes(v['severity'] as string) && typeof v['introduced'] === 'boolean'
    && Number.isInteger(v['line']) && (v['repeats'] === null || typeof v['repeats'] === 'string')
    && ['path', 'title', 'body', 'new_evidence'].every((k) => typeof v[k] === 'string');
}
/** The findings in a reviewer's result or the verifier's reply, with clean texts; the first 50. TEXT is plain
 *  JSON, or its last fenced json block holds them. Null when that does not follow the schema. */
export function parseFindings(text: string): Report[] | null {
  const result = (parseJson(text) ?? parseJson(lastJsonBlock(text))) as { findings?: unknown } | null;
  if (!result || typeof result !== 'object' || Object.keys(result).join() !== 'findings') return null;
  if (!Array.isArray(result.findings) || !result.findings.every(isReport)) return null;
  const line = (t: string): string => t.split(/\s+/).filter(Boolean).join(' ');
  return result.findings.slice(0, 50).map((r: Report) => ({
    ...r, title: cleanText(line(r.title), 200), path: cleanText(line(r.path), 300), body: cleanText(r.body, 4000), new_evidence: cleanText(r.new_evidence, 4000),
  }));
}
export function readFindings(file: string): Report[] | null {
  const text = readText(file);
  return text === null ? null : parseFindings(text);
}
export const storedFindings = (store: string): Finding[] => readJson<Finding[]>(store) ?? [];

/** The author has to do something about it: the change brings it, it is no trifle, and the task does not cause it. */
export const mustBeAnswered = (r: Report): boolean => r.introduced && r.severity !== 'minor' && r.in_task !== true;
/** The approved task itself causes it, or does not decide it: a person has to say what is right. */
export const isQuestion = (r: Report): boolean => r.introduced && r.severity !== 'minor' && r.in_task === true;
/** The part of a finding that a report gives. */
function reported(r: Report) {
  const asked = mustBeAnswered(r);
  return {
    severity: r.severity, introduced: r.introduced, in_task: r.in_task === true, path: r.path, line: r.line,
    title: r.title, body: r.body, evidence: r.new_evidence, asked, open: asked,
  };
}

/** Adds what this reviewer found in this pass. A repeat of an earlier finding is never a new one: it
 *  opens that finding again when the answer was "fixed", or when there is new evidence against the
 *  first "declined". One that needed no answer (minor, or older than the change), or that a later verdict
 *  closed without one, becomes what the new report says, when that needs one. One that turns out to be caused by
 *  the task itself becomes a question for the human, whatever was answered before. A question that waits for its
 *  answer, or has it, is not asked twice: its repeat changes nothing, nor do the words of a settled one without its
 *  number. But a defect that repeats a settled one says that the code does not do what the human decided, and is a
 *  finding of its own. One of an earlier run that is opened again is from then on a finding of this pass. A number
 *  that a reviewer first gave in this pass is one it cannot know, so that is no repeat. It has no answer yet; one
 *  with an answer comes from the run that this one continues, whose passes also began at 1. Gives the numbers of
 *  those that need an answer because of these reports: new, opened again, or open already and reported once more. */
export function mergeFindings(store: string, pass: number, reviewer: string, reports: readonly Report[]): string[] {
  const all = storedFindings(store);
  const due = new Set<string>();
  const settled = all.filter((f) => f.human === 'settled');
  for (const r of reports) {
    if (isQuestion(r) && isSettled(settled, r)) continue;
    const report = reported(r);
    const old = all.find((f) => f.id === r.repeats && (f.human || f.reviewer === VERIFIER || f.pass !== pass || f.answer !== null));
    if (old?.human === 'asked' || (old?.human && !report.asked)) continue;
    if (!old || old.human) {
      const id = `F${all.length + 1}`;
      all.push({ id, reviewer, pass, ...report, declines: 0, answer: null });
      if (report.open) due.add(id);
      continue;
    }
    // As one of this pass and reviewer: who repeats the same number after it cannot mean the question.
    if (isQuestion(r)) { Object.assign(old, report, { reviewer, pass, answer: null }); continue; }
    const known = old.open;
    if (known) due.add(old.id);
    if (report.asked && (!old.asked || (!old.open && !old.answer))) Object.assign(old, report);
    else if (old.answer?.status === 'fixed') Object.assign(old, { open: true, body: r.body, evidence: r.new_evidence });
    else if (old.answer?.status === 'declined' && !report.in_task && r.new_evidence.trim() && old.declines < 2) Object.assign(old, { open: true, evidence: r.new_evidence });
    else continue;
    due.add(old.id);
    if (!known) old.pass ||= pass;
  }
  writeJson(store, all);
  return [...due];
}
/** The human has settled this question already: it names the number of one of SETTLED, or says the same word for word. */
export const isSettled = (settled: readonly Finding[], { body, repeats = null }: { body: string; repeats?: string | null }): boolean =>
  settled.some((f) => f.id === repeats || f.body === body);
/** The title of the question that the verifier asks in its own words. */
const ownWords = (task: string): string => `A question about the ${task}`;
const isOwnWords = (title: string): boolean => ['approved task', 'task checked by triage'].some((t) => ownWords(t) === title);
/** Adds what the verifier found in this round. Only its latest verdict counts: what it found before and does
 *  not repeat is closed, with its answer. What it repeats is open again, whoever found it and however often it
 *  was declined, unless the report itself needs no answer. What an earlier run left without an answer stays as it is.
 *  Questions for the human are kept as in mergeFindings. QUESTION: the one that it asks in its own words, or ''; it
 *  stands for all of its findings that the task causes. TASK: what a person reads the task called, here and below. */
export function mergeVerdict(store: string, round: number, reports: readonly Report[], question = '', task = 'approved task'): void {
  if (!reports.length && !question && !fs.existsSync(store)) return;
  const all = storedFindings(store);
  const known = new Map(all.map((f) => [f.id, f]));
  const again = new Set<Finding>();
  const settled = all.filter((f) => f.human === 'settled');
  for (const r of reports) {
    const asks = isQuestion(r);
    if (asks && (question || isSettled(settled, r))) continue;
    const old = known.get(r.repeats ?? '');
    if (old?.human === 'asked' || (old && !mustBeAnswered(r) && (!asks || old.human))) continue;
    // A second report with the same number is a finding of its own, so that neither is lost.
    if (!old || old.human || again.has(old)) { all.push({ id: `F${all.length + 1}`, reviewer: VERIFIER, pass: round, ...reported(r), declines: 0, answer: null }); continue; }
    again.add(old);
    if (asks) { Object.assign(old, reported(r), { reviewer: VERIFIER, pass: round, answer: null }); continue; }
    if (!old.open) old.pass ||= round;
    Object.assign(old, reported(r));
  }
  for (const f of known.values()) if (f.reviewer === VERIFIER && f.pass > 0 && !again.has(f)) f.open = false;
  if (question && !all.some((f) => f.human && f.body === question)) {
    all.push({ id: `F${all.length + 1}`, reviewer: VERIFIER, pass: round, severity: 'important', introduced: true, in_task: true, path: '', line: 0,
      title: ownWords(task), body: question, evidence: '', asked: false, open: false, declines: 0, answer: null });
  }
  writeJson(store, all);
}

/** Findings with this state of their question, the worst first. */
export const questions = (store: string, human: 'asked' | 'settled'): Finding[] => bySeverity(storedFindings(store).filter((f) => f.human === human));
/** The questions about the task that the human has not been asked yet. One that an earlier run on the pull request left
 *  is in its description. */
export const toAskHuman = (store: string): string[] =>
  storedFindings(store).filter((f) => f.pass > 0 && !f.human && f.in_task && f.introduced && f.severity !== 'minor' && !f.answer).map((f) => f.id);
/** The human is asked about these: nobody else has to answer them. */
export function askHuman(store: string, ids: readonly string[]): void {
  writeJson(store, storedFindings(store).map((f) => (ids.includes(f.id) ? { ...f, human: 'asked', open: false } : f)));
}
/** The human has answered this question; BY: their words, or where those are. Nothing for one that was not asked. */
export function settleAsked(store: string, id: string, by: string): void {
  writeJson(store, storedFindings(store).map((f) => (f.id === id && f.human === 'asked' ? { ...f, human: 'settled', settled_by: cleanText(by, 4000) } : f)));
}
/** Without CARRIED, what an earlier run on the pull request left open (pass 0) does not count: a round of the
 *  steward leaves it alone. */
interface Which { carried?: boolean }
/** The numbers of the findings that wait for an answer. */
export const openFindings = (store: string, { carried = true }: Which = {}): string[] =>
  storedFindings(store).filter((f) => f.open && (carried || f.pass > 0)).map((f) => f.id);
/** What a person has to know before a merge, the worst first: critical or important, and nobody has answered it,
 *  or it is a question to the human. */
export const stillOpen = (store: string): Finding[] => bySeverity(storedFindings(store).filter((f) => f.open || f.human === 'asked'));
/** The critical ones, then the important ones; no others. */
const bySeverity = (all: readonly Finding[]): Finding[] => (['critical', 'important'] as const).flatMap((s) => all.filter((f) => f.severity === s));

/** Takes the agent's answers from its reply, lines like "F1: fixed — what" or "F2: declined — why",
 *  also as items of a list. The last line for a number wins, and a later reply can change an answer.
 *  Not an answer: "declined" without a reason, and "fixed" without a commit since the finding was judged
 *  (COMMITTED), for an open or a declined finding. One that an earlier run left open is this run's once it
 *  has its answer: its judges and its pull request get it. Without CARRIED it takes none for those. */
export function takeFindingAnswers(store: string, committed: boolean, reply: string, { carried = true }: Which = {}): void {
  const last = new Map<string, { status: 'fixed' | 'declined'; text: string }>();
  for (const l of reply.split('\n')) {
    const m = /^(?:[-*] )?(F[0-9]+): (fixed|declined)( .*)?$/.exec(l.replace(/\r$/, ''));
    if (m) last.set(m[1]!, { status: m[2] as 'fixed' | 'declined', text: (m[3] ?? '').replace(/^\s*(—|–|-+)?\s*/, '') });
  }
  if (!last.size || !fs.existsSync(store)) return;
  const all = storedFindings(store);
  for (const f of all) {
    const given = last.get(f.id);
    if (!given || !f.asked || (!carried && f.open && f.pass === 0)) continue;
    const answer = { status: given.status, text: cleanText(given.text, 500) };
    if (answer.status === 'fixed' && !committed && (f.open || f.answer?.status === 'declined')) continue;
    if (answer.status === 'declined' && !answer.text) continue;
    if (answer.status === 'declined' && f.open) f.declines++;
    if (f.open) f.pass ||= 1;
    f.open = false;
    f.answer = answer;
  }
  writeJson(store, all);
}
/** The findings that the agent had to answer in this run or in the one that it continues, or still has to. */
const asked = (store: string, { carried = true }: Which = {}): Finding[] => storedFindings(store).filter((f) => f.asked && (f.pass > 0 || (carried && f.open)));
export const findingsAsked = (store: string, which: Which = {}): boolean => asked(store, which).length > 0;
/** Whose those are, in words; '' without one. */
export function askedBy(store: string, which: Which = {}): string {
  const names = asked(store, which).map((f) => f.reviewer);
  const reviewers = names.some((n) => n !== VERIFIER);
  if (!names.includes(VERIFIER)) return reviewers ? "the reviewers' findings" : '';
  return reviewers ? 'the findings of the reviewers and the verifier' : "the verifier's earlier findings";
}
/** The findings of an earlier run on the same pull request, for a review round: known to those who judge
 *  it, but not counted or shown as its own. One without an answer stays open. */
export const carriedFindings = (all: readonly Finding[]): Finding[] => all.map((f) => ({ ...f, pass: 0 }));

/** The findings as Markdown, for agents, reviewers and the verifier. What the reviewer wrote is
 *  quoted, so that no line of it passes for one of the kit's own. */
export function findingsMarkdown(store: string, { carried = true }: Which = {}): string {
  const all = storedFindings(store);
  const place = (f: Finding): string => (f.path ? ` ${f.path}${f.line > 0 ? `:${f.line}` : ''}` : '');
  const seen = (f: Finding): string => (f.pass === 0 ? 'an earlier run' : `${f.reviewer === VERIFIER ? 'round' : 'pass'} ${f.pass}`);
  const answer = (f: Finding): string => {
    if (f.open && f.pass === 0 && !carried) return 'not asked in this round: it stays open for the human';
    if (!f.answer) return f.open ? 'none' : `not needed any more${f.reviewer === VERIFIER ? ': the verifier did not find it again' : ''}`;
    const given = f.answer.status + (f.answer.text ? ` — ${f.answer.text}` : '');
    return f.open ? `none since it was raised again (before: ${given})` : given;
  };
  const free = all.filter((f) => !f.human);
  const [asked, others] = [free.filter((f) => f.asked), free.filter((f) => !f.asked)];
  const lines: string[] = [];
  for (const [human, title] of [['asked', 'Questions that wait for the human'], ['settled', 'Settled by the human: binding, and it wins over the task']] as const) {
    const list = questions(store, human);
    if (list.length) lines.push(`## ${title}`, '');
    for (const f of list) {
      lines.push(`### ${f.id} [${f.severity}]${place(f)} (${f.reviewer}, ${seen(f)})`, '', quote(`${f.title}\n\n${f.body}`), '');
      if (f.settled_by) lines.push('The answer:', '', quote(f.settled_by), '');
    }
  }
  if (asked.length) {
    lines.push('## Findings to answer', '');
    for (const f of asked) {
      lines.push(`### ${f.id} [${f.severity}]${place(f)} (${f.reviewer}, ${seen(f)})`, '', quote(`${f.title}\n\n${f.body}`), '');
      if (f.evidence) lines.push('New evidence:', '', quote(f.evidence), '');
      lines.push(`Answer so far: ${answer(f)}`, '');
    }
  }
  if (others.length) {
    lines.push('## Other findings (no answer needed)', '');
    for (const f of others) lines.push(`- ${f.id} [${f.severity}]${place(f)} (${f.reviewer}, ${seen(f)}${f.in_task ? ', for the human: the task itself' : f.introduced ? '' : ', older problem'}): ${f.title}`);
  }
  return lines.join('\n');
}

/** The implementer's notes of several turns, with those of REPLY below the OLDER ones. At most about
 *  20000 characters, as one reply: the older text loses its beginning, never half of a code block,
 *  whose end would open a new one. */
export function addNotes(older: string, round: number, reply: string): string {
  const newest = `**Round ${round}:**\n\n${reply}`;
  const lines = older.split('\n');
  let size = older.length + 1;
  const max = 20000 - newest.length;
  const cut = size > max;
  let fence = false;
  while (lines.length && (size > max || fence)) {
    const l = lines.shift()!;
    if (/^ *(```|~~~)/.test(l)) fence = !fence;
    size -= l.length + 1;
  }
  return [...(cut ? ['_(The beginning of these notes was cut: they were too long.)_', ''] : []), ...lines, '', newest].join('\n');
}

/** One pass of one reviewer, as run.json and reviewer-passes.jsonl record it. */
export interface Pass { name: string; pass: number; status: 'reviewed' | 'failed' | string; reason: string; sha: string; [more: string]: unknown }
export const readPasses = (file: string): Pass[] => readJsonLines<Pass>(file);

/** A text of a reviewer as one harmless line, without its full stop, since the text goes on after it; several become one sign. */
const sentence = (t: string, max: number): string => inertLine(t, max).replace(/\.\.+$/, '…').replace(/\.$/, '');

/** Where a finding is, for a pull request or an issue, after a space; '' when it is about no one file. */
export const placeOf = (f: Finding): string => (f.path ? ` \`${inertLine(f.path.replaceAll('`', ''), 200)}${f.line > 0 ? `:${f.line}` : ''}\`` : '');
/** How many characters of findings a pull request gets, in all its lists, since GitHub limits a description. */
export const FINDINGS_ROOM = 18000;
/** Gives of each list the lines that fit, at most COUNT, and how many those are; ROOM is for all its lists. WHERE the others are. */
export function fitting(room: number, count = 30, where = "the run's logs"): (lines: readonly string[]) => { text: string; shown: number } {
  let left = room;
  return (lines) => {
    const kept: string[] = [];
    for (const l of lines) {
      if (kept.length === count || l.length > left) break;
      kept.push(l);
      left -= l.length;
    }
    const more = lines.length - kept.length;
    return { text: [...kept, ...(more ? [`- ... and ${more} more in ${where}`] : [])].join('\n'), shown: kept.length };
  };
}
/** Questions for the human, whole, so that their options can be read, and harmless on GitHub as inertLine makes it. One
 *  that is alone and in the verifier's own words needs no more. The heading has the number by which agents know the question,
 *  so that "F2: A" is an answer; what only matters to the factory comes last, small. Those that do not fit in ROOM are only
 *  named; the first always fits. */
export function questionText(list: readonly Finding[], room: number): string {
  let left = room;
  return list.map((f, i) => {
    const body = quote(f.body.split('\n').map((l) => inertLine(l, 1000)).join('\n'));
    if (list.length === 1 && isOwnWords(f.title)) return body;
    const head = `### Question ${f.id}${isOwnWords(f.title) ? '' : `: ${sentence(f.title, 200)}`}`;
    const from = `<sub>${f.severity} · found by ${f.reviewer}${f.path ? ` ·${placeOf(f)}` : ''}</sub>`;
    left -= head.length + body.length + from.length;
    return i && left < 0 ? `${head}\n\nThe rest is too long to repeat here: it is in the run's logs.\n\n${from}` : `${head}\n\n${body}\n\n${from}`;
  }).join('\n\n');
}
/** What else is still open, a line each: the severity, the place, who found it and what goes wrong. '' when nothing is. */
export const stillOpenLines = (store: string, room = FINDINGS_ROOM): string => fitting(room)(stillOpen(store).filter((f) => !f.human).map((f) =>
  `- ${f.id} [${f.severity}]${placeOf(f)} (${f.reviewer}${f.pass === 0 ? ', an earlier run' : ''}) ${sentence(f.title, 200)}: ${inertLine(f.body, 500)}`)).text;

/** What a person has to know about the reviewers NAMES whose latest pass failed, one line each. PASSES are those of
 *  this run, in order. One without a pass had nothing to read. */
export function notReviewedLines(names: readonly string[], passes: readonly Pass[]): string[] {
  const read = (name: string): Pass | undefined => passes.findLast((p) => p.name === name && p.status === 'reviewed');
  const failed = names.flatMap((name) => {
    const last = passes.findLast((p) => p.name === name);
    return last?.status === 'failed' ? [{ name, why: sentence(last.reason, 200), read: read(name) }] : [];
  });
  if (failed.length && failed.length === names.length && failed.every((f) => !f.read)) {
    return [`No reviewer read this change: ${failed.map((f) => `\`${f.name}\`: ${f.why}`).join('; ')}.`];
  }
  return failed.map((f) => {
    if (f.read) return `\`${f.name}\` last read \`${f.read.sha.slice(0, 12)}\` and not what came after it: ${f.why}.`;
    const others = names.filter(read).map((n) => `\`${n}\``);
    return `\`${f.name}\` did not review this change: ${f.why}.${others.length ? ` Only ${others.join(' and ')} did.` : ''}`;
  });
}

/** The section "Reviewers" of the pull request with HEAD; '' without passes and findings. The store can
 *  also hold findings of the run that this one continues. Those of the verifier, which is no reviewer, and
 *  those of an earlier run on the pull request (pass 0) are left out. What the reviewers and the agent wrote
 *  is one line each, without HTML, images or links, and mentions nobody and no issue ("fixes #12" would
 *  close it), also not as an HTML entity. At most 30 findings in a list, and about 20000 characters in all,
 *  less what is TAKEN by the list of what is still open. */
export function findingsForPr(store: string, passes: readonly Pass[], head: string, taken = 0, task = 'approved task'): string {
  const all = storedFindings(store).filter((f) => f.pass > 0 && f.reviewer !== VERIFIER);
  if (!all.length && !passes.length) return '';
  // One that was raised again after its answer has none.
  const answered = (list: readonly Finding[], status: 'fixed' | 'declined'): Finding[] => list.filter((f) => !f.open && f.answer?.status === status);
  // One that found nothing of its own can have repeated what was known.
  const repeated = (p: Pass): boolean => Object.values((p['findings'] ?? {}) as Record<string, number>).some((n) => n > 0);
  const answers = (list: readonly Finding[], read: readonly Pass[] = []): string => {
    if (!list.length) return read.some(repeated) ? 'nothing new' : 'no findings';
    const said = ([[answered(list, 'fixed').length, 'fixed'], [answered(list, 'declined').length, 'declined'], [list.filter((f) => f.open).length, 'left open'],
      [list.filter((f) => f.human === 'asked').length, 'left to you'], [list.filter((f) => f.human === 'settled').length, 'settled by the human']] as const).filter(([n]) => n);
    return said.map(([n, what], i) => `${i ? n : plural(n, 'finding')} ${what}`).join(', ') || 'no findings to answer';
  };
  const limited = fitting(FINDINGS_ROOM - taken);

  const names = [...new Set([...passes.map((p) => p.name), ...all.map((f) => f.reviewer)])];
  const text = ['## Reviewers', names.map((n) => {
    const own = all.filter((f) => f.reviewer === n);
    const mine = passes.filter((p) => p.name === n);
    const failed = mine.filter((p) => p.status === 'failed');
    const read = mine.filter((p) => p.status === 'reviewed').at(-1);
    const why = failed.length ? sentence(failed.at(-1)!.reason, 200) : '';
    if (read) return `- \`${n}\`: ${plural(mine.length, 'pass', 'passes')}, ${answers(own, mine)}${why ? `, failed ${plural(failed.length, 'time')}: ${why}` : ''}. Last saw \`${read.sha.slice(0, 12)}\`.`;
    return `- \`${n}\`: ${why ? `did not review: ${why}` : 'no pass in this run'}${own.length ? `. From the run before: ${answers(own)}.` : ''}`;
  }).join('\n')];
  const seen = passes.filter((p) => p.status === 'reviewed');
  if (seen.length && seen.every((p) => p.sha !== head)) text.push('No reviewer has seen the final commit.');

  // What the task itself causes, unless the agent has answered it and it is listed with that. A question that waits is
  // under "Still open".
  const human = all.filter((f) => f.in_task && !f.human && !f.answer && f.severity !== 'minor');
  const above = new Set<string>();   // whose reason for "declined" is listed above
  const entry = (f: Finding): string => {
    const given = f.open ? '. Left open' : f.human === 'asked' ? '. It waits for your answer' : f.human ? '. The human settled it' : !f.answer ? '' : f.answer.status === 'declined' ? `. Answer: declined${above.has(f.id) ? ', see above' : ''}`
      : `. Answer: fixed${f.answer.text ? ` — ${inertLine(f.answer.text, 500)}` : ''}`;
    return `- ${f.id} [${f.severity}]${placeOf(f)} (${f.reviewer}) ${sentence(f.title, 200)}: ${sentence(f.body, 300)}${given}`;
  };
  if (human.length) text.push(`**For you to decide:** the ${task} itself causes these, so the factory did not change them.`, limited(human.map(entry)).text);
  const declined = answered(all, 'declined');
  if (declined.length) {
    const list = limited(declined.map((f) => `- ${f.id} [${f.severity}]${placeOf(f)} ${sentence(f.title, 200)}. Reason: ${inertLine(f.answer!.text, 500)}`));
    declined.slice(0, list.shown).forEach((f) => above.add(f.id));
    text.push('**Declined findings:**', list.text);
  }
  const rest = all.filter((f) => !human.includes(f));
  for (const [title, list] of [['All findings', rest.filter((f) => f.introduced)], ['Older problems it noticed', rest.filter((f) => !f.introduced)]] as const) {
    if (list.length) text.push(`<details><summary>${title} (${list.length})</summary>\n\n${limited(list.map(entry)).text}\n\n</details>`);
  }
  return text.join('\n\n');
}
