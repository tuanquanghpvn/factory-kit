import { inWorld, write } from './world.ts';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { limitedCommand, pidRunning, sleep } from '../../src/lib/proc.ts';

const read = (file: string): string => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };
/** Waits for WHAT, at most 30 s; an interrupted test never makes the others wait for ever. */
async function until(what: () => boolean): Promise<void> { for (let i = 0; i < 600 && !what(); i++) await sleep(50); }
const ended = (child: ChildProcess): Promise<unknown> => new Promise((done) => { child.on('close', done); });

// ---- src/limited.cjs ---------------------------------------------------------------------------
const status = inWorld('status');
const started = inWorld('started');   // the pid of what a command started
const limited = (seconds: number, ...command: string[]): number | null =>
  spawnSync(...limitedCommand(seconds, status, command), { stdio: 'ignore' }).status;
const gone = (file: string): boolean => read(file) !== '' && !pidRunning(read(file));

test('passes the exit code on; the status is two numbers', () => {
  assert.equal(limited(5, 'sh', '-c', 'exit 3'), 3);
  assert.match(read(status), /^3 [0-9]+$/);
  assert.ok(!fs.existsSync(`${status}.pid`));
});
const ends: [name: string, code: number, seconds: number, command: string[]][] = [
  ['ended by a signal is no success', 137, 5, ['sh', '-c', 'kill -KILL $$']],
  ['a command that is not there', 127, 5, [inWorld('no such command')]],
];
for (const [name, code, seconds, command] of ends) test(`${name}: ${code}`, () => {
  limited(seconds, ...command);
  assert.equal(read(status).split(' ')[0], String(code));
});
for (const [name, code, seconds, script] of [
  ['a timeout ends it and what it started', 124, 1, `sleep 60 & echo $! > ${started}; wait`],
  ['what it left running is ended', 0, 5, `sleep 60 >/dev/null & echo $! > ${started}`],
  ['one that ignores the end is killed', 124, 1, `trap '' TERM; echo $$ > ${started}; while :; do sleep 1; done`],
] as const) test(name, () => {
  fs.rmSync(started, { force: true });
  limited(seconds, 'sh', '-c', script);
  assert.equal(read(status).split(' ')[0], String(code));
  assert.ok(gone(started));
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) test(`its pid is in a file while it runs, and a stop ends it and what it started (${signal})`, async () => {
  fs.rmSync(started, { force: true });
  const child = spawn(...limitedCommand(60, status, ['sh', '-c', `sleep 60 & echo $! > ${started}; wait`]), { stdio: 'ignore' });
  const end = ended(child);
  await until(() => read(started) !== '');
  assert.equal(read(`${status}.pid`), String(child.pid));
  child.kill(signal);
  await end;
  assert.equal(read(status).split(' ')[0], '143');
  assert.ok(!fs.existsSync(`${status}.pid`) && gone(started));
});

// ---- the lock of an issue ------------------------------------------------------------------------
// Many runs find the lock of the same dead process at the same moment; who gets it stays alive for a while.
test('of many at the same time exactly one takes an abandoned lock over', async () => {
  const race = inWorld('race');
  const lock = path.join(race, '1.lock');
  write(path.join(lock, 'pid'), `${spawnSync('true').pid}\n`);
  const lib = (name: string): string => JSON.stringify(path.join(import.meta.dirname, '../../src/lib', name));
  const runner = write(inWorld('runner.mjs'), `
    import fs from 'node:fs';
    import { withLock } from ${lib('files.ts')};
    import { claimIssueLock } from ${lib('parked.ts')};
    import { sleepSync } from ${lib('io.ts')};
    process.chdir(${JSON.stringify(race)});
    const [n] = process.argv.slice(2);
    const until = (file) => { for (let i = 0; i < 1200 && !fs.existsSync(file); i++) sleepSync(25); };
    fs.writeFileSync('ready-' + n, '');
    until('go');
    if (withLock('take', () => claimIssueLock('1.lock', true))) fs.appendFileSync('got', process.pid + '\\n');
    fs.writeFileSync('done-' + n, '');
    until('end');`);
  const runners = Array.from({ length: 12 }, (_, n) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', runner, String(n)], { stdio: 'ignore' }));
  const all = Promise.all(runners.map(ended));
  const at = (what: string): boolean => fs.readdirSync(race).filter((f) => f.startsWith(`${what}-`)).length === 12;
  await until(() => at('ready'));
  write(path.join(race, 'go'), '');
  await until(() => at('done'));
  write(path.join(race, 'end'), '');
  await all;
  const got = read(path.join(race, 'got')).split('\n');
  assert.equal(got.length, 1);
  assert.equal(got[0], read(path.join(lock, 'pid')));
  assert.ok(runners.some((r) => String(r.pid) === got[0]));
});
