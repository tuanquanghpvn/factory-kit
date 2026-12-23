// factory-test-files KIND FILE... - run only these test files, for test runners that take
// packages or targets rather than files. The runner uses it (TEST_FILES_CMD) to prove that
// new tests fail without the change.
//
//   factory-test-files go FILE...      go test on the packages (directories) of the files
//   factory-test-files cargo FILE...   cargo test --test NAME for each tests/NAME.rs; a file
//                                      deeper under tests/ runs every integration test
//
// Run it from the repository (or worktree) root. Extra environment and flags: none; set
// TEST_FILES_CMD to your own command when these are not enough.
import path from 'node:path';
import { err, out, say, usage } from '../lib/io.ts';
import { start } from '../lib/proc.ts';

const goArgs = (files: string[]): string[] => {
  const folders = files.map((f) => path.posix.dirname(f));
  return ['test', ...new Set(folders.map((d) => (d === '.' ? '.' : `./${d}`)))];
};
function cargoArgs(files: string[]): string[] {
  const targets = files.map((f) => /^tests\/([^/]*)\.rs$/.exec(f)?.[1]);
  return targets.every((t) => t !== undefined) ? ['test', ...targets.flatMap((t) => ['--test', t])] : ['test', '--tests'];
}

export default async function testFiles([kind = '', ...files]: string[]): Promise<number> {
  if (kind === '-h' || kind === '--help') { out(usage(import.meta.filename)); return 0; }
  if (!files.length) { err('usage: factory-test-files go|cargo FILE...\n'); return 2; }
  if (kind !== 'go' && kind !== 'cargo') { err(`factory-test-files: unknown kind '${kind}' (go or cargo)\n`); return 2; }
  const args = kind === 'go' ? goArgs(files) : cargoArgs(files);
  say(`${kind} ${args.join(' ')}`);
  return start(kind, args, { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }).done;
}
