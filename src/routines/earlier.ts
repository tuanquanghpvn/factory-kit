// What routines proposed before, as GitHub knows it: every issue with the label factory:proposed.
import { ghJson } from '../lib/github.ts';
import { hasBlock } from '../lib/issues.ts';
import { branchOf, type Kind } from '../lib/kinds.ts';
import { LABEL } from '../lib/kit.ts';
import { proposalOf } from './marker.ts';

export interface Earlier {
  number: number; title: string; routine: string; key: string; createdAt: string;
  /** rejected: closed, and never built. built: closed, and the factory's pull request for it was merged. */
  state: 'open' | 'rejected' | 'built';
}
export interface Known {
  earlier: Earlier[];
  open: { number: number; title: string }[];   // every open issue, whoever wrote it
}
interface Listed { number: number; title: string; body: string | null; state: string; stateReason?: string | null; createdAt: string }

/** The kind of work when the issue itself can be built: a bug, or a feature that triage wrote a spec for. Any other feature
 *  gets an issue of its own. */
function buildable(body: string): Kind | null {
  const kind = proposalOf(body)?.kind;
  return kind === 'bug' || (kind === 'feature' && hasBlock('handoff', body)) ? kind : null;
}
/** Null when GitHub could not be asked: then nothing may be proposed. */
export function whatIsKnown(): Known | null {
  const list = ghJson<Listed[]>(['issue', 'list', '--state', 'all', '--label', LABEL.proposed, '--limit', '1000',
    '--json', 'number,title,body,state,stateReason,createdAt'], { stderr: 'show' });
  const open = ghJson<{ number: number; title: string }[]>(['issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title'], { stderr: 'show' });
  if (!list || !open) return null;
  const couldBeBuilt = list.filter((i) => i.state !== 'OPEN' && i.stateReason !== 'NOT_PLANNED').flatMap(({ number, body }) => {
    const kind = buildable(body ?? '');
    return kind ? [{ number, branch: branchOf(kind, number) }] : [];
  });
  const merged = couldBeBuilt.length ? ghJson<{ headRefName: string }[]>(['pr', 'list', '--state', 'merged', '--limit', '1000', '--json', 'headRefName'], { stderr: 'show' }) : [];
  if (!merged) return null;
  const branches = new Set(merged.map((p) => p.headRefName));
  const built = new Set(couldBeBuilt.filter((i) => branches.has(i.branch)).map((i) => i.number));
  return {
    open,
    earlier: list.map((i) => {
      const from = proposalOf(i.body ?? '');
      return {
        number: i.number, title: i.title, routine: from?.routine ?? '', key: from?.key ?? '', createdAt: i.createdAt,
        state: i.state === 'OPEN' ? 'open' : built.has(i.number) ? 'built' : 'rejected',
      };
    }),
  };
}
export const openOf = ({ earlier }: Known, routine: string): number => earlier.filter((e) => e.state === 'open' && e.routine === routine).length;
