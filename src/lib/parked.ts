// What a hand-back leaves behind so the same work can continue: the agent's question and the saved
// state.
//   <data>/parked/N/state.env            a feature, a bug's fix, or a goal
//   <data>/bugs/N/investigation.env      a bug's investigation
// with question.md, reason.md and summary.md next to either.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { printThere } from '../container/there.ts';
import { allowed, writesForFactory } from './accounts.ts';
import { parseAgentAnswer, type Source } from './agent-answers.ts';
import { allGone, groupOf, stillRuns, whoIn, writePid } from './alive.ts';
import { config, envText, readEnv } from './config.ts';
import { isDir, isFile, names, now, readJson, readText, remove, writeAtomic } from './files.ts';
import { commentEditor, issueNumbers, issuesWithLabel, type Comment, type Issue } from './github.ts';
import { parseTestChanges, validTestChangePath, type TestChange } from './issues.ts';
import { log } from './io.ts';
import { branchOf, folderOf, kindOfPhase, type Kind } from './kinds.ts';
import { fcmd, inData, kit, LABEL, MEASUREMENT_MARK, PARK_MARK, REFUSED_MARK, ROOTCAUSE_MARK, worktreeFor } from './kit.ts';
import { git, placeOf, run } from './proc.ts';
import { chomp, cleanControls, linesOf, sha256 } from './text.ts';

export const saveEnv = (file: string, values: Record<string, string | number>): void => writeAtomic(file, envText(values));

/** The file with the saved state of an issue; null when there is none. */
export const savedStateOf = (n: number | string): string | null =>
  [inData('parked', String(n), 'state.env'), inData('bugs', String(n), 'investigation.env')].find(isFile) ?? null;
/** The issues with saved state on this machine. */
const savedIssues = (): number[] => [...new Set([...names(inData('parked')), ...names(inData('bugs'))])]
  .filter((n) => /^[0-9]+$/.test(n) && savedStateOf(n)).map(Number);
/** The open issues with LABEL and saved state on this machine, oldest first. Without any saved state
 *  GitHub is not asked. */
const savedWithLabel = (label: string): number[] => (savedIssues().length ? issueNumbers(label).filter((n) => savedStateOf(n)) : []);
/** Forgets the saved state of a feature or a fix. */
export const dropParked = (n: number | string): void => remove(inData('parked', String(n)));

// ---- the lock of an issue ------------------------------------------------------------
// The folder bugs/N.lock, with the process id of its run in `pid`, who that is in `pid.who` (alive.ts)
// and its process group in `pgid` (they can differ). Older versions wrote only some of them, or none.
const number = (text: string | null): number | null => (/^[1-9][0-9]*$/.test(text?.trim() ?? '') ? Number(text) : null);

/** Its run is gone, and so is every process it started (the agent works on in the run's process
 *  group when only the run was killed). Not so without a readable pid, with a pgid that cannot be
 *  read, or when either number may still belong to them: what is not known is in use. */
export function lockAbandoned(lock: string): boolean {
  const pid = number(readText(path.join(lock, 'pid')));
  if (pid === null) return false;
  const group = fs.existsSync(path.join(lock, 'pgid')) ? number(readText(path.join(lock, 'pgid'))) : undefined;
  return group !== null && allGone(pid, whoIn(path.join(lock, 'pid'), pid), group);
}
/** Takes the lock for this process; with TAKEOVER also an abandoned one. Only inside withLock: of
 *  several runs that find the same abandoned lock one gets it, and the others then see a live
 *  process in it. GROUP: null for a process that starts no agent on the issue. */
export function claimIssueLock(lock: string, takeOver: boolean, group = groupOf()): boolean {
  try { fs.mkdirSync(lock); } catch {
    if (!takeOver || !lockAbandoned(lock)) return false;
    log(`taking over ${lock} from process ${readText(path.join(lock, 'pid'))?.trim()}, which is gone`);
  }
  try {
    // The group first: with the new pid the old one would be wrong.
    if (group) writeAtomic(path.join(lock, 'pgid'), group + '\n');
    else remove(path.join(lock, 'pgid'));
    writePid(path.join(lock, 'pid'));
    return true;
  } catch {   // one that does not say whose it is would never be taken over
    remove(lock);
    return false;
  }
}
/** A run with saved work can take this issue now. */
export function notLocked(n: number | string): boolean {
  const lock = inData('bugs', `${n}.lock`);
  return !fs.existsSync(lock) || lockAbandoned(lock);
}

/** The issues whose saved work continues with the next run. */
export const resumableReady = (): number[] => savedWithLabel(LABEL.ready).filter(notLocked);
/** The issues with saved work that wait for the human first. */
export const openQuestions = (): number[] => savedWithLabel(LABEL.needsInfo);
/** How many decisions wait for the human, the number MAX_REVIEW limits: draft PRs, root causes,
 *  measurements and open questions. */
export const decisionsWaiting = (): number =>
  issueNumbers(LABEL.review).length + issueNumbers(LABEL.fixReview).length + openQuestions().length;

// ---- questions that wait for the human --------------------------------------------------
/** The run whose question waits on an issue: the one that last refused to continue it, else the one
 *  that handed it back. Null without saved state, and while another run works on it: a run sets the
 *  label before it saves, so this is still the question before. */
export function questionRun(n: number | string): string | null {
  const f = savedStateOf(n);
  if (!f) return null;
  const run = readText(path.join(path.dirname(f), 'refused'))?.split('\n')[0] || readEnv(f, ['PARKED_RUN'])?.PARKED_RUN || '';
  const active = readJson<{ dry_run?: boolean; run_id?: string; pid?: number; who?: string }>(inData('active', `${n}.json`));
  return active && active.dry_run !== true && active.run_id !== run && stillRuns(active.pid, active.who) ? null : run;
}
/** The questions whose run is not in SEEN. Local files only. */
export const unseenQuestions = (seen: readonly string[]): { issue: number; run: string }[] =>
  savedIssues().flatMap((issue) => { const r = questionRun(issue); return r === null || seen.includes(r) ? [] : [{ issue, run: r }]; });

export interface Question {
  issue: number; title: string; url: string; kind: Kind; phase: string; run_id: string; reason_category: string;
  question: string; refused: string | null; summary: string; commits: string[]; branch: string; worktree: string;
}
/** What waits for the human's answer, oldest issue first, without the runs in SEEN. Null when GitHub
 *  could not be asked, which happens only when a saved run is not in SEEN. */
export function questions(seen: readonly string[]): Question[] | null {
  if (!unseenQuestions(seen).length) return [];
  // Title and link come along: one call, however many questions there are.
  const list = issuesWithLabel(LABEL.needsInfo, ['title', 'url']);
  return list?.flatMap((issue) => {
    // Looked up again: its run can have saved a newer question since.
    const r = questionRun(issue.number);
    return r === null || seen.includes(r) ? [] : [question(issue, r)];
  }) ?? null;
}
/** Titles, questions and reasons come from GitHub and from agents: they lose their control
 *  characters, which a terminal would obey. */
function question(issue: Pick<Issue, 'number' | 'title' | 'url'>, runId: string): Question {
  const n = issue.number;
  const file = savedStateOf(n)!;
  const saved = (name: string): string => cleanControls(chomp(readText(path.join(path.dirname(file), name)) ?? ''));
  const env = readEnv(file, ['PARKED_PHASE', 'PARKED_REASON', 'PARKED_SHA', 'SAVED_IMPL_BASE', 'INVESTIGATE_BASE']);
  const phase = env?.PARKED_PHASE || 'investigate';   // an older version saved only investigations, without it
  const kind = kindOfPhase(phase);
  const branch = branchOf(kind, n);
  const commits = git(['log', '--oneline', '--no-decorate', `${env?.SAVED_IMPL_BASE || env?.INVESTIGATE_BASE || ''}..${env?.PARKED_SHA}`], kit.repo) ?? '';
  return {
    issue: n, title: cleanControls(issue.title), url: cleanControls(issue.url), kind, phase, run_id: runId,
    reason_category: env?.PARKED_REASON ?? '', question: saved('question.md'), refused: linesOf(saved('refused')).slice(1).join('\n') || null,
    summary: saved('summary.md'), commits: commits.split('\n').filter(Boolean).map(cleanControls), branch,
    worktree: worktreeFor(branch, path.join(kit.worktrees, folderOf(kind, n))),
  };
}
/** The lines under an issue that waits for an answer. Text of agents is quoted, so that no line of it
 *  can pass for one of ours. */
export function questionLines(q: Question): string[] {
  const quoted = (t: string): string[] => t.split('\n').map((l) => `      > ${l}`);
  return [
    ...(q.refused === null ? [] : ['      it did not continue:', ...quoted(q.refused)]),
    // A state saved by an older version can have no question.
    ...(q.question.trim()
      ? [q.refused ? '      what it asked before that (you may have answered it already):' : '      it asks:', ...quoted(q.question)]
      : ['      what it needs from you is in the hand-back comment on the issue']),
    `      answer: ${fcmd('batch')} answer ${q.issue} "your answer"`,
  ];
}
export const questionsText = (all: readonly Question[]): string => all.map((q) =>
  [`#${q.issue}  ${q.title.replace(/\s+/g, ' ')}  (${q.reason_category}, run ${q.run_id})`, `      ${q.url}`, ...questionLines(q), ''].join('\n') + '\n').join('');

/** For commands that look again and again: that GitHub cannot be asked is said once, and after a look
 *  that found nothing or failed GitHub is asked again when the unseen runs are others than then, or
 *  after a minute (a label can come late). With NOW, in any case. The questions, if any. */
export function questionWatch(): (seen: readonly string[], atOnce?: boolean) => Question[] {
  let nothingFor = '';
  let nothingAt = 0;
  let said = false;
  return (seen, atOnce = false) => {
    const unseen = JSON.stringify(unseenQuestions(seen));
    const wait = Number(process.env['FACTORY_QUESTIONS_RECHECK'] || 60);
    if (!atOnce && unseen !== '[]' && unseen === nothingFor && now() - nothingAt < wait) return [];
    nothingFor = unseen;
    nothingAt = now();
    const found = questions(seen);
    if (!found && !said) { log('could not read the open questions on GitHub'); said = true; }
    if (found?.length) nothingFor = '';
    return found ?? [];
  };
}

/** One hash of everything uncommitted in a worktree: the diff against HEAD, and path and content of
 *  each untracked file that is not ignored. A clean tree gives the hash of empty input. The options
 *  keep it apart from the user's git config and object count. It decides whether work may be resumed:
 *  null when anything cannot be read. */
export function worktreePrint(dir: string): string | null {
  const there = placeOf(dir);
  if (there) return printThere(there, dir);
  const diff = path.join(fs.mkdtempSync(path.join(process.env['TMPDIR'] || os.tmpdir(), 'factory-print.')), 'diff');
  try {
    if (run('git', ['diff', '--binary', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', `--output=${diff}`, 'HEAD'], { cwd: dir }).code !== 0) return null;
    const list = run('git', ['ls-files', '-z', '--others', '--exclude-standard'], { cwd: dir, env: { LC_ALL: 'C' } });
    // For a folder it cannot open, git only warns, and leaves its files out.
    if (list.code !== 0 || list.stderr.includes('could not open directory')) return null;
    const parts: Uint8Array[] = [fs.readFileSync(diff)];
    for (const f of list.stdout.split('\0').filter(Boolean)) {
      const file = path.join(dir, f);
      const kind = fs.lstatSync(file);
      const print = kind.isSymbolicLink() ? fs.readlinkSync(file) : kind.isFile() ? sha256(fs.readFileSync(file)) : '-';
      parts.push(Buffer.from(`${f} ${print}\n`));
    }
    return sha256(Buffer.concat(parts));
  } catch { return null; } finally { remove(path.dirname(diff)); }
}

// ---- answers on the issue ------------------------------------------------------------
type Commented = { comments?: Comment[] };
const QUESTION_REGION: readonly [string, string] = ['<!-- factory-question:begin -->', '<!-- factory-question:end -->'];
/** A question as it stands in the hand-back comment. */
export const questionRegion = (question: string): string => `${QUESTION_REGION[0]}\n${question}\n${QUESTION_REGION[1]}`;

// The factory posts as the human's own login (without FACTORY_ACCOUNT), so every comment it writes carries a "<!-- factory-"
// marker; before 4.1.0 some did not, and are known by their first line.
export const isFactoryComment = (c: Pick<Comment, 'body'>): boolean => (c.body ?? '').includes('<!-- factory-')
  || /^\s*\*\*Factory (handed this issue back to you|could not start this issue|paused this issue|found no review comments)/.test(c.body ?? '');
export const isHandback = (c: Comment): boolean => (c.body ?? '').includes(PARK_MARK) || /^\s*\*\*Factory handed this issue back to you/.test(c.body ?? '');
const by = (c: Comment): string => c.author?.login ?? '';
const fromHuman = (c: Comment): boolean => allowed(by(c));
/** By an account whose comments with a factory marker count. */
const fromOurs = (c: Comment): boolean => fromHuman(c) || writesForFactory(by(c));
const fromFactory = (c: Comment): boolean => isHandback(c) && fromOurs(c);

/** The factory's last hand-back on an issue. */
export const lastHandback = (issue: Commented): Comment | undefined =>
  (issue.comments ?? []).filter(fromFactory).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).at(-1);

/** The factory's last root cause, or measurement of a goal, on an issue. */
export const lastPosted = (issue: Commented, what: 'root cause' | 'measurement'): Comment | undefined =>
  (issue.comments ?? []).filter((c) => (c.body ?? '').includes(what === 'measurement' ? MEASUREMENT_MARK : ROOTCAUSE_MARK) && fromOurs(c)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).at(-1);

/** Takes the comments out of ISSUE that count by their author (someone in ALLOWED_AUTHORS, or the
 *  factory's own account) but were last edited by someone else: those are not the author's words. The
 *  account may edit its own comments. Says which, as markdown. GitHub is asked only about comments
 *  that were edited. To be run before anything reads the comments; null when an editor cannot be
 *  read, and then nothing may. */
export function dropEditedComments(issue: Commented, editorOf: (id: string) => string | null = commentEditor): string | null {
  const drop = new Set<Comment>();
  let leftOut = '';
  for (const c of issue.comments ?? []) {
    const author = by(c);
    if (c.includesCreatedEdit === false || !author || !fromOurs(c)) continue;
    const editor = editorOf(c.id);
    if (editor === null) { log(`could not read who edited the comment by ${author} of ${c.createdAt}`); return null; }
    if (editor && (allowed(editor) || (author === editor && writesForFactory(editor)))) continue;
    const who = editor || 'an account GitHub does not name';
    log(`left out the comment by ${author} of ${c.createdAt}: it was last edited by '${who}', who is not in ALLOWED_AUTHORS`);
    leftOut += ` The comment by \`${author}\` of ${c.createdAt} does not count: it was last edited by \`${who}\`, who is not in \`ALLOWED_AUTHORS\`.`;
    drop.add(c);
  }
  if (issue.comments) issue.comments = issue.comments.filter((c) => !drop.has(c));
  return leftOut;
}

/** The factory's last hand-back, whether its work was saved or not. */
export const handbackOn = lastHandback;
/** The question that waits on an issue as its last hand-back asks it, and the run that asked: only a
 *  hand-back with saved work has one. Null without. */
export function questionOn(issue: Commented): { run: string; question: string; at: string } | null {
  const c = lastHandback(issue);
  const question = regionOf(c?.body ?? '');
  const run = [...(c?.body ?? '').matchAll(/^- Logs: `[^`\n]*\/runs\/([0-9]{8}T[0-9]{6}Z-[0-9]+)`/gm)].at(-1)?.[1];
  return c && question !== null && run ? { run, question, at: c.createdAt } : null;
}
/** A run puts the label factory:needs-info on before it writes its hand-back: until that is there, the last
 *  one on the issue is an earlier one. LABELED: when the label came on. */
export const saidSince = (issue: Commented, labeled: string): boolean =>
  (issue.comments ?? []).some((c) => fromOurs(c) && (isHandback(c) || (c.body ?? '').includes(REFUSED_MARK)) && c.createdAt >= labeled);
/** Whether this machine made that run. */
export const ranHere = (run: string): boolean =>
  isDir(inData('runs', run)) || (readText(inData('history', 'runs.jsonl')) ?? '').includes(`"run_id":"${run}"`);

/** GitHub's time of the comment with which RUN handed back; '' without one. */
export const handbackAt = (issue: Commented, runId: string): string =>
  (issue.comments ?? []).filter((c) => runId !== '' && fromFactory(c) && c.body!.includes(runId)).map((c) => c.createdAt).sort()[0] ?? '';
/** The time from which comments answer RUN, which was handed back at AT: the earlier of AT (this
 *  Mac's clock) and GitHub's time of RUN's hand-back. */
export function answersFrom(issue: Commented, runId: string, at: string): string {
  const seen = handbackAt(issue, runId);
  return seen && seen < at ? seen : at;
}

/** AGENT: the agent of the conversation answered, not a person, and where that is written already. */
export interface Said { kind: 'question' | 'answer'; at: string; by: string; body: string; agent?: Source }
/** The question between the markers of a hand-back comment; null without one. */
function regionOf(body: string): string | null {
  const lines = body.split('\n').map((l) => l.replace(/\r$/, ''));
  const from = lines.lastIndexOf(QUESTION_REGION[0]);
  if (from < 0) return null;
  const to = lines.indexOf(QUESTION_REGION[1], from + 1);
  return lines.slice(from + 1, to < 0 ? undefined : to).join('\n');
}
/** An answer that opens with the question before it, quoted (a "<!--" in it may be escaped), loses
 *  that quote; nothing else of it changes. */
function withoutQuote(answer: string, asked: string): string {
  const bare = (l: string): string => l.trimEnd().replaceAll('<!--', '&lt;!--');
  const [lines, q] = [answer.split('\n'), asked.split('\n')];
  const quoted = q.every((l, i) => lines[i]?.startsWith('>') && bare(lines[i]!.replace(/^> ?/, '')) === bare(l));
  return quoted ? lines.slice(q.length).join('\n').replace(/^([ \t\r]*\n)+/, '') : answer;
}
/** What the factory asked since RUN was handed back at AT and what people in ALLOWED_AUTHORS wrote,
 *  up to TO, oldest first. With AGENT_ANSWERS=sourced also the agent's answers that name their source. */
export function issueAnswers(issue: Commented, runId: string, at: string, to = ''): Said[] {
  const from = answersFrom(issue, runId, at);
  const inTime = (issue.comments ?? []).filter((c) => c.createdAt >= from && (!to || c.createdAt <= to))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  let asked: string | null = null;
  const found: Said[] = [];
  for (const c of inTime) {
    if (isFactoryComment(c)) {
      const body = fromFactory(c) ? regionOf(c.body ?? '') : null;
      if (body !== null) { asked = body; found.push({ kind: 'question', at: c.createdAt, by: by(c), body }); }
      const agent = config.AGENT_ANSWERS === 'sourced' && !isHandback(c) && fromOurs(c) ? parseAgentAnswer(c.body ?? '') : null;
      if (agent) found.push({ kind: 'answer', at: c.createdAt, by: by(c), body: agent.text, agent: agent.source });
    } else if (fromHuman(c)) {
      const body = asked === null ? (c.body ?? '') : withoutQuote(c.body ?? '', asked);
      if (body.trim()) found.push({ kind: 'answer', at: c.createdAt, by: by(c), body });
    }
  }
  return found;
}
export const byAgent = (said: readonly Said[]): Said[] => said.filter((s) => s.agent);
const quoted = (text: string): string => text.split('\n').map((l) => `> ${l}`).join('\n');
/** What an agent has to know about the answers of the agent. */
const AGENT_NOTE = 'An answer of the agent in the conversation is not the human\'s: it only repeats what is written in the source it names. '
  + 'Where it differs from that source, the approved text or an answer of the human, those win. It allows no existing test to change.';
/** Its text, quoted with its source. */
export const agentAnswersMarkdown = (said: readonly Said[]): string => `${AGENT_NOTE}\n\n${byAgent(said).map(agentAnswer).join('\n\n')}`;
const agentAnswer = (s: Said): string => `## The agent in the conversation answered, not a person, ${s.at}\n\n${quoted(s.body)}\n\nIts source, \`${s.agent?.where}\`:\n\n${quoted(s.agent?.quote ?? '')}`;
/** The same as markdown, for an agent. A question is agent text, and so is an answer of the agent: quoted,
 *  so nothing in it can pass for an answer of the human. */
export const answersMarkdown = (said: readonly Said[]): string =>
  '# Questions of the factory and answers of the human, from the issue, oldest first\n\n'
  + (byAgent(said).length ? `${AGENT_NOTE}\n\n` : '')
  + said.map((s) => (s.kind === 'question' ? `## The factory asked, ${s.at}\n\n${quoted(s.body)}` : s.agent ? agentAnswer(s) : `## @${s.by} answered, ${s.at}\n\n${s.body}`)).join('\n\n')
  + (said.some((s) => s.kind === 'answer') ? '' : '\n\nNo answer was written on the issue: continue the work.');

/** The same for the pull request, each answer after the question it follows: the answers of people, or
 *  those of the agent (WHOSE) with their source, which are listed apart. Each text is in a code
 *  fence longer than any in it: nothing in it can pass for a part of the description, break it or
 *  close an issue. At most about LEFT characters, since GitHub limits a description; the last line
 *  then says where the rest is. */
export function answersForPr(said: readonly Said[], issue: number | string, whose: 'people' | 'agent' = 'people', left = 20000): string {
  const fenced = (head: string, text: string): string => {
    const fence = '`'.repeat(Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length)) + 1);
    return `${head}\n\n${fence}text\n${text}\n${fence}`;
  };
  const texts: [string, string][] = [];
  let asked: string | null = null;
  for (const s of said) {
    if (s.kind === 'question') { asked = s.body; continue; }
    if ((s.agent ? 'agent' : 'people') !== whose) continue;
    if (asked !== null) texts.push(['**Q:**', asked]);
    texts.push([s.agent ? '**A** (the agent):' : `**A** (@${s.by}):`, s.body.replace(/\n$/, '')]);
    if (s.agent) texts.push([`**Source**, \`${s.agent.where}\`:`, s.agent.quote]);
    asked = null;
  }
  const parts: string[] = [];
  for (const [head, text] of texts) {
    const all = fenced(head, text);
    if (all.length <= left) { parts.push(all); left -= all.length; continue; }
    const some = left > 100 ? fenced(head, text.slice(0, left - 100)) : '';
    if (some && some.length <= left) parts.push(some);
    parts.push(`_Too long to repeat here in full: the rest is on #${issue}._`);
    break;
  }
  return parts.join('\n\n');
}

/** FROM..TO, two full times as GitHub writes them, FROM not after TO. An open end would make every
 *  comment of an allowed author an answer. */
export function validAnswersRange(text: string): boolean {
  const time = '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z';
  const m = new RegExp(`^(${time})\\.\\.(${time})$(?!\\n)`).exec(text);
  return !!m && m[1]! <= m[2]!;
}

/** Each line of an answer that allows an existing test to change, in the form the issue's own list
 *  uses. Only answers after the question of the hand-back at that time count, and none without it:
 *  SAID can start earlier, with what steered a fix. Lines in a code fence do not count, nor does any line
 *  of the agent's answers. "early", "fenced" and "agent": the lines that do not count for that reason. */
export function answersTestChanges(all: readonly Said[], handedBackAt: string, which: 'valid' | 'early' | 'fenced' | 'agent' = 'valid'): TestChange[] {
  if (which === 'agent') return testChangesIn(byAgent(all).flatMap((s) => s.body.split('\n')));
  const said = all.filter((s) => !s.agent);
  const asked = said.findIndex((s) => s.kind === 'question' && handedBackAt !== '' && s.at >= handedBackAt);
  const first = asked < 0 ? said.length : asked;
  const lines = (which === 'early' ? said.slice(0, first) : said.slice(first)).filter((s) => s.kind === 'answer').flatMap((s) => {
    const { plain, fenced } = splitFences(s.body);
    return which === 'fenced' ? fenced : which === 'early' ? [...plain, ...fenced] : plain;
  });
  return testChangesIn(lines);
}
const testChangesIn = (lines: readonly string[]): TestChange[] => parseTestChanges(lines.join('\n')).changes.filter((c) => validTestChangePath(c.path));
function splitFences(text: string): { plain: string[]; fenced: string[] } {
  let fence = '';
  const plain: string[] = [];
  const fenced: string[] = [];
  for (const raw of text.split('\n')) {
    const l = raw.replace(/\r$/, '');
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (fence) { fenced.push(l); if (m && m[1]!.startsWith(fence) && !m[2]!.trim()) fence = ''; }
    else if (m && (m[1]!.startsWith('~') || !m[2]!.includes('`'))) fence = m[1]!;
    else plain.push(l);
  }
  return { plain, fenced };
}
