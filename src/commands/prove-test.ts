// prove-test.sh BASE TEST_CMD TEST_FILE... - a test that passes without the fix proves nothing.
//
// In the current (clean) worktree: put every non-test file the branch changed
// back to BASE, run only the given test files, and require them to FAIL. Then
// restore HEAD exactly. Run it from the worktree root.
//
// Last line:  PROVE_TEST: status=PROVEN|NOT_PROVEN|TIMEOUT|SKIPPED|ERROR tests=N reverted=M
//   PROVEN      tests fail without the implementation (good)
//   NOT_PROVEN  tests still pass without it (they do not test the change)
//   TIMEOUT     they did not end within CHECK_TIMEOUT: they hang, which is not a failed assertion
//   ERROR       the test command could not run (exit 126 or 127), or the tree is not clean
//   SKIPPED     the branch changed no non-test file (test-only work)
import fs from 'node:fs';
import { checkLimited } from '../lib/checks.ts';
import { config, isTestFile, loadConfig, words } from '../lib/config.ts';
import { cleanup, onEnd } from '../lib/files.ts';
import { err, say } from '../lib/io.ts';
import { inKit } from '../lib/kit.ts';
import { git, gitMust, run } from '../lib/proc.ts';

interface Change { status: string; file: string; before: string }   // before: the path that a renamed one had
/** The files that the branch changed; null when git cannot tell. */
function changes(base: string, head: string): Change[] | null {
  const fields = git(['diff', '--name-status', '-z', '-M', base, head])?.split('\0');
  if (!fields) return null;
  const found: Change[] = [];
  while (fields.length > 1) {
    const status = fields.shift()!;
    const before = fields.shift()!;
    found.push({ status, before, file: /^[RC]/.test(status) ? fields.shift()! : before });
  }
  return found;
}

/** Puts these files back to BASE. */
function revert(files: readonly Change[], base: string): void {
  for (const { status, file, before } of files) {
    if (status === 'A' || status.startsWith('R')) fs.rmSync(file, { force: true });
    if (status !== 'A') run('git', ['checkout', '-q', base, '--', before]);
  }
}

export default async function proveTest([base, command, ...tests]: string[]): Promise<number> {
  loadConfig();
  if (base === undefined || command === undefined || !tests.length) { err('usage: prove-test.sh BASE TEST_CMD TEST_FILE...\n'); return 2; }
  let reverted = 0;
  const verdict = (status: string, why: string, code: number): number => {
    say(`${why}\nPROVE_TEST: status=${status} tests=${tests.length} reverted=${reverted}`);
    return code;
  };
  if (git(['status', '--porcelain']) !== '') return verdict('ERROR', 'working tree is not clean', 2);

  const head = gitMust(['rev-parse', 'HEAD']);
  const files = changes(base, head)?.filter((c) => !isTestFile(c.file));
  if (!files) return verdict('ERROR', `git cannot compare ${base} with HEAD`, 2);
  reverted = files.length;
  if (!reverted) return verdict('SKIPPED', 'no non-test files changed; nothing to revert', 0);

  onEnd(() => {
    run('git', ['reset', '-q', '--hard', head]);
    run('git', ['clean', '-q', '-fd'], { stderr: 'drop' });   // -x not given: node_modules survives
  });
  for (const [name, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]] as const) {
    process.on(name, () => { cleanup(); process.exit(code); });
  }
  revert(files, base);
  say(`reverted ${reverted} non-test file(s) to ${base}; running: ${[command, ...tests].join(' ')}`);
  process.env['PATH'] = `${inKit('bin')}:${process.env['PATH'] ?? ''}`;   // the kit's own helpers (factory-test-files) for TEST_FILES_CMD
  const code = await checkLimited(['env', 'CI=1', ...words(command), ...tests]);
  if (code === 124) return verdict('TIMEOUT', `tests did not end without the implementation: stopped after ${config.CHECK_TIMEOUT} s (CHECK_TIMEOUT)`, 1);
  if (code === 126 || code === 127) return verdict('ERROR', `the test command could not run (exit ${code}): ${command}`, 2);
  if (code !== 0) return verdict('PROVEN', `tests fail without the implementation (exit ${code})`, 0);
  return verdict('NOT_PROVEN', 'tests pass even with the implementation removed', 1);
}
