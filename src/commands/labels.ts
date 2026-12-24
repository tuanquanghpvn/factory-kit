// factory-labels - create (or update) the labels that make up the live queue.
//   factory-labels           # preview
//   factory-labels --apply   # create them on the GitHub repo
import { out, say, usage } from '../lib/io.ts';
import { enterRepo } from '../lib/kit.ts';
import { createLabels, LABELS } from '../lib/labels.ts';
import { requireCommands } from '../lib/proc.ts';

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
