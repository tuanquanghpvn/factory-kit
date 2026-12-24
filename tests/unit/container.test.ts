// Runs in a container: what the proxy allows, which settings are refused, and which git stays on this side.
// The containers themselves: tests/docker/container.sh.
import { commit, git, inWorld, repo, world, write } from './world.ts';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { bringTree, sendTree } from '../../src/container/git.ts';
import { readsCommits } from '../../src/container/own-git.ts';
import { allowedHosts, settingsProblem, signInNames, validHost } from '../../src/container/settings.ts';
import { config, SHARED_KEYS } from '../../src/lib/config.ts';
import { copyOut, readIn, writeIn } from '../../src/lib/worktree-files.ts';
import { distrustRepositories, git as gitHere, run, workElsewhere } from '../../src/lib/proc.ts';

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

test('a stop reaches the program in the container also while it is only starting there', () => {
  const dir = inWorld('stop');
  const log = path.join(dir, 'docker.log');
  write(path.join(dir, 'docker'), '#!/bin/sh\necho "$*" >> "$DOCKER_LOG"\ncase "$*" in *--stop*) : ;; *) exec sleep 20 ;; esac\n');
  fs.chmodSync(path.join(dir, 'docker'), 0o755);
  // The signal comes right before or after docker is started, or before anything is.
  const early = write(path.join(dir, 'early.cjs'), `const cp = require('node:child_process'); const { spawn } = cp;
    if (process.env.STOP_AT === 'first') process.once('newListener', () => setImmediate(() => process.kill(process.pid, 'SIGTERM')));
    else cp.spawn = (c, a, o) => { cp.spawn = spawn; const child = spawn(c, a, o); process.kill(process.pid, 'SIGTERM'); return child; };`);
  const outside = (at: string): { status: number | null; said: string[] } => {
    fs.rmSync(log, { force: true });
    const { status } = spawnSync(process.execPath, ['--require', early, path.join(import.meta.dirname, '../../src/container/outside.cjs'), '1', 'box', '7', '/inside.cjs', 'exec', 'box', 'claude'],
      { env: { ...process.env, PATH: `${dir}:${process.env['PATH']}`, DOCKER_LOG: log, STOP_AT: at }, timeout: 15_000, stdio: 'ignore' });
    return { status, said: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').sort() : [] };
  };
  assert.deepEqual(outside('first'), { status: 143, said: [] });
  assert.equal(outside('spawned').status, 143);
  assert.ok(fs.readFileSync(log, 'utf8').includes('exec box node /inside.cjs --stop 7 1'));
});
test('in the container nothing starts that was stopped before', () => {
  const [id, made] = [`test-${process.pid}`, inWorld('made')];
  const inside = path.join(import.meta.dirname, '../../src/container/inside.cjs');
  spawnSync(process.execPath, [inside, '--stop', id, '1']);
  assert.equal(spawnSync(process.execPath, [inside, id, process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(made)}, '')`]).status, 143);
  assert.equal(fs.existsSync(made), false);
  assert.equal(spawnSync(process.execPath, [inside, id, 'sh', '-c', 'exit 3']).status, 3);   // the stop was for that one
});

const here = ['rev-parse HEAD', '-c core.quotePath=false diff --name-status main HEAD', 'diff main..HEAD', 'diff --quiet a b -- .', 'show HEAD:a', 'push -q origin HEAD:refs/heads/x', 'cat-file -e x', 'symbolic-ref -q HEAD', 'merge-base --is-ancestor a b', 'ls-tree -r HEAD'];
const there = ['status --porcelain', 'diff', 'diff HEAD', 'diff --cached --binary abc', 'diff --cached a b', 'diff --no-index a b', 'add -A', 'commit -m x', 'commit -m show', 'checkout -q -- .', 'reset --hard x', 'clean -fd', 'ls-files -z',
  'symbolic-ref HEAD refs/heads/x', 'symbolic-ref --delete HEAD', 'worktree add x', 'update-index --refresh', 'stash', 'made-up', 'rev-parse -q --verify MERGE_HEAD', 'merge -q --no-ff x', 'diff --stat HEAD -- a b', '-C /x status'];
test('git that only reads commits stays here', () => { for (const c of here) assert.equal(readsCommits(c.split(' ')), true, c); });
test('git that touches files goes in, and so does one that is not known', () => { for (const c of there) assert.equal(readsCommits(c.split(' ')), false, c); });

test('with containers git here takes no hook or monitor from a repository; what else is started does not hear of it', () => {
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'kept' });
  const before = { ...process.env };
  const seen = (): (string | null)[] => ['user.name', 'core.hooksPath', 'core.fsmonitor', 'diff.ignoreSubmodules'].map((k) => gitHere(['config', k], repo));
  distrustRepositories(true);
  try {
    // The last would hide a submodule from the checks.
    assert.deepEqual(seen(), ['kept', '/dev/null', 'false', null]);
    // The check of another repository, whose hooks count.
    assert.equal(run(process.execPath, ['-p', 'process.env.GIT_CONFIG_COUNT'], { cwd: repo }).stdout.trim(), '1');
    assert.deepEqual({ ...process.env }, before);
  } finally { distrustRepositories(false); }
  assert.deepEqual(seen(), ['kept', null, null, null]);
});

test('a tree of uncommitted files comes out as git checks a fetch, and goes in with all that it holds', () => {
  const there = inWorld('there');
  write(path.join(repo, 'a'), 'a');
  const known = commit(repo);
  git(repo, 'clone', '-q', repo, there);
  const exec = (command: readonly string[], { input, from, to }: { input?: string | Uint8Array; from?: number; to?: number } = {}) => {
    const r = spawnSync(command[0]!, command.slice(1), { cwd: there, stdio: [from ?? (input === undefined ? 'ignore' : 'pipe'), to ?? 'pipe', 'ignore'], ...(input === undefined ? {} : { input }) });
    return { code: r.status ?? 1, stdout: r.stdout ?? Buffer.alloc(0) };
  };
  const has = (dir: string, what: string): boolean => spawnSync('git', ['cat-file', '-e', what], { cwd: dir, stdio: 'ignore' }).status === 0;
  const treeIn = (dir: string, entry: string): string => spawnSync('git', ['mktree'], { cwd: dir, input: entry, encoding: 'utf8' }).stdout.trim();
  const blob = (dir: string, text: string): string => { write(path.join(dir, 'x'), text); return git(dir, 'hash-object', '-w', 'x'); };

  const good = treeIn(there, `100644 blob ${blob(there, 'draft')}\tdraft\n`);
  assert.equal(bringTree(exec, good, known), true);
  assert.equal(git(repo, 'show', `${good}:draft`), 'draft');
  const evil = treeIn(there, `040000 tree ${good}\t.GIT\n`);
  assert.equal(bringTree(exec, evil, known), false);
  assert.equal(has(repo, evil), false);
  for (const no of ['', '--all', 'f'.repeat(40)]) assert.equal(bringTree(exec, no, known), false, no);

  const mine = treeIn(repo, `100644 blob ${blob(repo, 'mine')}\tmine\n`);
  assert.equal(sendTree(exec, mine, known), true);
  assert.equal(git(there, 'show', `${mine}:mine`), 'mine');
  assert.equal(sendTree(exec, 'f'.repeat(40), known), false);
});

test('files of a worktree that is elsewhere are not opened here', () => {
  const file = path.join(world, 'wt', 'a');
  const asked: string[] = [];
  workElsewhere({ holds: (f) => f.startsWith(path.join(world, 'wt')), turn: () => null, takeTree: () => false, giveTree: () => false, exec: (command, input) => { asked.push(`${command.at(-1)} ${String(input ?? '')}`); return { code: 0, stdout: Buffer.from('there') }; } });
  try {
    writeIn(file, 'text');
    assert.equal(readIn(file), 'there');
    assert.equal(copyOut(file, path.join(world, 'copy')), true);
  } finally { workElsewhere(null); }
  assert.deepEqual([fs.existsSync(file), fs.readFileSync(path.join(world, 'copy'), 'utf8'), asked[0]], [false, 'there', `${file} text`]);
  writeIn(file, 'here');
  assert.equal(fs.readFileSync(file, 'utf8'), 'here');
});
