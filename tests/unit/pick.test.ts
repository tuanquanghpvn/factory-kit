import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { globOf } from '../../src/lib/config.ts';
import { pick, readSuites, type Suite } from './pick.ts';

const suite = (name: string, weight: number, covers = ''): Suite => ({ name, weight, covers });
const CORE = [suite('unit', 30, 'src/lib/**'), suite('smoke', 60, 'src/**')];
const SETUP = suite('setup', 60, 'docs/** skills/** *.md');

test('the core always runs, and what covers the change', () => {
  const p = pick(['src/watch/tick.ts'], [...CORE, suite('watch', 50, 'src/watch/**'), suite('bugs', 90, 'src/run/**')], 4);
  assert.deepEqual(p, { run: ['unit', 'smoke', 'watch'], left: [], uncovered: [], all: false });
});
test('a changed suite covers itself', () => {
  const p = pick(['tests/suites/bugs.sh'], [...CORE, suite('bugs', 90, 'src/run/**')], 4);
  assert.deepEqual([p.run, p.uncovered], [['unit', 'smoke', 'bugs'], []]);
});
test('those that cover the most changed files come first, then the shortest', () => {
  const p = pick(['src/a.ts', 'src/b.ts'], [...CORE, suite('one', 10, 'src/a.ts'), suite('long', 90, 'src/a.ts src/b.ts'), suite('short', 40, 'src/a.ts src/b.ts')], 4);
  assert.deepEqual(p.run, ['unit', 'smoke', 'short', 'long', 'one']);
});
test('one that does not fit is left out and named; a shorter one after it still runs', () => {
  const p = pick(['src/a.ts', 'src/b.ts'], [...CORE, suite('big', 200, 'src/a.ts src/b.ts'), suite('small', 20, 'src/a.ts')], 1, 150);
  assert.deepEqual([p.run, p.left], [['unit', 'smoke', 'small'], ['big']]);
});
test('the limit is about the time they take together, not about their sum', () => {
  const more = [1, 2, 3].map((i) => suite(`s${i}`, 100, 'src/**'));
  assert.deepEqual(pick(['src/a.ts'], [...CORE, ...more], 4, 100).left, []);
  assert.equal(pick(['src/a.ts'], [...CORE, ...more], 1, 200).left.length, 2);
});
test('test code that all share matches every suite, and says so', () => {
  for (const file of ['tests/lib.sh', 'tests/run.sh', 'tests/unit/pick.ts', 'tests/fake/gh']) {
    const p = pick([file], [...CORE, suite('bugs', 90, 'src/run/**')], 4);
    assert.deepEqual(p, { run: ['unit', 'smoke', 'bugs'], left: [], uncovered: [], all: true }, file);
  }
});
test('only docs: the suite that checks them, and nothing end to end', () => {
  assert.deepEqual(pick(['docs/running.md', 'README.md', 'skills/run/SKILL.md'], [...CORE, SETUP], 4).run, ['setup']);
  assert.deepEqual(pick(['README.md', 'src/a.ts'], [...CORE, SETUP], 4).run, ['unit', 'smoke', 'setup']);
});
test('a file that no suite but the core covers is named, and the core runs', () => {
  const p = pick(['src/new.ts'], [...CORE, suite('bugs', 90, 'src/run/**')], 4);
  assert.deepEqual([p.run, p.uncovered], [['unit', 'smoke'], ['src/new.ts']]);
});
test('nothing changed: nothing runs', () => {
  assert.deepEqual(pick([], [...CORE, SETUP], 4), { run: [], left: [], uncovered: [], all: false });
});

// ---- the headers of the real suites ---------------------------------------------------------------
const root = path.join(import.meta.dirname, '..', '..');
const real = readSuites(path.join(root, 'tests', 'suites'));
/** The files of the kit; without git (the kit in a container) there are none to compare with. */
function tracked(): string[] {
  try { return execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean); } catch { return []; }
}
const files = tracked();
test('every suite says what it covers', () => {
  assert.deepEqual(real.filter((s) => !s.covers).map((s) => s.name), []);
});
test('no suite is so long that --changed has no room for it', () => {
  assert.deepEqual(real.filter((s) => s.weight > 240).map((s) => `${s.name} ${s.weight}`), []);
});
test('every file that decides how the factory works is covered by a suite besides the core', { skip: !files.length }, () => {
  const parts = 'src/** prompts/** settings/** hooks/** scripts/** bin/** reviewers/** routines/** templates/** defaults.conf';
  const covers = real.filter((s) => !['unit', 'smoke'].includes(s.name)).map((s) => s.covers).join(' ');
  assert.deepEqual(files.filter((f) => globOf(f, parts) !== null && globOf(f, covers) === null), []);
});
test('files that many suites test name those that would find a break', () => {
  const covering = (file: string): string[] => real.filter((s) => globOf(file, s.covers) !== null).map((s) => s.name);
  const must: Record<string, string[]> = {
    'src/lib/text.ts': ['history-batch'],
    'src/lib/config.ts': ['features-refused', 'saved-work-private', 'tester-settings'],
    'src/commands/release.ts': ['features-refused', 'saved-work-away', 'saved-work-word'],
    'src/run/handback.ts': ['saved-work', 'saved-work-private'],
    'src/run/worktree.ts': ['saved-work', 'saved-work-trust'],
    'src/run/pick.ts': ['saved-work', 'saved-work-away'],
  };
  for (const [file, names] of Object.entries(must)) assert.deepEqual(names.filter((n) => !covering(file).includes(n)), [], file);
});
test('what a suite covers is there', { skip: !files.length }, () => {
  const gone = real.flatMap((s) => s.covers.split(' ').filter((g) => g && !files.some((f) => globOf(f, g) !== null)).map((g) => `${s.name}: ${g}`));
  assert.deepEqual(gone, []);
});
