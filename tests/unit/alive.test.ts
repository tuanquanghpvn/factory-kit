import { inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { allGone, groupOf, linuxBoot, runningPid, stillRuns, whoIs, writePid } from '../../src/lib/alive.ts';
import { claimFolder } from '../../src/lib/loop.ts';
import { claimIssueLock, lockAbandoned } from '../../src/lib/parked.ts';
import { pidRunning } from '../../src/lib/proc.ts';

const me = process.pid;
const [boot = '', start = ''] = whoIs().split(' ');
const otherStart = `${boot} ${start}0`;   // a process of this boot that had this id before
const otherBoot = `x${boot} ${start}`;
const gone = spawnSync('true').pid;

test('who a process is stays the same, and another process is another', () => {
  assert.ok(boot && start);
  assert.equal(whoIs(), `${boot} ${start}`);
  assert.notEqual(whoIs(1), whoIs());
  assert.equal(whoIs(gone), '');
});
for (const [name, pid, who, runs] of [
  ['the same process', me, `${boot} ${start}`, true],
  ['only the id is known, as older versions wrote it', me, '', true],
  ['the id was given to another process', me, otherStart, false],
  ['the machine or the container restarted', me, otherBoot, false],
  ['a process that ended', gone, '', false],
] as const) test(`${name}: ${runs ? 'runs' : 'does not run'}`, () => assert.equal(stillRuns(pid, who), runs));

test('all is gone only when the group is, unless the machine restarted', () => {
  const group = groupOf()!;
  assert.equal(allGone(gone, otherStart, group), false);
  assert.equal(allGone(gone, otherBoot, group), true);
  assert.equal(allGone(me, otherStart, undefined), true);
  assert.equal(allGone(me, '', undefined), false);
});

const file = inWorld('some', 'pid');
test('a pid file holds who it is, for this id only', () => {
  writePid(file);
  assert.equal(runningPid(file), me);
  write(`${file}.who`, `${me} ${otherStart}\n`);
  assert.equal(runningPid(file), null);
  write(`${file}.who`, `${gone} ${otherStart}\n`);   // an older version replaced only the id
  assert.equal(runningPid(file), me);
  fs.rmSync(`${file}.who`);
  assert.equal(runningPid(file), me);
});

/** The lock of a run with this process's id and group. */
function lockOf(name: string, who: string | null): string {
  const lock = inWorld(name);
  write(path.join(lock, 'pid'), `${me}\n`);
  write(path.join(lock, 'pgid'), `${groupOf()}\n`);
  if (who !== null) write(path.join(lock, 'pid.who'), `${me} ${who}\n`);
  return lock;
}
test('the lock of an issue: of a killed container it is taken over, though its ids are in use again', () => {
  assert.equal(lockAbandoned(lockOf('a.lock', null)), false);
  assert.equal(lockAbandoned(lockOf('b.lock', `${boot} ${start}`)), false);
  assert.equal(lockAbandoned(lockOf('c.lock', otherStart)), false);   // its group can still be its agent's
  const lock = lockOf('d.lock', otherBoot);
  assert.equal(lockAbandoned(lock), true);
  assert.equal(claimIssueLock(lock, false), false);
  assert.equal(claimIssueLock(lock, true), true);
  assert.equal(lockAbandoned(lock), false);
});
test('a folder with a pid too: worker, loop, check', () => {
  const dir = inWorld('worker.lock');
  assert.ok(claimFolder(dir) && !claimFolder(dir));
  write(path.join(dir, 'pid.who'), `${me} ${otherBoot}\n`);
  assert.ok(claimFolder(dir));
});
test('a lock without a group, as the loop takes it: its process alone counts', () => {
  const lock = inWorld('loop.lock');
  assert.ok(claimIssueLock(lock, false, null));
  assert.equal(lockAbandoned(lock), false);
  write(path.join(lock, 'pid'), `${gone}\n`);
  assert.equal(lockAbandoned(lock), true);
});

test('a boot is known only with the start of its first process', () => {
  assert.equal(linuxBoot('id', '42'), 'id/42');
  assert.equal(linuxBoot('id', ''), '');   // /proc with hidepid
  assert.equal(linuxBoot('', '42'), '');
});
for (const [name, script] of [['no ps', null], ['a ps that knows no -p', '#!/bin/sh\necho "ps: unknown option" >&2; exit 1\n']] as const) {
  test(`${name}: a process that lives still holds its lock`, () => {
    const dir = inWorld(name);
    const before = process.env['PATH'];
    write(path.join(dir, 'ps'), script ?? '');   // not executable: not there
    if (script) fs.chmodSync(path.join(dir, 'ps'), 0o755);
    process.env['PATH'] = dir;
    try {
      assert.equal(pidRunning(me), true);
      assert.equal(pidRunning(gone), false);
      assert.ok(claimFolder(path.join(dir, 'lock')) && !claimFolder(path.join(dir, 'lock')));
    } finally { process.env['PATH'] = before; }
  });
}
