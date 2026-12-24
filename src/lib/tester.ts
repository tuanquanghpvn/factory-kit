// The tester: its settings, what it reports, and how that is shown. src/run/tester.ts runs it.
import { config } from './config.ts';
import { parseJson } from './files.ts';
import { cleanText } from './reviewers.ts';
import { inertLine, lastJsonBlock, plural, quote } from './text.ts';

/** The skill of the repository that turns the tester on, and says how to use the app. */
export const TESTER_SKILL = '.claude/skills/verify';

// ---- settings --------------------------------------------------------------------------
const RULE = /^([A-Za-z_][A-Za-z0-9_.-]*(?:\*)?)(?:\(([^()]*)\))?(?:\s+|$)/;
const NEVER = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'];

/** The permission rules in TESTER_TOOLS, or what is wrong with them. A rule can hold spaces in its
 *  parentheses. */
export function testerRules(text = config.TESTER_TOOLS): string[] | { problem: string } {
  const rules: string[] = [];
  for (let rest = text.trim(); rest;) {
    const m = RULE.exec(rest);
    if (!m) return { problem: `TESTER_TOOLS: no permission rule at '${rest.slice(0, 40)}' (write rules such as Bash(curl:*) or mcp__playwright, separated by spaces)` };
    const [all, tool = '', what] = m;
    if (NEVER.includes(tool)) return { problem: `TESTER_TOOLS: the tester never gets ${tool}` };
    if (tool === 'Bash' && !/^[^\s:*]/.test(what ?? '')) return { problem: 'TESTER_TOOLS: a Bash rule names the command it allows, such as Bash(curl:*)' };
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
}

const untried = (number: number, criterion: string, reason: string): Tried =>
  ({ number, criterion, result: 'could_not_check', saw: '', steps: [], expected: '', actual: '', reason });
export const allUntried = (criteria: readonly string[], reason: string): Tried[] => criteria.map((c, i) => untried(i + 1, c, reason));

/** The result for each criterion, from the last fenced json block of the reply. Null when that is not
 *  what was asked for: also for a failure that nobody could reproduce from it. */
export function readTried(reply: string, criteria: readonly string[]): Tried[] | null {
  const given = (parseJson(lastJsonBlock(reply)) as { criteria?: unknown } | null)?.criteria;
  if (!Array.isArray(given)) return null;
  const text = (v: unknown, max = 1000): string => (typeof v === 'string' ? cleanText(v, max).trim() : '');
  const read: Tried[] = [];
  for (const g of given as (Record<string, unknown> | null)[]) {
    const result = g?.['result'];
    if (!g || !Number.isInteger(g['number']) || (result !== 'pass' && result !== 'fail' && result !== 'could_not_check')) return null;
    const number = g['number'] as number;
    const steps = Array.isArray(g['steps']) ? g['steps'].slice(0, 20).map((s) => text(s, 500)).filter(Boolean) : [];
    const t: Tried = { number, criterion: criteria[number - 1] ?? '', result, saw: text(g['saw']), steps, expected: text(g['expected']), actual: text(g['actual']), reason: text(g['reason']) };
    if (result === 'fail' && !(steps.length && t.expected && t.actual)) return null;
    read.push(t);
  }
  // Of two results for one criterion the failure counts.
  return criteria.map((c, i) => {
    const own = read.filter((t) => t.number === i + 1);
    return own.find((t) => t.result === 'fail') ?? own.at(-1) ?? untried(i + 1, c, 'the tester said nothing about it');
  });
}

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
const failure = (t: Tried): string => [`### Criterion ${t.number}`, quote(t.criterion), 'Steps to reproduce:', quote(t.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')),
  'Expected:', quote(t.expected), 'Actual:', quote(t.actual)].join('\n\n');

/** What goes back to the agent. */
export const trialFeedback = (t: Trial, report: string): string => [
  `A tester used the running app at commit \`${t.sha.slice(0, 12)}\` as a person would. It judges by the approved input only, and did not see your account.`,
  ...(t.problem ? [t.problem] : ['These acceptance criteria failed:', ...having(t, 'fail').map(failure)]),
  `Its whole report is in \`${report}\`. What passed must keep working: it tries everything again.`,
].join('\n\n');

/** The whole report, for the agent and the verifier. */
export const trialMarkdown = (t: Trial): string => [
  `# What a tester saw at commit ${t.sha}`, `${trialLine(t)}.`, ...(t.problem ? [t.problem] : []),
  ...t.tried.map((x) => (x.result === 'fail' ? `${failure(x)}\n\nResult: fail`
    : `### Criterion ${x.number}\n\n${quote(x.criterion)}\n\nResult: ${x.result}\n\n${quote(x.result === 'pass' ? x.saw : x.reason)}`)),
].join('\n\n') + '\n';

/** The section of the pull request. What agents wrote is one inert line each, about 20000 characters in all. */
export function trialForPr(t: Trial): string {
  const line = (x: Tried): string => {
    const said = x.result === 'pass' ? x.saw : x.result === 'fail' ? x.actual : x.reason;
    return `- **${x.result.replaceAll('_', ' ')}**: ${inertLine(x.criterion, 300)}${said ? `<br>${x.result === 'could_not_check' ? 'Why' : 'Seen'}: ${inertLine(said, 300)}` : ''}`;
  };
  const shown = t.tried.slice(0, 30);
  return ['## Tried in the running app',
    `A fresh Claude session ${t.withApp ? 'used the running app' : 'used it'} at \`${t.sha.slice(0, 12)}\` as a person would, as the repository's \`verify\` skill says. ${trialLine(t)}.`,
    [...shown.map(line), ...(t.tried.length > shown.length ? [`- ... and ${t.tried.length - shown.length} more in the run's logs`] : [])].join('\n'),
    ...(t.screenshots ? [`${plural(t.screenshots, 'screenshot')} in the run's folder on the machine that ran it.`] : []),
  ].join('\n\n');
}
