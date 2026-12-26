import './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failing } from '../../src/run/base-check.ts';

test('what a verdict that is not green is called: its gates, or else its status', () => {
  assert.equal(failing('FACTORY_GATES: level=full status=RED passed=1 failed=2 failing=lint,test skipped=none misconfigured=none'), 'lint,test');
  assert.equal(failing('FACTORY_GATES: level=full status=MISCONFIGURED passed=2 failed=0 failing=none skipped=test misconfigured=test'), 'test');
  assert.equal(failing('FACTORY_GATES: level=full status=RED passed=0 failed=0 failing=none skipped=none misconfigured=none'), 'RED');
  assert.equal(failing('FACTORY_GATES: level=full status=RED'), 'RED');
});
