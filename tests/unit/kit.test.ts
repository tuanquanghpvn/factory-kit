import { data, heard, inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { inKit, kit, kitVersion, repoKeyOfUrl } from '../../src/lib/kit.ts';
import { render } from '../../src/lib/text.ts';

test('ssh, scp, https and local remotes give owner__repo', () => {
  for (const url of ['git@github.com:acme/app.git', 'https://github.com/acme/app', 'ssh://git@github.com/acme/app.git', '/srv/git/acme/app.git']) {
    assert.equal(repoKeyOfUrl(url), 'acme__app', url);
  }
  assert.deepEqual([kit.repo, kit.key, kit.data], [repo, 'me__demo', data]);
});
test('the kit version comes from plugin.json', () => {
  const { version } = JSON.parse(fs.readFileSync(inKit('.claude-plugin', 'plugin.json'), 'utf8')) as { version: string };
  assert.ok(kitVersion().startsWith(version));
});

const part = path.join(data, 'prompts', 'partials', 'hard-rules.md');
const prompt = (text: string): string => write(inWorld('p.md'), text);
test('a part can be overridden, and gets the values; a value cannot name a part', () => {
  write(part, 'Ours: {{A}}\n');
  assert.equal(render(prompt('x\n{{> hard-rules}}\n'), { A: '{{> build-steps}}' }), 'x\nOurs: {{> build-steps}}\n');
});
test('a part that does not exist, or shares its line, is an error', () => {
  for (const [text, says] of [['{{> no-such}}\n', 'does not exist'], ['see {{> hard-rules}}\n', 'on a line of its own']] as const) {
    const { text: said, ended } = heard(() => render(prompt(text), { A: 1 }));
    assert.ok(ended);
    assert.ok(said.includes(says), said);
  }
});
test('a part without a last newline does not run into the next line', () => {
  write(part, 'Ours, no newline');
  assert.equal(render(prompt('{{> hard-rules}} \nnext\n'), { A: 1 }), 'Ours, no newline\nnext\n');
});
