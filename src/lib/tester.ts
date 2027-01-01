// The tester: its settings, what it reports, and how that is shown. src/run/tester.ts runs it.
import { config } from './config.ts';
import { parseJson } from './files.ts';
import type { Picture } from './pictures.ts';
import { cleanText } from './reviewers.ts';
import { fence, inertLine, lastJsonBlock, plural } from './text.ts';

/** The skill of the repository that turns the tester on, and says how to use the app. */
export const TESTER_SKILL = '.claude/skills/verify';

// ---- settings --------------------------------------------------------------------------
const RULE = /^([A-Za-z_][A-Za-z0-9_.-]*(?:\*)?)(?:\(([^()]*)\))?(?:\s+|$)/;
const NEVER = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'];

/** The permission rules in TESTER_TOOLS, or in another SETTING for a role that only looks, or what is wrong with
 *  them. A rule can hold spaces in its parentheses. */
export function testerRules(text = config.TESTER_TOOLS, setting = 'TESTER_TOOLS', who = 'the tester'): string[] | { problem: string } {
  const rules: string[] = [];
  for (let rest = text.trim(); rest;) {
    const m = RULE.exec(rest);
    if (!m) return { problem: `${setting}: no permission rule at '${rest.slice(0, 40)}' (write rules such as Bash(curl:*) or mcp__playwright, separated by spaces)` };
    const [all, tool = '', what] = m;
    if (NEVER.includes(tool)) return { problem: `${setting}: ${who} never gets ${tool}` };
    if (tool === 'Bash' && !/^[^\s:*]/.test(what ?? '')) return { problem: `${setting}: a Bash rule names the command it allows, such as Bash(curl:*)` };
    rules.push(all.trim());
    rest = rest.slice(all.length);
  }
  return rules;
}
/** The first problem with the tester's settings, or null. Nothing else matters when it is off. */
export function testerProblem(): string | null {
  if (config.TESTER === 'off') return null;
  if (config.TESTER !== 'auto') return `TESTER must be auto or off, not '${config.TESTER}'`;
  const rules = testerRules();
  return Array.isArray(rules) ? null : rules.problem;
}

// ---- what it reports -------------------------------------------------------------------
export type Result = 'pass' | 'fail' | 'could_not_check';
export interface Tried {
  number: number; criterion: string; result: Result;
  saw: string;                                        // pass: what showed it
  steps: string[]; expected: string; actual: string;  // fail
  reason: string;                                     // could_not_check
}
/** One try of the whole change. */
export interface Trial {
  sha: string; withApp: boolean;
  problem: string;   // the app does not start, and that is this change's fault; else ''
  tried: Tried[]; screenshots: number;
  pictures?: Picture[];   // of the screenshots, those that show what people see now; not in older reports
}

const untried = (number: number, criterion: string, reason: string): Tried =>
  ({ number, criterion, result: 'could_not_check', saw: '', steps: [], expected: '', actual: '', reason });
export const allUntried = (criteria: readonly string[], reason: string): Tried[] => criteria.map((c, i) => untried(i + 1, c, reason));

/** The result for each criterion, from the last fenced json block of the reply; null without a list of
 *  them. Each entry is read by itself. One that is not valid (no such criterion, or a failure that nobody
 *  could reproduce from it) leaves its criterion unchecked. `valid`: no need to ask again, since every
 *  entry is, or there is a failure to go back with. */
export function readTried(reply: string, criteria: readonly string[]): { tried: Tried[]; valid: boolean } | null {
  const given = (parseJson(lastJsonBlock(reply)) as { criteria?: unknown } | null)?.criteria;
  if (!Array.isArray(given)) return null;
  const text = (v: unknown, max = 1000): string => (typeof v === 'string' ? cleanText(v, max).trim() : '');
  const read: Tried[] = [];
  const invalid = new Set<number>();   // 0: not even a criterion
  for (const g of given as (Record<string, unknown> | null)[]) {
    const number = typeof g === 'object' && g !== null && Number.isInteger(g['number']) ? g['number'] as number : 0;
    const criterion = criteria[number - 1];
    if (!g || criterion === undefined) { invalid.add(0); continue; }
    const result = g['result'];
    const steps = (Array.isArray(g['steps']) ? g['steps'] : [g['steps']]).slice(0, 20).map((s) => text(s, 500)).filter(Boolean);
    const [expected, actual] = [text(g['expected']), text(g['actual'])];
    if (result === 'pass' || result === 'could_not_check' || (result === 'fail' && steps.length && expected && actual)) {
      read.push({ number, criterion, result, saw: text(g['saw']), steps, expected, actual, reason: text(g['reason']) });
    } else invalid.add(number);
  }
  const tried = criteria.map((c, i) => {
    const own = read.filter((t) => t.number === i + 1);
    // Of several results for one criterion the failure counts, and no pass next to one that is not valid.
    return own.find((t) => t.result === 'fail')
      ?? (invalid.has(i + 1) ? untried(i + 1, c, 'what the tester said about it was not valid') : own.at(-1) ?? untried(i + 1, c, 'the tester said nothing about it'));
  });
  return { tried, valid: !invalid.size || tried.some((t) => t.result === 'fail') };
}

/** What still counts when the app ended by itself while the tester used it: no pass, since something else
 *  may have answered. */
export const triedUntilItEnded = (tried: readonly Tried[], code: number): Tried[] => tried.map((t) =>
  (t.result === 'pass' ? untried(t.number, t.criterion, `the app ended by itself while the tester used it (exit code ${code})`)
    : t.result === 'fail' ? { ...t, actual: `${t.actual}\n(The app ended by itself meanwhile, with exit code ${code}.)` } : t));

const having = (t: Trial, result: Result): Tried[] => t.tried.filter((x) => x.result === result);
export type TrialResult = 'pass' | 'fail' | 'partly' | 'could_not_check';
/** partly: nothing failed, and some could not be checked. */
export function trialResult(t: Trial): TrialResult {
  if (t.problem || having(t, 'fail').length) return 'fail';
  const open = having(t, 'could_not_check').length;
  return !open ? 'pass' : open === t.tried.length ? 'could_not_check' : 'partly';
}

/** "3 of 4 acceptance criteria passed, 1 could not be checked" */
export function trialLine(t: Trial): string {
  const [failed, open] = [having(t, 'fail').length, having(t, 'could_not_check').length];
  return `${having(t, 'pass').length} of ${plural(t.tried.length, 'acceptance criterion', 'acceptance criteria')} passed`
    + (failed ? `, ${failed} failed` : '') + (open ? `, ${open} could not be checked` : '');
}

// ---- as Markdown -----------------------------------------------------------------------
// What others wrote is in code blocks: exact for who repeats a step, and without effect in a comment.
const shown = (text: string): string => fence(text, 'text');
const failure = (t: Tried): string => [`### Criterion ${t.number}`, shown(t.criterion), 'Steps to reproduce:', shown(t.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')),
  'Expected:', shown(t.expected), 'Actual:', shown(t.actual)].join('\n\n');

/** The failures, whole ones, in at most about 20000 characters: they also go in a comment. */
function failures(t: Trial): string[] {
  const all = having(t, 'fail').map(failure);
  let size = 0;
  const some = all.filter((f, i) => (size += f.length) <= 20_000 || i === 0);
  return ['These acceptance criteria failed:', ...some, ...(all.length > some.length ? [`... and ${all.length - some.length} more failed: see the report.`] : [])];
}

/** What goes back to the agent, and to the human when no round is left. */
export const trialFeedback = (t: Trial, report: string): string => [
  `A tester used the running app at commit \`${t.sha.slice(0, 12)}\` as a person would. It judges by the approved input only, and did not see your account.`,
  ...(t.problem ? [t.problem] : failures(t)),
  `Its whole report is in \`${report}\`. What passed must keep working: it tries everything again.`,
].join('\n\n');

/** The whole report, for the agent and the verifier. */
export const trialMarkdown = (t: Trial): string => [
  `# What a tester saw at commit ${t.sha}`, `${trialLine(t)}.`, ...(t.problem ? [t.problem] : []),
  ...t.tried.map((x) => (x.result === 'fail' ? `${failure(x)}\n\nResult: fail`
    : `### Criterion ${x.number}\n\n${shown(x.criterion)}\n\nResult: ${x.result}\n\n${shown(x.result === 'pass' ? x.saw : x.reason)}`)),
].join('\n\n') + '\n';

/** The section of the pull request. What agents wrote is one inert line each, about 20000 characters in all.
 *  PICTURES: those that GitHub can show, as Markdown. */
export function trialForPr(t: Trial, pictures = ''): string {
  const line = (x: Tried): string => {
    const said = x.result === 'pass' ? x.saw : x.result === 'fail' ? x.actual : x.reason;
    return `- **${x.result.replaceAll('_', ' ')}**: ${inertLine(x.criterion, 300)}${said ? `<br>${x.result === 'could_not_check' ? 'Why' : 'Seen'}: ${inertLine(said, 300)}` : ''}`;
  };
  const some = t.tried.slice(0, 30);
  return ['## Tried in the running app',
    `A fresh Claude session ${t.withApp ? 'used the running app' : 'used it'} at \`${t.sha.slice(0, 12)}\` as a person would, as the repository's \`verify\` skill says. ${trialLine(t)}.`,
    [...some.map(line), ...(t.tried.length > some.length ? [`- ... and ${t.tried.length - some.length} more in the run's logs`] : [])].join('\n'),
    ...(pictures ? [pictures] : []),
    ...(t.screenshots ? [`${plural(t.screenshots, 'screenshot')} in the run's folder on the machine that ran it.`] : []),
  ].join('\n\n');
}
