// What the judges of a run and the readers of its pull request are told about who approved the task.
import { data, git, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/lib/config.ts';
import { inKit } from '../../src/lib/kit.ts';
import { askHuman, mergeVerdict, questions } from '../../src/lib/reviewers.ts';
import { reviewText } from '../../src/code-review/findings.ts';
import type { Review } from '../../src/code-review/record.ts';
import { prompt } from '../../src/run/agent.ts';
import { newRun, type Run } from '../../src/run/run.ts';
import { writeNotes } from '../../src/run/rules.ts';
import { stillOpenSection } from '../../src/run/summary.ts';

loadConfig();
git(repo, 'commit', '-q', '--allow-empty', '-m', 'x');
const JUDGES = ['review-change.md', 'review-change-claude.md', 'verify-feature.md', 'verify-bug.md', 'try-app.md'];
const run = (by: Partial<Run> | null = null): Run => {
  const r = newRun(true);
  r.worktree = repo;
  if (by) Object.assign(r, by, { task: { ...r.task, checkedByTriage: true } });
  return r;
};
const told = (r: Run, template: string): string => fs.readFileSync(prompt(r, template, 'p.md', {}), 'utf8');
const words = (text: string): string => text.replace(/\s+/g, ' ');

test('a task that a person approved is called approved, as before', () => {
  for (const name of JUDGES) {
    const text = told(run(), name);
    assert.ok(!/checked by triage|No person|\{\{(APPROVED_|TASK_)/.test(text), name);
    if (name !== 'try-app.md') assert.match(text, /^- `in_task`: `true` when the approved task itself is the cause, or does not decide what is right: the$/m, name);
  }
  assert.match(told(run(), 'review-change.md'), /\. Approved: work that follows it is not a deviation\. The task can still be\n  wrong \(see `in_task` below\)\.\n/);
  assert.match(told(run(), 'try-app.md'), /^- What was approved, binding: /m);
});
test('one that nobody but triage checked: no judge is told that it is approved, and a doubt about it is worth a finding', () => {
  for (const name of JUDGES) {
    const text = words(told(run({ triaged: true }), name));
    assert.ok(!/approved (task|input)|Approved:|What was approved,|\{\{(APPROVED_|TASK_)/.test(text), name);
    if (name !== 'try-app.md') assert.ok(text.includes('No person approved this task. It is the task all the same, but a doubt about the task itself is worth a finding.'), name);
  }
  for (const name of ['review-change.md', 'review-change-claude.md']) assert.ok(words(told(run({ triaged: true }), name)).includes('Written and checked by triage (no person approved it): work that follows it'), name);
  assert.ok(words(told(run({ triaged: true }), 'try-app.md')).includes('What was written and checked by triage (no person approved it), binding: '));
});
test('the round of a review is not told that the task was approved either', () => {
  assert.ok(words(told(run(), 'address-review.md')).includes('the approved task and what a person wrote win over it'));
  const text = words(told(run({ triaged: true }), 'address-review.md'));
  assert.ok(text.includes('the task and what a person wrote win over it') && text.includes('or contradicts the task (spec'), text);
  assert.ok(!text.includes('approved task'), text);
});
test('when a person may have approved it too, nobody is told that none did', () => {
  for (const by of [{}, { approvalKnown: false }]) for (const name of JUDGES) assert.ok(!/no person approved/i.test(told(run(by), name)), name);
  assert.ok(words(told(run({ approvalKnown: false }), 'review-change.md')).includes('(whether a person approved it is not known here)'));
});
test('an older copy of a prompt that says approved is corrected', () => {
  for (const name of ['review-change.md', 'try-app.md', 'verify-feature.md']) {
    const copy = path.join(data, 'prompts', name);
    try {
      write(copy, 'What was approved, binding.\n');
      assert.match(told(run({ triaged: true }), name), /^What the issue asks for was written and checked by triage \(no person approved it\)\..*does not hold.*\n\nWhat was approved, binding\.\n$/, name);
      assert.equal(told(run(), name), 'What was approved, binding.\n');
    } finally { fs.rmSync(copy, { force: true }); }
  }
});
test('the pull request asks about the task that triage checked, not about an approved one', () => {
  const open = (r: Run, task: string): string => {
    r.verdict = { result: 'spec_question', report: 'Hm.', findings: null, question: '', summary: '' };
    mergeVerdict(r.reviewers.store, 1, [], 'Up or down?', task);
    askHuman(r.reviewers.store, questions(r.reviewers.store, 'asked').map((f) => f.id).concat('F1'));
    return stillOpenSection(r);
  };
  const [plain, triaged] = [open(run(), 'approved task'), open(run({ triaged: true }), 'task checked by triage')];
  assert.match(plain, /\*\*Waits for your answer:\*\* the approved task itself causes this/);
  assert.match(triaged, /\*\*Waits for your answer:\*\* the task checked by triage itself causes this/);
  for (const text of [plain, triaged]) assert.ok(text.includes('\n> Up or down?') && !text.includes('### Question'), text);   // in its own words: no heading
  assert.ok(!triaged.includes('approved'), triaged);
});
test('a code review says which spec it checked against, and who checked that', () => {
  const review = { id: 'x', headSha: 'a'.repeat(40), readOnly: '', gatesLine: 'g', specIssue: '7', specFrom: '' } as Partial<Review> as Review;
  const text = (more: Partial<Review>): string => reviewText({ ...review, ...more }, { summary: '', findings: [] }, { verdict: '' });
  assert.ok(text({}).includes('Checked against the approved spec of #7.'));
  assert.ok(text({ specFrom: 'written and checked by triage (no person approved it)' }).includes('Checked against the spec of #7, written and checked by triage (no person approved it).'));
  assert.ok(text({ specIssue: '' }).includes('No approved spec: checked against the PR description.'));
});
test('what is read without knowing who approved the task does not say that somebody did', () => {
  for (const name of ['partials/review-guide.md', 'code-review-codex.md', 'code-review.md', 'code-review-skill.md', 'partials/code-review-inputs.md', 'partials/code-review-points.md', 'partials/code-review-reply.md']) assert.ok(!/approved/i.test(fs.readFileSync(inKit('prompts', name), 'utf8')), name);
});
test('the verifier is not told that the input was approved where only triage checked it, also with tests that may change', () => {
  const note = (r: Run): string => {
    r.testChanges = [{ path: 'tests/a.test.js', reason: 'x' }];
    writeNotes(r);
    return JSON.stringify([r.notes.testRule, r.notes.lockedTestRule, r.notes.testChanges]);
  };
  assert.ok(note(run()).includes('behavior that the approved input changes') && note(run()).includes('which the approved issue allows'));
  assert.ok(note(run({ triaged: true })).includes('behavior that the input changes') && !note(run({ triaged: true })).includes('approved'), note(run({ triaged: true })));
});
