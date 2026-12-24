// factory-labels - create (or update) the labels that make up the live queue.
//   factory-labels           # preview
//   factory-labels --apply   # create them on the GitHub repo
import { gh } from '../lib/github.ts';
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
  [LABEL.fixReview, 'FBCA04', 'Bug: root cause posted; approve by putting ready-to-implement back'],
  [LABEL.changes, 'C5DEF5', 'You reviewed the draft PR; the factory addresses your comments'],
  [LABEL.steward, 'C5DEF5', 'The draft PR conflicts with its base or a check fails; the factory repairs it (STEWARD)'],
  [LABEL.feature, 'A2EEEF', 'Factory feature (spec + plan)'],
  [LABEL.bug, 'D73A4A', 'Factory bug (investigate, then fix)'],
  [LABEL.codeReview, 'BFD4F2', 'On a PR: the factory reviews it and posts comments (never approves)'],
];

/** In the repository of the current folder; false when GitHub refused it. */
export const createLabel = (label: string): boolean => LABELS.filter(([name]) => name === label).every(([name, color, description]) =>
  gh(['label', 'create', name, '--color', color, '--description', description, '--force']) !== null);
/** All of them; false when GitHub refused one. */
export const createLabels = (): boolean => LABELS.every(([name]) => {
  if (!createLabel(name)) return false;
  say(`  ok  ${name}`);
  return true;
});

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
