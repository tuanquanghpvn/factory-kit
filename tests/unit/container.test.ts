// Runs in a container: what the proxy allows, which settings are refused, and which git stays on this side.
// The containers themselves: tests/docker/container.sh.
import { world } from './world.ts';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { distrustWorktrees } from '../../src/container/git.ts';
import { readsCommits } from '../../src/container/own-git.ts';
import { allowedHosts, settingsProblem, signInNames, validHost } from '../../src/container/settings.ts';
import { config, SHARED_KEYS } from '../../src/lib/config.ts';
import { copyOut, readIn, writeIn } from '../../src/lib/worktree-files.ts';
import { workElsewhere } from '../../src/lib/proc.ts';

const PROXY = path.join(import.meta.dirname, '../../src/container/proxy.cjs');
type Entry = { own: boolean };
const { entryOf, allowedBy, reachable } = createRequire(import.meta.url)(PROXY) as {
  entryOf(text: string): Entry; allowedBy(entries: Entry[], host: string, port: number): Entry | undefined; reachable(ip: string, entry: Entry): boolean };
const defaults = { ...config };
beforeEach(() => { Object.assign(config, defaults); });

const entries = ['api.example.com', '+*.corp.example', '+db.example:8443'].map(entryOf);
for (const [host, port, allowed] of [
  ['api.example.com', 443, true], ['API.Example.com.', 443, true], ['api.example.com', 80, false], ['x.api.example.com', 443, false],
  ['api.example.com.evil.net', 443, false], ['a.b.corp.example', 443, true], ['corp.example', 443, false], ['evilcorp.example', 443, false],
  ['db.example', 8443, true], ['db.example', 443, false], ['1.1.1.1', 443, false], ['[::1]', 443, false], ['', 443, false],
] as const) test(`the proxy: ${host || 'no name'}:${port} is ${allowed ? 'allowed' : 'refused'}`, () => assert.equal(allowedBy(entries, host, port) !== undefined, allowed));

test('a name may not lead into a private network, unless NETWORK_ALLOW has it; never to this machine', () => {
  const [kit, own] = [entryOf('a.example'), entryOf('+a.example')];
  for (const ip of ['10.0.0.1', '172.17.0.1', '192.168.1.1', '100.64.0.1', 'fd00::1']) assert.deepEqual([ip, reachable(ip, kit), reachable(ip, own)], [ip, false, true]);
  for (const ip of ['127.0.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::7f00:1']) assert.deepEqual([ip, reachable(ip, kit), reachable(ip, own)], [ip, false, false]);
  assert.equal(reachable('93.184.215.14', kit), true);
});

test('the proxy as it runs: refuses with the reason, says so, and ends with its input', async () => {
  const script = `${fs.readFileSync(PROXY, 'utf8')}\nserve(process.argv.slice(1));`;
  const child = spawn(process.execPath, ['-e', script, '127.0.0.1', 'a.example'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let said = '';
  child.stdout.on('data', (d: Buffer) => { said += d.toString(); });
  while (!said.includes('ready')) await new Promise((r) => { setTimeout(r, 20); });
  const status = (method: string, target: string): Promise<number | undefined> => new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: 3128, method, path: target, agent: false });
    q.on('connect', (a, socket) => { socket.destroy(); resolve(a.statusCode); }).on('response', (a) => { a.resume(); resolve(a.statusCode); }).on('error', reject).end();
  });
  assert.equal(await status('CONNECT', '1.1.1.1:443'), 403);
  assert.equal(await status('GET', 'http://a.example/'), 403);   // plain http is not passed on
  child.stdin.end();
  await new Promise((r) => { child.on('exit', r); });
  assert.equal(said, 'ready\nrefused 1.1.1.1:443 not allowed\nrefused a.example:80 not https\n');
});

test('NETWORK_ALLOW: names, *.names and ports; no address, no scheme, no path', () => {
  for (const ok of ['a.example', '*.a.example', 'a.example:8443', 'localhost-registry']) assert.equal(validHost(ok), true, ok);
  for (const bad of ['1.1.1.1', '10.0.0.0/8', 'https://a.example', 'a.example/x', '*', '*.', 'a.*.example', 'a.example:0', 'a.example:70000', '[::1]', '--flag', '127.1']) assert.equal(validHost(bad), false, bad);
  config.NETWORK_ALLOW = 'a.example';
  assert.ok(allowedHosts().includes('+a.example') && allowedHosts().includes('api.anthropic.com'));
});
test('a setting that cannot be used stops the run, with its name', () => {
  assert.equal(settingsProblem(), '');
  for (const [key, value] of [['RUN_CPUS', '0'], ['RUN_CPUS', 'all'], ['RUN_CPUS', ''], ['RUN_MEMORY', '8'], ['RUN_MEMORY', '-1g'], ['RUN_IMAGE', '--privileged'], ['RUN_IMAGE', ''], ['NETWORK_ALLOW', '*']] as const) {
    Object.assign(config, defaults, { [key]: value });
    assert.match(settingsProblem(), new RegExp(`^${key}`), `${key}=${value}`);
  }
});
test('no repository can set any of them', () => {
  for (const key of ['RUN_IN', 'RUN_IMAGE', 'RUN_CPUS', 'RUN_MEMORY', 'NETWORK_ALLOW']) assert.equal((SHARED_KEYS as readonly string[]).includes(key), false, key);
});
test('the sign-in: only names that are set, OpenAI only for a reviewer, never GitHub', () => {
  Object.assign(process.env, { CLAUDE_CODE_OAUTH_TOKEN: 'x', OPENAI_API_KEY: 'x', GH_TOKEN: 'x' });
  delete process.env['ANTHROPIC_API_KEY'];
  assert.deepEqual(signInNames('claude').filter((n) => !n.startsWith('ANTHROPIC')), ['CLAUDE_CODE_OAUTH_TOKEN']);
  assert.ok(signInNames('reviewer').includes('OPENAI_API_KEY') && !signInNames('reviewer').includes('GH_TOKEN'));
});

const here = ['rev-parse HEAD', '-c core.quotePath=false diff --name-status main HEAD', 'diff main..HEAD', 'diff --quiet a b -- .', 'show HEAD:a', 'push -q origin HEAD:refs/heads/x', 'cat-file -e x', 'symbolic-ref -q HEAD', 'merge-base --is-ancestor a b', 'ls-tree -r HEAD'];
const there = ['status --porcelain', 'diff', 'diff HEAD', 'diff --cached --binary abc', 'diff --cached a b', 'diff --no-index a b', 'add -A', 'commit -m x', 'commit -m show', 'checkout -q -- .', 'reset --hard x', 'clean -fd', 'ls-files -z',
  'symbolic-ref HEAD refs/heads/x', 'symbolic-ref --delete HEAD', 'worktree add x', 'update-index --refresh', 'stash', 'made-up', 'rev-parse -q --verify MERGE_HEAD', 'merge -q --no-ff x', 'diff --stat HEAD -- a b', '-C /x status'];
test('git that only reads commits stays here', () => { for (const c of here) assert.equal(readsCommits(c.split(' ')), true, c); });
test('git that touches files goes in, and so does one that is not known', () => { for (const c of there) assert.equal(readsCommits(c.split(' ')), false, c); });

test('git here takes no hook or monitor from a repository, whatever else the environment sets', () => {
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'kept' });
  distrustWorktrees();
  const count = process.env['GIT_CONFIG_COUNT'];
  distrustWorktrees();
  assert.equal(process.env['GIT_CONFIG_COUNT'], count);   // once
  const set = Object.fromEntries(Array.from({ length: Number(count) }, (_, i) => [process.env[`GIT_CONFIG_KEY_${i}`], process.env[`GIT_CONFIG_VALUE_${i}`]]));
  assert.deepEqual([set['user.name'], set['core.hooksPath'], set['core.fsmonitor']], ['kept', '/dev/null', 'false']);
  assert.equal('diff.ignoreSubmodules' in set, false);   // it would hide a submodule from the checks
});

test('files of a worktree that is elsewhere are not opened here', () => {
  const file = path.join(world, 'wt', 'a');
  const asked: string[] = [];
  workElsewhere({ holds: (f) => f.startsWith(path.join(world, 'wt')), turn: () => null, exec: (command, input) => { asked.push(`${command.at(-1)} ${String(input ?? '')}`); return { code: 0, stdout: Buffer.from('there') }; } });
  try {
    writeIn(file, 'text');
    assert.equal(readIn(file), 'there');
    assert.equal(copyOut(file, path.join(world, 'copy')), true);
  } finally { workElsewhere(null); }
  assert.deepEqual([fs.existsSync(file), fs.readFileSync(path.join(world, 'copy'), 'utf8'), asked[0]], [false, 'there', `${file} text`]);
  writeIn(file, 'here');
  assert.equal(fs.readFileSync(file, 'utf8'), 'here');
});
