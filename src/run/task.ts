// What the approved issue asks for, read from the blocks in its body.
import fs from 'node:fs';
import { isCheckFile, isManifest } from '../lib/checks.ts';
import { config, protectedMatch } from '../lib/config.ts';
import { parseContract } from '../lib/contracts.ts';
import { block, contentHash, handoffField, hasBlock, parseTestChanges, validTestChangePath, type TestChange } from '../lib/issues.ts';
import { log } from '../lib/io.ts';
import { parseGoal } from '../lib/goal.ts';
import { isKind } from '../lib/kinds.ts';
import { fcmd } from '../lib/kit.ts';
import { linesOf } from '../lib/text.ts';
import { proposalOf } from '../routines/marker.ts';
import { refuseIssue } from './handback.ts';
import { inRun, record, type Run } from './run.ts';

type Field = (key: string) => string;

/** Fills r.task and r.testChanges, or refuses the issue. */
export function readTask(r: Run): void {
  if (!hasBlock('handoff', r.body)) {
    const proposal = proposalOf(r.body);
    if (proposal) {
      refuseIssue(r, `This is a proposal of the \`${proposal.routine}\` routine, a ${proposal.kind} without ${proposal.kind === 'goal' ? 'an approved target and measurement' : 'an approved spec'}, so the ready label does not start it. `
        + `${proposal.kind === 'goal' ? 'Settle' : 'Plan'} it with \`/factory:new ${r.issue}\` in Claude Code: that makes the issue that is built.`, 'proposal_without_spec');
    }
    refuseIssue(r, `No \`factory-handoff:v1\` block. Create issues with \`${fcmd('feature')}\`, \`${fcmd('bug')}\` or \`${fcmd('goal')}\`.`, 'missing_handoff');
  }
  const handoff = block('handoff', r.body);
  const field: Field = (key) => handoffField(key, handoff);
  const kind = field('kind') || 'feature';
  if (kind === 'project') return refuseIssue(r, `This is a project, which is not built itself: \`/factory:new ${r.issue}\` in Claude Code creates the issues of its next milestone. It does not need the ready label.`, 'project_not_built');
  if (!isKind(kind)) return refuseIssue(r, 'kind must be feature, bug or goal.');
  r.task = { ...r.task, kind, doneWhen: field('done_when'), gateLevel: field('gate_level'), base: field('base_branch'), hash: field('content_sha256') };
  if (kind === 'feature') readFeature(r, field);
  else if (kind === 'bug') readBug(r, field);
  else readGoal(r);
  if (!r.task.hash || contentHash(kind, r.body) !== r.task.hash) {
    refuseIssue(r, 'The approved content changed after the issue was created (content hash mismatch). Re-approve it and recreate the issue.', 'hash_mismatch');
  }
  if (!r.task.doneWhen) refuseIssue(r, 'done_when is empty.');
  readTestChanges(r);
  if (r.task.gateLevel !== 'fast' && r.task.gateLevel !== 'full') refuseIssue(r, 'gate_level must be fast or full.');
}

const validDocPath = (p: string): boolean =>
  p !== '' && !p.startsWith('/') && !p.includes('..') && !p.startsWith('.git/') && !p.startsWith(`${config.CONTEXT_DIR}/`) && !protectedMatch(p);
const SKILLS: Record<string, string> = { 'subagent-driven': 'subagent-driven-development', native: 'executing-plans' };

function readFeature(r: Run, field: Field): void {
  for (const name of ['spec', 'plan'] as const) if (!hasBlock(name, r.body)) refuseIssue(r, `The ${name} block is missing or broken.`);
  for (const name of ['spec', 'plan'] as const) {
    const p = field(`${name}_path`);
    if (!validDocPath(p)) refuseIssue(r, `${name}_path '${p}' is empty, absolute, contains '..', is in a local-only folder, or is protected.`);
    r.task[name] = p;
  }
  r.task.execution = field('execution');
  r.task.skill = SKILLS[r.task.execution] ?? refuseIssue(r, 'execution must be subagent-driven or native.');
  const test = field('requires_test');
  if (test !== 'true' && test !== 'false') refuseIssue(r, 'requires_test must be true or false.');
  r.task.requiresTest = test === 'true';
  r.task.dependsOn = field('depends_on');
  const id = field('task_id');
  if (id) readContract(r, id, field('contract_path'));
}
function readContract(r: Run, id: string, path: string): void {
  const refuse = (why: string): never => refuseIssue(r, why, 'invalid_contract');
  if (!hasBlock('contract', r.body)) refuse('task_id is set but the task contract block is missing or broken.');
  const yaml = linesOf(block('contract', r.body)).filter((l) => !l.startsWith('```')).join('\n');
  const file = inRun(r, 'contract.yaml');
  fs.writeFileSync(file, yaml + '\n');
  const { contract, errors } = parseContract(yaml, file);
  if (!contract) return refuse(`The task contract is not valid: ${errors.slice(0, 3).map((e) => `error: ${e} `).join('')}`);
  if (contract.id !== id) refuse(`task_id \`${id}\` does not match the contract's id.`);
  r.task.contract = { id, path, yaml, content: contract };
  record(r, { contract: { ...contract, path } });
}
function readBug(r: Run, field: Field): void {
  if (!hasBlock('bug', r.body)) refuseIssue(r, 'The bug report block is missing or broken.');
  r.task.origin = field('origin_issue');
  if (!/^[0-9]*$/.test(r.task.origin)) refuseIssue(r, 'origin_issue must be an issue number.');
  r.task.skill = 'systematic-debugging';
}

function readGoal(r: Run): void {
  if (!hasBlock('goal', r.body)) refuseIssue(r, 'The goal block is missing or broken.');
  const goal = parseGoal(block('goal', r.body));
  if ('problem' in goal) return refuseIssue(r, `The goal is not valid: ${goal.problem}.`, 'invalid_goal');
  r.task.goal = goal;
  r.task.skill = 'systematic-debugging';
  // Work on a number often changes no behavior that a new test could show: the checks of the goal, the
  // existing tests and the measurement itself judge it.
  r.task.requiresTest = false;
}

/** The existing tests that the human allowed this issue to change. */
function readTestChanges(r: Run): void {
  if (!hasBlock('tests', r.body)) return;
  const refuse = (why: string): never => refuseIssue(r, why, 'invalid_test_changes');
  const { changes, problems } = parseTestChanges(block('tests', r.body));
  if (problems.length) refuse(`The "Tests that may change" list must hold only lines of the form - \`path\`: reason (${problems[0]}).`);
  const bad = changes.find((c) => !validTestChangePath(c.path));
  if (bad) refuse(`"Tests that may change" names \`${bad.path}\`, which is not a relative test file path (TEST_FILE_REGEX) nor a file that configures the checks (CHECK_GLOBS).`);
  r.testChanges = changes;
  record(r, { tests_may_change: [...changes] });
  if (!config.TESTS_ARE_LOAD_BEARING) log('TESTS_ARE_LOAD_BEARING=false: every existing test may change; the issue\'s list is informational');
}
/** What the human allows for this existing file; undefined when it may not change. */
export const testChangeOf = (r: Run, file: string): TestChange | undefined => r.testChanges.find((c) => c.path === file);
export const decidesChecks = (file: string): boolean => isCheckFile(file) || isManifest(file);
