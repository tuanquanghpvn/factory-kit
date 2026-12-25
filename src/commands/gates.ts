// factory-gates - run the gates on your own checkout: `factory gates [fast|full]`.
//
// The same deterministic check the runner uses in its worktrees (scripts/gates.sh), run at
// the root of the repository you are in, so you can make them green before the
// first run. It ends with the FACTORY_GATES line.
//
//   fast  types + lint            (seconds; run on every edit)
//   full  + test, + build if any  (the level required before a PR)
//
// Node scripts from package.json, or the commands of the repository's language (GATE_CMD_*, set by
// the language preset). The runner and the agents quote the last line verbatim and may never
// paraphrase it:
//
//   FACTORY_GATES: level=full status=GREEN passed=3 failed=0 failing=none skipped=build misconfigured=none
//
// A required gate that cannot run is MISCONFIGURED (exit 2), never GREEN: an absent test command
// must not read as a passing test suite.

// Idea and verdict format from github.com/addyosmani/factory.
import { checkLimited } from '../lib/checks.ts';
import { config, loadConfig, words } from '../lib/config.ts';
import path from 'node:path';
import { isFile, readJson, readText, remove, tempDir } from '../lib/files.ts';
import { die, err, out, say, usage } from '../lib/io.ts';
import { git, which } from '../lib/proc.ts';

/** In an agent's session: without the environment of its read-only tools (factory-tools set-env). A
 *  test that depends on, say, AWS_PROFILE would fail there and pass in the runner's gates. */
function undoToolsEnvironment(): void {
  for (const key of words(process.env['FACTORY_TOOLS_ENV'] ?? '')) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const outer = process.env[`FACTORY_OUTER_${key}`];
    if (outer === undefined) delete process.env[key]; else process.env[key] = outer;
  }
}

function packageManager(): string {
  if (isFile('pnpm-lock.yaml')) return 'pnpm';
  if (isFile('yarn.lock')) return 'yarn';
  return isFile('bun.lockb') || isFile('bun.lock') ? 'bun' : 'npm';
}

interface Gate { name: string; command: string; missing: string }
/** What each gate runs: the setting, else the script in package.json, else a fallback. */
function gatesOf(level: string, pm: string): Gate[] {
  const scripts = readJson<{ scripts?: Record<string, string> }>('package.json')?.scripts;
  const script = (name: string): string => (scripts?.[name] ? `${pm === 'npm' ? 'npm run --silent' : `${pm} run`} ${name}` : '');
  const tsc = isFile('tsconfig.json') && which('node_modules/.bin/tsc') ? 'node_modules/.bin/tsc --noEmit' : '';
  const fast = [
    { name: 'types', command: config.GATE_CMD_TYPES || script('typecheck') || tsc, missing: 'no typecheck script, no tsconfig.json + local tsc' },
    { name: 'lint', command: config.GATE_CMD_LINT || script('lint'), missing: 'no lint script' },
  ];
  return level === 'fast' ? fast : [...fast,
    { name: 'test', command: config.GATE_CMD_TEST || script('test'), missing: 'no test script' },
    { name: 'build', command: config.GATE_CMD_BUILD || script('build'), missing: 'no build script' },
  ];
}

/** LOG: a file that takes what it says, shown when it ends, for gates that run at the same time. */
async function passes({ name, command }: Gate, log?: string): Promise<boolean> {
  const title = `\n=== gate: ${name}  (${command}) ===`;
  if (!log) say(title);
  const code = await checkLimited(['bash', '-c', command], log ? { stdout: log, stderr: log, append: true } : {});
  if (log) say(`${title}\n${readText(log) ?? ''}`.trimEnd());
  if (code === 124) say(`${name} did not end: stopped after ${config.CHECK_TIMEOUT} s (CHECK_TIMEOUT)`);
  say(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}`);
  return code === 0;
}

/** At the root of the repository; with --here first (scripts/gates.sh), in the current folder. */
export default async function gates(args: string[]): Promise<number> {
  const here = args[0] === '--here';
  const level = args[here ? 1 : 0] || 'full';
  if (level === '-h' || level === '--help') { out(usage(import.meta.filename)); return 0; }
  if (level !== 'fast' && level !== 'full') {
    if (!here) die('usage: factory gates [fast|full]');
    err('usage: gates.sh [fast|full]\n');
    return 2;
  }
  undoToolsEnvironment();
  loadConfig();
  if (!here) process.chdir(git(['rev-parse', '--show-toplevel']) ?? die('not inside a git repository'));
  process.env['CI'] = '1';   // no watch mode, no interactive prompts

  const pm = packageManager();
  say(`factory gates | level=${level} pm=${pm}`);
  const required = words(level === 'full' ? config.REQUIRED_FULL : config.REQUIRED_FAST);
  const all = gatesOf(level, pm);
  const result = new Map<string, boolean>();
  const skipped: string[] = [];
  const one = async (gate: Gate, log?: string): Promise<void> => {
    if (gate.command) result.set(gate.name, await passes(gate, log));
    else {
      say(`\n=== gate: ${gate.name} ===\nSKIP  ${gate.name}: ${gate.missing}`);
      skipped.push(gate.name);
    }
  };
  // GATES_PARALLEL: types, lint and tests at the same time. The build comes after them, alone: it writes files.
  const together = config.GATES_PARALLEL ? all.filter((g) => g.name !== 'build') : [];
  const dir = tempDir();
  await Promise.all(together.map((g) => one(g, path.join(dir, g.name))));
  remove(dir);
  for (const gate of all.filter((g) => !together.includes(g))) await one(gate);
  const passed = all.filter((g) => result.get(g.name) === true).length;
  const failing = all.filter((g) => result.get(g.name) === false).map((g) => g.name);
  skipped.sort((a, b) => all.findIndex((g) => g.name === a) - all.findIndex((g) => g.name === b));

  const misconfigured = skipped.filter((g) => required.includes(g));
  const [status, code] = misconfigured.length ? ['MISCONFIGURED', 2] as const : failing.length ? ['RED', 1] as const : ['GREEN', 0] as const;
  const list = (names: string[]): string => names.join(',') || 'none';
  say(`\n---------------------------------------------\nFACTORY_GATES: level=${level} status=${status} passed=${passed} failed=${failing.length} failing=${list(failing)} skipped=${list(skipped)} misconfigured=${list(misconfigured)}`);
  return code;
}
