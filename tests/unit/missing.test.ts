import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allMissing, missingIn, refusedAsMissing } from '../../src/run/missing.ts';

test('the block of the agent: only its two kinds, without secrets', () => {
  const reply = 'x\nFACTORY_MISSING: begin\n- information: the error rate, in the logs\n- Permission: aws logs tail, token=abcdefgh\n- other: x\nplain\nFACTORY_MISSING: end\n';
  assert.deepEqual(missingIn(reply), [
    { kind: 'information', what: 'the error rate, in the logs', by: 'agent' },
    { kind: 'permission', what: 'aws logs tail, token=[REDACTED]', by: 'agent' },
  ]);
  assert.deepEqual(missingIn('- information: outside a block'), []);
});
test('a refused command is named by its program only', () => {
  const what = (command: string): string => refusedAsMissing([{ tool_name: 'Bash', tool_input: { command } }])[0]!.what;
  assert.equal(what('aws logs tail /prod/api --since 1h'), 'Bash: aws logs tail');
  assert.equal(what('cd /x/y && AWS_PROFILE=p psql "postgres://u:pw@h/db"'), 'Bash: psql');
  assert.equal(what('"$X" y'), 'Bash');
  assert.deepEqual(refusedAsMissing([{ tool_name: 'mcp__sentry__get_issue', tool_input: { id: 1 } }]), [{ kind: 'permission', what: 'mcp__sentry__get_issue', by: 'runner' }]);
});
test('each once, and what the agent said first', () => {
  const one = { kind: 'permission', what: 'x', by: 'agent' } as const;
  assert.deepEqual(allMissing([one], [{ ...one, by: 'runner' }]), [one]);
  assert.equal(allMissing([], Array.from({ length: 50 }, (_, i) => ({ ...one, what: String(i) }))).length, 20);
});
