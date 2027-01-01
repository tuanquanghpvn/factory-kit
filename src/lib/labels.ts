// The labels of the factory on GitHub, with their colors and descriptions.
import fs from 'node:fs';
import { writeAtomic } from './files.ts';
import { gh, ghJson, pages, type Named } from './github.ts';
import { log, say } from './io.ts';
import { inData, kit, LABEL, LABELS_NAMED, OLD_LABEL } from './kit.ts';

export const LABELS: readonly [name: string, color: string, description: string][] = [
  [LABEL.ready, '0E8A16', 'Approved spec and plan; eligible for one factory run'],
  [LABEL.progress, '1D76DB', 'Claimed by a factory run'],
  [LABEL.review, '5319E7', 'Your turn: review the PR, then merge or ask for changes'],
  [LABEL.needsInfo, 'D93F0B', 'Handed back to a human with a reason'],
  [LABEL.verified, '0E8A16', "PR passed the runner's checks and a fresh verifier"],
  [LABEL.rejected, 'B60205', 'PR rejected on review'],
  [LABEL.fixReview, 'FBCA04', 'Root cause posted; approve by putting ready-to-implement back'],
  [LABEL.changes, 'C5DEF5', 'The factory addresses the comments on the PR'],
  [LABEL.steward, 'C5DEF5', 'The draft PR conflicts with its base or a check fails; the factory repairs it (STEWARD)'],
  [LABEL.feature, 'A2EEEF', 'Factory feature (spec + plan)'],
  [LABEL.bug, 'D73A4A', 'Factory bug (investigate, then fix)'],
  [LABEL.proposed, 'D4C5F9', 'Proposed by a routine; not approved. Close it to reject it for good'],
  [LABEL.tooHard, 'E99695', 'Given up as too hard; try again with another model (factory status --too-hard)'],
  [LABEL.aiReview, 'BFD4F2', 'An AI reviews the PR; nothing for you to do'],
  [LABEL.qaPassed, '0E8A16', 'Merged, and every criterion was seen to work on DEV (/factory:qa)'],
  [LABEL.qaFailed, 'B60205', 'Merged, and a criterion failed on DEV (/factory:qa)'],
  [LABEL.qaManual, 'FBCA04', 'Merged; a person has to test a part of it on DEV (/factory:qa)'],
  [LABEL.qaSkipped, 'EDEDED', 'Merged; nothing of it can be seen on DEV (/factory:qa)'],
];

/** In the repository of the current folder; false when GitHub refused one. */
export const createLabels = (): boolean => LABELS.every((l) => create(l) && (say(`  ok  ${l[0]}`), true));
const create = ([name, color, description]: (typeof LABELS)[number]): boolean =>
  gh(['label', 'create', name, '--color', color, '--description', description, '--force']) !== null;
/** One that a repository set up by an older version does not have yet. */
export const ensureLabel = (name: string): boolean => {
  const have = ghJson<Named[]>(['label', 'list', '--limit', '200', '--json', 'name']);
  return have?.some((l) => l.name === name) || LABELS.some((l) => l[0] === name && create(l));
};

/** Moves the repository from the label names of older versions to the ones of now, and all that has an old one with
 *  them. Before anything reads a label: under a name that is not there yet, no issue is found. False, and one line in
 *  the log, when GitHub did not take all of it: what is left comes with the next call. */
export function renameLabels(): boolean {
  // Without a data folder (--repo of another machine's repository) there is nowhere to note it.
  const done = kit.remote ? '' : inData(LABELS_NAMED);
  if (done && fs.existsSync(done)) return true;
  const have = ghJson<Named[]>(['label', 'list', '--limit', '1000', '--json', 'name'])?.map((l) => l.name);
  if (!have || !Object.entries(OLD_LABEL).every(([now, old]) => !have.includes(old) || (have.includes(now) ? moveLabel(old, now) : rename(old, now)))) {
    log('GitHub did not take the new names of the labels, so nothing is started: the next check of the loop, run or batch tries again');
    return false;
  }
  if (done) writeAtomic(done, '');
  return true;
}
/** GitHub keeps it on every issue and pull request. */
function rename(old: string, now: string): boolean {
  const [, color, description] = LABELS.find((l) => l[0] === now)!;
  return gh(['label', 'edit', old, '--name', now, '--color', color, '--description', description]) !== null;
}
/** Both are there: what has the old one gets the new one. In this order, so that a stop in between loses no label, and
 *  the events show that it was moved (cameOn in lib/github.ts). */
function moveLabel(old: string, now: string): boolean {
  const having = pages<{ number: number; pull_request?: object }>([`repos/{owner}/{repo}/issues?state=all&per_page=100&labels=${encodeURIComponent(old)}`]);
  return !!having?.every(({ number, pull_request }) => {
    const change = (how: string, name: string): boolean => gh([pull_request ? 'pr' : 'issue', 'edit', String(number), how, name]) !== null;
    return change('--add-label', now) && change('--remove-label', old);
  }) && gh(['label', 'delete', old, '--yes']) !== null;
}
