// Which merged pull requests were reverted, and not brought back since.
import { linesOf } from './text.ts';

export interface Revert { title: string; body: string | null; url: string; mergedAt: string | null }

/** A revert names the pull request it reverts ("Reverts owner/repo#123"). The title alone is only
 *  trusted for a merged one, with the revert merged after it. */
export const revertOf = <R extends Revert>(pr: { number: number; url: string; title: string; mergedAt: string | null }, reverts: readonly R[]): R | undefined => reverts.find((r) => {
  const body = r.body ?? '';
  return body.includes(pr.url) || new RegExp(`#${pr.number}\\b`).test(body)
    || (pr.mergedAt !== null && r.title === `Revert "${pr.title}"` && (r.mergedAt ?? '') > pr.mergedAt);
});

/** IN: the commit that brought it to the branch, when that is another one: the merge commit of its pull request. */
export interface Commit { sha: string; message: string; in?: string }
interface MergedPr extends Revert { number: number; mergeCommit: { oid: string } | null }

/** Those that R says it reverts: "Reverts owner/repo#12" or "Reverts <address>", else the last one before it with the title
 *  in its own. A word such as "Revert" or a number alone is no revert here: what it names would not be tested. */
function targetsOf<P extends MergedPr>(r: P, prs: readonly P[]): P[] {
  const named = [...(r.body ?? '').matchAll(/^\s*Reverts\s+(?:([\w.-]+\/[\w.-]+)?#(\d+)\b|(https:\/\/\S+\/pull\/\d+)(?!\d))/gim)];
  if (named.length) {
    return named.flatMap(([, repo, number, url]) => prs.filter((p) => p.number !== r.number
      && (url ? p.url === url : p.number === Number(number) && (!repo || p.url.toLowerCase().includes(`/${repo.toLowerCase()}/pull/`)))));
  }
  return prs.filter((p) => p.number !== r.number && (p.mergedAt ?? '') < (r.mergedAt ?? '') && (r.title === `Revert "${p.title}"` || (/^Revert "/.test(p.title) && r.title === p.title.replace(/^Revert/, 'Reapply'))))
    .sort((a, b) => ((a.mergedAt ?? '') < (b.mergedAt ?? '') ? 1 : -1)).slice(0, 1);
}
/** The numbers of those that a later commit or pull request of the same branch reverted. A revert that was
 *  reverted itself does not count: what it took out is there again. */
export function revertedPrs(prs: readonly MergedPr[], commits: readonly Commit[]): Set<number> {
  const undone = new Map<string, Set<string>>();   // a commit, and those that revert it
  const inside = new Map(commits.flatMap((c) => (c.in && c.in !== c.sha ? [[c.sha, c.in] as const] : [])));
  const note = (sha: string, by: string): void => { if (sha !== by) undone.set(sha, (undone.get(sha) ?? new Set()).add(by)); };
  for (const c of commits) for (const l of linesOf(c.message)) {
    const sha = /\bThis reverts commit ([0-9a-f]{40})\b/.exec(l)?.[1];
    if (sha) note(sha, c.sha);
  }
  const shaOf = (p: MergedPr): string => p.mergeCommit?.oid ?? `#${p.number}`;
  for (const r of prs) {
    for (const p of /^(?:revert|reapply)\b/i.test(r.title) ? targetsOf(r, prs) : []) if ((r.mergedAt ?? '') >= (p.mergedAt ?? '')) note(shaOf(p), shaOf(r));
  }
  const isUndone = (sha: string, seen: readonly string[]): boolean => {
    const parent = inside.get(sha);
    return [...undone.get(sha) ?? []].some((by) => !seen.includes(by) && !isUndone(by, [...seen, by]))
      || (parent !== undefined && !seen.includes(parent) && isUndone(parent, [...seen, parent]));
  };
  return new Set(prs.filter((p) => isUndone(shaOf(p), [shaOf(p)])).map((p) => p.number));
}
