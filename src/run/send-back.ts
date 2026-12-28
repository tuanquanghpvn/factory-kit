// The one way to send the code back to the agent: who does it, how often each may, and what the agent gets then.
import { config } from '../lib/config.ts';
import { log } from '../lib/io.ts';
import type { Sender } from '../lib/run-json.ts';
import { record, type Run } from './run.ts';

export type { Sender };
const SENDERS = ['checks', 'verifier', 'reviewers'] as const satisfies readonly Sender[];
/** The checks: failures, of which the last one ends the run. The others: times that they sent it back. */
const limitOf = (by: Sender): number => (by === 'checks' ? config.MAX_ROUNDS : Number(by === 'verifier' ? config.VERIFIER_ROUNDS : config.REVIEWER_ROUNDS));

/** Counts it, and gives the agent another turn with FEEDBACK, unless the limit of BY is used up. The feedback is set
 *  either way: a hand-back saves it for the next run. */
export function sendBack(r: Run, by: Sender, feedback: string): 'again' | 'used_up' {
  r.agent.feedback = feedback;
  const failed = by === 'checks' ? 1 : 0;   // the last failure counts too
  const usedUp = r.sentBack[by] + failed >= limitOf(by);
  if (failed || !usedUp) r.sentBack[by]++;
  record(r, { sent_back: { ...r.sentBack } });
  if (usedUp) {
    log(`  not accepted, and the limit of the ${by} is used up (${limitOf(by)})`);
    return 'used_up';
  }
  r.sentBackBy = by;
  log(`  not accepted: sent back by the ${by}`);
  return 'again';
}

/** The rounds until the verifier accepted, without those that only answered reviewers; null when it did not. */
export const roundsToAccept = (r: Run): number | null => (r.verdict?.result === 'accepted' ? r.round - r.sentBack.reviewers : null);

/** How often each has sent it back in this run, and may: for the log and the agent. */
export const sentBackText = (r: Run): string => `sent back: ${SENDERS.map((by) => `${by} ${r.sentBack[by]}/${limitOf(by)}`).join(', ')}`;
