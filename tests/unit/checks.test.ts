import { commit, git, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { checkChanges, isCheckFile, suppressionsAdded } from '../../src/lib/checks.ts';
import { loadConfig } from '../../src/lib/config.ts';

const at = (file: string): string => path.join(repo, file);
const text = (file: string): string => fs.readFileSync(at(file), 'utf8');
write(at('package.json'), '{ "scripts": { "test": "vitest run", "docs": "typedoc" }, "dependencies": { "a": "1" }, "jest": { "bail": true } }\n');
for (const f of ['tsconfig.json', 'pkg/old/tsconfig.json']) write(at(f), '{}\n');
for (const f of ['src/a.ts', 'test/a.test.ts']) write(at(f), 'x\n');
write(at('pyproject.toml'), '[project]\ndependencies = ["a"]\n\n[tool.ruff.lint]\nselect = ["E", "F"]\n');
write(at('Cargo.toml'), '[dependencies]\na = "1"\n\n[lints.clippy]\nall = "deny"\n');
const base = commit(repo);
loadConfig();
afterEach(() => { git(repo, 'reset', '-q', '--hard', base); });
after(() => { fs.rmSync(at('.factory'), { recursive: true, force: true }); });

type Package = Record<'scripts' | 'dependencies' | 'jest', Record<string, unknown>>;
function pkg(change: (p: Package) => void): void {
  const p = JSON.parse(text('package.json')) as Package;
  change(p);
  write(at('package.json'), JSON.stringify(p));
}
const replace = (file: string, from: string, to: string): string => write(at(file), text(file).replace(from, to));
/** What decides the checks and changed: "kind status path what", one line each. */
function changes(): string[] {
  commit(repo);
  return checkChanges(repo, base, 'HEAD').map((c) => Object.values(c).join(' '));
}
const some = (lines: string[], start: string, has = ''): void =>
  assert.ok(lines.some((l) => l.startsWith(start) && l.includes(has)), `no "${start} ... ${has}" in ${JSON.stringify(lines)}`);

test('an existing script that changes: refused, and named', () => {
  pkg((p) => { p.scripts['test'] = 'vitest run src/a.ts'; });
  assert.deepEqual(changes(), ['refused M package.json script test']);
});
test('an existing script that goes: refused', () => { pkg((p) => { delete p.scripts['docs']; }); some(changes(), 'refused', 'script docs'); });
test('a hook of an existing script: refused', () => { pkg((p) => { p.scripts['pretest'] = 'rm -r test'; }); some(changes(), 'refused', 'script pretest'); });
test('a new script that a gate runs: refused', () => { pkg((p) => { p.scripts['lint'] = 'true'; }); some(changes(), 'refused', 'script lint'); });
test('test configuration inside package.json: refused', () => { pkg((p) => { p.jest['testPathIgnorePatterns'] = ['a']; }); some(changes(), 'refused', 'jest'); });
test('a dependency and another new script: fine', () => {
  pkg((p) => { p.dependencies['b'] = '2'; p.scripts['seed'] = 'node seed.js'; });
  assert.deepEqual(changes(), []);
});
test('a package.json that cannot be read: refused', () => { write(at('package.json'), 'not json\n'); some(changes(), 'refused'); });

test('an existing configuration file: refused', () => {
  write(at('tsconfig.json'), '{ "exclude": ["src"] }\n');
  assert.deepEqual(changes(), ['refused M tsconfig.json configuration file']);
});
test('renamed away: refused', () => { git(repo, 'mv', 'tsconfig.json', 'tsconfig.old.json'); some(changes(), 'refused D tsconfig.json'); });
test('a new one in a folder that existed can override the old one: refused', () => {
  write(at('src/eslint.config.mjs'), 'export default []\n');
  some(changes(), 'refused A src/eslint.config.mjs');
});
for (const [name, change, told] of [
  ['a new package with its own', () => write(at('pkg/new/tsconfig.json'), '{}\n'), 'noted A pkg/new/tsconfig.json'],
  ['a package removed whole', () => fs.rmSync(at('pkg/old'), { recursive: true }), 'noted D pkg/old/tsconfig.json'],
] as const) {
  test(`${name}: allowed, and told`, () => {
    change();
    const found = changes();
    some(found, told);
    assert.ok(!found.some((l) => l.startsWith('refused')));
  });
}

test('pyproject.toml: a dependency is fine', () => { replace('pyproject.toml', '"a"', '"a", "b"'); assert.deepEqual(changes(), []); });
test('pyproject.toml: a ruff rule is not', () => { replace('pyproject.toml', '"E", "F"', '"E"'); some(changes(), 'refused M pyproject.toml'); });
test('Cargo.toml: a dependency is fine', () => { replace('Cargo.toml', 'a = "1"', 'a = "2"'); assert.deepEqual(changes(), []); });
test('Cargo.toml: a lint is not', () => { replace('Cargo.toml', 'deny', 'allow'); some(changes(), 'refused M Cargo.toml'); });
test('ordinary code: nothing', () => {
  write(at('src/a.ts'), 'y\n');
  assert.deepEqual([changes(), suppressionsAdded(repo, base, 'HEAD')], [[], []]);
});

test('new suppressions are found with their line; ordinary code is not', () => {
  write(at('src/a.ts'), 'x\n// eslint-disable-next-line no-eval\n// @ts-ignore\ncheckout.skip(1)\n');
  write(at('test/a.test.ts'), "x\nit.skip('later', () => {})\n");
  commit(repo);
  const found = suppressionsAdded(repo, base, 'HEAD');
  assert.equal(found.length, 3);
  some(found, 'src/a.ts:2: ', 'eslint-disable');
  some(found, 'src/a.ts:3: ');
  some(found, 'test/a.test.ts:2: ');
});
test('a repository adds to CHECK_GLOBS, it does not replace it', () => {
  write(at('.factory/config.conf'), 'CHECK_GLOBS="scripts/check.sh"\n');
  loadConfig();
  assert.deepEqual(['scripts/check.sh', 'tsconfig.json', 'src/a.ts'].map(isCheckFile), [true, true, false]);
});
