// Measures a goal at one commit, and runs what must not get worse. The runner does it itself, in a worktree
// of its own that no agent works in, with the measuring files as they were approved.
import fs from 'node:fs';
import path from 'node:path';
import { checkLimited } from '../lib/checks.ts';
import { config } from '../lib/config.ts';
import { readText, utc } from '../lib/files.ts';
import { numberIn, showNumber, summarize, type Point } from '../lib/goal.ts';
import { log } from '../lib/io.ts';
import { baseWorktree, dropBaseWorktree, installDeps, kit } from '../lib/kit.ts';
import { git, NO_GITHUB, run, shieldPrograms } from '../lib/proc.ts';
import { fence } from '../lib/text.ts';
import { goalOf } from './journal.ts';
import { inRun, sha12, stopPoint, tail, textOf, type Run } from './run.ts';

/** what: setup (the commit cannot be set up), check (something got worse) or number (none came). */
export interface Problem { what: 'setup' | 'check' | 'number'; short: string; report: string }

/** The number at SHA, or why there is none. NAME is that of its folder in the run. LOCKED: the commit that
 *  has the approved measuring files. */
export async function measureAt(r: Run, sha: string, name: string, locked = r.implBase): Promise<Point | Problem> {
  const dir = inRun(r, 'measure', name);
  fs.mkdirSync(dir, { recursive: true });
  const place = baseWorktree(r.worktree);
  log(`  measuring ${sha12(sha)} (${goalOf(r).samples} time(s))`);
  dropBaseWorktree(r.worktree);
  try {
    const found = await measureIn(r, place, sha, dir, locked);
    log('samples' in found ? `  ${goalOf(r).metric}: ${showNumber(found.median)} (spread ${showNumber(found.spread)})` : `  not measured: ${found.short}`);
    return found;
  } finally {
    if (r.stop.code) shieldPrograms();   // the stop must not reach what tidies up
    dropBaseWorktree(r.worktree);
  }
}

async function measureIn(r: Run, place: string, sha: string, dir: string, locked: string): Promise<Point | Problem> {
  const goal = goalOf(r);
  const problem = (what: Problem['what'], short: string, output = ''): Problem =>
    ({ what, short, report: `${short}.${output.trim() ? ` Last output:\n${fence(tail(output, 40), 'text')}` : ''}` });
  const added = run('git', ['worktree', 'add', '-q', '--detach', place, sha], { cwd: kit.repo, stderr: 'keep' });
  if (added.code !== 0) return problem('setup', 'the worktree for the measurement could not be made', added.stderr);
  if (r.bug.locked.length && git(['checkout', '-q', locked, '--', ...r.bug.locked], place) === null) {
    return problem('setup', `the approved measuring files are not in ${sha12(locked)}`);
  }
  const setup = path.join(dir, 'setup.log');
  const { command, ok } = await installDeps(place, setup, config.SETUP_CMD);
  await stopPoint(r);
  if (!ok) return problem('setup', `the setup command \`${command}\` failed`, textOf(setup));

  const execute = async (line: string, stdout: string, stderr = stdout): Promise<number> => {
    const code = await checkLimited(['env', 'CI=1', 'bash', '-c', line], { cwd: place, env: { ...NO_GITHUB }, stdout, stderr });
    await stopPoint(r);
    return code;
  };
  const ended = (code: number): string => (code === 124 ? `did not end within ${config.CHECK_TIMEOUT} s` : `exited ${code}`);
  for (const [i, check] of goal.checks.entries()) {
    const file = path.join(dir, `must-pass-${i + 1}.log`);
    const code = await execute(check, file);
    if (code !== 0) return problem('check', `\`${check}\` ${ended(code)}`, textOf(file));
  }
  const samples: number[] = [];
  for (let i = 1; i <= goal.samples; i++) {
    const [out, errors] = [path.join(dir, `sample-${i}.out`), path.join(dir, `sample-${i}.err`)];
    const code = await execute(goal.command, out, errors);
    const said = `${textOf(out)}\n${textOf(errors)}`;
    if (code !== 0) return problem('number', `\`${goal.command}\` ${ended(code)}`, said);
    const number = numberIn(readText(out) ?? '');
    if (number === null) return problem('number', `the last line that \`${goal.command}\` printed is not a number`, said);
    samples.push(number);
  }
  return { ...summarize(samples), sha, at: utc() };
}
