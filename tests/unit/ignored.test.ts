// What a try leaves in the files that git ignores is undone.
import { inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import { keepIgnored } from '../../src/lib/ignored.ts';
import { gitMust } from '../../src/lib/proc.ts';

const ROOT = inWorld('tree');
const at = (f: string): string => `${ROOT}/${f}`;
const text = (f: string): string => fs.readFileSync(at(f), 'utf8');
beforeEach(() => {
  fs.rmSync(ROOT, { recursive: true, force: true });
  write(at('.gitignore'), 'node_modules/\n*.db\ndata/\nctx/\n.env\ncurrent\n');
  gitMust(['init', '-q'], ROOT);
  write(at('dev.db'), 'seeded');
  write(at('data/a/one'), '1');
  write(at('ctx/spec.md'), 'spec');
  write(at('node_modules/dep/index.js'), 'dep');
  fs.symlinkSync('data/a', at('current'));
});

test('created files and folders go, changed and deleted ones are as before', () => {
  fs.chmodSync(at('dev.db'), 0o600);
  const before = fs.statSync(at('dev.db'));
  const kept = keepIgnored(ROOT, 'ctx');
  write(at('dev.db'), 'the last tester');
  write(at('other.db'), 'new');
  write(at('data/b/two'), '2');
  write(at('data/a/three'), '3');
  fs.rmSync(at('data/a/one'));
  fs.rmSync(at('current'));
  write(at('ctx/tester.md'), 'stays');
  assert.deepEqual(kept.restore(), []);
  assert.deepEqual([text('dev.db'), text('data/a/one'), text('ctx/tester.md'), fs.readlinkSync(at('current'))], ['seeded', '1', 'stays', 'data/a']);
  const after = fs.statSync(at('dev.db'));
  assert.deepEqual([after.mode, Math.round(after.mtimeMs)], [before.mode, Math.round(before.mtimeMs)]);
  for (const f of ['other.db', 'data/b', 'data/a/three']) assert.ok(!fs.existsSync(at(f)), f);
  write(at('dev.db'), 'again');
  kept.restore();
  assert.equal(text('dev.db'), 'seeded', 'a second time too');
  kept.drop();
});
test('a file that was swapped for a folder, and one written with its old time', () => {
  const kept = keepIgnored(ROOT, 'ctx');
  const { atime, mtime } = fs.statSync(at('data/a/one'));
  write(at('data/a/one'), '2');
  fs.utimesSync(at('data/a/one'), atime, mtime);
  fs.rmSync(at('dev.db'));
  write(at('dev.db/inside'), 'x');
  kept.restore();
  assert.deepEqual([text('dev.db'), text('data/a/one')], ['seeded', '1']);
  kept.drop();
});
test('installed dependencies are not looked at; ones that the try brought go', () => {
  const kept = keepIgnored(ROOT, 'ctx');
  write(at('node_modules/dep/index.js'), 'changed');
  write(at('web/node_modules/x/index.js'), 'new');
  assert.deepEqual(kept.restore(), []);
  assert.equal(text('node_modules/dep/index.js'), 'changed');
  assert.ok(!fs.existsSync(at('web/node_modules')));
  kept.drop();
});
test('a link is never followed', () => {
  write(inWorld('outside/file'), 'mine');
  const kept = keepIgnored(ROOT, 'ctx');
  fs.symlinkSync(inWorld('outside'), at('data/out'));
  kept.restore();
  assert.ok(!fs.existsSync(at('data/out')));
  assert.equal(fs.readFileSync(inWorld('outside/file'), 'utf8'), 'mine');
  kept.drop();
});
test('a folder that became a link to somewhere else comes back, and nothing is written over there', () => {
  write(inWorld('outside/one'), 'mine');
  const kept = keepIgnored(ROOT, 'ctx');
  fs.rmSync(at('data/a'), { recursive: true });
  fs.symlinkSync(inWorld('outside'), at('data/a'));
  assert.deepEqual(kept.restore(), []);
  assert.deepEqual([text('data/a/one'), fs.lstatSync(at('data/a')).isDirectory()], ['1', true]);
  assert.equal(fs.readFileSync(inWorld('outside/one'), 'utf8'), 'mine');
  kept.drop();
});
test('past the limits: small files first, and what was changed and has no copy is named', () => {
  write(at('big.db'), 'x'.repeat(5000));
  const kept = keepIgnored(ROOT, 'ctx', { files: 100, bytes: 1000 });
  write(at('big.db'), 'y');
  write(at('dev.db'), 'y');
  assert.deepEqual(kept.restore(), ['big.db']);
  assert.deepEqual([text('big.db'), text('dev.db')], ['y', 'seeded']);
  kept.drop();
  for (let i = 0; i < 20; i++) write(at(`data/many/${i}`), '');
  const few = keepIgnored(ROOT, 'ctx', { files: 10, bytes: 1000 });
  write(at('data/new'), '');
  write(at('new.db'), '');
  few.restore();
  assert.ok(fs.existsSync(at('data/new')) && !fs.existsSync(at('new.db')), 'only the folder with too many files is left alone');
  few.drop();
});
test('the copies are gone at the end', () => {
  const kept = keepIgnored(ROOT, 'ctx');
  assert.ok(fs.existsSync(kept.copies));
  kept.drop();
  assert.ok(!fs.existsSync(kept.copies));
});
