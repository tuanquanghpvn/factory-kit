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

export interface Commit { sha: string; message: string }
interface MergedPr extends Revert { number: number; mergeCommit: { oid: string } | null }

/** The numbers of those that a later commit or pull request of the same branch reverted. A revert that was
 *  reverted itself does not count: what it took out is there again. */
export function revertedPrs(prs: readonly MergedPr[], commits: readonly Commit[]): Set<number> {
  const undone = new Map<string, Set<string>>();   // a commit, and those that revert it
  const note = (sha: string, by: string): void => { if (sha !== by) undone.set(sha, (undone.get(sha) ?? new Set()).add(by)); };
  for (const c of commits) for (const l of linesOf(c.message)) {
    const sha = /\bThis reverts commit ([0-9a-f]{40})\b/.exec(l)?.[1];
    if (sha) note(sha, c.sha);
  }
  const shaOf = (p: MergedPr): string => p.mergeCommit?.oid ?? `#${p.number}`;
  const reverts = prs.filter((p) => /^revert\b/i.test(p.title));
  for (const p of prs) for (const r of reverts) if (r.number !== p.number && (r.mergedAt ?? '') >= (p.mergedAt ?? '') && revertOf(p, [r])) note(shaOf(p), shaOf(r));
  const isUndone = (sha: string, seen: readonly string[]): boolean =>
    [...undone.get(sha) ?? []].some((by) => !seen.includes(by) && !isUndone(by, [...seen, by]));
  return new Set(prs.filter((p) => isUndone(shaOf(p), [shaOf(p)])).map((p) => p.number));
}
