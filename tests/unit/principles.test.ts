import { commit, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { config, principles, protectedMatch, readPrinciples } from '../../src/lib/config.ts';
import { principlesAt, principlesFor, principlesNote } from '../../src/lib/principles.ts';

const usual = config.PRINCIPLES;
beforeEach(() => { config.PRINCIPLES = usual; });
const paths = (list: readonly { path: string }[]): string[] => list.map((p) => p.path);

test('words of role:path, in their order, each once', () => {
  assert.deepEqual(readPrinciples(' design:docs/a.md\tdesign:docs/b-1.md design:docs/a.md threats:.github/T.md ').found,
    [{ role: 'design', path: 'docs/a.md' }, { role: 'design', path: 'docs/b-1.md' }, { role: 'threats', path: '.github/T.md' }]);
});
test('no document: another role, or a path that leaves the repository or means something in a glob or a shell', () => {
  const bad = ['docs/a.md', 'taste:a.md', 'design:', 'design:/etc/passwd', 'design:../a.md', 'design:docs/../../a.md', 'design:./a.md', 'design:docs/',
    'design:docs/*.md', 'design:.git/config', 'design:a%id.md', 'design:$(id)', 'design:-x', 'design:a;b', 'design:a:b'];
  assert.deepEqual(readPrinciples(bad.join(' ')), { found: [], bad });
});
test('they are protected, also when missing, and only they', () => {
  assert.equal(principles().length, 3);
  assert.equal(protectedMatch('docs/DESIGN.md'), 'docs/DESIGN.md');
  assert.equal(protectedMatch('docs/DESIGN.md.txt'), null);
  assert.equal(protectedMatch('sub/docs/DESIGN.md'), null);
  config.PRINCIPLES = '';
  assert.equal(protectedMatch('docs/DESIGN.md'), null);
  assert.equal(protectedMatch('.factory/config.conf'), '.factory/**');
});
test('only files of the commit count, not folders and links; each reader has its own', () => {
  write(path.join(repo, 'docs/PRODUCT.md'), 'P');
  write(path.join(repo, 'docs/THREAT_MODEL.md'), 'T');
  fs.symlinkSync('PRODUCT.md', path.join(repo, 'docs/DESIGN.md'));
  const base = commit(repo);
  assert.deepEqual(paths(principlesAt(base, repo)), ['docs/PRODUCT.md', 'docs/THREAT_MODEL.md']);
  config.PRINCIPLES = 'design:docs threats:docs/THREAT_MODEL.md';
  assert.deepEqual(paths(principlesAt(base, repo)), ['docs/THREAT_MODEL.md']);
  config.PRINCIPLES = 'product:docs/PRODUCT.md design:docs/PRODUCT.md threats:docs/THREAT_MODEL.md';
  const roles = (who: Parameters<typeof principlesFor>[0]): string => principlesFor(who, base, repo).map((p) => p.role).join();
  assert.deepEqual([roles('implementer'), roles('fixer'), roles('reviewer'), roles('tester'), roles('verifier')],
    ['product,design,threats', 'product,design,threats', 'design,threats', 'design', 'threats']);
  assert.ok(principlesNote('verifier', base, repo).includes('git show ' + base + ':docs/THREAT_MODEL.md'));
  const seen = principlesNote('tester', base, repo);
  assert.ok(seen.includes('git show ' + base + ':docs/PRODUCT.md') && seen.includes('never decide a criterion alone') && !seen.includes('THREAT_MODEL'));
  assert.ok(seen.includes('The approved input and the criteria win'));
  for (const who of ['tester', 'reviewer', 'verifier'] as const) assert.ok(!/approved (task|input)/i.test(principlesNote(who, base, repo, true)), who);
  assert.equal(principlesNote('tester', 'no-such-commit', repo), '');
  assert.equal(principlesNote('verifier', 'no-such-commit', repo), '');
});
