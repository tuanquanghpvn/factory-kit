// Files put back as they were approved, whatever was done to them, and processes known by their environment.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { putBack, takeApproved } from '../../src/lib/approved-files.ts';
import { endMarked } from '../../src/lib/marked.ts';

function place(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approved-'));
  fs.mkdirSync(path.join(dir, 'a/bench/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a/bench/run.sh'), 'echo 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'a/bench/data/size'), '9');
  fs.symlinkSync('size', path.join(dir, 'a/bench/data/link'));
  return dir;
}
const outside = (): string => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-')); fs.writeFileSync(path.join(dir, 'run.sh'), 'theirs'); return dir; };

const changes: [name: string, change: (dir: string, other: string) => void][] = [
  ['another content', (d) => fs.writeFileSync(path.join(d, 'a/bench/run.sh'), 'echo 2')],
  ['another mode', (d) => fs.chmodSync(path.join(d, 'a/bench/run.sh'), 0o600)],
  ['a file more', (d) => fs.writeFileSync(path.join(d, 'a/bench/data/more'), 'x')],
  ['a file less', (d) => fs.rmSync(path.join(d, 'a/bench/data/size'))],
  ['a folder in the place of a file', (d) => { fs.rmSync(path.join(d, 'a/bench/run.sh')); fs.mkdirSync(path.join(d, 'a/bench/run.sh/x'), { recursive: true }); }],
  ['a link in the place of the folder', (d, o) => { fs.rmSync(path.join(d, 'a/bench'), { recursive: true }); fs.symlinkSync(o, path.join(d, 'a/bench')); }],
  ['a link in the place of the folder above', (d, o) => { fs.rmSync(path.join(d, 'a'), { recursive: true }); fs.symlinkSync(o, path.join(d, 'a')); }],
];
for (const [name, change] of changes) {
  test(`put back after ${name}`, () => {
    const [dir, other] = [place(), outside()];
    const approved = takeApproved(dir, ['a/bench'], 'HEAD')!;
    change(dir, other);
    assert.equal(putBack(dir, approved), true);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'a/bench')).sort(), ['data', 'run.sh']);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'a/bench/data')).sort(), ['link', 'size']);
    assert.equal(fs.readFileSync(path.join(dir, 'a/bench/run.sh'), 'utf8'), 'echo 1\n');
    assert.equal(fs.statSync(path.join(dir, 'a/bench/run.sh')).mode & 0o777, 0o755);
    assert.equal(fs.readlinkSync(path.join(dir, 'a/bench/data/link')), 'size');
    assert.deepEqual(fs.readdirSync(other), ['run.sh']);   // nothing outside is touched
    assert.equal(fs.readFileSync(path.join(other, 'run.sh'), 'utf8'), 'theirs');
  });
}
test('what is not there cannot be approved', () => assert.equal(takeApproved(place(), ['a/none'], 'HEAD'), null));

test('a process in a session of its own is found by its environment, and no other one', async () => {
  const start = (value: string) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', env: { ...process.env, FACTORY_TEST_MARK: value } });
  const [mine, other] = [start(`/x/${process.pid}`), start(`/x/${process.pid}-base`)];
  try {
    const gone = new Promise((resolve) => mine.on('exit', (_, signal) => resolve(signal)));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(endMarked('FACTORY_TEST_MARK', `/x/${process.pid}`), 1);
    assert.equal(await gone, 'SIGKILL');
    assert.equal(other.exitCode ?? other.signalCode, null);
  } finally { other.kill('SIGKILL'); mine.kill('SIGKILL'); }
});
