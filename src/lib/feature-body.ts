// The body of a feature issue, from texts: of a human's files (factory-feature) or of a routine.
import { contractYaml, type Contract } from './contracts.ts';
import { addTestChanges, asDocText, fillTemplate, markerProblem, readIssueTemplate, testChangesBlock, testsForPeople } from './issues.ts';
import { BLOCK } from './kit.ts';
import { handoffBlock, overviewSection, type Terms } from './new-issue.ts';
import { chomp, oneLine } from './text.ts';

export interface FeatureParts {
  title: string;
  overview: string;    // for people, without a heading, or ''
  spec: { path: string; text: string };   // the paths are those in the pull request
  plan: { path: string; text: string };
  contract: { contract: Contract; path: string } | null;
  doneWhen: string;    // '': the acceptance criteria of the contract
  gate: 'fast' | 'full';
  execution: 'subagent-driven' | 'native';
  requiresTest: boolean;
  terms: Terms;
  handoff?: Record<string, string>;   // more fields of the handoff block, a line each
}

const contractSection = (contract: Contract, file: string): string => `## Task contract

\`${contract.id}\` in \`${file}\`. The verifier checks each acceptance criterion; the runner runs each verification command.

${BLOCK.contract[0]}
\`\`\`yaml
${contractYaml(contract)}\`\`\`
${BLOCK.contract[1]}`;

interface Glance { doneWhen: string; given: boolean; contract: Contract | null; settings: string; needsTest: string; tests: string }
/** What a person has to know to approve the issue. */
function atAGlance({ doneWhen, given, contract, settings, needsTest, tests }: Glance): string {
  const items = (list: readonly string[]): string => list.map((x) => `- ${x}`).join('\n');
  const acceptance = contract ? items(contract.acceptance) : '';
  return [
    `**Done when**\n${acceptance && !given ? acceptance : `- ${doneWhen}`}`,
    ...(acceptance && given ? [`**Acceptance (task contract)**\n${acceptance}`] : []),
    ...(contract?.non_goals.length ? [`**Not in scope**\n${items(contract.non_goals)}`] : []),
    (contract ? `**Risk:** ${contract.risk} · **Depends on:** ${contract.depends_on.join(', ') || 'none'} · ` : '') + settings,
    `**New test required:** ${needsTest}`,
    tests,
  ].join('\n\n');
}

/** What is wrong with more fields for a handoff block that has FIELDS: the first line of a name is the one that is read. */
function handoffProblem(more: Record<string, string>, fields: Record<string, string>): string {
  for (const [key, value] of Object.entries(more)) {
    if (!/^[a-z_]+$/.test(key) || /[\r\n]/.test(value)) return `handoff field ${oneLine(key)} is not a name with a value on one line`;
    if (Object.hasOwn(fields, key) || ['content_sha256', 'created_at'].includes(key)) return `handoff field ${key} is set already`;
  }
  return '';
}

/** Without its hash, which finishedBody fills in, so that a caller can add to it. */
export function featureBody(p: FeatureParts): { body: string } | { problem: string } {
  const [spec, plan] = [asDocText(p.spec.text), asDocText(p.plan.text)];
  const contract = p.contract?.contract ?? null;
  const problem = markerProblem(p.spec.path, spec) || markerProblem(p.plan.path, plan) || markerProblem('overview', p.overview)
    || (contract && markerProblem(`task contract ${contract.id}`, contractYaml(contract)));
  if (problem) return { problem };
  // The layout comes from templates/issue-feature.md (or its override in the data folder); the handoff
  // block, the spec and plan between their markers, and the hash do not.
  const template = readIssueTemplate('issue-feature.md', ['HANDOFF', 'SPEC', 'PLAN']);
  if ('problem' in template) return template;

  const { gate, execution, terms } = p;
  const doneWhen = oneLine(p.doneWhen || (contract?.acceptance.join('; ') ?? ''));
  const needsTest = p.requiresTest ? 'yes' : 'no (no behavior change)';
  const section = p.contract ? contractSection(p.contract.contract, p.contract.path) : '';
  const tests = testChangesBlock(terms.tests);
  const fields = {
    kind: 'feature', spec_path: p.spec.path, plan_path: p.plan.path, done_when: doneWhen, gate_level: gate, execution,
    requires_test: String(p.requiresTest), base_branch: terms.base,
    ...(p.contract ? { task_id: p.contract.contract.id, depends_on: p.contract.contract.depends_on.join(','), contract_path: p.contract.path } : {}),
  };
  const wrong = handoffProblem(p.handoff ?? {}, fields);
  if (wrong) return { problem: wrong };
  const filled = fillTemplate(template.text, {
    HANDOFF: handoffBlock({ ...fields, ...p.handoff }),
    SPEC: `${BLOCK.spec[0]}\n${spec}${BLOCK.spec[1]}`,
    PLAN: `${BLOCK.plan[0]}\n${plan}${BLOCK.plan[1]}`,
    TITLE: oneLine(p.title), DONE_WHEN: doneWhen, GATE: gate, EXECUTION: execution, REQUIRES_TEST: needsTest,
    BASE_BRANCH: terms.base, SPEC_PATH: p.spec.path, PLAN_PATH: p.plan.path, TESTS: tests, CONTRACT: section,
    OVERVIEW: overviewSection(p.overview),
    AT_A_GLANCE: chomp(atAGlance({
      doneWhen, given: p.doneWhen !== '', contract, needsTest, tests: testsForPeople(terms.tests),
      settings: `**Gate:** ${gate} · **Execution:** ${execution} · **Base:** ${terms.base}`,
    })),
  });
  // A template without {{TESTS}} or {{CONTRACT}} (an override from before contracts) gets them at the end.
  const missing = section && !filled.split('\n').includes(BLOCK.contract[0]) ? `\n${section}\n` : '';
  return { body: addTestChanges(filled, tests) + missing };
}
