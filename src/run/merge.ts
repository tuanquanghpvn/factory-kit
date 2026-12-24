// The base branch merged into the branch of an open pull request: when, what the runner decides itself, and
// what must hold afterwards.
import path from 'node:path';
import { decidesChecks, testChangeOf } from './task.ts';
import { config, isTestFile, protectedMatch } from '../lib/config.ts';
import { log } from '../lib/io.ts';
import { installDeps } from '../lib/kit.ts';
import { changeStart, isAncestor, mergeTree } from '../lib/merges.ts';
import { git, gitMust, gitOk, run } from '../lib/proc.ts';
import { fatal, fix } from './checks.ts';
import { inRun, isLocked, sha12, stopPoint, type Checks, type Merge, type Run } from './run.ts';

/** The merge that this round starts with, or null: a conflict with the base is resolved in it, and checks
 *  that fail are repaired on the base as it is now. Stacked pull requests are factory restack's. A text
 *  says why a conflict is not one for an agent. */
export function planMerge(r: Run, head: string, tip: string, start: string, base: string): Merge | string | null {
  if (!config.STEWARD || r.stackedOn || isAncestor(tip, head)) return null;
  const merged = mergeTree(head, tip);
  if (!merged) return null;
  const forChecks = r.steward?.kind === 'ci';
  if (merged.clean ? !forChecks || r.steward!.baseRed : forChecks) return null;
  const { conflicts } = merged;
  const there = (f: string): boolean => gitOk(['cat-file', '-e', `${tip}:${f}`]);
  // The agent may not write these, and a person decided what is in them.
  const closed = conflicts.filter((f) => protectedMatch(f) !== null || isLocked(r, f) || (decidesChecks(f) && !isPlainManifest(f) && !testChangeOf(r, f)));
  if (closed.length) return `the conflict is in files that no agent may change: ${closed.join(', ')}`;
  const from = changeStart(start, base, tip);
  if (!from) return `\`${r.base}\` changed what this work was built on (its spec, or a regression test)`;
  const taken = conflicts.filter((f) => config.TESTS_ARE_LOAD_BEARING && isTestFile(f) && there(f) && !testChangeOf(r, f));
  return { tip, from: git(['merge-base', head, tip]) ?? '', conflicts, taken, installed: false, ...from };
}
/** Of these only a part decides the checks, and checkBuild compares that part. */
const isPlainManifest = (f: string): boolean => ['package.json', 'pyproject.toml', 'Cargo.toml'].includes(path.basename(f));

/** Merges it, after the claim. With a conflict the merge stays open: the agent resolves it and commits. */
export async function mergeBase(r: Run): Promise<void> {
  const m = r.merge!;
  const done = run('git', ['-c', 'merge.conflictStyle=diff3', 'merge', '-q', '--no-ff', '--no-verify', '-m', `Merge branch '${r.base}' into ${r.branch}`, m.tip], { cwd: r.worktree, stderr: 'keep' });
  if (done.code !== 0 && !merging(r)) throw new Error(`git merge ${sha12(m.tip)} failed: ${done.stderr || done.stdout}`);
  // An existing test stays as the base has it; what the pull request had in it goes into a new file.
  if (m.taken.length) gitMust(['checkout', m.tip, '--', ...m.taken], r.worktree);
  log(done.code === 0 ? `merged ${r.base}@${sha12(m.tip)} into ${r.branch}` : `merging ${r.base}@${sha12(m.tip)}: conflicts in ${m.conflicts.join(', ')}`);
  if (done.code === 0) await installAgain(r, m);
}
const merging = (r: Run): boolean => gitOk(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], r.worktree);

/** The base can bring other dependencies. When that fails, the gates say so. */
async function installAgain(r: Run, m: Merge): Promise<void> {
  if (m.installed) return;
  m.installed = true;
  const files = (git(['diff', '--name-only', r.human!.head, 'HEAD'], r.worktree) ?? '').split('\n').map((f) => path.basename(f));
  if (!config.SETUP_CMD && !files.some((f) => /^(package\.json|.*-lock\.(json|yaml)|yarn\.lock|bun\.lockb?)$/.test(f))) return;
  const { command, ok } = await installDeps(r.worktree, inRun(r, 'setup-merged.log'), config.SETUP_CMD);
  await stopPoint(r);
  if (command) log(`setup after the merge: ${command}${ok ? '' : ' failed (setup-merged.log)'}`);
}

/** The merge is committed, whole and still there. */
export async function checkMerge(r: Run, c: Checks): Promise<void> {
  const m = r.merge;
  if (!m) return;
  if (merging(r)) { fix(c, 'merge_unfinished', `The merge of \`${r.base}\` is not committed yet. Resolve what \`git status\` still names, \`git add\` it, and run \`git commit --no-edit\`.`); return; }
  if (!isAncestor(m.tip, 'HEAD', r.worktree)) {
    fatal(c, 'merge_lost', `The merge of \`${r.base}\` (\`${sha12(m.tip)}\`) is not in the branch any more, so its commits cannot be told from the change.`);
    return;
  }
  const left = m.conflicts.filter((f) => /^(<{7} |\|{7} |>{7} )/m.test(git(['show', `HEAD:${f}`], r.worktree) ?? ''));
  if (left.length) { fix(c, 'conflict_markers', `Conflict markers are left in: ${left.join(' ')}. Resolve them and commit.`); return; }
  await installAgain(r, m);
}

/** The review item for the agent. EARLIER: what was asked about this conflict before. */
export function conflictItem(r: Run, m: Merge, head: string, earlier: string): string {
  const list = (files: readonly string[]): string => files.map((f) => `- \`${f}\``).join('\n');
  return `\`${r.base}\` has changes that conflict with this pull request. The runner has started the merge in this worktree: resolve it, \`git add\` the files, and commit it with \`git commit --no-edit\` before anything else. Do not abort it.

Files with a conflict:
${list(m.conflicts)}

- What this pull request changed in them: \`git diff ${m.from} ${head} -- <file>\`
- What \`${r.base}\` changed in them: \`git diff ${m.from} ${m.tip} -- <file>\`, and why: \`git log ${m.from}..${m.tip} -- <file>\`
${m.taken.length ? `
These existing tests are resolved already, as \`${r.base}\` has them, and stay so:
${list(m.taken)}
Put the cases that this pull request had in them into a new test file (\`git show ${head}:<file>\`).
` : ''}
Keep what both sides are for: the approved task of this pull request, and what \`${r.base}\` does now. Where both cannot be true at once, do not choose: stop with \`status=blocked\` and say what each side wants and what you would do.${earlier && `

The factory stopped at this conflict before, and asked the human this. Their answer is among the other items:

${earlier}`}`;
}
