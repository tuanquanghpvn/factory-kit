// Which suites a change needs, for tests/run.sh --changed.
//   node tests/unit/pick.ts JOBS < the changed files, each ended by NUL
// It prints a line for each: "run SUITE", "left SUITE" (it covers the change, and there was no time for it),
// "uncovered FILE", "all" when code changed that every suite uses, and "nothing" when no file changed.
import fs from 'node:fs';
import path from 'node:path';
import { globOf } from '../../src/lib/config.ts';

export interface Suite { name: string; weight: number; covers: string }
export interface Picked { run: string[]; left: string[]; uncovered: string[]; all: boolean }

/** Seconds that the suites of one change may take together, by their weights. Less than the five minutes that they
 *  have, since a busy machine is slower. */
const LIMIT = 270;
const CORE = ['unit', 'smoke'];
const SHARED = 'tests/lib.sh tests/run.sh tests/unit/pick.ts tests/fake/*';
const isDoc = (file: string): boolean => globOf(file, 'docs/** skills/** .github/** .claude-plugin/**') !== null || /^[^/]+\.md$/.test(file);

export function pick(files: string[], suites: Suite[], jobs: number, limit = LIMIT): Picked {
  if (!files.length) return { run: [], left: [], uncovered: [], all: false };
  if (files.every(isDoc)) return { run: ['setup'], left: [], uncovered: [], all: false };
  const covers = (s: Suite, file: string): boolean => globOf(file, SHARED) !== null || file === `tests/suites/${s.name}.sh` || globOf(file, s.covers) !== null;
  const others = suites.filter((s) => !CORE.includes(s.name))
    .map((suite) => ({ suite, files: files.filter((f) => covers(suite, f)).length }))
    .filter((c) => c.files > 0)
    .sort((a, b) => b.files - a.files || a.suite.weight - b.suite.weight || (a.suite.name < b.suite.name ? -1 : 1));
  const chosen = suites.filter((s) => CORE.includes(s.name));
  const left: string[] = [];
  for (const { suite } of others) {
    if (seconds([...chosen, suite], jobs) <= limit) chosen.push(suite);
    else left.push(suite.name);
  }
  return {
    run: chosen.map((s) => s.name), left,
    uncovered: files.filter((f) => !isDoc(f) && !isCoreTest(f) && !others.some((c) => covers(c.suite, f))),
    all: files.some((f) => globOf(f, SHARED) !== null),
  };
}
const isCoreTest = (file: string): boolean => file.startsWith('tests/unit/') || CORE.some((name) => file === `tests/suites/${name}.sh`);

/** How long they take, JOBS at a time and the longest first, as tests/run.sh starts them. */
function seconds(suites: Suite[], jobs: number): number {
  const load = Array<number>(jobs).fill(0);
  for (const w of suites.map((s) => s.weight).sort((a, b) => b - a)) load[load.indexOf(Math.min(...load))]! += w;
  return Math.max(...load);
}

/** The suites of a folder, from their headers "# weight: N" and "# covers: GLOB...". */
export function readSuites(dir: string): Suite[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sh')).sort().map((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    return { name: f.slice(0, -3), weight: Number(/^# weight: (\d+)$/m.exec(text)?.[1] ?? 60), covers: /^# covers: (.+)$/m.exec(text)?.[1] ?? '' };
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const files = fs.readFileSync(0, 'utf8').split('\0').filter(Boolean);
  const p = pick(files, readSuites(path.join(import.meta.dirname, '..', 'suites')), Number(process.argv[2] ?? 1));
  const lines = [...p.run.map((n) => `run ${n}`), ...p.left.map((n) => `left ${n}`), ...p.uncovered.map((f) => `uncovered ${f}`), ...(p.all ? ['all'] : []), ...(files.length ? [] : ['nothing'])];
  process.stdout.write(lines.map((l) => `${l}\n`).join(''));
}
