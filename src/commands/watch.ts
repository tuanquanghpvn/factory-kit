// factory-watch - one check of the loop. The loop calls it (factory loop run); to turn the loop on or off, pause it or
// see how it is, use factory loop.
//
//   factory watch tick [KEY]       one check, of every repository where the loop is on, or of KEY
//
// Each check, for every repository on this machine where the loop is on: code reviews requested
// with the factory:ai-review label (by someone in ALLOWED_AUTHORS), then the issues the
// factory would run anyway (review changes first, then saved work that is ready again, then
// new ready issues), through a batch. When nothing waits: a routine that is due (factory routines).
// It starts nothing new while the decisions waiting for you reach MAX_REVIEW, and nothing while
// WATCH_MAX_ACTIVE batches and reviews already run on this machine (but one code review, when
// none runs: it does not wait for a long batch), past MAX_COST_PER_DAY (Claude cost in the last
// 24 hours, every repository), or while paused. A Claude usage limit pauses it until the limit resets.
//
// State: ~/.factory-hub/watch/ (watch.log, last-tick.json, paused-until).

import { loadConfig } from '../lib/config.ts';
import { die, out, usage } from '../lib/io.ts';
import { leaveClaudeSession } from '../lib/proc.ts';
import { checkRepo, tick } from '../watch/tick.ts';

export default function watch([command = '', argument]: string[]): void | Promise<void> {
  if (['-h', '--help', 'help'].includes(command)) return out(usage(import.meta.filename));
  loadConfig();
  leaveClaudeSession();
  switch (command) {
    case 'tick': return tick(argument);
    case '__repo': return checkRepo();
    default: die(`unknown command: ${command} (see factory-loop --help)`);
  }
}
