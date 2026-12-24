// guard.sh - PreToolUse guard for unattended factory runs: reads the tool call as JSON on standard
// input. Exit 2 blocks it and shows the reason to the agent. Roles: implementer (feature),
// investigator and fixer (bug), measurer and implementer (goal), verifier, reviewer, tester and routine (read-only), reader (code review of a PR whose
// code must not run: reads files, runs nothing).
//
// This is defense in depth: the runner re-checks the finished diff deterministically, and GitHub
// branch protection is the merge boundary.
import fs from 'node:fs';
import { parseJson } from '../lib/files.ts';
import { runsDenied } from '../lib/denied.ts';
import { err, exit } from '../lib/io.ts';
import { sameName } from '../lib/same-name.ts';

interface ToolCall { tool_name?: string; tool_input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown } }

const role = process.env['FACTORY_ROLE'] || 'implementer';
const readOnly = ['verifier', 'reviewer', 'tester', 'routine'].includes(role);

function block(why: string): never {
  err(`BLOCKED by factory guard (${role}): ${why}\n`);
  return exit(2);
}
const needed = (name: string): string => process.env[name] || block(`${name} is not set`);
const textOf = (value: unknown): string => (typeof value === 'string' ? value : value ? JSON.stringify(value) : '');

/** Each line by itself, as a command starts at the start of a line. */
const starts = (command: string, what: string): boolean => {
  const re = new RegExp(`(^|[;&|(\`\\s])${what}`);
  return command.split('\n').some((l) => re.test(l));
};

const listed = (name: string): string[] => (process.env[name] ?? '').split('\n').filter(Boolean);

/** Options that make a git command that reads write a file, read one outside the worktree or run a program. */
const REACH_OUT = ['output', 'output-directory', 'no-index', 'contents', 'ext-diff', 'textconv', 'open-files-in-pager'];
/** Git takes an option cut short, and the shell one in quotes. --text and --no are others. */
const reachesOut = (command: string): boolean => command.replace(/["'\\]/g, '').split(/\s+/).some((word) => {
  const name = /^--([a-z][a-z-]*)/.exec(word)?.[1];
  return /^-[a-z]*O/.test(word) || (name !== undefined && name !== 'text' && REACH_OUT.some((o) => o.startsWith(name)));
});

function checkCommand(command: string): void {
  if (starts(command, 'git\\s+push')) block('git push is done by the runner, not the agent');
  if (starts(command, 'gh\\s')) block('GitHub access is done by the runner, not the agent');
  // merge-base only reads.
  if (starts(command, 'git\\s+(merge(?!-base(?![\\w-]))|rebase|worktree|switch|checkout\\s+-[bB])')) block('stay on the claimed branch; no merge, rebase, worktree or branch switching');
  if (starts(command, 'git\\s+branch\\s+-[dDmMf]')) block('branch deletion or renaming');
  if (command.includes('--no-verify')) block("--no-verify skips the repository's own hooks");
  const denied = runsDenied(command, listed('FACTORY_DENIED_COMMANDS'));   // only set in auto mode
  if (denied) block(`'${denied}' is denied, also when it is run by its path, by another program or in a shell`);
  if (starts(command, 'rm\\s') && command.includes('..')) block("rm with '..' in the command");
  if (readOnly && starts(command, 'git\\s+(add|commit|reset|checkout|restore|stash|clean|rm|mv|apply|am|cherry-pick|revert|tag)')) {
    block(`the ${role === 'tester' ? 'tester' : 'verifier'} reads and runs; it never changes the branch`);
  }
  if (role === 'routine' && /\bgit\b/.test(command) && reachesOut(command)) block('a routine only reads this repository');
}

/** The path in the worktree, which may be named by its real path too. */
function inWorktree(file: string, worktree: string): string {
  const full = file.startsWith('/') ? file : `${worktree}/${file}`;
  if (/\/\.\.(\/|$)/.test(full)) block(`path with '..': ${full}`);
  const root = [worktree, fs.realpathSync(worktree)].find((r) => full.startsWith(`${r}/`));
  return root === undefined ? block(`outside the worktree: ${full}`) : full.slice(root.length + 1);
}

async function checkEdit(target: string): Promise<void> {
  if (readOnly) block(`the ${role === 'tester' ? 'tester' : 'verifier'} does not edit files`);
  if (!target) return;
  const worktree = needed('FACTORY_WORKTREE');
  const base = needed('FACTORY_BASE_SHA');
  const file = inWorktree(target, worktree);
  // Loaded only here: finding the repository and reading its settings takes most of the guard's time.
  const [{ config, isTestFile, loadConfig, protectedMatch }, { isCheckFile }, { gitOk }] =
    await Promise.all([import('../lib/config.ts'), import('../lib/checks.ts'), import('../lib/proc.ts')]);
  loadConfig();
  const isListed = (name: string): boolean => listed(name).includes(file);
  const existing = (): boolean => gitOk(['cat-file', '-e', `${base}:${file}`], worktree);
  const context = process.env['FACTORY_CONTEXT_DIR'] || '.factory-context';

  if (role === 'investigator') {
    // Investigation writes only: new test files, its report, scratch files, and the superpowers
    // workspace. Product code waits for the fix stage.
    if (file === `${context}/rootcause.md` || file.startsWith(`${context}/scratch/`) || file.startsWith('.superpowers/sdd/')) return;
    if (!isTestFile(file)) block(`investigation stage: only new test files, ${context}/rootcause.md and ${context}/scratch/ may be written; the fix comes later`);
  }
  if (role === 'measurer') {
    // Only what measures: product code waits for the attempts, after a person has approved the measurement.
    if (file === `${context}/measurement.md` || file.startsWith(`${context}/scratch/`) || file.startsWith('.superpowers/sdd/')) return;
    if (!sameName(file).startsWith(`${sameName(context)}/`) && existing()) block(`measurement stage: only new files, ${context}/measurement.md and ${context}/scratch/ may be written; the attempts come later`);
  }
  if (sameName(file).startsWith(`${sameName(context)}/`)) block(`${file} is approved input (spec, plan, bug report, root cause, goal); it is read-only`);
  if (listed('FACTORY_LOCKED_FILES').some((l) => sameName(l) === sameName(file))) block(`${file} is locked: a regression test must pass unchanged after the fix, and what measures a goal stays as it was approved`);
  if (listed('FACTORY_LOCKED_FILES').some((l) => sameName(file).startsWith(`${sameName(l)}/`))) block(`${file} is in a locked folder: what measures a goal stays as it was approved`);
  const glob = protectedMatch(file);
  if (glob) block(`${file} is protected (${glob}); this needs a human`);
  if (isCheckFile(file) && !isListed('FACTORY_TEST_CHANGES') && existing()) {
    block(`${file} decides the checks this work must pass; make the code pass them as they are`);
  }
  // The approved issue may list existing tests that this change may edit.
  const allowed = (role === 'implementer' || role === 'fixer') && isListed('FACTORY_TEST_CHANGES');
  if (config.TESTS_ARE_LOAD_BEARING && isTestFile(file) && !allowed && existing()) {
    block(`${file} is an existing test file; add a new test file instead`);
  }
}

export default async function guard(): Promise<void> {
  if (process.env['FACTORY_RUN'] !== '1') return;
  // A reader reviews code it must not run: no shell at all, no edits.
  if (role === 'reader') block('this review only reads files; nothing from this pull request may run or change');
  let text = '';
  for await (const part of process.stdin.setEncoding('utf8')) text += part;
  const call = parseJson<ToolCall>(text) ?? block('the tool call could not be read');
  const input = call.tool_input;
  // Only in auto mode the hook is asked about these. Elsewhere, what is not granted is not allowed.
  if (call.tool_name?.startsWith('mcp__') && !listed('FACTORY_GRANTED_MCP').includes(call.tool_name)) block(`${call.tool_name} was not granted (factory tools add-mcp)`);
  switch (call.tool_name) {
    case 'Bash': checkCommand(textOf(input?.command)); break;
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit':
      await checkEdit(textOf(input?.file_path ?? input?.notebook_path));
  }
}
