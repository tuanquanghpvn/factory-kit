// factory-labels - create (or update) the labels that make up the live queue.
//   factory-labels           # preview
//   factory-labels --apply   # create them on the GitHub repo
import { gh, ghJson, type Named } from '../lib/github.ts';
import { out, say, usage } from '../lib/io.ts';
import { enterRepo, LABEL } from '../lib/kit.ts';
import { requireCommands } from '../lib/proc.ts';

const LABELS: readonly [name: string, color: string, description: string][] = [
  [LABEL.ready, '0E8A16', 'Approved spec and plan; eligible for one factory run'],
  [LABEL.progress, '1D76DB', 'Claimed by a factory run'],
  [LABEL.review, '5319E7', 'Draft PR open; your decision'],
  [LABEL.needsInfo, 'D93F0B', 'Handed back to a human with a reason'],
  [LABEL.verified, '0E8A16', "PR passed the runner's checks and a fresh verifier"],
  [LABEL.rejected, 'B60205', 'PR rejected on review'],
  [LABEL.fixReview, 'FBCA04', 'Root cause or measurement posted; approve by putting ready-to-implement back'],
  [LABEL.changes, 'C5DEF5', 'You reviewed the draft PR; the factory addresses your comments'],
  [LABEL.steward, 'C5DEF5', 'The draft PR conflicts with its base or a check fails; the factory repairs it (STEWARD)'],
  [LABEL.feature, 'A2EEEF', 'Factory feature (spec + plan)'],
  [LABEL.bug, 'D73A4A', 'Factory bug (investigate, then fix)'],
  [LABEL.goal, 'C2E0C6', 'Factory goal (a number to reach, attempt by attempt)'],
  [LABEL.proposed, 'D4C5F9', 'Proposed by a routine; not approved. Close it to reject it for good'],
  [LABEL.codeReview, 'BFD4F2', 'On a PR: the factory reviews it and posts comments (never approves)'],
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

export default function labels(args: string[]): number {
  if (args[0] === '-h' || args[0] === '--help') { out(usage(import.meta.filename)); return 0; }
  if (args[0] !== '--apply') {
    say(['Would create or update:', ...LABELS.map(([name]) => `  ${name}`), 'Re-run with --apply.'].join('\n'));
    return 0;
  }
  requireCommands('gh');
  enterRepo();
  return createLabels() ? 0 : 1;
}
