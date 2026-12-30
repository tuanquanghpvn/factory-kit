// The answer of the session that checks a routine's finding, and whether work starts without a person. The session
// only answers; this decides. What is not exactly as asked for is no answer, and any doubt waits for a person.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isCheckFile } from '../lib/checks.ts';
import { config, isTestFile, protectedMatch } from '../lib/config.ts';
import { contractYaml, parseContract, type Contract } from '../lib/contracts.ts';
import { parseJson } from '../lib/files.ts';
import { lastJsonBlock, looksSecret, oneLine, scrubSecrets } from '../lib/text.ts';
import type { ProposalKind } from './file.ts';
import { isObject, plainText, plainTextCuts, quietLine, quietMentions } from './proposals.ts';

/** Changed lines, as the session expects them. */
export interface Estimate { code: number; tests: number; deleted: number }
export interface TriageAnswer {
  real: boolean; checkable: boolean; userVisible: boolean; behaviorKept: boolean; question: string; why: string;
  evidence: { path: string; line: number; what: string }[]; files: string[]; existingTests: string[]; estimate: Estimate;
  hides: string;   // what in the spec or plan can hide text from a person, or ''
  spec: string; plan: string; contract: Pick<Contract, 'goal' | 'non_goals' | 'acceptance' | 'risk'> | null;   // of kind feature only
}

/** Relative, normal and of one file: only such a path can be compared with the protected ones. Nor can it begin a line, or
 *  hold HTML or what nobody sees, in the text that names it. */
export const isPlainPath = (file: string): boolean =>
  file !== '' && file === file.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\`*<>]/u.test(file) && !file.endsWith('/')
  && !path.posix.isAbsolute(file) && path.posix.normalize(file) === file && !/^\.\.?(\/|$)/.test(file);

// ---- reading -------------------------------------------------------------------------
class Invalid extends Error {}
const invalid = (): never => { throw new Invalid(); };
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : invalid());
const list = <T>(v: unknown, item: (x: unknown) => T): T[] => (Array.isArray(v) ? v.map(item) : invalid());
const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : invalid());
const plainPath = (v: unknown): string => (typeof v === 'string' && isPlainPath(v) && !looksSecret(v) ? v : invalid());
/** Sentences on one line, or ''. What was a code block is none there, so mentions are looked for again. Text of which
 *  nothing is left is invalid: a question must not pass for none. */
function sentence(v: unknown): string {
  if (typeof v !== 'string') return invalid();
  const text = quietLine(oneLine(plainText(v)));
  return !text && v.trim() ? invalid() : text;
}
const said = (v: unknown): string => sentence(v) || invalid();
/** The same for what a person decides on or what is built: with a part left out it would say less than was meant. */
const whole = (v: unknown): string => (typeof v === 'string' && !plainTextCuts(v) ? sentence(v) : invalid());
const saidWhole = (v: unknown): string => whole(v) || invalid();
/** What GitHub may not show to who reads the issue, though whoever does the work would read it. Looked for in the text as it
 *  is, also in code: where GitHub sees code need not be told then. */
const HIDES: readonly [RegExp, string][] = [
  [/<[a-z/!?]/i, 'HTML'],
  [/\][(:]/, 'a link or the definition of one'],
  // One short word may stand there, the language; of some languages GitHub draws a picture.
  [/(?:~{3,}(?!~)|`{3,}(?!`))(?![ \t]*(?!(?:mermaid|math|geojson|topojson|stl)\b)[a-z0-9+#]{0,10}[ \t]*$)/m, 'more than a language after a code fence'],
  [/^(?=[^\n]*-)(?=[^\n]*[|:])[-| \t:>+*.)\d]+$/m, 'a table'],   // cells that are too many are left out
  [/\$\$|\$[^]*[\\%][^]*\$/, 'a formula'],
  // GitHub shows the address of an issue as its number only.
  [/github\.com[^ \t\n]*[?#]/i, 'an address on github.com with ? or #'],
  [/&#?\w+;/, 'a character reference such as &amp;'],   // it can write the same address
  // An emoji may be followed by the character that gives it its colors.
  [/(?![\t\n]|(?<=\p{Extended_Pictographic})\ufe0f)[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u, 'a character that is not visible'],
  [/[^\S\n]{80}/, 'a long run of spaces'],
];
const hiding = (text: string): string => HIDES.find(([form]) => form.test(text))?.[1] ?? '';
function documentText(v: unknown): string {
  if (typeof v !== 'string') return invalid();
  const text = scrubSecrets(v.replaceAll('\r', ''));
  return text.trim() ? text : invalid();
}
function contractFields(v: unknown): NonNullable<TriageAnswer['contract']> {
  if (!isObject(v)) return invalid();
  const needs = v['depends_on'];
  if (needs !== undefined && !(Array.isArray(needs) && !needs.length)) return invalid();
  return { goal: saidWhole(v['goal']), non_goals: list(v['non_goals'], saidWhole), acceptance: list(v['acceptance'], saidWhole), risk: saidWhole(v['risk']) };
}
function answerOf(raw: unknown, kind: ProposalKind): TriageAnswer {
  if (!isObject(raw)) return invalid();
  const estimate = isObject(raw['estimate']) ? raw['estimate'] : invalid();
  const feature = kind === 'feature';
  const [spec, plan] = feature ? [documentText(raw['spec']), documentText(raw['plan'])] : ['', ''];
  return {
    real: flag(raw['real']), checkable: flag(raw['checkable']), userVisible: flag(raw['user_visible']),
    behaviorKept: !feature && raw['behavior_kept'] === undefined ? false : flag(raw['behavior_kept']),
    question: whole(raw['question']), why: said(raw['why']),
    evidence: list(raw['evidence'], (e) => (isObject(e) ? { path: plainPath(e['path']), line: count(e['line']) || invalid(), what: said(e['what']) } : invalid())),
    files: list(raw['files'], plainPath), existingTests: list(raw['existing_tests'], plainPath),
    estimate: { code: count(estimate['code']), tests: count(estimate['tests']), deleted: count(estimate['deleted']) },
    hides: hiding(spec) || hiding(plan), spec: quietMentions(spec), plan: quietMentions(plan), contract: feature ? contractFields(raw['contract']) : null,
  };
}
/** The json block that ends the reply; null when it is not valid. */
export function readTriage(reply: string, kind: ProposalKind): TriageAnswer | null {
  try { return answerOf(parseJson(lastJsonBlock(reply)), kind); } catch (e) {
    if (e instanceof Invalid) return null;
    throw e;
  }
}

// ---- deciding ------------------------------------------------------------------------
const code = (file: string): string => `\`${file}\``;
/** Why one of these files may not change without a person; '' when all may. */
export function pathProblem(files: readonly string[]): string {
  for (const file of files) {
    if (!isPlainPath(file)) return 'the name of a file that would change is not a plain path in the repository';
    if (protectedMatch(file)) return `${code(file)} is protected`;
    if (isCheckFile(file)) return `${code(file)} decides the checks`;
  }
  return '';
}
/** What an estimate may use of a limit: 80%, as it can be wrong. */
export const mostOf = (limit: number): number => Math.floor(limit * 4 / 5);
/** Why a change of this size does not start; '' when it is small enough. */
export function sizeProblem(e: Estimate): string {
  const sizes = [
    [e.code, config.MAX_CHANGED_LINES, 'changed lines of code'], [e.tests, config.MAX_TEST_LINES, 'changed lines of tests'],
    [e.deleted, config.MAX_DELETED_LINES, 'lines in deleted files'],
  ] as const;
  for (const [lines, limit, what] of sizes) {
    const most = mostOf(limit);
    if (!(lines <= most)) return `it takes about ${lines} ${what}, and without a person at most ${most} are allowed`;
  }
  return '';
}
function problemOf(a: TriageAnswer, kind: ProposalKind, exists: (path: string) => boolean): string {
  if (!a.real) return 'the problem was not found on the base branch';
  if (!a.checkable) return 'no command or test can show that it is done';
  if (a.userVisible) return 'a user of the product would notice the change';
  if (kind === 'feature' && !a.behaviorKept) return 'code would behave differently after the change';
  if (a.contract?.risk === 'high') return 'the risk of the change is high';
  if (a.hides) return `the spec or the plan that triage wrote can hide text from you: it has ${a.hides}`;
  if (!a.evidence.length) return 'there is no evidence for it';
  const gone = a.evidence.find((e) => !exists(e.path));
  if (gone) return `the evidence names a file that does not exist: ${code(gone.path)}`;
  if (!a.files.length) return 'it is not known which files would change';
  const blocked = pathProblem(a.files);
  if (blocked) return blocked;
  const tests = new Set([...a.existingTests, ...a.files.filter((f) => isTestFile(f) && exists(f))]);   // also one that the session did not call a test
  if (tests.size) return `an existing test would have to change: ${[...tests].map(code).join(', ')}`;
  return sizeProblem(a.estimate);
}

/** evidence: PATH:LINE of each place. */
export type Verdict = { starts: true; why: string; evidence: string[] } | { starts: false; question: string; why: string };
/** Whether it starts without a person. EXISTS: whether a path is there on the base branch. */
export function decide(a: TriageAnswer, kind: ProposalKind, exists: (path: string) => boolean): Verdict {
  const problem = problemOf(a, kind, exists);
  return problem || a.question ? { starts: false, question: a.question, why: problem || a.why } : { starts: true, why: a.why, evidence: a.evidence.map((e) => `${e.path}:${e.line}`) };
}

// ---- what is built -------------------------------------------------------------------
export const contractId = (routine: string, key: string): string => `${routine}-${key}-t01`;
/** The contract as the runner writes it. It has no verification commands: nobody would read them before they run. */
export function contractOf(a: TriageAnswer, routine: string, key: string, specPath: string): { contract: Contract; yaml: string } | { problem: string } {
  if (!a.contract) return { problem: 'there is no task contract' };
  const { goal, non_goals, acceptance, risk } = a.contract;
  const contract: Contract = { id: contractId(routine, key), goal, spec_refs: [specPath], depends_on: [], non_goals, acceptance, verification: [], risk };
  const yaml = contractYaml(contract);
  const read = parseContract(yaml, 'the task contract');
  if (read.errors.length) return { problem: read.errors.join('; ') };
  // risk is written without quotes, so a comment in it would be lost.
  return isDeepStrictEqual(read.contract, contract) ? { contract, yaml } : { problem: 'the task contract does not read back as it was written' };
}
/** Work that only adds or changes tests; any other change that keeps behavior has no test that fails without it. */
export const needsNewTest = (files: readonly string[]): boolean => files.length > 0 && files.every(isTestFile);
