const test = require('node:test');
const assert = require('node:assert');
const { auditLine } = require('../src/audit.js');
test('time, action, email', () => {
  assert.strictEqual(auditLine(new Date('2030-01-02T03:04:05Z'), 'login', 'ann@example.com'), '2030-01-02T03:04:05Z login ann@example.com');
});
test('no fractions of a second, and in UTC', () => {
  assert.strictEqual(auditLine(new Date('2030-01-02T03:04:05.678+02:00'), 'logout', 'bob@example.com'), '2030-01-02T01:04:05Z logout bob@example.com');
});
