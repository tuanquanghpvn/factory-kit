// factory-watch - what the loop does at each check, and where it is on (see factory-loop).
//
//   factory watch on               the loop is on in this repository (WATCH=true in its config)
//   factory watch off [--all]      off in this repository; --all: in every repository
//   factory watch status [--json]  who runs the loop, pause, budget, the last check per repository
//   factory watch pause [MINUTES]  start nothing new (until `resume`, or for MINUTES)
//   factory watch resume           start again
//   factory watch tick [KEY]       one check, of every repository where the loop is on, or of KEY
//
// Each check, for every repository on this machine where the loop is on: code reviews requested
// with the factory:review-requested label (by someone in ALLOWED_AUTHORS), then the issues the
// factory would run anyway (review changes first, then saved work that is ready again, then
// new ready issues), through a batch. When nothing waits: a routine that is due (factory routines).
// It starts nothing new while the decisions waiting for you reach MAX_REVIEW, and nothing while
// WATCH_MAX_ACTIVE batches and reviews already run on this machine, past MAX_COST_PER_DAY
// (Claude cost in the last 24 hours, every repository), or while paused. A Claude usage
// limit pauses it until the limit resets.
//
// `factory loop run` makes the checks of its repository, from a Claude session or a terminal.
// State: ~/.factory-hub/watch/ (watch.log, last-tick.json, paused-until).

import { loadConfig } from '../lib/config.ts';
import { die, out, usage } from '../lib/io.ts';
import { leaveClaudeSession } from '../lib/proc.ts';
import { pause, resume, turnOff, turnOffEverywhere, turnOn } from '../watch/control.ts';
import { printWatchStatus } from '../watch/status.ts';
import { checkRepo, tick } from '../watch/tick.ts';

export default function watch([command = 'status', argument]: string[]): void | Promise<void> {
  if (['-h', '--help', 'help'].includes(command)) return out(usage(import.meta.filename));
  loadConfig();
  leaveClaudeSession();
  switch (command) {
    case 'on': return turnOn();
    case 'off': return argument === '--all' ? turnOffEverywhere() : turnOff();
    case 'status': return printWatchStatus(argument === '--json');
    case 'pause': return pause(argument);
    case 'resume': return resume();
    case 'tick': return tick(argument);
    case '__repo': return checkRepo();
    default: die(`unknown command: ${command} (see factory-watch --help)`);
  }
}
