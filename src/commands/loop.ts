// factory-loop - let the factory work by itself in this repository, or stop it.
//
//   factory loop start                  the loop is on in this repository
//   factory loop run [--interval S] [--session]
//                                       make the checks of this repository: now, then every S
//                                       seconds (default WATCH_INTERVAL), until the loop is off
//                                       here. It needs this terminal or session open. --session:
//                                       end when news waits and no session listens (wait --news)
//   factory loop run --all [--interval S] [--hand-back]
//                                       the same for every repository on this machine where the
//                                       loop is on, also one turned on later, until it is stopped.
//                                       For a container or a service. --hand-back: a stop also
//                                       stops what runs and hands it back, instead of leaving it
//   factory loop health [--json]        exit 0 when the checks go on wherever the loop is on, else
//                                       1; checks that stay stopped are also told once, like news
//   factory loop stop [--now] [--all]   off here; what runs finishes (--now: stopped
//                                       and handed back). --all: every repository, every run
//   factory loop status [--json]        on or off, who runs it, paused, the last check, cost of the day
//   factory loop wait [--json] [--timeout S] [--seen RUN_ID]...
//                                       block until an issue waits for your answer (other than
//                                       the runs you name), or until the loop is off here
//   factory loop wait --news [--after ID] [--now] [--timeout S] [--seen RUN_ID]...
//                                       block until there is news (an issue started, a PR is
//                                       ready, ...) or a question, and print it as JSON. --after:
//                                       you told the news up to that .cursor. --now: do not
//                                       wait, print how things are
//   factory loop wait --news --all [--after CURSOR] [--now] [--timeout S]
//                                       the same for every repository of the hub, for a loop
//                                       whose checks stopped, and for each decision that waits
//                                       for you on GitHub, wherever its loop runs
//                                       (/factory:desk listens with it)
//   factory loop pause [MINUTES]        start nothing new for a while (every repository)
//   factory loop resume
//
//   factory loop COMMAND ... --repo OWNER/NAME
//                                       for another repository that is set up on this machine
//
// /factory:loop start in a Claude session does start, run and wait: each session looks after
// its own repository. Closing it ends the checks there; issues that run finish.
// /factory:loop monitor in any session only listens (wait --news).
//
// Each check: code reviews requested with the
// factory:ai-review label, open PRs that conflict or fail a check (steward, when it is on),
// stacked PRs moved onto what they build on (restack), then
// a batch: review changes first, then saved work that is ready again, then new ready issues
// whose dependencies allow it. When nothing of that waits, a routine that is on and due
// (factory routines). It starts nothing new while the decisions waiting for you
// reach MAX_REVIEW, and nothing while WATCH_MAX_ACTIVE jobs run on this machine (but one code
// review, when none runs), past MAX_COST_PER_DAY, or while paused; a Claude usage limit pauses
// it until the limit resets.
// One check is factory-watch tick.

import { stopBatch } from '../batch/control.ts';
import { currentBatch, workerPid } from '../batch/state.ts';
import { takeRepo } from '../lib/at-repo.ts';
import { config, loadConfig } from '../lib/config.ts';
import { isFile } from '../lib/files.ts';
import { die, numberOf, out, say, usage } from '../lib/io.ts';
import { enterRepo, fcmd, kit, requireSetup } from '../lib/kit.ts';
import { loopRunner } from '../lib/loop.ts';
import { requireCommands } from '../lib/proc.ts';
import { runEverywhere } from '../loop/all.ts';
import { runLoop, runnerText } from '../loop/run.ts';
import { waitForNews, waitForQuestion } from '../loop/wait.ts';
import { waitForAll } from '../loop/wait-all.ts';
import { inWatch, pause, resume, turnOff, turnOffEverywhere, turnOn } from '../watch/control.ts';
import { printHealth } from '../watch/health.ts';
import { printWatchStatus } from '../watch/status.ts';
import { stopEverything, stopRoutine } from '../watch/stop.ts';
import { tick } from '../watch/tick.ts';

export default function loop(all: string[]): number | void | Promise<void> {
  if (['-h', '--help', 'help'].includes(all[0] ?? '')) return out(usage(import.meta.filename));
  if (all.includes('--repo')) {
    if (all.includes('--all')) die('--all is every repository, --repo is one');
    if (['pause', 'resume', 'tick', 'health'].includes(all[0] ?? '')) die(`${all[0]} is for every repository of this machine: it takes no --repo. One alone: ${fcmd('loop')} stop --repo OWNER/NAME`);
  }
  takeRepo(all);
  const [command = 'status', ...args] = all;
  loadConfig();
  switch (command) {
    case 'start': return startLoop(args);
    case 'run': return args.includes('--all') ? runAll(args) : runHere(args);
    case 'health': return printHealth(args[0] === '--json');
    case 'stop': return stopLoop(args);
    case 'wait': return wait(args);
    case 'status': return printWatchStatus(args[0] === '--json');
    case 'pause': return pause(args[0]);
    case 'resume': return resume();
    case 'tick': return tick();   // one check
    default: die(`unknown command: ${command} (start, run, health, stop, status, wait, pause, resume)`);
  }
}

function startLoop(args: readonly string[]): void {
  if (args.length) die(`unknown argument: ${args[0]} (how often it checks: ${fcmd('loop')} run --interval S)`);
  turnOn();
  // Starting is a decision: it lifts a pause (factory loop stop --all, factory stop, pause).
  if (isFile(inWatch('paused-until'))) resume();
  if (loopRunner(kit.data) !== null) say(`loop: on in ${kit.key}; it runs already (${runnerText()})`);
  else say(`loop: on in ${kit.key}; nothing makes its checks yet: ${fcmd('loop')} run here (/factory:loop start in Claude Code does both)`);
}

function runHere(args: string[]): Promise<void> {
  enterRepo();
  requireSetup();
  let interval = config.WATCH_INTERVAL;
  let session = false;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--interval') interval = numberOf(args, '--interval needs seconds');
    else if (a === '--session') session = true;
    else die(`unknown argument: ${a}`);
  }
  requireInterval(interval);
  return runLoop(interval, session);
}
const requireInterval = (seconds: number): void => { if (seconds < 60) die('--interval: at least 60 seconds'); };

function runAll(args: string[]): Promise<void> {
  let interval: number | null = null;
  let handBack = false;
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--interval') requireInterval(interval = numberOf(args, '--interval needs seconds'));
    else if (a === '--hand-back') handBack = true;
    else if (a !== '--all') die(`--all does not go with ${a}`);
  }
  return runEverywhere(interval, handBack);
}

function stopLoop(args: readonly string[]): void {
  const other = args.find((a) => a !== '--now' && a !== '--all');
  if (other !== undefined) die(`unknown argument: ${other}`);
  const now = args.includes('--now');
  if (args.includes('--all')) {
    turnOffEverywhere();
    stopEverything(now);
    return;
  }
  turnOff(now);
  const batch = currentBatch();
  if (batch && workerPid() !== null) stopBatch(batch, now);
  stopRoutine(kit.data, kit.key, now);
  say(`loop: off in ${kit.key}; ${now ? 'running issues stopped and handed back' : 'what runs now finishes, nothing new starts'}`);
}

function waitAll(args: string[]): Promise<void> {
  let [timeout, after, atOnce] = [0, '', false];
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--now') atOnce = true;
    else if (a === '--after') after = args.shift() || die('--after needs the .cursor of the news you told');
    else if (a === '--timeout') timeout = numberOf(args, '--timeout needs seconds');
    else if (a !== '--all' && a !== '--news') die(`unknown argument with --all: ${a}`);
  }
  requireCommands('gh');
  return waitForAll({ timeout, after, atOnce });
}
function wait(args: string[]): Promise<void> {
  if (args.includes('--all')) return waitAll(args);
  const seen: string[] = [];
  let timeout = 0;
  let after: number | null = null;
  const has = { json: false, news: false, now: false };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '--json') has.json = true;
    else if (a === '--news') has.news = true;
    else if (a === '--now') has.now = true;
    else if (a === '--after') after = numberOf(args, '--after needs the .cursor of the news you told');
    else if (a === '--timeout') timeout = numberOf(args, '--timeout needs seconds');
    else if (a === '--seen') seen.push(args.shift() || die('--seen needs a run id'));
    else die(`unknown argument: ${a}`);
  }
  enterRepo();
  requireSetup();
  requireCommands('gh');
  if (!has.news && (has.now || after !== null)) die('--now and --after go with --news');
  return has.news ? waitForNews({ timeout, seen }, after, has.now) : waitForQuestion({ timeout, seen }, has.json);
}
