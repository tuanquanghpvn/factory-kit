// Which merged pull requests QA takes, and which it leaves out and why.
import type { Login, Named } from '../lib/github.ts';
import { LABEL, QA_LABELS } from '../lib/kit.ts';

export interface Merged {
  number: number; title: string; body: string | null; url: string; author: Login | null; mergedAt: string;
  mergeCommit: { oid: string } | null; labels: Named[]; headRefName: string; headRefOid: string; baseRefName: string; isCrossRepository: boolean;
}
export interface Choice {
  mine: readonly string[];      // the logins whose pull requests are "mine"
  everyone: boolean;
  numbers: readonly number[];   // named by the human: only these, whoever wrote them and whatever QA said before
  reverted: ReadonlySet<number>;
}
export interface Selected {
  taken: Merged[];       // to test, the one merged first comes first
  open: Merged[];        // QA found something earlier, or a person still has to test
  others: number;        // untested ones of other people, left out
  reverted: number[];    // left out: no longer in the product
}

const qaLabel = (p: Merged): string | undefined => p.labels.map((l) => l.name).find((l) => QA_LABELS.includes(l));

/** ALL: those merged into the base branch since the starting point, and those named by number. */
export function select(all: readonly Merged[], { mine, everyone, numbers, reverted }: Choice): Selected {
  const logins = mine.map((l) => l.toLowerCase());
  const isMine = (p: Merged): boolean => logins.includes((p.author?.login ?? '').toLowerCase());
  const live = all.filter((p) => !reverted.has(p.number)).sort((a, b) => a.mergedAt.localeCompare(b.mergedAt) || a.number - b.number);
  const untested = live.filter((p) => !qaLabel(p));
  const taken = numbers.length ? live.filter((p) => numbers.includes(p.number)) : untested.filter((p) => everyone || isMine(p));
  const open = live.filter((p) => !taken.includes(p) && (everyone || isMine(p)) && [LABEL.qaFailed, LABEL.qaManual].includes(qaLabel(p) as never));
  return {
    taken, open, others: untested.filter((p) => !isMine(p) && !taken.includes(p)).length,
    reverted: all.filter((p) => reverted.has(p.number) && (numbers.includes(p.number) || (!numbers.length && !qaLabel(p) && (everyone || isMine(p))))).map((p) => p.number),
  };
}
