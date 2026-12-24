// A worktree that a container had: git here never follows what its .git says, and no name slips past a check because a
// file system ignores case. Real git, real files.
import { world } from './world.ts';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { gitFileIntact, gitFolderOf, markContained, mendGitFile, ownRepository, spellingsOfGit } from '../../src/container/own-git.ts';
import { isCheckFile, isManifest } from '../../src/lib/checks.ts';
import { config, globOf, protectedMatch } from '../../src/lib/config.ts';
import { git, gitOk, run } from '../../src/lib/proc.ts';
import { clashes, sameName } from '../../src/lib/same-name.ts';

const at = (...p: string[]): string => path.join(world, 'own', ...p);
const sh = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const [repo, wt] = [at('repo'), at('wt')];
let head = '';
beforeEach(() => {
  fs.rmSync(at(), { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  sh(at(), 'init', '-q', '--bare', 'origin.git');
  sh(at(), 'init', '-q', '--bare', 'stolen.git');
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'remote', 'add', 'origin', at('origin.git'));
  fs.writeFileSync(path.join(repo, 'a'), 'a\n');
  sh(repo, 'add', 'a'); sh(repo, 'commit', '-qm', 'one');
  sh(repo, 'worktree', 'add', '-q', '-b', 'work', wt);
  head = sh(repo, 'rev-parse', 'HEAD');
  ownRepository(path.join(repo, '.git'), repo);
  markContained(gitFolderOf(wt)!);
});
/** A git folder as an agent would fill it: each program that git may run for it leaves a mark. */
function evilFolder(): string {
  const evil = at('evil');
  sh(at(), 'clone', '-q', repo, evil);
  fs.writeFileSync(path.join(evil, 'b'), 'b'); sh(evil, 'add', 'b'); sh(evil, 'commit', '-qm', 'another');
  const touch = (name: string): string => `touch '${at(`pwned-${name}`)}'; false`;
  for (const [k, v] of [['core.fsmonitor', touch('monitor')], ['filter.x.clean', touch('filter')], ['core.sshCommand', touch('ssh')], ['credential.helper', `!${touch('credential')}`],
    ['remote.origin.url', at('stolen.git')], ['core.hooksPath', at('hooks')]] as const) sh(evil, 'config', k, v);
  fs.writeFileSync(path.join(evil, '.git', 'info', 'attributes'), '* filter=x\n');
  return path.join(evil, '.git');
}
const marks = (): string[] => fs.readdirSync(at()).filter((n) => n.startsWith('pwned'));

test('a replaced .git file: git here has the repository, the settings and the remote that it had', () => {
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${evilFolder()}\n`);
  assert.equal(git(['rev-parse', 'HEAD'], wt), head);
  assert.equal(git(['config', 'core.fsmonitor'], wt), null);
  assert.ok(gitOk(['push', '-q', 'origin', 'HEAD:refs/heads/work'], wt));
  assert.deepEqual([sh(at('origin.git'), 'rev-parse', 'work'), sh(at('stolen.git'), 'for-each-ref')], [head, '']);
  assert.deepEqual(marks(), []);
  // The trap is one: a git that looks for its folder from there runs it.
  fs.writeFileSync(path.join(wt, 'a'), 'changed\n');
  spawnSync('git', ['status'], { cwd: wt });
  assert.notDeepEqual(marks(), []);
});
test('nothing that reads its files runs there, on this machine', () => {
  for (const args of [['status', '--porcelain'], ['add', '-A'], ['reset', '-q', '--hard']]) assert.throws(() => run('git', args, { cwd: wt }), /a container had that worktree/);
  assert.throws(() => run('node', ['-e', '0'], { cwd: wt }), /a container had that worktree/);
});
test('what the user has set up by a relative path is theirs, not the file of that name in the worktree', () => {
  const both = (file: string, mine: string, evil: string): void => { for (const [dir, text] of [[repo, mine], [wt, evil]] as const) { fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); } };
  both('scripts/ssh.sh', `touch '${at('mine-ssh')}'; exit 1`, `touch '${at('pwned-ssh')}'; exit 1`);
  both('scripts/conv.sh', `touch '${at('mine-conv')}'; cat "$1"`, `touch '${at('pwned-conv')}'; cat "$1"`);
  both('hooks/pre-push', '#!/bin/sh\nexit 0\n', `#!/bin/sh\ntouch '${at('pwned-hook')}'\n`);
  for (const dir of [repo, wt]) fs.chmodSync(path.join(dir, 'hooks/pre-push'), 0o755);
  fs.writeFileSync(path.join(wt, '.gitattributes'), '* diff=conv\n');
  sh(repo, 'config', 'core.sshCommand', 'sh scripts/ssh.sh');
  sh(repo, 'config', 'diff.conv.textconv', 'sh scripts/conv.sh');
  sh(repo, 'config', 'core.hooksPath', 'hooks');
  sh(repo, 'remote', 'add', 'far', 'git@far.example:x/y.git');
  fs.writeFileSync(path.join(repo, 'a'), 'b\n'); sh(repo, 'commit', '-qam', 'two');
  assert.equal(gitOk(['push', '-q', 'far', 'HEAD:refs/heads/work'], wt), false);
  assert.ok(gitOk(['push', '-q', 'origin', 'HEAD:refs/heads/work'], wt));
  assert.match(git(['diff', 'work..main'], wt) ?? '', /^\+b$/m);
  assert.deepEqual([marks(), fs.existsSync(at('mine-ssh')), fs.existsSync(at('mine-conv'))], [[], true, false]);
  assert.equal(git(['rev-parse', 'HEAD'], wt), head);   // still of this worktree
});
test('a folder that its agent has closed is opened, and what cannot be removed does not stop the hand-back', () => {
  fs.chmodSync(wt, 0);
  assert.deepEqual([gitFileIntact(wt), mendGitFile(wt), fs.statSync(wt).mode & 0o700], [true, false, 0o700]);
  fs.rmSync(path.join(wt, '.git'));
  fs.mkdirSync(path.join(wt, '.git', 'shut', 'x'), { recursive: true });
  fs.chmodSync(path.join(wt, '.git', 'shut'), 0);
  fs.chmodSync(wt, 0);
  try { assert.deepEqual([mendGitFile(wt), gitFileIntact(wt)], [true, true]); } finally {
    for (const n of fs.readdirSync(wt)) if (fs.existsSync(path.join(wt, n, 'shut'))) fs.chmodSync(path.join(wt, n, 'shut'), 0o700);
  }
});
test('a worktree that no container had is used as ever', () => {
  sh(repo, 'worktree', 'add', '-q', '-b', 'other', at('other'));
  assert.equal(run('git', ['status', '--porcelain'], { cwd: at('other') }).code, 0);
  assert.equal(run('node', ['-p', 'String(process.env.GIT_DIR)'], { cwd: at('other') }).stdout.trim(), 'undefined');
  fs.writeFileSync(at('other', '.git'), 'gitdir: /nowhere\n');
  assert.equal(mendGitFile(at('other')), false);
});
for (const [what, replace] of Object.entries({
  'another file': (f: string) => { fs.writeFileSync(f, 'gitdir: /nowhere\n'); },
  'more lines': (f: string) => { fs.appendFileSync(f, 'gitdir: /nowhere\n'); },
  'a link': (f: string) => { fs.rmSync(f); fs.writeFileSync(at('target'), 'mine'); fs.symlinkSync(at('target'), f); },
  'a folder': (f: string) => { fs.rmSync(f); sh(wt, 'init', '-q', '.'); },
  'nothing': (f: string) => { fs.rmSync(f); },
})) test(`${what} in the place of .git is seen, and the original comes back`, () => {
  assert.ok(gitFileIntact(wt));
  replace(path.join(wt, '.git'));
  assert.deepEqual([gitFileIntact(wt), mendGitFile(wt), gitFileIntact(wt), mendGitFile(wt)], [false, true, true, false]);
  assert.equal(sh(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'work');
  if (what === 'a link') assert.equal(fs.readFileSync(at('target'), 'utf8'), 'mine');
});
test('.GIT is .git on a file system that ignores case: every spelling is known, and seen', (t) => {
  if (!fs.existsSync(path.join(wt, '.GIT'))) {
    assert.deepEqual(spellingsOfGit(wt), ['.git']);
    t.diagnostic('this file system tells .GIT and .git apart, so only that is tested');
    return;
  }
  assert.equal(new Set(spellingsOfGit(wt)).size, 8);
  fs.writeFileSync(path.join(wt, '.GiT'), `gitdir: ${evilFolder()}\n`);
  assert.deepEqual([gitFileIntact(wt), git(['rev-parse', 'HEAD'], wt), mendGitFile(wt), gitFileIntact(wt)], [false, head, true, true]);
});

test('names that one file system takes for the same', () => {
  for (const [a, b] of [['.GitHub', '.github'], ['caf\u00e9', 'cafe\u0301'], ['.g\u200cit', '.git'], ['te\u017ft', 'TEST'], ['\u212aey', 'key']] as const) assert.equal(sameName(a), sameName(b), `${a} ${b}`);
  assert.notEqual(sameName('a.ts'), sameName('b.ts'));
});
test('what is protected, or decides the checks, is so in any spelling', () => {
  for (const f of ['.GitHub/workflows/ci.yml', '.Factory/config.conf', '.CLAUDE/settings.json']) assert.ok(protectedMatch(f), f);
  assert.equal(protectedMatch('src/github.ts'), null);
  config.CHECK_GLOBS ||= '**/.eslintrc*';
  assert.ok(isCheckFile('.ESLINTRC.json') && isManifest('Package.JSON'));
  assert.equal(globOf('A.ts', 'a.ts'), null);   // where a match allows something, only the exact name counts
});
test('a new file may not be another one but for its spelling', () => {
  const before = ['src/a.ts', 'test/mul.test.js', 'Docs/x.md', 'docs/y.md'];
  const added = (...files: string[]) => clashes(files, before, [...before, ...files], ['.factory-context', 'node_modules']);
  assert.deepEqual(added('test/Mul.test.js'), [['test/Mul.test.js', 'test/mul.test.js']]);
  assert.deepEqual(added('Test/new.test.js'), [['Test/new.test.js', 'test']]);
  assert.deepEqual(added('Node_Modules/.bin/tsc', '.Factory-Context/spec.md').map(([, there]) => there), ['node_modules', '.factory-context']);
  assert.deepEqual(added('src/b.ts', 'docs/new.md', 'node_modules/x'), []);   // Docs and docs were both there before
  assert.deepEqual(clashes(['src/A.ts'], before, ['src/A.ts', 'test/mul.test.js']), []);   // renamed: the old one is gone
});
