// One run: what it knows and where it stands, what it records of itself, and how a stop reaches it.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Owed } from '../batch/state.ts';
import type { For } from '../code-review/ai.ts';
import { checkLimited } from '../lib/checks.ts';
import { closeContainer, containerOf, mustHaveContainer } from '../container/container.ts';
import { config } from '../lib/config.ts';
import type { Contract } from '../lib/contracts.ts';
import { isDir, isFile, names, now, remove, utc, writeAtomic, writeJson } from '../lib/files.ts';
import type { Issue } from '../lib/github.ts';
import type { TestChange } from '../lib/issues.ts';
import type { Kind } from '../lib/kinds.ts';
import { exit, log, say } from '../lib/io.ts';
import { inData, inKit, kit, kitVersion } from '../lib/kit.ts';
import type { Said } from '../lib/parked.ts';
import { git, gitMust, run, sleep, start, type StartOptions, type Started } from '../lib/proc.ts';
import type { Missing, RunJson, Sender } from '../lib/run-json.ts';
import { sameName } from '../lib/same-name.ts';
import { endStarted } from '../lib/stop.ts';
import { superpowers } from '../lib/superpowers.ts';
import type { Trial } from '../lib/tester.ts';
import { linesOf, sha256 } from '../lib/text.ts';
import { tools, type Tools } from '../lib/tools.ts';
import { readIn } from '../lib/worktree-files.ts';
import type { Verdict } from './review.ts';

/** What a run that fails or is stopped has to tidy up:
 *    local    only a fresh local worktree and branch exist: they are removed
 *    remade   a saved branch got its worktree back: only the worktree is removed
 *    claimed  GitHub shows the claim: the issue is handed back */
export type Stage = 'none' | 'local' | 'remade' | 'claimed' | 'parked' | 'requeued' | 'done';
export type Phase = 'feature' | 'investigate' | 'fix' | 'review';

/** What the approved issue asks for. */
export interface Task {
  kind: Kind; doneWhen: string; gateLevel: string; base: string; hash: string;
  spec: string; plan: string; execution: string; skill: string; requiresTest: boolean;
  checkedByTriage: boolean;   // the issue says so; it grants nothing
  dependsOn: string; origin: string;
  contract: { id: string; path: string; yaml: string; content: Contract } | null;
}

/** What a hand-back saved: the keys of parked/N/state.env and bugs/N/investigation.env. An older
 *  version saved fewer of them. */
export const PARKED_KEYS = ['PARKED_PHASE', 'PARKED_RUN', 'PARKED_AT', 'FIRST_RUN', 'FIRST_AT', 'PARKED_SHA', 'PARKED_TREE', 'PARKED_REASON',
  'PARKED_SESSION', 'SAVED_BASE', 'SAVED_BASE_SHA', 'SAVED_IMPL_BASE', 'SAVED_TRUNK', 'SAVED_STACKED_ON', 'SAVED_STACKED_PR', 'SAVED_HASH',
  'SAVED_SPEC_IN_PR', 'SAVED_ROOTCAUSE_STATUS', 'SAVED_HANDED_BACK_AT', 'SAVED_REVIEWED_SHA', 'SAVED_JUDGED_SHA', 'INVESTIGATE_BASE'] as const;
export type Parked = Record<(typeof PARKED_KEYS)[number], string>;
/** An accepted investigation: the keys of bugs/N/state.env. */
export const INVESTIGATED_KEYS = ['INVESTIGATED_SHA', 'INVESTIGATED_AT', 'INVESTIGATE_BASE', 'SAVED_BASE_SHA', 'LOCKED_TESTS', 'REPRO_LINE',
  'ASKED_RUN', 'ASKED_AT'] as const;

export interface ReviewItem {
  id: string; kind: string; by: string; assoc: string; bot: boolean; trusted: boolean; at: string;
  where: string | null; hunk: string | null; body: string;
  ai?: { id: string; for: For };             // a finding of an AI review, which decides nothing; id: '' when a person chose it
}
/** The human's review of an open pull request, which a review round answers. */
export interface HumanReview {
  items: ReviewItem[]; from: string; prBody: string; head: string;
  forHuman: ReviewItem[];                    // what the AI review leaves to the human: the agent knows it, and does not answer
  gathered: string;                          // up to when it has what people said (steward/people.ts)
  markImplBase: string; markBaseSha: string;
  /** Its latest answer to each item: "R1: fixed ...". */
  answers: Map<string, string>;
  settled: Map<string, string>;              // the questions that it answers, as the agent says: F7 -> R2
}
/** Something in its file is from an AI review, also when that only waits for the human: the agents are told what that counts for. */
export const hasAiFindings = (human: HumanReview | null): boolean => human !== null && (human.forHuman.length > 0 || human.items.some((i) => i.ai));

/** A review round that nobody asked for: the steward found a conflict with the base, or failed checks. */
export interface StewardRound {
  kind: 'conflict' | 'ci'; round: number;    // round: of those that this pull request may have
  checks: string[]; logs: { file: string; text: string }[];
  baseRed: boolean;                          // checks fail on the base branch too: not to be merged for a repair
}
/** The base branch merged into the branch of an open pull request, in this round (merge.ts). */
export interface Merge {
  tip: string; from: string;                 // the base's commit, and the one where the two parted
  conflicts: string[]; taken: string[];      // taken: tests that stay as the base has them
  implBase: string; baseSha: string;         // what the change is measured from after it
  installed: boolean;                        // its dependencies
}

/** What the deterministic checks of a round said. */
export interface Checks {
  result: 'pass' | 'fix' | 'fatal' | ''; categories: string[]; fatal: string; report: string;
  gates: string; proof: string; contract: string; diff: string;   // the lines that the PR quotes
  /** What the verifier is told about the checks themselves. */
  note: string;
  /** The existing tests and check files that changed, and may. */
  approved: { change: string; path: string; reason: string }[];
}

/** What came of a try of the change on the current base (base-check.ts), and TEXT, what is said of it: to the agent for
 *  red-base-green, else in the pull request. */
export interface BaseTry { result: 'green' | 'red-base-green' | 'red-base-red' | 'conflict' | 'unknown'; text: string }

export interface Run {
  readonly id: string; readonly dir: string; readonly dry: boolean; readonly json: RunJson; readonly tools: Tools;
  stage: Stage;
  stop: { code: number; ending: boolean; readonly signal: Promise<void>; readonly raise: () => void };
  lock: string; active: string;   // what to remove at the end; '' until they are there
  claim: number | null;           // the event on GitHub by which it took the issue; null: not claimed yet, or not known
  alsoOn: string[];               // what a hand-back takes off too: the labels before a claim that may have failed, or the last one
  owed: Owed | null;              // what GitHub did not take from it (labels.ts); stays in `active` for watch/owed.ts

  issue: number; title: string; url: string; body: string;
  source: Pick<Issue, 'comments'>;   // its comments, only those that count
  leftOut: string;                   // says which were left out
  triaged: boolean;                  // triage started it on this machine and that still holds: no person approved it
  approvalKnown: boolean;            // false: whether a person approved what triage cleared cannot be told
  task: Task; phase: Phase;
  testChanges: TestChange[]; testChangesFrom: string;   // the existing tests that may change

  branch: string; worktree: string;
  base: string; trunk: string; stackedOn: string; stackedPr: string;   // a stacked PR builds on another one's branch
  baseSha: string; implBase: string;   // the change is measured from implBase
  treeNote: string;
  shared: { commit: string; why: string; left: string[] } | null;   // the saved work on origin (SAVED_WORK=remote), or why it is only here
  savedMark: string;   // what the comment of this run says of it to other machines: savedMarker

  parked: Parked | null;   // the saved work that this run continues: an investigation, or a build (the others)
  finishOnly: boolean;     // its pull request is open already: only what comes after that is left
  answers: Said[]; answersFrom: string;
  handedBackAt: string;    // GitHub's time of the first hand-back: only an answer after it can allow a test to change
  bug: {
    investigateBase: string; baseSha: string; sha: string; at: string;   // the commits and the time of the investigation
    locked: string[]; repro: string; status: string;                     // its regression tests, and who approved the root cause
    askedRun: string; askedAt: string;                                   // its first hand-back: its answers count for the fix too
  };
  human: HumanReview | null;
  steward: StewardRound | null; merge: Merge | null;
  leftLabels: string[];    // of an earlier state, for the claim to take off
  pr: string;              // its link

  /** What the working agent said last; a hand-back needs it at any moment. */
  agent: { role: string; session: string; lastSession: string; question: string; feedback: string; summary: string; reason: string };
  /** What it says it did not have, and the calls refused in this run. */
  missing: { said: Missing[]; refused: Missing[] };
  round: number;                      // the turns of the agent so far: shown, and no limit
  sentBack: Record<Sender, number>;   // the limits count these (send-back.ts)
  sentBackBy: Sender | null;          // what the agent's turn is for; null: its first
  checks: Checks;
  baseCheck: {
    tried: Map<string, BaseTry>;      // by "HEAD TIP"
    baseAlone: Map<string, string>;   // the verdict of the gates on a commit of the base, without the change
    checked: string;                  // the commit of the base with which the last try was green, else ''
    notes: string[];                  // of the last try, for "What to check"
  };
  judgedSha: string;         // the commit that the verifier or a pass of the reviewers judged last: "fixed" needs another one
  verdict: Verdict | null;   // the latest one of this run
  reviewers: {
    store: string; pass: number;   // what they and the verifier found, with the agent's answers; passes of this run so far
    sha: string;                   // the commit of their last pass, also one of the run that this one continues
    reading: string;               // while a pass goes on: its commit
    working: Set<Started>;
  };
  tester: {
    on: boolean; mcpArgs: string[];
    count: number;                // tries of this run
    trial: Trial | null;          // the last one
    baseStarts: boolean | null;   // whether the app starts without the change; null: nobody had to know
  };
  /** Texts for the prompts (rules.ts); review: also for the reviewers, spec: for the PR. */
  notes: { testRule: string; lockedTestRule: string; testChanges: string; tools: string; review: string; spec: string };
  mcpArgs: string[];
}

/** The part of the file names of a round's checks. */
export const roundName = (r: Run): string => String(r.round);
/** The changed lines of code that this change may have. */
export const codeLimit = (_r: Run): number => config.MAX_CHANGED_LINES;
/** A locked regression test: these can also be named by their folder. */
export const isLocked = (r: Run, file: string): boolean => r.bug.locked.map(sameName).some((l) => sameName(file) === l || sameName(file).startsWith(`${l}/`));

export const isResumedBuild = (r: Run): boolean => r.parked !== null && r.phase !== 'investigate';
export const isResumedInvestigation = (r: Run): boolean => r.parked !== null && r.phase === 'investigate';
export const answerCount = (r: Run): number => r.answers.filter((s) => s.kind === 'answer').length;
export const inRun = (r: Run, ...parts: string[]): string => path.join(r.dir, ...parts);
/** The folder in the worktree with what the agents read. */
export const inContext = (r: Run, ...parts: string[]): string => path.join(r.worktree, config.CONTEXT_DIR, ...parts);
export const bugDir = (r: Run): string => inData('bugs', String(r.issue));
export const parkedDir = (r: Run): string => inData('parked', String(r.issue));

// ---- run.json ------------------------------------------------------------------------
// Every run, whatever its end, leaves a run.json in its folder and one line in history/runs.jsonl, so
// that later reviews (factory history, /factory:improve) see what happened across many runs.

/** This repository's own prompts, settings and templates. */
function overrides(): { file: string; sha: string }[] {
  const files = (rel: string): string[] => names(inData(rel)).flatMap((n) => {
    const f = path.join(rel, n);
    return isDir(inData(f)) ? files(f) : isFile(inData(f)) ? [f] : [];
  });
  return ['prompts', 'settings', 'templates'].flatMap(files).map((f) => ({ file: f, sha: sha256(fs.readFileSync(inData(f))).slice(0, 12) }));
}

/** A setting that is checked later, as written when it is no number. */
const numberOr = (text: string): number | string => (/^[0-9]+$/.test(text) ? Number(text) : text);
function newRunJson(id: string): RunJson {
  const c = config;
  return {
    schema: 1, run_id: id, started_at: utc(), kit: { commit: kitVersion(), overrides: overrides() },
    repo: git(['remote', 'get-url', 'origin']) ?? '',
    config: {
      MAX_ROUNDS: c.MAX_ROUNDS, MAX_CHANGED_LINES: c.MAX_CHANGED_LINES, MAX_TEST_LINES: c.MAX_TEST_LINES, MAX_DELETED_LINES: c.MAX_DELETED_LINES,
      MAX_REVIEW: c.MAX_REVIEW, BUG_FIX_REVIEW: c.BUG_FIX_REVIEW, SPEC_IN_PR: String(c.SPEC_IN_PR), REMOTE_CLAIM: String(c.REMOTE_CLAIM),
      TESTS_ARE_LOAD_BEARING: String(c.TESTS_ARE_LOAD_BEARING), IMPLEMENT_MODEL: c.IMPLEMENT_MODEL, VERIFY_MODEL: c.VERIFY_MODEL,
      IMPLEMENT_PERMISSION_MODE: c.IMPLEMENT_PERMISSION_MODE, IMPLEMENT_EFFORT: c.IMPLEMENT_EFFORT, VERIFY_EFFORT: c.VERIFY_EFFORT, REVIEWERS: c.REVIEWERS,
      VERIFIER_ROUNDS: numberOr(c.VERIFIER_ROUNDS), REVIEWER_ROUNDS: numberOr(c.REVIEWER_ROUNDS),
      REVIEWER_CODEX_EFFORT: c.REVIEWER_CODEX_EFFORT, TESTER: c.TESTER, TESTER_MODEL: c.TESTER_MODEL, TESTER_EFFORT: c.TESTER_EFFORT, RUN_IN: c.RUN_IN,
    },
    superpowers: superpowers(),
    issue: null, title: null, kind: null, phases: [], outcome: null, reason_category: null, reason: null,
    rounds: [], claude: { calls: [], cost_usd: 0, turns: 0, denied: [] },
  };
}
/** Changes run.json. */
export function record(r: Run, values: Partial<RunJson> = {}): void {
  Object.assign(r.json, values);
  writeJson(inRun(r, 'run.json'), r.json);
}
/** How this run ended (the first call wins). */
export function outcome(r: Run, how: string, category: string, reason: string): void {
  if (r.json.outcome !== null) return;
  record(r, { outcome: how, reason_category: category, reason: [...(reason.split('\n')[0] ?? '')].slice(0, 300).join('') });
}
/** Ends the run, with how it ended. */
export function endWith(r: Run, code: number, how: string, category: string, reason: string): never {
  outcome(r, how, category, reason);
  return exit(code);
}

/** Shows what a program said, when it said something. */
export const show = (text: string): void => { if (text) say(text); };

export const noChecks = (): Checks => ({ result: '', categories: [], fatal: '', report: '', gates: '', proof: '', contract: '', diff: '', note: '', approved: [] });
export function newRun(dry: boolean): Run {
  const id = `${utc().replace(/[-:]/g, '')}-${process.pid}`;
  const dir = inData('runs', id);
  fs.mkdirSync(dir, { recursive: true });
  const { promise, resolve } = Promise.withResolvers<void>();
  const r: Run = {
    id, dir, dry, json: newRunJson(id), tools: tools(), stage: 'none', stop: { code: 0, ending: false, signal: promise, raise: resolve },
    lock: '', active: '', claim: null, alsoOn: [], owed: null,
    issue: 0, title: '', url: '', body: '', source: { comments: [] }, leftOut: '', triaged: false, approvalKnown: true,
    task: { kind: 'feature', doneWhen: '', gateLevel: '', base: '', hash: '', spec: '', plan: '', execution: '-', skill: '', requiresTest: true, checkedByTriage: false, dependsOn: '', origin: '', contract: null },
    phase: 'feature', testChanges: [], testChangesFrom: 'the approved issue',
    branch: '', worktree: '', base: '', trunk: '', stackedOn: '', stackedPr: '', baseSha: '', implBase: '', treeNote: '', shared: null, savedMark: '',
    parked: null, finishOnly: false, answers: [], answersFrom: '', handedBackAt: '',
    bug: { investigateBase: '', baseSha: '', sha: '', at: '', locked: [], repro: '', status: '', askedRun: '', askedAt: '' },
    human: null, steward: null, merge: null, leftLabels: [], pr: '',
    agent: { role: 'implementer', session: '', lastSession: '', question: '', feedback: '', summary: '', reason: '' },
    missing: { said: [], refused: [] },
    round: 1, sentBack: { checks: 0, verifier: 0, reviewers: 0 }, sentBackBy: null,
    checks: noChecks(),
    baseCheck: { tried: new Map(), baseAlone: new Map(), checked: '', notes: [] },
    judgedSha: '', verdict: null,
    reviewers: { store: path.join(dir, 'findings.json'), pass: 0, sha: '', reading: '', working: new Set() },
    tester: { on: false, mcpArgs: [], count: 0, trial: null, baseStarts: null },
    notes: { testRule: '', lockedTestRule: '', testChanges: '', tools: '', review: '', spec: '' },
    mcpArgs: [],
  };
  record(r);
  return r;
}

/** The end of every run: run.json is completed, the transcripts are packed, the history gets its line. */
export async function finalize(r: Run, code: number): Promise<void> {
  if (code === 0) outcome(r, 'unknown', 'unknown', '');
  else outcome(r, 'error', `exit_${code}`, `the runner stopped with exit ${code}`);
  record(r, { exit_code: code, ended_at: utc(), duration_s: now() - Math.floor(Date.parse(r.json.started_at) / 1000) });
  for (const n of names(r.dir).filter((f) => f.endsWith('.stream.jsonl'))) {
    fs.writeFileSync(inRun(r, `${n}.gz`), gzipSync(fs.readFileSync(inRun(r, n))));
    remove(inRun(r, n));
  }
  if (r.json.outcome === 'nothing_to_do' || r.json.outcome === 'dry_run') return;
  // Parallel runs (factory batch --parallel) finish at the same time: one at a time here. Held while
  // GitHub is asked, so it is a folder and not withLock; one that is left behind goes after 2 minutes.
  const lock = inData('history', '.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let tries = 1; ; tries++) {
    try { fs.mkdirSync(lock); break; } catch { if (tries < 120) await sleep(1000); else remove(lock); }
  }
  fs.appendFileSync(inData('history', 'runs.jsonl'), JSON.stringify(r.json) + '\n');
  // Read-only GitHub calls: what happened to earlier pull requests. Never fails the run.
  if (config.AUTO_SYNC && run(inKit('bin', 'factory-history'), ['sync', '--quiet']).code !== 0) {
    log('history sync failed (run `factory history sync` to see why)');
  }
  remove(lock);
}

// ---- stops ---------------------------------------------------------------------------
// Asked to stop (factory batch stop --now, Ctrl-C, terminal closed): the programs in this process
// group got the signal too. Node runs a signal handler only while the run waits, so the handler just
// notes the stop, and it takes effect at the next stopPoint, once the program at work has ended. One that
// was only just starting has missed the signal: endStarted ends it. Before an agent starts there is a stopPoint.

const STOPS = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as const;
export function listenForStops(r: Run): void {
  for (const [name, code] of Object.entries(STOPS)) {
    process.on(name, () => {
      // A second signal, or one while the run ends, must not cut the hand-back short.
      if (r.stop.ending || r.stop.code) return;
      r.stop.code = code;
      log('stop requested');
      r.stop.raise();
      endStarted(() => r.stop.ending);
    });
  }
}
/** Lets the handler of a signal run that has come by now. */
export async function hearSignals(): Promise<void> {
  // Twice: only a whole turn of the event loop surely looks for signals.
  for (let i = 0; i < 2; i++) await new Promise<void>((done) => { setImmediate(done); });
}
/** Ends the run here when it was asked to stop. */
export async function stopPoint(r: Run): Promise<void> {
  await hearSignals();
  if (r.stop.ending) return;
  if (r.stop.code) exit(r.stop.code);
  mustHaveContainer();
}

/** Each step is also written to `stage` in the run's folder, so that factory batch status (and the
 *  /factory:run skill) can say where a run is while it works. */
export async function step(r: Run, title: string): Promise<void> {
  await stopPoint(r);
  say(`\n[factory] == ${title}`);
  writeAtomic(inRun(r, 'stage'), `${utc()}\t${title}\n`);
}

// ---- programs that take long ---------------------------------------------------------
/** Runs a program to its end, in this process group. */
export async function program(r: Run, command: string, args: readonly string[], options: StartOptions): Promise<number> {
  const code = await start(command, args, options).done;
  await stopPoint(r);
  return code;
}
/** One command of the project's checks (tests), in the worktree, within CHECK_TIMEOUT; its output is
 *  added to LOG. */
export async function checkCommand(r: Run, command: readonly string[], logFile: string): Promise<number> {
  const code = await checkLimited(['env', 'CI=1', ...command], { cwd: r.worktree, stdout: logFile, stderr: logFile, append: true });
  await stopPoint(r);
  return code;
}
/** The last line of a file that starts with PREFIX. */
export const lastLine = (text: string, prefix: string): string => linesOf(text).findLast((l) => l.startsWith(prefix)) ?? '';
export const tail = (text: string, count: number): string => linesOf(text).slice(-count).join('\n');
export const head = (text: string, count: number): string => linesOf(text).slice(0, count).join('\n');
export const textOf = (file: string): string => readIn(file) ?? '';

/** gates.sh at LEVEL in the worktree: its verdict line. */
export const runGates = (r: Run, level: string, logFile: string): Promise<string> => gatesIn(r, r.worktree, level, logFile);
/** The same in DIR. */
export async function gatesIn(r: Run, dir: string, level: string, logFile: string): Promise<string> {
  await program(r, 'bash', [inKit('scripts', 'gates.sh'), level], { cwd: dir, stdout: logFile });
  return lastLine(textOf(logFile), 'FACTORY_GATES:');
}

export const sha12 = (sha: string): string => sha.slice(0, 12);
export const inWorktree = (r: Run, args: readonly string[]): string | null => git(args, r.worktree);
export const headOf = (r: Run): string => gitMust(['rev-parse', 'HEAD'], r.worktree);
/** What is uncommitted, as git status --porcelain says it. */
export const uncommitted = (r: Run): string => gitMust(['status', '--porcelain'], r.worktree);
export function removeWorktree(r: Run): void {
  if (containerOf(r.worktree)) closeContainer();   // nothing may still write in it
  git(['worktree', 'remove', '--force', r.worktree], kit.repo);
}
