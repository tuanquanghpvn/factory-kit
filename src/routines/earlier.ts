// What routines proposed before, as GitHub knows it: every issue with the label factory:proposed.
import { ghJson, hasLabel, type Named } from '../lib/github.ts';
import { LABEL } from '../lib/kit.ts';
import { proposalOf } from './marker.ts';

export interface Earlier {
  number: number; title: string; routine: string; key: string; createdAt: string;
  /** rejected: closed, and never built. built: closed after the factory worked on it. */
  state: 'open' | 'rejected' | 'built';
}
export interface Known {
  earlier: Earlier[];
  open: { number: number; title: string }[];   // every open issue, whoever wrote it
}
interface Listed { number: number; title: string; body: string | null; state: string; stateReason?: string | null; labels?: Named[]; createdAt: string }

/** An issue that has one of them was approved, and worked on. */
const WORKED_ON = [LABEL.progress, LABEL.review, LABEL.verified, LABEL.changes, LABEL.fixReview, LABEL.needsInfo];

/** Null when GitHub could not be asked: then nothing may be proposed. */
export function whatIsKnown(): Known | null {
  const list = ghJson<Listed[]>(['issue', 'list', '--state', 'all', '--label', LABEL.proposed, '--limit', '1000',
    '--json', 'number,title,body,state,stateReason,labels,createdAt'], { stderr: 'show' });
  const open = ghJson<{ number: number; title: string }[]>(['issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title'], { stderr: 'show' });
  if (!list || !open) return null;
  return {
    open,
    earlier: list.map((i) => {
      const from = proposalOf(i.body ?? '');
      const labels = { labels: i.labels ?? [] };
      // Only a bug is built from the proposal itself; a feature gets an issue of its own.
      const built = from?.kind === 'bug' && i.stateReason !== 'NOT_PLANNED' && WORKED_ON.some((l) => hasLabel(labels, l));
      return {
        number: i.number, title: i.title, routine: from?.routine ?? '', key: from?.key ?? '', createdAt: i.createdAt,
        state: i.state === 'OPEN' ? 'open' : built ? 'built' : 'rejected',
      };
    }),
  };
}
export const openOf = ({ earlier }: Known, routine: string): number => earlier.filter((e) => e.state === 'open' && e.routine === routine).length;
