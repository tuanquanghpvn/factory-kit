import { commit, data, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { cleanTexts } from '../../src/lib/claude.ts';
import { config } from '../../src/lib/config.ts';
import { accountsFile, devSkill, hasProblem, mainFlows, readAccounts, scrubber, setupProblems } from '../../src/qa/setup.ts';

const accounts = (text: string, mode = 0o600) => { const f = write(accountsFile(), text); fs.chmodSync(f, mode); return readAccounts(); };
test('test accounts: plain lines, never run as shell', () => {
  assert.deepEqual(accounts('# DEV only\n\nQA_USER=agent@example.com\nexport QA_PASSWORD="a b$(id)"\r\nQA_X=\'p=q#\'\n'), { QA_USER: 'agent@example.com', QA_PASSWORD: 'a b$(id)', QA_X: 'p=q#' });
});
test('refused, without showing the value', () => {
  for (const [text, says] of [['PASSWORD=hunter22', 'line 1'], ['QA_A=longenough\nhunter22', 'line 2'], ['QA_A=abc', 'too short'], ['QA_A=', 'missing']] as const) {
    const r = accounts(text);
    assert.ok(hasProblem(r) && r.problem.includes(says) && !r.problem.includes('hunter22'), JSON.stringify(r));
  }
  const open = accounts('QA_A=abcd', 0o644);
  assert.ok(hasProblem(open) && open.problem.includes('chmod 600'));
  fs.rmSync(accountsFile());
  assert.deepEqual(readAccounts(), {}, 'a product without a sign-in needs none');
});
test('a secret is taken out in each form it can have', () => {
  const secret = 'p+ss/w"rd é';
  const clean = scrubber({ QA_PASSWORD: secret, QA_LONG: `${secret}-and-more` });
  for (const form of [secret, encodeURIComponent(secret), encodeURIComponent(secret).replaceAll('%20', '+'), JSON.stringify(secret), Buffer.from(secret).toString('base64')]) {
    const said = clean(`typed ${form} here`);
    assert.match(said, /^typed "?\[QA_PASSWORD\]"?=* here$/, said);
  }
  assert.equal(clean(`${secret}-and-more`), '[QA_LONG]');
  assert.equal(clean('Bearer abcdefghijklmnop1234'), 'Bearer [REDACTED]');
});
test('also as a form sends it, as JSON in JSON, and as a number', () => {
  const clean = scrubber({ QA_A: 'Passw0rd!x(1)', QA_B: 'a"b\\c', QA_PIN: '48151623' });
  assert.equal(clean(new URLSearchParams({ p: 'Passw0rd!x(1)' }).toString()), 'p=[QA_A]');
  assert.equal(scrubber({ QA_A: 'p@ss/w+rd' })('p%40ss%2fw%2brd'), '[QA_A]');
  assert.equal(scrubber({ QA_A: "it's-me" })("-d 'it'\\''s-me'"), "-d '[QA_A]'");
  assert.ok(!clean(JSON.stringify(JSON.stringify({ p: 'a"b\\c' }))).includes('a\\\\\\"b'));
  assert.deepEqual(cleanTexts({ pin: 48151623, cost: 0.0481516234, n: 7 }, clean), { pin: '[QA_PIN]', cost: 0.0481516234, n: 7 });
});
test('a cleaned event is still JSON', () => {
  assert.deepEqual(cleanTexts({ a: ['x secret', 1, null, { secret: true }] }, (t) => t.replaceAll('secret', '"\\')), { a: ['x "\\', 1, null, { '"\\': true }] });
});
test('the main flows are the items of their section', () => {
  assert.deepEqual(mainFlows('# DEV\n\n## Main flows\n\n1. Sign in\n- Make a town\n  and name it\n\n## Never\n\n- Pay\n'), ['Sign in', 'Make a town']);
  assert.deepEqual(mainFlows('# DEV'), []);
});
test('what is missing, all at once; the skill of the base branch wins', () => {
  Object.assign(config, { QA_HOSTS: '', QA_TOOLS: '', QA_CHECK_CMD: '' });
  assert.equal(devSkill('main'), null);
  assert.equal(setupProblems(null).length, 4);
  write(path.join(repo, '.claude/skills/verify-dev/SKILL.md'), '## Main flows\n\n- Ours\n');
  assert.deepEqual(devSkill('main'), { text: '## Main flows\n\n- Ours\n', onBase: false });
  const sha = commit(repo);
  fs.mkdirSync(path.join(repo, '.git/refs/remotes/origin'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git/refs/remotes/origin/main'), `${sha}\n`);
  write(path.join(repo, '.claude/skills/verify-dev/SKILL.md'), 'changed here');
  assert.equal(devSkill('main')?.onBase, true);
  Object.assign(config, { QA_HOSTS: 'dev.example.com, *.dev.example.com', QA_TOOLS: 'Bash(curl:*) mcp__pw', QA_CHECK_CMD: 'true' });
  assert.deepEqual(setupProblems(devSkill('main')), []);
  Object.assign(config, { QA_HOSTS: 'https://dev.example.com', QA_TOOLS: 'Edit' });
  assert.match(setupProblems(devSkill('main')).join('\n'), /not a host: https[^]*QA_TOOLS: QA never gets Edit/);
  assert.ok(data);
});
