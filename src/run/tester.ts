// The tester: a fresh session that uses the running app, between the reviewers and the verifier.
import fs from 'node:fs';
import path from 'node:path';
import { startApp, appEnv, type App } from '../lib/app.ts';
import { config } from '../lib/config.ts';
import { names, readText, remove, writeJson } from '../lib/files.ts';
import { keepIgnored } from '../lib/ignored.ts';
import { log } from '../lib/io.ts';
import { baseWorktree, dropBaseWorktree, installDeps, kit } from '../lib/kit.ts';
import { overBudget } from '../lib/loop.ts';
import { agentMcp } from '../lib/mcp.ts';
import { byAgent } from '../lib/parked.ts';
import { pictureKind, readPictures, type Picture } from '../lib/pictures.ts';
import { principlesNote } from '../lib/principles.ts';
import { git, gitOk, run, shieldPrograms, stopLimited } from '../lib/proc.ts';
import { allUntried, readTried, TESTER_SKILL, testerRules, trialFeedback, trialLine, trialMarkdown, trialResult, triedUntilItEnded, type Trial, type Tried } from '../lib/tester.ts';
import { cleanControls, fence } from '../lib/text.ts';
import { launch, prompt, readCall, stopForUsageLimit } from './agent.ts';
import { answersPath, contextFile } from './inputs.ts';
import { resetWorktree } from './review.ts';
import { writeRole } from './rules.ts';
import { answerCount, headOf, inContext, inRun, inWorktree, record, sha12, stopPoint, tail, textOf, type Run } from './run.ts';

/** Turns it on when the base commit has its skill: that version counts, not one that this change brings. */
export function prepareTester(r: Run): void {
  if (config.TESTER !== 'auto' || !gitOk(['cat-file', '-e', `${r.baseSha}:${TESTER_SKILL}/SKILL.md`], r.worktree)) return;
  const rules = testerRules();
  if (!Array.isArray(rules)) return;   // the preflight has refused them
  r.tester.on = true;
  writeRole(r, 'tester', rules);
  // A rule for a whole server, mcp__NAME, is written like one for its tools.
  const tools = rules.filter((x) => x.startsWith('mcp__')).map((x) => (/^mcp__.+__/.test(x) ? x : `${x}__*`));
  const mcp = agentMcp(inRun(r, 'tester-mcp.json'), tools, kit.repo, r.worktree);
  r.tester.mcpArgs = mcp.args;
  log(`tester: on (${TESTER_SKILL}/SKILL.md); app: ${config.APP_START_CMD || 'no start command'}; may use: ${rules.join(' ') || 'nothing but reading (TESTER_TOOLS)'}; MCP servers: ${mcp.note}`);
}

const last = (r: Run): Trial | null => r.tester.trial;
/** It is on, and has not seen this commit, or something failed there: then a fresh session looks again,
 *  since the agent may have changed nothing because the tester was wrong. A review round that changed
 *  nothing has nothing to try. */
export function testerDue(r: Run): boolean {
  if (!r.tester.on) return false;
  const seen = last(r);
  if (!seen) return r.phase !== 'review' || headOf(r) !== r.human!.head;
  return seen.sha !== headOf(r) || trialResult(seen) === 'fail';
}

/** What must be true, in the words that the human approved. */
function criteriaOf(r: Run): string[] {
  const { contract, kind, doneWhen } = r.task;
  if (contract?.content.acceptance.length) return [...contract.content.acceptance];
  // Nobody can see the number in the app: the runner measures it.
  if (kind === 'goal') return ['What the goal says must not change for users, or get worse for them, is as it was. The number itself is measured elsewhere.'];
  return kind === 'bug' ? ['With the steps of the bug report the expected behavior shows, not the actual one.', doneWhen] : [doneWhen];
}

/** Tries the change at HEAD: what goes back to the agent, or '' when nothing failed. Needs green checks
 *  before it, as reviewPass. Whatever happens, the app and the session are gone afterwards, and the
 *  worktree is as before. */
export async function tryApp(r: Run): Promise<string> {
  const sha = headOf(r);
  const started = Date.now();
  const number = ++r.tester.count;
  const dir = inRun(r, 'tester', String(number));
  fs.mkdirSync(dir, { recursive: true });
  resetWorktree(r, sha);
  const shots = inContext(r, 'screenshots');
  const emptyShots = (): void => { remove(shots); fs.mkdirSync(shots, { recursive: true }); };
  emptyShots();
  // A local database, say: the next try must not start on what this one leaves in it.
  const ignored = keepIgnored(r.worktree, config.CONTEXT_DIR);
  const putBack = (): void => {
    resetWorktree(r, sha);
    const left = ignored.restore();
    if (left.length) log(`  ignored files that this try changed, and that could not be put back: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}`);
  };
  const moved = (): boolean => headOf(r) !== sha || inWorktree(r, ['symbolic-ref', '-q', 'HEAD']) !== `refs/heads/${r.branch}`;
  const criteria = criteriaOf(r);
  const outs: string[] = [];   // the calls that failed
  const trial: Trial = { sha, withApp: config.APP_START_CMD !== '', problem: '', tried: [], screenshots: 0, pictures: [] };
  try {
    await useApp(r, dir, criteria, trial, outs, () => {
      if (moved()) return false;
      putBack();
      emptyShots();
      return true;
    });
    if (moved()) {
      Object.assign(trial, { problem: '', tried: allUntried(criteria, 'the tester moved the branch, so what it reported does not count'), pictures: [] });
    }
    trial.screenshots = keepScreenshots(shots, path.join(dir, 'screenshots'));
    if (beforeDue(r, trial)) {
      putBack();
      emptyShots();
      await picturesBefore(r, dir, trial.pictures!, outs);
    }
  } finally {
    if (r.stop.code) shieldPrograms();   // a second signal must not cut this short
    putBack();
    ignored.drop();
    trial.screenshots += keepScreenshots(shots, path.join(dir, 'screenshots'));
  }
  r.tester.trial = trial;
  writeJson(path.join(dir, 'report.json'), trial);
  fs.writeFileSync(inContext(r, 'tester.md'), trialMarkdown(trial));
  const result = trialResult(trial);
  log(`  tester: ${trialLine(trial)}${trial.problem ? '; the app does not start' : ''}`);
  const count = (what: Tried['result']): number => trial.tried.filter((t) => t.result === what).length;
  r.json.rounds.at(-1)!.tester = result;
  record(r, { tester: [...r.json.tester ?? [], {
    round: r.round, sha, result, app: trial.withApp, pass: count('pass'), fail: count('fail'), could_not_check: count('could_not_check'),
    screenshots: trial.screenshots, pictures: { after: trial.pictures!.length, before: trial.pictures!.filter((p) => p.before).length }, seconds: Math.round((Date.now() - started) / 1000),
    reason: [...new Set(trial.tried.map((t) => t.reason).filter(Boolean))].join('; ').slice(0, 300) || null,
  }] });
  for (const out of outs) stopForUsageLimit(r, out, `${out}.err`);
  return result === 'fail' ? trialFeedback(trial, contextFile('tester.md')) : '';
}

/** Moves the pictures out of the worktree; how many. Only plain files: a link could lead anywhere. One that
 *  cannot be read is left out: a picture never ends a run. */
function keepScreenshots(from: string, to: string): number {
  const files = names(from).filter((n) => fs.lstatSync(path.join(from, n)).isFile());
  if (files.length) fs.mkdirSync(to, { recursive: true });
  const kept = files.filter((n) => {
    try { fs.copyFileSync(path.join(from, n), path.join(to, n)); return true; } catch {
      remove(path.join(to, n));
      log(`  the screenshot ${cleanControls(n)} cannot be read: left out`);
      return false;
    }
  });
  remove(from);
  return kept.length;
}

// ---- the app -----------------------------------------------------------------------------------
/** CLEAN: puts back what a session left, or false when it moved the branch. */
async function useApp(r: Run, dir: string, criteria: string[], trial: Trial, outs: string[], clean: () => boolean): Promise<void> {
  const take = ({ tried, pictures }: Said): void => { Object.assign(trial, { tried, pictures }); };
  if (!trial.withApp) { take(await askTester(r, dir, criteria, null, outs, '')); return; }
  const printed = inContext(r, 'app.log');   // the tester and the agent may read it
  let app = await start(r, r.worktree, printed);
  for (const again of [false, true]) {
    if (app.ended() !== null) {   // once more: another program can have taken the port meanwhile
      log(`  the app did not start: ${app.problem}; trying once more`);
      await app.stop();
      app = await start(r, r.worktree, printed);
    }
    try {
      await stopPoint(r);
      if (app.problem) break;
      log(`  the app is ready on port ${app.port}`);
      const said = await askTester(r, dir, criteria, app, outs, again ? '-again' : '');
      const { tried, answered } = said;
      const code = app.ended();
      if (code === null || !answered) { take(said); return; }
      log(`  the app ended while the tester used it (exit ${code})`);
      trial.tried = triedUntilItEnded(tried, code);
    } finally {
      await app.stop();
      try { fs.copyFileSync(printed, path.join(dir, `app${again ? '-again' : ''}.log`)); } catch { /* it was never there */ }
    }
    if (again || overBudget(config.MAX_COST_PER_RUN, r.json.claude.cost_usd) || !clean()) return;
    log('  no pass counts then: starting the app again, for a fresh session');
    app = await start(r, r.worktree, printed);
  }
  log(`  the app does not start: ${app.problem}`);
  if (trial.tried.length) return;   // it did before
  const said = `the app does not start (\`${config.APP_START_CMD}\`): ${app.problem}`;
  if (await startsOnBase(r, dir)) {
    trial.problem = `The app does not start with this change, and it does start on the base commit \`${sha12(r.baseSha)}\`. \`${config.APP_START_CMD}\`: ${app.problem}. The end of what it printed (\`${contextFile('app.log')}\`):\n\n${fence(tail(textOf(printed), 40))}`;
    trial.tried = allUntried(criteria, 'the app does not start with this change');
  } else trial.tried = allUntried(criteria, `${said}. It does not start on the base commit either`);
}
/** It may run as long as two sessions of the tester take. */
const start = (r: Run, cwd: string, file: string): Promise<App> => startApp({ cwd, log: file, seconds: 2 * config.TESTER_TIMEOUT + 60, stopped: r.stop.signal });

/** Whether the app starts without the change, in a worktree of its own. Looked at once per run. */
async function startsOnBase(r: Run, dir: string): Promise<boolean> {
  if (r.tester.baseStarts !== null) return r.tester.baseStarts;
  log(`  does it start on the base commit ${sha12(r.baseSha)}?`);
  const starts = await withBaseApp(r, dir, () => Promise.resolve());
  log(`  ${starts ? 'yes: this change breaks it' : 'no: that is not this change\'s fault'}`);
  r.tester.baseStarts = starts;
  return starts;
}
/** Starts the app of the base commit, in a worktree of its own, and lets WHAT use it; false when it does not
 *  start. Both are gone afterwards. */
async function withBaseApp(r: Run, dir: string, what: (app: App) => Promise<void>): Promise<boolean> {
  const base = baseWorktree(r.worktree);
  let starts = false;
  try {
    if (run('git', ['worktree', 'add', '-q', '--detach', base, r.baseSha], { cwd: kit.repo }).code === 0
      && (await installDeps(base, path.join(dir, 'base-setup.log'), config.SETUP_CMD)).ok) {
      await stopPoint(r);
      const app = await start(r, base, path.join(dir, 'base-app.log'));
      try {
        await stopPoint(r);
        starts = !app.problem;
        if (starts) await what(app);
      } finally { await app.stop(); }
    }
    await stopPoint(r);
  } finally {
    if (r.stop.code) shieldPrograms();
    dropBaseWorktree(r.worktree);
  }
  return starts;
}

// ---- the pictures before the change --------------------------------------------------------------
/** There is something to compare, and the human turned it on. */
const beforeDue = (r: Run, trial: Trial): boolean => config.BEFORE_PICTURES && trial.withApp && r.tester.baseStarts !== false
  && !!trial.pictures?.length && trialResult(trial) !== 'fail' && !overBudget(config.MAX_COST_PER_RUN, r.json.claude.cost_usd);

/** A second short session takes the same pictures in the app of the base commit. After the result: whatever goes
 *  wrong here costs only these pictures. */
async function picturesBefore(r: Run, dir: string, pictures: Picture[], outs: string[]): Promise<void> {
  log('  the same pictures of the app before the change');
  const kept = path.join(dir, 'before');
  const [name, shots] = [`tester-${r.tester.count}-before`, inContext(r, 'screenshots')];
  let usable = false;
  const starts = await withBaseApp(r, dir, async (app) => {
    writeSkill(r);
    const file = prompt(r, 'before-pictures.md', `${name}.prompt.md`, { SKILL_PATH: contextFile('verify-skill.md'), SKILL_DIR: TESTER_SKILL, PORT: app.port, SCREENSHOTS: contextFile('screenshots'),
      // Last: nothing is filled in inside them.
      PICTURES: fence(pictures.map((p) => `${p.file}: ${p.shows}${p.how && `\n  how to get there: ${p.how}`}`).join('\n'), 'text') });
    const { ok, late } = await session(r, file, inRun(r, `${name}.json`), path.join(dir, 'claude-before.status'), app, Math.min(600, config.TESTER_TIMEOUT));
    if (!ok && !late) outs.push(inRun(r, `${name}.json`));
    usable = ok && app.ended() === null;
  });
  if (!starts) { log('  the app does not start on the base commit: no pictures of it'); return; }
  keepScreenshots(shots, kept);
  if (!usable) { remove(kept); log('  the session did not end well: no pictures of the app before the change'); return; }
  for (const p of pictures) p.before = pictureKind(path.join(kept, p.file)) !== '';
}

// ---- the session ------------------------------------------------------------------------------
/** Runs one, and ends it when the run is stopped. late: it was not done in SECONDS. */
async function session(r: Run, promptFile: string, out: string, status: string, app: App | null, seconds: number): Promise<{ ok: boolean; late: boolean; result: string }> {
  const started = launch(r, 'tester', promptFile, out, { status, seconds,
    env: { FACTORY_SCREENSHOTS: inContext(r, 'screenshots'), ...(app ? appEnv(app.port) : {}) } });
  try {
    await Promise.race([started.done, r.stop.signal]);
    await stopPoint(r);
  } finally { await stopLimited(started); }
  const { ok, result } = readCall(r, 'tester', out);
  const late = readText(status)?.startsWith('124 ') ?? false;
  return { ok: ok && !late, late, result };
}
/** The approved version of the skill, whatever the worktree has. */
const writeSkill = (r: Run): void => fs.writeFileSync(inContext(r, 'verify-skill.md'), git(['show', `${r.baseSha}:${TESTER_SKILL}/SKILL.md`], r.worktree) ?? '');

interface Said { tried: Tried[]; answered: boolean; pictures: Picture[] }
/** What a session says of each criterion; `answered` is false when there is no reply of it to read. AGAIN
 *  is part of the names of its files, for a second session of this try. */
async function askTester(r: Run, dir: string, criteria: string[], app: App | null, outs: string[], again: string): Promise<Said> {
  const number = `${r.tester.count}${again}`;
  const none = (reason: string): Said => ({ tried: allUntried(criteria, reason), answered: false, pictures: [] });
  let tried: Tried[] | null = null;
  let pictures: Picture[] = [];
  writeSkill(r);
  const file = prompt(r, 'try-app.md', `tester-${number}.prompt.md`, {
    APPROVED: r.task.kind === 'bug' ? `the bug report \`${contextFile('bug.md')}\`: its expected behavior defines what is right`
      : r.task.kind === 'goal' ? `the goal \`${contextFile('goal.md')}\`` : `the spec \`${r.task.spec}\``,
    SKILL_PATH: contextFile('verify-skill.md'), SKILL_DIR: TESTER_SKILL, APP_NOTE: appNote(app), HUMAN_NOTE: humanNote(r), PRINCIPLES_NOTE: principlesNote('tester', r.baseSha, r.worktree), SCREENSHOTS: contextFile('screenshots'),
    // Last: nothing is filled in inside a criterion.
    CRITERIA: criteria.map((c, i) => `${i + 1}. ${c}`).join('\n'),
  });
  for (const attempt of [1, 2]) {
    const out = inRun(r, `tester-${number}-${attempt}.json`);
    const call = await session(r, file, out, path.join(dir, `claude${again}-${attempt}.status`), app, config.TESTER_TIMEOUT);
    if (call.late) return none(`the tester did not end within ${config.TESTER_TIMEOUT} s (TESTER_TIMEOUT)`);
    if (!call.ok) { outs.push(out); return none('the tester\'s Claude call failed'); }
    const read = readTried(call.result, criteria);
    if (read) { tried = read.tried; pictures = readPictures(call.result, inContext(r, 'screenshots')); }
    if (tried && read?.valid) return { tried, answered: true, pictures };
    log(`  no valid result from the tester (attempt ${attempt})`);
    if (overBudget(config.MAX_COST_PER_RUN, r.json.claude.cost_usd)) break;
  }
  // What was valid in the last reply that had something counts.
  return tried ? { tried, answered: true, pictures } : none('the tester gave no valid result');
}

const appNote = (app: App | null): string => (app
  ? `The app runs already: the runner started it for you with \`${config.APP_START_CMD}\`, on port **${app.port}** (also in \`PORT\` and \`FACTORY_APP_PORT\`; when it is a web app: \`http://localhost:${app.port}\`). Another port that the skill names is this one now. Do not start another one, and do not stop this one: the runner does. What it prints is in \`${contextFile('app.log')}\`.`
  : 'The repository names no start command, so nothing was started for you. Use the project the way the skill says.');

function humanNote(r: Run): string {
  const agents = byAgent(r.answers).length;
  return [
    ...(agents ? [`**The agent in the conversation answered questions while this was built, not a person** (${agents}, marked in \`${answersPath(r)}\`). Such an answer is no decision: it only repeats the source it names, and wins over nothing.`] : []),
    ...(answerCount(r) > agents ? [`**The human answered questions while this was built**, in \`${answersPath(r)}\`. Their answers are binding, and win over the criteria where they answer something.`] : []),
    ...(r.phase === 'review' && !r.steward ? [`**The human has reviewed this change**: \`${contextFile('review.md')}\`. Where a comment asks for other behavior than a criterion, the comment wins, unless \`${contextFile('review-responses.md')}\` says that it was declined.`] : []),
  ].join('\n\n');
}

/** For the verifier; '' when nothing was tried. */
export const testerNote = (r: Run): string => {
  const seen = last(r);
  return seen ? `**A tester used the running app** at commit \`${sha12(seen.sha)}\`: ${trialLine(seen)}. Its report is in \`${contextFile('tester.md')}\`. It says what was seen from the outside, and replaces none of your checks: look yourself, in the code and the tests, at what it could not check.` : '';
};
