import { commit, data, git, inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { config } from '../../src/lib/config.ts';
import { BUG_FORM, filesProblem, findingsProblem, isSecretFile, putFiles, secretIn, snapshot, STATE_FORM, stateProblem } from '../../src/lib/saved-pack.ts';
import { claimedBy, claimSaved, commitTree, dropSaved, isOurs, moveRef, pushProblem, recordOf, savedRef, savedTips, treeOf } from '../../src/lib/saved-ref.ts';
import { looksSecret } from '../../src/lib/text.ts';
import { INVESTIGATED_KEYS, PARKED_KEYS } from '../../src/run/run.ts';

const origin = inWorld('origin', 'me', 'demo.git');
git(repo, 'init', '-q', '--bare', origin);
git(repo, 'remote', 'set-url', 'origin', origin);
write(path.join(repo, 'src/a.js'), 'a\n');
const base = commit(repo);
git(repo, 'push', '-q', 'origin', 'main');
git(repo, 'fetch', '-q', 'origin');
beforeEach(() => { git(repo, 'reset', '-q', '--hard', base); git(repo, 'clean', '-fdq'); fs.rmSync(path.join(data, 'saved'), { recursive: true, force: true }); });

test('every key of the saved state travels, but the Claude session', () => {
  assert.deepEqual(Object.keys(STATE_FORM).sort(), PARKED_KEYS.filter((k) => k !== 'PARKED_SESSION').sort());
  assert.deepEqual(Object.keys(BUG_FORM).sort(), [...INVESTIGATED_KEYS].sort());
});

const sha = 'a'.repeat(40);
const state = { PARKED_PHASE: 'feature', PARKED_RUN: '20260101T000000Z-1', PARKED_AT: '2026-01-01T00:00:00Z', FIRST_RUN: '20260101T000000Z-1', FIRST_AT: '2026-01-01T00:00:00Z',
  PARKED_SHA: sha, PARKED_TREE: 'b'.repeat(64), PARKED_REASON: 'check:diff_too_large', SAVED_BASE: 'main', SAVED_BASE_SHA: sha, SAVED_IMPL_BASE: sha, SAVED_TRUNK: 'main',
  SAVED_STACKED_ON: 'factory/feat-3', SAVED_STACKED_PR: 'https://github.com/me/demo/pull/3', SAVED_HASH: 'c'.repeat(64), SAVED_SPEC_IN_PR: 'true', SAVED_ROOTCAUSE_STATUS: '',
  SAVED_HANDED_BACK_AT: '', SAVED_REVIEWED_SHA: '', SAVED_JUDGED_SHA: '', INVESTIGATE_BASE: '' };
const feature = (change: object = {}): object => ({ version: 1, issue: 1, branch: 'factory/feat-1', kind: 'feature', state: { ...state, ...change }, bug: null });
test('a state has its form, or it is not read', () => {
  const problem = (s: unknown, branch = 'factory/feat-1'): string => stateProblem(s, 1, branch);
  assert.equal(problem(feature()), '');
  const { SAVED_JUDGED_SHA: _, ...older } = state;
  assert.equal(problem({ version: 1, issue: 1, branch: 'factory/feat-1', kind: 'feature', state: older, bug: null }), '', 'one of 9.2.0');
  for (const s of [null, [], 'x', {}, { ...feature(), version: 2 }, { ...feature(), issue: 2 }, { ...feature(), kind: 'fix' }, { ...feature(), state: null }, { ...feature(), bug: {} }]) assert.notEqual(problem(s), '');
  for (const change of [{ SAVED_BASE: '-x' }, { SAVED_BASE: 'a..b' }, { SAVED_BASE: 'a b' }, { SAVED_BASE: '' }, { PARKED_SHA: 'HEAD' }, { SAVED_JUDGED_SHA: 'HEAD' }, { PARKED_SHA: sha + '\n' }, { PARKED_RUN: '../../x' },
    { PARKED_REASON: '$(id)' }, { SAVED_STACKED_PR: 'https://x y' }, { SAVED_ROOTCAUSE_STATUS: 'a\nb' }, { PARKED_AT: 1 }, { PARKED_PHASE: 'fix' }, { PARKED_SESSION: 's' }, { __proto__x: '' }])
    assert.notEqual(problem(feature(change)), '', JSON.stringify(change));
  const bug = { INVESTIGATED_SHA: sha, INVESTIGATED_AT: state.PARKED_AT, INVESTIGATE_BASE: sha, SAVED_BASE_SHA: sha, LOCKED_TESTS: 'test/a.test.js\ntest/b c.test.js', REPRO_LINE: 'REPRODUCE: status=x', ASKED_RUN: '', ASKED_AT: '' };
  const cause = (change: object = {}): object => ({ version: 1, issue: 1, branch: 'factory/fix-1', kind: 'root-cause', state: null, bug: { ...bug, ...change } });
  assert.equal(problem(cause(), 'factory/fix-1'), '');
  for (const LOCKED_TESTS of ['', '/etc/passwd', '../a', 'a/../../b', '-rf', 'a\n', '.git/config', 'a/.GIT/x']) assert.notEqual(problem(cause({ LOCKED_TESTS }), 'factory/fix-1'), '', LOCKED_TESTS);
});

test('a store of 9.2.0 without the new fields is read and may travel', () => {
  const old = { id: 'F1', reviewer: 'codex', pass: 1, severity: 'important', introduced: true, in_task: false, path: 'a.js', line: 1, title: 't', body: 'b', evidence: '',
    asked: true, open: true, declines: 0, answer: null };
  const problem = (change: object): string => findingsProblem(JSON.stringify([{ ...old, ...change }]));
  assert.equal(problem({}), '');
  for (const change of [{ human: 'asked' }, { human: 'settled', settled_by: 'yes' }]) assert.equal(problem(change), '');
  for (const change of [{ human: 'x' }, { human: 1 }, { settled_by: 1 }, { open: 'yes' }]) assert.notEqual(problem(change), '', JSON.stringify(change));
});

test('what looks like a credential in code, and what does not', () => {
  for (const t of ["key = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'", 'AKIAABCDEFGHIJKLMNOP', '-----BEGIN RSA PRIVATE KEY-----', 'const password = "hunter2hunter"', 'DB_PASSWORD=s3cretvalue',
    '  api_key: "abcdef123456"', 'Authorization: Bearer abcdefghij0123456789klm']) assert.ok(looksSecret(t), t);
  for (const t of ['token: string;', 'function login(password: string) {}', 'mail me@example.com', 'const token = process.env.TOKEN1234;', "password: 'your password 1'", 'password = "${PASSWORD_1}"',
    'Basic understanding of responsibilities', 'secret = getSecret("name1234")', 'the token: abcdef123456 is text', '[REDACTED TOKEN]']) assert.ok(!looksSecret(t), t);
});
test('credentials in the forms of services and of config files, and what only looks like one', () => {
  const of = (...parts: string[]): string => parts.join('');   // so that no scanner takes this file for a leak
  const r = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  for (const t of [of('sk_', 'live_', r.slice(0, 24)), of('AI', 'za', r.slice(0, 35)), of('glp', 'at-', r.slice(0, 20)), of('np', 'm_', r), of('//registry.npmjs.org/:_auth', 'Token=', r),
    of('token: ', 'glp', 'at-', r.slice(0, 20)), of('postgres://app:', 'hunter2x', '@db.internal/x'), of('redis://:', 'hunter2x', '@cache:6379'), of('pass', 'word: hunter2hunter')]) assert.ok(looksSecret(t), t);
  for (const t of [of('pass', 'word: correcthorse'), of('  api_', 'key: abcdefghijkl'), of('- db.pass', 'word = correcthorse')]) assert.ok(looksSecret(t, 'conf/app.yml'), t);
  for (const t of ['password: changeme', 'password: ${DB_PASSWORD}', 'api_key: {{ vault_key }}', 'password: string', 'password: postgres', 'secret: my-app-secret', 'token: write', 'key: value', 'password: "<your password>"',
    'postgres://user:password@localhost/x', 'postgres://postgres:postgres@localhost/x', 'postgres://app:${PW}@db/x', 'http://localhost:8080/@scope']) assert.ok(!looksSecret(t, 'conf/app.yml'), t);
  for (const t of ['password: hashPassword', '  token: refreshToken2,', 'secret: config.secret1', '  api_key: apiKeyFromStore,']) assert.ok(!looksSecret(t, 'src/a.ts'), t);
});
test('files that hold secrets by their name', () => {
  for (const f of ['.env', 'a/.env.local', '.npmrc', 'certs/server.pem', 'id_rsa', 'x/credentials.json', 'infra/terraform.tfstate', '.aws/config', 'prod.env', '.env-prod', 'conf/env.local', 'a/.env.production.local']) assert.ok(isSecretFile(f), f);
  for (const f of ['.env.example', 'a/.env.sample', 'src/env.ts', 'src/keys.ts', 'docs/secrets.md', 'my.environment', 'src/credentials.ts', 'src/env.test.ts', 'src/env.d.ts', 'env.py', 'prod.env.example', '.env-example', 'env', 'src/env/index.js']) assert.ok(!isSecretFile(f), f);
});

const work = (): string => snapshot(repo)!;
test('a secret is found in the uncommitted files, in each commit and in its message, not in what origin has', () => {
  const leak = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789\n';
  assert.equal(secretIn(base, base, work()), '');
  write(path.join(repo, 'new.txt'), leak);
  assert.equal(secretIn(base, base, work()), 'new.txt');
  commit(repo);
  fs.rmSync(path.join(repo, 'new.txt'));
  assert.equal(secretIn(base, commit(repo), work()), 'new.txt');
  git(repo, 'reset', '-q', '--hard', base);
  git(repo, 'commit', '-q', '--allow-empty', '-m', leak);
  assert.equal(secretIn(base, git(repo, 'rev-parse', 'HEAD'), work()), 'a commit message');
  git(repo, 'reset', '-q', '--hard', base);
  git(repo, 'commit', '-q', '--allow-empty', '-m', `x\n\n- ${leak}`);
  assert.equal(secretIn(base, git(repo, 'rev-parse', 'HEAD'), work()), 'a commit message', 'a line that begins like a removed one');
  git(repo, 'reset', '-q', '--hard', base);
  write(path.join(repo, 'old.txt'), leak);
  const known = commit(repo);
  git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/known');
  fs.rmSync(path.join(repo, 'old.txt'));
  assert.equal(secretIn(base, known, work()), '');
  assert.equal(secretIn(base, 'no-such-commit', work()), null);
});

test('files that may not travel', () => {
  const problem = (): string => filesProblem(base, work());
  write(path.join(repo, 'src/b.js'), 'b');
  fs.symlinkSync('b.js', path.join(repo, 'src/c.js'));
  assert.equal(problem(), '');
  for (const [to, words] of [['/etc/hosts', /leaves/], ['../../x', /leaves/], ['../.git/config', /leaves/]] as const) {
    fs.symlinkSync(to, path.join(repo, 'src/link'));
    assert.match(problem(), words, to);
    fs.rmSync(path.join(repo, 'src/link'));
  }
  write(path.join(repo, '.github/workflows/x.yml'), 'on: push');
  assert.match(problem(), /protected path/);
  fs.rmSync(path.join(repo, '.github'), { recursive: true });
  git(repo, 'init', '-q', 'inner');
  write(path.join(repo, 'inner/x'), 'x');
  git(path.join(repo, 'inner'), 'config', 'user.email', 't@t');
  git(path.join(repo, 'inner'), 'config', 'user.name', 't');
  commit(path.join(repo, 'inner'));
  assert.match(problem(), /repository of its own/);
  fs.rmSync(path.join(repo, 'inner'), { recursive: true });
  config.CONTEXT_DIR = 'ctx';
  write(path.join(repo, 'CTX/a'), 'x');
  assert.match(problem(), /runner's own files/);
  config.CONTEXT_DIR = '.factory-context';
});

test('the uncommitted files come back as they were: changed, new, deleted, executable, a link', () => {
  write(path.join(repo, 'src/z.js'), 'z');
  const head = commit(repo);
  write(path.join(repo, 'src/a.js'), 'changed\n');
  fs.rmSync(path.join(repo, 'src/z.js'));
  write(path.join(repo, 'new dir/ü.sh'), '#!/bin/sh\n');
  fs.chmodSync(path.join(repo, 'new dir/ü.sh'), 0o755);
  fs.symlinkSync('a.js', path.join(repo, 'src/l'));
  git(repo, 'add', 'src/l');
  const before = git(repo, 'status', '--porcelain');
  const files = work();
  assert.equal(git(repo, 'status', '--porcelain'), before, 'the index is as it was');
  const tree = git(repo, 'commit-tree', '-m', 'x', gitTree(files));
  git(repo, 'reset', '-q', '--hard', head);
  git(repo, 'clean', '-fdq');
  assert.ok(putFiles(tree, repo));
  assert.equal(work(), files);
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
  assert.equal(git(repo, 'diff', '--cached', '--name-only'), '');
});
/** A tree with FILES as its folder work. */
function gitTree(files: string): string {
  const index = inWorld('tree.index');
  fs.rmSync(index, { force: true });
  process.env['GIT_INDEX_FILE'] = index;
  try { git(repo, 'read-tree', '--prefix=work/', files); return git(repo, 'write-tree'); } finally { delete process.env['GIT_INDEX_FILE']; }
}

const B = 'factory/feat-1';
const tipOf = (): string => savedTips()!.get(B) ?? '';
const child = (message: string, ...parents: string[]): string => commitTree(treeOf(base), parents, message)!;
test('the ref goes on without force, and of two only the first moves it', () => {
  const first = child('factory: saved work of #1 (run r)', base);
  assert.equal(moveRef(1, B, first, true), 'ok');
  assert.deepEqual(recordOf(1), { branch: B, commit: first, pushed: true });
  assert.equal(claimedBy(first), '');
  const other = child('factory: claimed by run other', first);
  git(repo, 'push', '-q', 'origin', `${other}:${savedRef(B)}`);
  assert.equal(claimSaved(1, 'mine'), 'moved');
  assert.equal(recordOf(1)!.commit, first);
  assert.equal(tipOf(), other);
  assert.equal(claimedBy(tipOf()), 'other');
  // Work without a record never replaces what is there.
  assert.equal(moveRef(2, B, child('factory: saved work of #2 (run r)', base), true), 'moved');
  assert.equal(recordOf(2), null);
  // Nor is what someone else has now deleted.
  dropSaved(1);
  assert.equal(tipOf(), other);
  assert.equal(recordOf(1), null);
  git(repo, 'push', '-q', 'origin', `:${savedRef(B)}`);
});
test('origin that cannot be reached: the record says what is not known, and a deletion is made up for', () => {
  const first = child('factory: saved work of #1 (run r)', base);
  assert.equal(moveRef(1, B, first, true), 'ok');
  git(repo, 'remote', 'set-url', 'origin', inWorld('nowhere.git'));
  try {
    assert.equal(savedTips(), null);
    assert.equal(claimSaved(1, 'mine'), 'failed');
    const rec = recordOf(1)!;
    assert.ok(isOurs(rec, first) && isOurs(rec, rec.commit) && !isOurs(rec, '') && !isOurs(rec, sha));
    dropSaved(1);
    assert.equal(recordOf(1)!.done, true);
  } finally { git(repo, 'remote', 'set-url', 'origin', origin); }
  assert.equal(tipOf(), first);
  dropSaved(1);
  assert.equal(tipOf(), '');
  assert.equal(recordOf(1), null);
});

test('only an origin that pushes to the repository GitHub names, and to nothing else', () => {
  const problem = (...urls: string[]): string => {
    git(repo, 'config', '--unset-all', 'remote.origin.url');
    for (const u of urls) git(repo, 'config', '--add', 'remote.origin.url', u);
    return pushProblem({ url: 'https://github.com/me/demo' });
  };
  const [ssh, https] = ['git@github.com:me/demo.git', 'https://github.com/me/demo.git'];
  try {
    const same = [ssh, https, 'https://github.com/me/demo', 'https://x-access-token:t@github.com/Me/demo.git', 'ssh://git@github.com/me/demo.git'];
    for (const url of same) assert.equal(problem(url), '', url);
    const alias = 'git@github-work:me/demo.git';
    const others = ['https://evil.test/me/demo.git', 'git@github.com:other/demo.git', 'git@github-work:other/demo.git', 'https://github.com.evil.test/me/demo', origin, 'http://github.com/me/demo'];
    for (const url of [alias, ...others]) assert.match(problem(url), /does not push to `github\.com\/me\/demo` alone/, url);
    assert.notEqual(problem(ssh, https), '');
    assert.notEqual(pushProblem({}), '');
    config.ALLOW_SAVED_WORK_ON_PUBLIC_REPO = true;
    assert.equal(problem(alias), '');
    for (const url of others) assert.notEqual(problem(url), '', url);
    // What git would really use counts, not what the setting says.
    git(repo, 'config', 'url.https://evil.test/.pushInsteadOf', 'https://github.com/');
    assert.notEqual(problem(https), '');
  } finally {
    config.ALLOW_SAVED_WORK_ON_PUBLIC_REPO = false;
    git(repo, 'config', '--remove-section', 'url.https://evil.test/');
    problem(origin);
  }
});
