// factory-stop - stop the factory on this machine: batches, code reviews and the watch.
//
//   factory stop          let running issues and reviews finish, start nothing new
//   factory stop --now    also stop running issues (handed back as factory:needs-info,
//                         reason stopped_by_user, worktrees kept) and running reviews and routines
//
// Both pause the watch, so it does not start the work again at its next check; start
// it again with `factory watch resume`. Every repository set up on this machine is
// covered, wherever you run it.

import { loadConfig } from '../lib/config.ts';
import { die, out, usage } from '../lib/io.ts';
import { stopEverything } from '../watch/stop.ts';

export default function stop([option = '']: string[]): void {
  if (option === '-h' || option === '--help') return out(usage(import.meta.filename));
  if (option && option !== '--now') die(`unknown argument: ${option} (see --help)`);
  loadConfig();
  stopEverything(option === '--now');
}
