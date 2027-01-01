// Whether a merged pull request could be reverted now. It only looks: no branch, no commit, no worktree.
import { kit } from '../lib/kit.ts';
import { die } from '../lib/io.ts';
import { git, run } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';
import { baseBranch, commitOf, fetchBase, laterOnSameFiles, mergedAndReverted, viewMerged } from './inputs.ts';

export interface Revert {
  number: number; commit: string;
  clean: boolean | null;    // null: nobody can tell, see note
  conflicts: string[];
  later: number[];          // merged later, on the same files
  command: string; note: string;
}
export function tryRevert(n: number): Revert {
  const base = baseBranch();
  const head = fetchBase(base);
  const p = viewMerged(n, base);
  if (typeof p === 'string') return die(p);
  const { all, reverted } = mergedAndReverted(base, p.mergedAt);
  const found = { number: n, commit: p.mergeCommit?.oid ?? '', conflicts: [], later: laterOnSameFiles([n], [...new Map([p, ...all].map((x) => [x.number, x])).values()], reverted)[String(n)] ?? [] };
  const c = commitOf(p);
  if (!c) return { ...found, clean: null, command: '', note: 'it was merged as several commits, or its commit is not on the base branch: each of its commits has to be reverted' };
  // A revert is a merge of the state before the commit, with the commit itself as the common past.
  const tried = run('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${c.to}`, head, c.from], { cwd: kit.repo, stderr: 'keep' });
  if (tried.code > 1) return { ...found, clean: null, command: '', note: `git could not try it: ${tried.stderr.split('\n')[0]}` };
  const [tree = '', ...files] = linesOf(tried.stdout).filter(Boolean);
  const command = `git revert ${c.merge ? '-m 1 ' : ''}${c.to}`;
  if (tried.code === 0 && tree === git(['rev-parse', `${head}^{tree}`], kit.repo)) return { ...found, clean: true, command, note: 'nothing of it is left to take out: it was reverted or replaced already' };
  return { ...found, clean: tried.code === 0, conflicts: [...new Set(files)], command, note: '' };
}
