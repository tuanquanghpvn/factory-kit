// Where a routine works, a worktree of the base branch, and the evidence that its command finds there.
import fs from 'node:fs';
import path from 'node:path';
import { config, type Config } from '../lib/config.ts';
import { onEnd, readText, utc } from '../lib/files.ts';
import { log } from '../lib/io.ts';
import { defaultBaseBranch, inKit, installDeps, kit, makeSelfIgnoring } from '../lib/kit.ts';
import { git, gitOk, limitedCommand } from '../lib/proc.ts';
import { runLong } from '../lib/stop.ts';
import { linesOf } from '../lib/text.ts';
import type { Routine } from './file.ts';
import { inLook } from './record.ts';

export const EVIDENCE = 'evidence.txt';
const MAX_EVIDENCE = 200_000;   // characters: more than a session reads

export interface Workplace { dir: string; base: string; sha: string; evidence: string }
/** A new worktree at the base branch as it is on GitHub, gone when the command ends. The reason when there
 *  is none. */
export async function makeWorkplace(r: Routine, id: string): Promise<Workplace | string> {
  const base = config.BASE_BRANCH || defaultBaseBranch();
  const dir = path.join(kit.worktrees, `routine-${r.name}`);
  if (!gitOk(['fetch', '-q', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`])) return `could not fetch ${base} from origin`;
  const clear = (): void => { git(['worktree', 'remove', '--force', dir], kit.repo); };
  clear();   // of one that was killed
  if (!gitOk(['worktree', 'add', '-q', '--detach', dir, `origin/${base}`])) return `could not make a worktree at ${dir}`;
  onEnd(clear);
  const context = path.join(dir, config.CONTEXT_DIR);
  makeSelfIgnoring(context);
  if (r.setup) {
    const { command, ok } = await installDeps(dir, inLook(id, 'setup.log'), config.SETUP_CMD);
    if (!ok) return `installing the dependencies failed (${command}), see ${inLook(id, 'setup.log')}`;
  }
  return { dir, base, sha: git(['rev-parse', 'HEAD'], dir) ?? '', evidence: path.join(context, EVIDENCE) };
}

/** The settings that say how this repository is built and tested: collect uses them instead of guessing. */
const TOLD = ['LANGUAGE', 'TEST_FILE_REGEX', 'TEST_FILES_CMD', 'GENERATED_GLOBS', 'REQUIRED_FAST', 'REQUIRED_FULL',
  'GATE_CMD_TYPES', 'GATE_CMD_LINT', 'GATE_CMD_TEST', 'GATE_CMD_BUILD', 'CHECK_TIMEOUT', 'FEATURE_BRANCH_PREFIX', 'BUG_BRANCH_PREFIX'] as const satisfies readonly (keyof Config)[];

export type Collected = { state: 'found' | 'nothing' } | { state: 'needs'; why: string } | { state: 'failed'; why: string; said?: string /* its last line on stderr, which stays on this machine */ };
/** Runs the command in the worktree. Exit 0 with output: evidence. No output, or exit 3: nothing to look
 *  at. Exit 4: the last line on stderr says what is missing here. SINCE: the last look, or the start. */
export async function collect(r: Routine, w: Workplace, id: string, since: number): Promise<Collected> {
  fs.writeFileSync(inLook(id, 'collect.sh'), r.collect + '\n');
  const [out, err] = [inLook(id, EVIDENCE), inLook(id, 'collect.log')];
  const env = {
    ...Object.fromEntries(TOLD.map((k) => [k, String(config[k])])),
    BASE_BRANCH: w.base, SINCE: utc(since), PATH: `${inKit('bin')}:${process.env['PATH'] ?? ''}`,
  };
  const [command, args] = limitedCommand(config.ROUTINE_TIMEOUT, inLook(id, 'collect.status'), ['bash', inLook(id, 'collect.sh')]);
  const code = await runLong(command, args, { cwd: w.dir, stdout: out, stderr: err, env });
  const last = (): string => linesOf(readText(err) ?? '').findLast((l) => l.trim())?.trim().slice(0, 300) ?? '';
  if (code === 124) return { state: 'failed', why: `collect ran longer than ROUTINE_TIMEOUT (${config.ROUTINE_TIMEOUT} s)` };
  if (code === 4) return { state: 'needs', why: last() || 'collect says that something is missing here (exit 4)' };
  if (code !== 0 && code !== 3) return { state: 'failed', why: `collect ended with ${code}`, said: last() };
  const evidence = readText(out) ?? '';
  if (code === 3 || !evidence.trim()) return { state: 'nothing' };
  const cut = evidence.length > MAX_EVIDENCE;
  if (cut) log(`  the evidence is long: only its first ${MAX_EVIDENCE} characters are read`);
  fs.writeFileSync(w.evidence, cut ? `${evidence.slice(0, MAX_EVIDENCE)}\n[cut here: there was more]\n` : evidence);
  return { state: 'found' };
}
