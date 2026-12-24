// What needs the human first: what holds up the most work, then what carries the most risk, then the oldest.

/** milestone: a project asks how to go on; measurement: the new one of a goal; approval: an issue of the factory's own account; proposal: one of a routine. */
export type DecisionKind = 'question' | 'root_cause' | 'measurement' | 'approval' | 'milestone' | 'review' | 'proposal';
export interface Decision {
  repo: string; kind: DecisionKind;
  issue: number; pr: number | null; title: string; url: string;
  risk: string;              // low, medium or high, as the task contract says; '' when nothing says it
  blocks: number[];          // the issues that wait for it
  holds: number;             // how much work waits: those, and the ready issues of a repository that is full
  since: string;
  labeled: string;           // when the label that says it waits came on: the same issue that comes back is a new decision.
                             // Of a milestone: which one, and what it waits for
  question: string;          // what it asks, or why the steward cannot keep a pull request ready; '' when only the issue says it
  run_id: string;            // the run that asked, else ''
  work: 'here' | 'elsewhere' | 'none' | null;   // where the saved work of a question is; null for the other kinds
  missing: { kind: string; what: string }[];    // what that run did not have, when this machine knows
  next: string;              // the command that decides it
}

const RISK: Record<string, number> = { high: 0, medium: 1, low: 3 };   // unknown comes between
const KIND: Record<DecisionKind, number> = { question: 0, root_cause: 1, measurement: 1, approval: 2, milestone: 3, review: 4, proposal: 5 };
const isIdea = (d: Decision): number => Number(d.kind === 'proposal');   // last: nobody waits for it
export const inOrder = (all: readonly Decision[]): Decision[] => [...all].sort((a, b) =>
  b.holds - a.holds || isIdea(a) - isIdea(b) || (RISK[a.risk] ?? 2) - (RISK[b.risk] ?? 2) || KIND[a.kind] - KIND[b.kind]
  || (a.since < b.since ? -1 : a.since > b.since ? 1 : 0) || a.repo.localeCompare(b.repo) || a.issue - b.issue);

/** An issue that waits for tasks: the issues it depends on that are still open. */
export interface Waiting { issue: number; on: number[] }
/** The issues that wait for ISSUE, also through others. HASPR: a dependant builds on top of an open pull
 *  request (STACKING), so that holds nothing up, unless the dependant needs a second open one. */
export function blockedBy(issue: number, waiting: readonly Waiting[], hasPr: (n: number) => boolean, stacking: boolean): number[] {
  const holdsUp = (n: number, w: Waiting): boolean => w.on.includes(n) && (!hasPr(n) || !stacking || w.on.filter(hasPr).length > 1);
  const found = new Set<number>();
  for (const next = [issue]; next.length;) {
    const n = next.pop()!;
    for (const w of waiting) if (w.issue !== issue && !found.has(w.issue) && holdsUp(n, w)) { found.add(w.issue); next.push(w.issue); }
  }
  return [...found].sort((a, b) => a - b);
}
