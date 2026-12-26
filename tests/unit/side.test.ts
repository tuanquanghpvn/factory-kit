import { commit, git, inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { config } from '../../src/lib/config.ts';
import { sideWorktree } from '../../src/lib/kit.ts';
import { dropSide, putSide } from '../../src/run/side.ts';

// An npm that only counts its installs, and fails when it is told to.
const [installs, broken, log] = [inWorld('installs'), inWorld('broken'), inWorld('setup.log')];
fs.chmodSync(write(inWorld('bin', 'npm'), `#!/bin/sh\necho x >> '${installs}'\n[ ! -e '${broken}' ]\n`), 0o755);
process.env['PATH'] = `${inWorld('bin')}:${process.env['PATH']}`;
const installed = (): number => (fs.existsSync(installs) ? fs.readFileSync(installs, 'utf8').trim().split('\n').length : 0);

write(path.join(repo, '.gitignore'), 'deps/\n');
write(path.join(repo, 'package.json'), '{}\n');
write(path.join(repo, 'a.txt'), 'A\n');
const A = commit(repo);
write(path.join(repo, 'a.txt'), 'B\n');
const B = commit(repo);
write(path.join(repo, 'sub', 'package.json'), '{}\n');
const C = commit(repo);

const r = { worktree: inWorld('wt', 'feat-1') };
git(repo, 'worktree', 'add', '-q', '-b', 'factory/feat-1', r.worktree, A);
const side = sideWorktree(r.worktree);
const inSide = (...parts: string[]): string => path.join(side, ...parts);
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const listed = (): boolean => git(repo, 'worktree', 'list').includes('-side');
const put = async (sha: string): Promise<void> => assert.deepEqual(await putSide(r, sha, log), { dir: side });
beforeEach(() => {
  dropSide(r);
  for (const f of [installs, broken]) fs.rmSync(f, { force: true });
  config.SETUP_CMD = '';
});

test('it is made at the commit, next to the worktree of the run', async () => {
  await put(A);
  assert.ok(side.endsWith('feat-1-side') && listed());
  assert.equal(read(inSide('a.txt')), 'A\n');
});
test('what was written in it is gone at the next use, and never in the worktree of the run', async () => {
  await put(A);
  write(inSide('a.txt'), 'changed\n');
  write(inSide('new', 'x.txt'), 'x\n');
  write(inSide('deps', 'x'), 'x\n');
  git(inWorld(), 'init', '-q', inSide('nested'));
  await put(B);
  assert.equal(read(inSide('a.txt')), 'B\n');
  assert.ok(!fs.existsSync(inSide('new')) && !fs.existsSync(inSide('nested')));
  assert.ok(fs.existsSync(inSide('deps', 'x')), 'ignored files stay');
  assert.equal(git(r.worktree, 'status', '--porcelain'), '');
  assert.equal(read(path.join(r.worktree, 'a.txt')), 'A\n');
});
test('a HEAD that was put on the branch of the run does not move that branch', async () => {
  await put(A);
  git(side, 'symbolic-ref', 'HEAD', 'refs/heads/factory/feat-1');
  await put(B);
  assert.equal(git(repo, 'rev-parse', 'factory/feat-1'), A);
  assert.equal(git(side, 'rev-parse', 'HEAD'), B);
});
test('one that git cannot use any more is made again', async () => {
  await put(A);
  fs.rmSync(inSide('.git'));
  await put(B);
  assert.equal(read(inSide('a.txt')), 'B\n');
});
test('dropped: the folder is gone, and git does not name it', async () => {
  await put(A);
  dropSide(r);
  assert.ok(!fs.existsSync(side) && !listed());
});
test('one that this run did not make is not its to drop', () => {
  git(repo, 'worktree', 'add', '-q', '--detach', side, A);
  dropSide(r);
  assert.ok(listed());
  git(repo, 'worktree', 'remove', '--force', side);
});
test('a leftover folder that git does not know is replaced', async () => {
  write(inSide('left.txt'), 'x\n');
  await put(A);
  assert.ok(!fs.existsSync(inSide('left.txt')) && listed());
});
test('dependencies: installed once, and again when a manifest differs', async () => {
  await put(A);
  await put(B);
  assert.equal(installed(), 1);
  await put(C);
  assert.equal(installed(), 2);
  await put(C);
  assert.equal(installed(), 2);
});
test('with SETUP_CMD: again when any file differs', async () => {
  config.SETUP_CMD = 'npm run setup';
  await put(A);
  await put(A);
  assert.equal(installed(), 1);
  await put(B);
  assert.equal(installed(), 2);
});
test('a setup that fails, and a commit that is not there: one short sentence, and the next use tries again', async () => {
  write(broken, '');
  assert.deepEqual(await putSide(r, A, log), { problem: 'the setup of the side worktree failed (setup.log)' });
  fs.rmSync(broken);
  await put(A);
  assert.equal(installed(), 2);
  assert.deepEqual(await putSide(r, '0'.repeat(40), log), { problem: 'the side worktree could not be made' });
  assert.match(read(log), /^fatal: /m);   // what git said is in the log
});
