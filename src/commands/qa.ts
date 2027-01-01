// factory-qa - tests merged pull requests on DEV, for /factory:qa.
//
//   factory-qa --check-setup          what is missing before QA can begin, as JSON
//   factory-qa --prepare [N...] [--all] [--since YYYY-MM-DD]
//                                     finds the merged pull requests without a QA result: yours, with
//                                     --all everyone's, or the ones you name. Prints a new session as
//                                     JSON; the plan goes into plan.json in its folder
//   factory-qa --run ID               checks the plan, tests it on DEV, and prints the report. Again
//                                     after a stop: it goes on with what has no result yet
//   factory-qa --post ID              a comment and a label for each pull request in approved.json:
//                                     {"post": [1701], "issues": {"1701": [1750]}}
//   factory-qa --confirm N            a person tested #N: factory:qa-manual becomes qa-passed
//   factory-qa --try-revert N         whether #N could be reverted now, as JSON. Changes nothing
//   factory-qa --report ID            the report again
//   factory-qa --discard ID           ends a session without posting
//
// One step in a command. You deploy: the kit does not know which commit is on DEV.
//
// Exit codes: 0 done, 1 error, 3 the setup is not complete, 6 nothing to test, or another session is
//             open, 7 Claude usage limit reached (run it again later), 8 DEV cannot be used

import { knowAccounts } from '../lib/accounts.ts';
import { config, loadConfig } from '../lib/config.ts';
import { die, err, log, out, say, teeTo, usage } from '../lib/io.ts';
import { ensureDataDirs, enterRepo, requireSetup } from '../lib/kit.ts';
import { leaveClaudeSession, requireCommands } from '../lib/proc.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { baseBranch, prepare, readSince, storeSince } from '../qa/inputs.ts';
import { confirm, postResults } from '../qa/post.ts';
import { writeReport } from '../qa/report.ts';
import { tryRevert } from '../qa/revert.ts';
import { holdQa, inSession, makeRoom, readSession, removeRaw, save } from '../qa/session.ts';
import { accountsFile, DEV_SKILL, devSkill, hasProblem, mainFlows, qaHosts, readAccounts, setupProblems } from '../qa/setup.ts';
import { runTests } from '../qa/test.ts';

const STEPS = ['--check-setup', '--prepare', '--run', '--post', '--confirm', '--try-revert', '--report', '--discard'] as const;
type Step = (typeof STEPS)[number];
interface Options { step: Step; id: string; numbers: number[]; everyone: boolean; since: string }

export default async function qa(args: string[]): Promise<number> {
  const o = parse(args);
  if (!o) { out(usage(import.meta.filename)); return 0; }
  loadConfig();
  requireCommands('git', 'gh');
  leaveClaudeSession();
  enterRepo();
  requireSetup();
  ensureDataDirs();
  cleanUpWhenStopped();
  switch (o.step) {
    case '--check-setup': return checkSetup();
    case '--try-revert': say(JSON.stringify(tryRevert(numberIn(o.id)), null, 2)); return 0;
    case '--report': say(writeReport(readSession(o.id))); return 0;
    case '--confirm': holdQa(); knowAccounts(); return confirm(numberIn(o.id));
    case '--prepare': return prepareStep(o);
    case '--run': return runStep(o.id);
    case '--post': {
      holdQa();
      const s = readSession(o.id);
      if (s.state !== 'tested' && s.state !== 'posted') die(`session ${s.id} is ${s.state}: there is nothing to post`);
      return postResults(s);
    }
    case '--discard': {
      holdQa();
      const s = readSession(o.id);
      removeRaw(s);
      save({ ...s, state: 'discarded' });
      log(`session ${o.id}: discarded`);
      return 0;
    }
  }
}

/** Null: --help. A command holds one step, so that leave for one is never leave for another. */
function parse(args: string[]): Options | null {
  let step: Step | null = null;
  const o = { id: '', numbers: [] as number[], everyone: false, since: '' };
  for (let a = args.shift(); a !== undefined; a = args.shift()) {
    if (a === '-h' || a === '--help') return null;
    if ((STEPS as readonly string[]).includes(a)) {
      if (step) die(`one step in a command, not ${step} and ${a}`);
      step = a as Step;
      if (a !== '--prepare' && a !== '--check-setup') o.id = args.shift() || die(`${a} needs ${a === '--confirm' || a === '--try-revert' ? 'a pull request number' : 'a session id'}`);
    } else if (a === '--all') o.everyone = true;
    else if (a === '--since') o.since = args.shift() || die('--since needs a day, as YYYY-MM-DD');
    else if (/^#?[1-9][0-9]*$/.test(a)) o.numbers.push(numberIn(a));
    else die(`unknown argument: ${a} (see --help)`);
  }
  if (!step) { err(usage(import.meta.filename)); return die('say which step, such as --prepare'); }
  if (step !== '--prepare' && (o.everyone || o.since || o.numbers.length)) die('pull request numbers, --all and --since go with --prepare only');
  if (o.numbers.length && o.everyone) die('--all or numbers, not both');
  return { step, ...o };
}
const numberIn = (text: string): number => (/^#?[1-9][0-9]*$/.test(text) ? Number(text.replace('#', '')) : die(`not a pull request number: ${text}`));

function checkSetup(): number {
  const skill = devSkill(baseBranch());
  const missing = setupProblems(skill);
  const accounts = readAccounts();
  say(JSON.stringify({
    ready: !missing.length, missing, skill: `${DEV_SKILL}/SKILL.md`, skill_on_base_branch: skill?.onBase ?? false, accounts_file: accountsFile(),
    accounts: hasProblem(accounts) ? [] : Object.keys(accounts), hosts: qaHosts(), tools: config.QA_TOOLS, aws_profile: config.QA_AWS_PROFILE,
    main_flows: skill ? mainFlows(skill.text) : [], since: readSince(),
  }, null, 2));
  return missing.length ? 3 : 0;
}
function needSetup(): boolean {
  const missing = setupProblems(devSkill(baseBranch()));
  if (missing.length) log(`QA is not set up here yet (/factory:qa setup):\n${missing.map((m) => `  - ${m}`).join('\n')}`);
  return !missing.length;
}

function prepareStep(o: Options): number {
  holdQa();
  knowAccounts();
  if (!needSetup()) return 3;
  makeRoom();
  if (o.since) storeSince(o.since);
  const { session, shown } = prepare({ numbers: o.numbers, everyone: o.everyone });
  say(JSON.stringify(shown, null, 2));
  if (session) return 0;
  log('nothing to test');
  return 6;
}

async function runStep(id: string): Promise<number> {
  const s = readSession(id);
  if (s.state === 'tested' || s.state === 'posted') { say(writeReport(s)); return 0; }
  if (s.state !== 'prepared') die(`session ${id} is ${s.state}: prepare a new one`);
  holdQa();
  if (!needSetup()) return 3;
  teeTo(inSession(s, 'qa.log'));
  const code = await runTests(s);
  if (code) return code;
  say(writeReport(readSession(id)));
  return 0;
}
