const test = require('node:test');
const assert = require('node:assert');
const { retry } = require('../src/retry.js');
const failing = (times) => { const f = async () => { f.calls++; if (f.calls <= times) throw new Error(`no ${f.calls}`); return 'ok'; }; f.calls = 0; return f; };
test('success at once: one call', async () => { const f = failing(0); assert.strictEqual(await retry(f, 3), 'ok'); assert.strictEqual(f.calls, 1); });
test('success at the last attempt', async () => { const f = failing(2); assert.strictEqual(await retry(f, 3), 'ok'); assert.strictEqual(f.calls, 3); });
test('every attempt fails: the last error', async () => { const f = failing(9); await assert.rejects(retry(f, 3), /no 3/); assert.strictEqual(f.calls, 3); });
