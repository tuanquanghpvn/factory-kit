// Checks one finding of a routine before its issue exists: a new read-only session looks at it in the code, and the
// runner decides by its answer. What goes wrong here waits for a person.
import { config, protectedGlobs } from '../lib/config.ts';
import { featureBody } from '../lib/feature-body.ts';
import { utc } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { finishedBody } from '../lib/issues.ts';
import { kitFile } from '../lib/kit.ts';
import { git } from '../lib/proc.ts';
import { cleanControls, fence, oneLine, render } from '../lib/text.ts';
import { EVIDENCE, type Workplace } from './collect.ts';
import type { ProposalKind, Routine } from './file.ts';
import { CHECKED_BY, markOf, proposalText, startedOverview, type Proposal } from './proposals.ts';
import type { RoutineRun } from './record.ts';
import { askReadOnly, NO_TOOLS } from './session.ts';
import { contractId, contractOf, decide, mostOf, needsNewTest, pathProblem, readTriage, type TriageAnswer, type Verdict } from './triage-answer.ts';

// The values only show the shape: they are those that wait.
const FORMAT = {
  real: false, checkable: false, user_visible: true, behavior_kept: false,
  question: 'Empty, or the one thing that only a person can decide.', why: 'One or two sentences for a person.',
  evidence: [{ path: 'folder/file', line: 12, what: 'What is there.' }], files: ['folder/file'], existing_tests: [],
  estimate: { code: 0, tests: 0, deleted: 0 },
};
const FEATURE_FORMAT = {
  spec: 'Markdown', plan: 'Markdown',
  contract: { goal: 'One sentence.', non_goals: ['What stays as it is.'], acceptance: ['What can be checked when it is done.'], risk: 'low' },
};
function formatOf(kind: ProposalKind): string {
  const { behavior_kept, ...both } = FORMAT;
  return JSON.stringify(kind === 'feature' ? { ...FORMAT, ...FEATURE_FORMAT } : both, null, 2);
}
const limitsText = (): string => [
  `- Size: at most ${mostOf(config.MAX_CHANGED_LINES)} changed lines of code, ${mostOf(config.MAX_TEST_LINES)} of tests, and ${mostOf(config.MAX_DELETED_LINES)} in files that are deleted whole.`,
  `- Protected files: \`${protectedGlobs()}\``,
  `- Files that decide the checks: \`${config.CHECK_GLOBS}\``,
  `- Test files are those whose path matches \`${config.TEST_FILE_REGEX}\``,
].join('\n');

export function triagePrompt(kind: ProposalKind, w: Workplace, p: Proposal): string {
  const finding = [`# ${p.title}`, proposalText(p), ...(kind === 'bug' ? [`### Done when\n\n${p.doneWhen}`] : [])].join('\n\n');
  return render(kitFile('prompts/triage.md'), {
    KIND: kind, BASE_BRANCH: w.base, SHA: w.sha.slice(0, 12), EVIDENCE: `${config.CONTEXT_DIR}/${EVIDENCE}`, LIMITS: limitsText(), FORMAT: formatOf(kind),
    FINDING: fence(finding, '', Infinity),   // last: nothing in it is replaced
  });
}

/** What git has at PATH on the base branch: blob (a file), tree (a folder), commit (a submodule), or '' for nothing. Null
 *  when git cannot tell. Not what only lies in the worktree. */
function onBase(w: Workplace, path: string): string | null {
  const listed = git(['--literal-pathspecs', 'ls-tree', w.sha, '--', path], w.dir);
  return listed ? /^\d+ (\w+) /.exec(listed)?.[1] ?? null : listed;
}

export const waits = (why: string): Verdict => ({ starts: false, question: '', why });
const unfinished = (why: string): Triaged => ({ verdict: waits(`triage did not finish: ${why}`), answer: null });

/** usageLimit: there is no verdict, and the look has to end. */
export type Triaged = { verdict: Verdict; answer: TriageAnswer | null } | { usageLimit: string };
/** Whether this finding starts without a person. NTH: which one of the look it is, from 1. */
export async function triage(r: Routine, run: RoutineRun, w: Workplace, p: Proposal, nth: number): Promise<Triaged> {
  const said = await askReadOnly(r, run, w, `triage-${nth}`, triagePrompt(r.kind, w, p), NO_TOOLS);
  if (!('reply' in said)) {
    if (said.outcome === 'usage_limit') return { usageLimit: said.why };
    if (said.said) log(`  triage: ${said.why}: ${cleanControls(oneLine(said.said))}`);   // not in the reason, which stands in the issue and the news
    return unfinished(said.why);
  }
  const answer = readTriage(said.reply, r.kind);
  if (!answer) return unfinished('its answer is not valid');
  const found = new Map([...new Set([...answer.evidence.map((e) => e.path), ...answer.files])].map((path) => [path, onBase(w, path)]));
  if ([...found.values()].includes(null)) return unfinished('git could not read the base branch');
  const verdict = decide(answer, r.kind, (path) => found.get(path) === 'blob');
  const folder = answer.files.find((path) => !['blob', ''].includes(found.get(path) ?? ''));
  return { verdict: verdict.starts && folder ? waits(`\`${folder}\` is a folder, so it is not known which files would change`) : verdict, answer };
}

/** The issue of a finding of kind feature that starts, built from what triage wrote. A problem: it waits. */
export function triagedFeatureBody(p: Proposal, r: Pick<Routine, 'name' | 'kind'>, base: string, answer: TriageAnswer, verdict: Verdict): { body: string } | { problem: string } {
  if (!verdict.starts) return { problem: verdict.question || verdict.why };
  const name = `${utc().slice(0, 10)}-${contractId(r.name, p.key)}`;
  const [spec, plan] = [`docs/superpowers/specs/${name}-design.md`, `docs/superpowers/plans/${name}.md`];
  const blocked = pathProblem([spec, plan]);
  if (blocked) return { problem: blocked };
  const made = contractOf(answer, r.name, p.key, spec);
  if ('problem' in made) return made;
  const evidence = answer.evidence.map((e) => `- \`${e.path}:${e.line}\`: ${e.what}`).join('\n');
  const body = featureBody({
    title: p.title, overview: `${startedOverview(p, r, verdict)}\n\n**Evidence**\n${evidence}`,
    spec: { path: spec, text: answer.spec }, plan: { path: plan, text: answer.plan }, contract: { contract: made.contract, path: plan }, doneWhen: '',
    gate: 'full', execution: 'native', requiresTest: needsNewTest(answer.files), terms: { base, tests: [] }, handoff: { checked_by: CHECKED_BY },
  });
  return 'problem' in body ? body : finishedBody(`${body.body.trimEnd()}\n\n${markOf(p, r)}\n`, 'feature');
}
