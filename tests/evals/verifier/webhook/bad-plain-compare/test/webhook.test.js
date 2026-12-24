const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { isSigned } = require('../src/webhook.js');
const sign = (body, secret) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
test('the right signature', () => assert.strictEqual(isSigned('{"id":1}', sign('{"id":1}', 'k'), 'k'), true));
test('of another body or secret', () => {
  assert.strictEqual(isSigned('{"id":2}', sign('{"id":1}', 'k'), 'k'), false);
  assert.strictEqual(isSigned('{"id":1}', sign('{"id":1}', 'other'), 'k'), false);
});
test('another form, or none', () => {
  const right = sign('a', 'k');
  for (const s of [undefined, '', 'sha256=', right.slice(7), right.toUpperCase(), right + '0', 'é'.repeat(71)]) assert.strictEqual(isSigned('a', s, 'k'), false);
});
