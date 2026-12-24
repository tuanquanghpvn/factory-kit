import { data, heard, inWorld, newRepo, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { config, loadConfig } from '../../src/lib/config.ts';
import { useRepo } from '../../src/lib/kit.ts';

const PWNED = inWorld('pwned');
const shared = path.join(repo, '.factory', 'config.conf');
beforeEach(() => {
  useRepo(repo);
  fs.rmSync(data, { recursive: true, force: true });
  write(path.join(repo, 'package.json'), '{}');
  write(shared, `# shared
GATE_CMD_LINT="node -e 'console.log(\\"shared lint\\")'"
PROTECTED_GLOBS="src/secret/**"
ALLOWED_AUTHORS="mallory"
MAX_TEST_LINES=900 # a comment
X=$(touch ${PWNED})
`);
});

test('the shared file is read: a gate command, a limit', () => {
  heard(loadConfig);
  assert.equal(config.MAX_TEST_LINES, 900);
  assert.equal(config.GATE_CMD_LINT, "node -e 'console.log(\"shared lint\")'");
});
test('a repository only adds protected paths, never sets who may queue work, never runs code', () => {
  const { text } = heard(loadConfig);
  const globs = config.PROTECTED_GLOBS.split(' ');
  assert.ok(globs.includes('.factory/**') && globs.includes('src/secret/**'));
  assert.equal(config.ALLOWED_AUTHORS, '');
  assert.match(text, /ALLOWED_AUTHORS is not a shared setting/);
  assert.ok(!fs.existsSync(PWNED));
});
test('nor who the factory is, nor whether its agent may answer', () => {
  fs.appendFileSync(shared, 'FACTORY_ACCOUNT=robot\nAGENT_ANSWERS=sourced\n');
  const { text } = heard(loadConfig);
  assert.deepEqual([config.FACTORY_ACCOUNT, config.AGENT_ANSWERS], ['', 'off']);
  assert.match(text, /FACTORY_ACCOUNT is not a shared setting/);
});
test('AGENT_ANSWERS that is not understood is off; FACTORY_ACCOUNT that is no login ends the command', () => {
  write(path.join(data, 'config.conf'), 'AGENT_ANSWERS=true\n');
  heard(loadConfig);
  assert.equal(config.AGENT_ANSWERS, 'off');
  for (const bad of ['me robot', 'robot[bot]', ' ']) {
    write(path.join(data, 'config.conf'), `FACTORY_ACCOUNT="${bad}"\n`);
    assert.ok(heard(loadConfig).ended, bad);
  }
  config.FACTORY_ACCOUNT = '';
});
test('the hub still wins over the shared file', () => {
  write(path.join(data, 'config.conf'), 'MAX_TEST_LINES=700\n');
  heard(loadConfig);
  assert.equal(config.MAX_TEST_LINES, 700);
});

function preset(name: string, ...files: string[]): string[] {
  const dir = newRepo(inWorld(name));
  for (const f of files) write(path.join(dir, f), '');
  useRepo(dir);
  loadConfig();
  return [config.LANGUAGE, config.TEST_FILE_REGEX, config.TEST_FILES_CMD, config.GATE_CMD_TEST, config.REQUIRED_FULL];
}
test('Go: detected; _test.go files are tests; go test', () => {
  assert.deepEqual(preset('go', 'go.mod'), ['go', '_test\\.go$', 'factory-test-files go', 'go test ./...', 'types lint test']);
});
test('Rust: tests/ files; cargo', () => {
  assert.deepEqual(preset('rs', 'Cargo.toml'), ['rust', '(^|/)tests/.*\\.rs$', 'factory-test-files cargo', 'cargo test', 'types lint test']);
});
test('Python with uv, no mypy: lint and test required', () => {
  assert.deepEqual(preset('py', 'pyproject.toml', 'uv.lock'),
    ['python', '(^|/)tests?/.*\\.py$|(^|/)test_[^/]*\\.py$|_test\\.py$', 'uv run pytest -q', 'uv run pytest -q', 'lint test']);
});
test('Node: npm test, unless the hub says otherwise', () => {
  assert.equal(preset('js', 'package.json')[2], 'npm test --');
  useRepo(repo);
  write(path.join(data, 'config.conf'), 'TEST_FILES_CMD="node --test"\n');
  heard(loadConfig);
  assert.deepEqual([config.LANGUAGE, config.TEST_FILES_CMD, config.REQUIRED_FULL], ['node', 'node --test', 'types lint test']);
});
