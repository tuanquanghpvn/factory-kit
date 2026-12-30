// The agents: their prompts, the calls of Claude Code, budgets and limits, and what an agent asks.
import fs from 'node:fs';
import path from 'node:path';
import { pluginArgs } from '../container/container.ts';
import { byAi } from '../lib/ai-comment.ts';
import { notApproved } from '../lib/approval.ts';
import { config, protectedGlobs } from '../lib/config.ts';
import { names, parseJson, readText, utc } from '../lib/files.ts';
import { commentOn } from '../lib/github.ts';
import { exit, log } from '../lib/io.ts';
import { fcmd, inData, kit, kitFile, LABEL } from '../lib/kit.ts';
import { overBudget, pauseWatch, usageLimitReset } from '../lib/loop.ts';
import { agentMcp } from '../lib/mcp.ts';
import { newsStarted, notify } from '../lib/news.ts';
import { savedStateOf } from '../lib/parked.ts';
import { limitedCommand, NO_GITHUB, start, type Started } from '../lib/proc.ts';
import type { RunJson } from '../lib/run-json.ts';
import { chomp, fence, linesOf, render, replyBlock, sanitizeAgentText, withoutBlock, withPartials } from '../lib/text.ts';
import { extraArgs } from '../lib/tools.ts';
import { autoEnv, endedByAuto, handBackEarly, isAuto, refusedCalls, type Denial } from './auto.ts';
import { findingsNote, takeAnswers } from './findings.ts';
import { handBack, handbackQuestion, saveParked, signature, startOver } from './handback.ts';
import { claimOf, endLabel, standing } from './labels.ts';
import { missingIn, refusedAsMissing } from './missing.ts';
import { approvalValues, approved, contractNote, GATES, questionNote, whoApproved, whoChose } from './rules.ts';
import { sharedMark, sharedNote } from './shared.ts';
import { dropRound, roundUndone } from './steward.ts';
import { codeLimit, inRun, lastLine, outcome, record, removeWorktree, stopPoint, tail, textOf, type Run } from './run.ts';

export type Role = 'implementer' | 'investigator' | 'fixer' | 'verifier' | 'reviewer' | 'tester';
/** It reads the work and does none of it: a session of its own every time, whose reply is never the
 *  author's. */
const judges = (role: Role): boolean => role === 'verifier' || role === 'reviewer' || role === 'tester';

/** The prompts that say who approved the issue, and the placeholder with which each of them does. */
const SAY_WHO: Record<string, string> = {
  'feature-implement.md': 'APPROVED_BY', 'bug-investigate.md': 'APPROVED_BY', 'bug-fix.md': 'APPROVED_BY', 'try-app.md': 'TASK_WAS',
  'review-change.md': 'TASK_IS', 'review-change-claude.md': 'TASK_IS', 'verify-feature.md': 'APPROVED_TASK', 'verify-bug.md': 'APPROVED_TASK',
};
/** Before an older copy of one in the data folder, which says that the human approved what only triage checked. */
function correction(r: Run, template: string): string {
  const word = SAY_WHO[template];
  if (!r.task.checkedByTriage || !word || withPartials(kitFile(`prompts/${template}`)).includes(`{{${word}}}`)) return '';
  return `What the issue asks for was ${whoApproved(r)}. Where the text below says that the human approved it, or that it is approved, that does not hold.${word === 'APPROVED_BY' ? '' : approvalValues(r)['TASK_DOUBT']}\n\n`;
}

/** Renders a prompt into a file of the run and gives its path. VALUES win over the shared ones. */
export function prompt(r: Run, template: string, name: string, values: Record<string, string | number>): string {
  const file = inRun(r, name);
  fs.writeFileSync(file, correction(r, template) + render(kitFile(`prompts/${template}`), {
    ISSUE: r.issue, TITLE: r.title, DONE_WHEN: r.task.doneWhen, BRANCH: r.branch, IMPL_BASE: r.implBase, BASE_SHA: r.baseSha,
    GATES, GATE_LEVEL: r.task.gateLevel, TEST_RULE: r.notes.testRule, TEST_CHANGES_NOTE: r.notes.testChanges, PROTECTED: protectedGlobs(),
    MAX_LINES: codeLimit(r), MAX_TEST_LINES: config.MAX_TEST_LINES, MAX_DELETED_LINES: config.MAX_DELETED_LINES, MAX_ROUNDS: config.MAX_ROUNDS,
    CONTEXT_DIR: config.CONTEXT_DIR, TOOLS_NOTE: r.notes.tools, PRINCIPLES_NOTE: '', CONTRACT_NOTE: contractNote(r), QUESTION_NOTE: questionNote(r),
    CHECKS_NOTE: r.checks.note, FINDINGS_NOTE: findingsNote(r),
    APPROVED_BY: whoApproved(r), APPROVED_PLAN: approved(r, 'plan'), WHO_CHOSE: whoChose(r), ...approvalValues(r), LOCKED_CSV: r.bug.locked.join(','), ...values,
  }));
  return file;
}

// ---- one call of Claude Code ---------------------------------------------------------------
const modelOf = (role: Role): string => (role === 'verifier' ? config.VERIFY_MODEL
  : role === 'reviewer' ? config.REVIEWER_CLAUDE_MODEL || config.VERIFY_MODEL
  : role === 'tester' ? config.TESTER_MODEL || config.VERIFY_MODEL : config.IMPLEMENT_MODEL);
const effortOf = (role: Role): string => (role === 'tester' ? config.TESTER_EFFORT || config.VERIFY_EFFORT : judges(role) ? config.VERIFY_EFFORT : config.IMPLEMENT_EFFORT);
/** ALONE, here and below: Claude as a reviewer in the side worktree, where it may run code. As the tester it gets
 *  neither the tools that were granted nor their environment. */
const settingsOf = (role: Role, alone: boolean): string => (alone ? 'reviewer' : role === 'tester' ? 'tester' : judges(role) ? 'verifier' : 'implementer');
const modeOf = (role: Role): string => (judges(role) ? 'dontAsk' : config.IMPLEMENT_PERMISSION_MODE);
const streamOf = (out: string): string => out.replace(/\.json$/, '.stream.jsonl');

/** What the guard and the gates in an agent's session know of the run. */
function agentEnv(r: Run, role: Role, cwd: string, alone: boolean): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    FACTORY_RUN: '1', FACTORY_ROLE: role, FACTORY_WORKTREE: cwd, FACTORY_BASE_SHA: r.baseSha, FACTORY_CONTEXT_DIR: config.CONTEXT_DIR,
    FACTORY_LOCKED_FILES: r.bug.locked.join('\n'),
  };
  // Only the stages that change product code get the list.
  if (role === 'implementer' || role === 'fixer') env['FACTORY_TEST_CHANGES'] = r.testChanges.map((c) => c.path).join('\n');
  if (!judges(role) && isAuto()) Object.assign(env, autoEnv(r));
  // The tester uses the app, not production: it gets neither the read-only tools nor their environment,
  // and no credentials for GitHub. Nor does a reviewer that runs the code of the change.
  if (role === 'tester' || alone) return { ...env, ...NO_GITHUB };
  // The tools' environment is for the tools: the gates undo it, so that the agent's gates see what the
  // runner's see (its names, and the runner's own values of them).
  for (const [key, value] of Object.entries(r.tools.env)) {
    env[key] = value;
    const outer = process.env[key];
    if (outer !== undefined) env[`FACTORY_OUTER_${key}`] = outer;
  }
  env['FACTORY_TOOLS_ENV'] = Object.keys(r.tools.env).map((k) => ` ${k}`).join('');
  return env;
}

/** Starts Claude Code, in this process group. Its events go to a file next to OUT. With a STATUS file for
 *  at most SECONDS, in a process group of its own. CWD: where it works, when that is not the run's worktree. */
export function launch(r: Run, role: Role, promptFile: string, out: string,
  { resume = '', status = '', seconds = config.REVIEWER_TIMEOUT as number | string, env = {}, cwd = r.worktree, alone = false } = {}): Started {
  // stream-json keeps every event (each tool call and its result), not only the final answer: the full
  // transcript stays with the run for later review.
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', modeOf(role), '--settings', inRun(r, `${settingsOf(role, alone)}-settings.json`),
    // No server at all for who works alone; without grants agentMcp writes no file.
    ...(alone ? agentMcp(inRun(r, 'reviewer-mcp.json'), [], kit.repo).args : role === 'tester' ? r.tester.mcpArgs : r.mcpArgs)];
  if (modelOf(role)) args.push('--model', modelOf(role));
  if (effortOf(role)) args.push('--effort', effortOf(role));
  if (resume) args.push('--resume', resume);
  args.push(...pluginArgs(), ...extraArgs());
  log(`claude (${role}${resume && ', resumed'}) ... this can take a while`);
  const [command, all] = status ? limitedCommand(seconds, status, [config.CLAUDE_BIN, ...args]) : [config.CLAUDE_BIN, args];
  return start(command, all, { cwd, env: { ...agentEnv(r, role, cwd, alone), ...env }, stdin: promptFile, stdout: streamOf(out), stderr: `${out}.err`,
    container: { give: args.filter((a) => a.startsWith(r.dir + path.sep)), signIn: 'claude' } });
}

interface ResultEvent {
  type: 'result'; subtype?: string; is_error?: boolean; result?: string | null; session_id?: string; num_turns?: number; total_cost_usd?: number;
  errors?: string[]; permission_denials?: Denial[];
}
interface InitEvent { type: 'system'; subtype: 'init'; permissionMode?: string; model?: string }
/** early: why auto mode ended the turn before the agent was done, else ''; refused: the calls it refused last. */
export interface Call { ok: boolean; result: string; session: string; early: string; refused: string[] }

/** Reads what a call gave: into OUT and run.json. A working agent's reply also gives its session, its
 *  answers to the reviewers and its summary, and the feedback it has dealt with is cleared: before the
 *  budget check, which may hand back. */
export function readCall(r: Run, role: Role, out: string, { resumed = '', alone = false } = {}): Call {
  const stream = streamOf(out);
  // The final "result" event has the same shape as --output-format json.
  const events = linesOf(textOf(stream)).map((l) => parseJson<ResultEvent | InitEvent | null>(l));
  const e = events.findLast((x) => x?.type === 'result');
  fs.writeFileSync(out, e ? JSON.stringify(e) + '\n' : '');
  const early = e && modeOf(role) === 'auto' ? endedByAuto(e) : '';
  const call: Call = { ok: !!e && !e.is_error && !!e.result && !early, result: chomp(e?.result ?? ''), session: e?.session_id ?? '',
    early, refused: early ? refusedCalls(e?.permission_denials ?? []) : [] };
  // total_cost_usd of a resumed session is all it has cost, earlier runs included: this call cost the
  // rest. A total below the earlier one is a count that started again.
  const total = e?.total_cost_usd ?? 0;
  const before = resumed && e ? sessionCostBefore(call.session) : 0;
  const cost = total >= before ? Math.round((total - before) * 1e6) / 1e6 : total;
  const denied = (e?.permission_denials ?? []).map((d) => d.tool_name ?? '?');
  if (!e) log(`  claude produced no result event; see ${stream} and ${out}.err`);
  else {
    log(`  done: ${e.subtype ?? '?'} turns=${e.num_turns ?? '?'} cost=$${cost} permission_denials=${denied.length}`);
    if (denied.length) {
      log(`  denied tool calls (if legitimate: ${role === 'tester' ? 'allow them in TESTER_TOOLS' : `copy ${kit.dir}/settings/${settingsOf(role, alone)}.json to ${kit.data}/settings/ and widen it${alone ? '' : ', or grant a read-only tool with factory-tools'}`}): ${JSON.stringify([...new Set(denied)].sort())}`);
    }
    if (e.is_error) log(`  error: ${(e.result || e.errors?.join('; ') || '?').slice(0, 300)}`);
  }
  // Where auto mode is not available, Claude Code starts in another mode.
  const init = events.find((x) => x?.type === 'system' && x.subtype === 'init');
  const mode = init?.permissionMode || modeOf(role);
  if (mode !== modeOf(role) && modeOf(role) === 'auto') log(`  warning: this session ran in permission mode ${mode}: auto mode is not available for this account, model or version of Claude Code`);
  r.agent.lastSession = call.session;
  if (!judges(role) && call.ok) {
    // The author's own account, for a hand-back and the PR. Its question is kept apart, except in a
    // review round, whose hand-back has no place of its own for it.
    r.agent.summary = chomp(sanitizeAgentText(r.phase === 'review' ? call.result : withoutBlock('MISSING', withoutBlock('QUESTION', call.result))));
    r.missing.said = missingIn(call.result);
    r.agent.session = call.session || r.agent.session;
    r.agent.feedback = '';
    takeAnswers(r, call.result);
  }
  // What the tester may use is a setting of its own (TESTER_TOOLS), and a grant does not reach who works alone.
  if (role !== 'tester' && !alone) r.missing.refused.push(...refusedAsMissing(e?.permission_denials ?? []));
  const { claude } = r.json;
  claude.calls.push({ role, session: call.session, ok: call.ok, permission_mode: mode, model: modelOf(role) || 'default', ...(init?.model ? { model_id: init.model } : {}), cost_usd: cost, session_cost_usd: total,
    turns: e?.num_turns ?? 0, denied, transcript: `${path.basename(stream)}.gz` });
  claude.cost_usd += cost;
  claude.turns += e?.num_turns ?? 0;
  claude.denied = [...new Set([...claude.denied, ...denied])].sort();
  record(r);
  // What a judge says is read first.
  if (!judges(role)) checkBudget(r, { role, call });
  return call;
}
/** What Claude Code had reported for that session by the end of its last call, in this run or an earlier
 *  one of this repository. */
function sessionCostBefore(session: string): number {
  const calls = names(inData('runs')).flatMap((id) => {
    const text = readText(inData('runs', id, 'run.json'));
    return text?.includes(session) ? parseJson<Partial<RunJson>>(text)?.claude?.calls ?? [] : [];
  });
  // Before session_cost_usd was recorded, cost_usd was what the session had cost.
  return Math.max(0, ...calls.filter((c) => c.session === session).map((c) => c.session_cost_usd ?? c.cost_usd ?? 0));
}

export async function callClaude(r: Run, role: Role, promptFile: string, out: string, resume = ''): Promise<Call> {
  await stopPoint(r);
  await launch(r, role, promptFile, out, { resume }).done;
  await stopPoint(r);
  const call = readCall(r, role, out, { resumed: resume });
  await stopPoint(r);
  return call;
}

/** A turn of the working agent: resumes its session when it can; hands the issue back when Claude Code
 *  itself fails (sign-in, quota, network). */
export async function agentTurn(r: Run, role: Role, promptFile: string, out: string): Promise<Call> {
  const { session } = r.agent;
  let call = await callClaude(r, role, promptFile, out, session);
  if (!call.ok && !call.early && session) {
    log('  resume failed; retrying with a fresh session');
    call = await callClaude(r, role, promptFile, out);
  }
  if (call.ok) return call;
  if (call.early) return handBackEarly(r, call.early, call.refused);
  stopForUsageLimit(r, out, `${out}.err`);
  const said = [call.result.slice(0, 500), tail(textOf(`${out}.err`), 5)].filter(Boolean).join('\n');
  return handBack(r, `The Claude Code call failed, so nothing was judged:\n\n${fence(said)}\n\n`
    + 'Check `claude` works in a terminal (sign-in, usage limits), then run it again as described below.', 'claude_call_failed');
}

// ---- rounds, and an agent that stops ----------------------------------------------------------
/** One entry per round in run.json. */
export function recordRound(r: Run, status: string): void {
  const c = r.checks;
  r.json.rounds.push({ phase: r.phase, round: r.round, turn: r.sentBackBy === 'reviewers' ? 'findings' : 'build',
    ...(r.sentBackBy ? { sent_back_by: r.sentBackBy } : {}), agent: status, checks: c.result,
    categories: [...c.categories], gates: c.gates, proof: c.proof, repro: r.bug.repro, diff: c.diff, verdict: null });
  record(r);
}

export const statusOf = (line: string): string => /.*status=([a-z_]*)/.exec(line)?.[1] ?? '';
/** The investigator's status line says that it needs the human. */
export const investigationStopped = (line: string): boolean => /status=(not_reproduced|environmental|blocked)/.test(line);
const questionIn = (reply: string): string => chomp(sanitizeAgentText(replyBlock('QUESTION', reply)));
const reasonIn = (line: string): string => line.replace(/^.*?reason=/, '');

/** The agent stopped with this status line: hands the issue back with what it asks, its question block
 *  or else the reason on the line, and ends the run. */
function stopped(r: Run, call: Call, line: string, status: string): void {
  r.checks.result = '';
  r.checks.categories = [];
  recordRound(r, status);
  const question = questionIn(call.result);
  r.agent.question = question.trim() ? question : chomp(sanitizeAgentText(reasonIn(line)));
}
export function stopInvestigation(r: Run, call: Call, line: string, note = ''): never {
  stopped(r, call, line, statusOf(line));
  return handBack(r, `The investigation stopped: \`${line.replace(/^FACTORY_INVESTIGATE: /, '')}\`\n\n${note && note + '\n\n'}${r.agent.summary}`, `investigation_${statusOf(line)}`);
}
export function stopBuild(r: Run, call: Call, line: string, note = ''): never {
  stopped(r, call, line, 'blocked');
  const reason = reasonIn(line);
  return handBack(r, `The ${r.agent.role} stopped: \`${reason}\`\n\n${note && note + '\n\n'}Its summary:\n\n${r.agent.summary}`,
    reason.startsWith('architecture') ? 'agent_blocked_architecture' : 'agent_blocked');
}

// ---- budget and usage limit ---------------------------------------------------------------------
/** Hands the issue back once this run's Claude calls cost more than MAX_COST_PER_RUN (looked at after
 *  each call; a call is never cut off half way). What the working agent asked in that call is what the
 *  human has to answer. */
export function checkBudget(r: Run, after?: { role: Role; call: Call }): void {
  const spent = r.json.claude.cost_usd;
  const limit = config.MAX_COST_PER_RUN;
  if (!overBudget(limit, spent)) return;
  log(`  budget: $${spent} spent, MAX_COST_PER_RUN=$${limit}`);
  const over = `This run's Claude calls cost $${spent}, over \`MAX_COST_PER_RUN\` ($${limit}). The work so far is kept.`;
  if (after?.call.ok) {
    const { role, call } = after;
    const asks = questionIn(call.result).trim() !== '';
    if (role === 'investigator') {
      const line = lastLine(call.result, 'FACTORY_INVESTIGATE:');
      if (investigationStopped(line)) stopInvestigation(r, call, line, over);
      if (asks) stopInvestigation(r, call, 'FACTORY_INVESTIGATE: status=blocked reason=it has a question', over);
    } else {
      const line = lastLine(call.result, 'FACTORY_IMPLEMENT:');
      if (line.includes('status=blocked')) stopBuild(r, call, line, over);
      if (asks && r.phase !== 'review') stopBuild(r, call, 'FACTORY_IMPLEMENT: status=blocked reason=it has a question', over);
    }
  }
  handBack(r, `${over} Check the logs for a loop, then raise the limit or split the issue.`, 'budget_exceeded');
}

function localTime(epoch: number): string {
  const d = new Date(epoch * 1000);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** Ends the run when one of these files reports a usage or rate limit of Claude Code. Nothing is wrong
 *  with the issue, and the watch pauses until the limit resets. A feature goes back to the queue with its
 *  work saved, a review round as it was. A bug is handed back with its work saved, and waits for the
 *  label. */
export function stopForUsageLimit(r: Run, ...files: string[]): void {
  const until = usageLimitReset(...files);
  if (until === null) return;
  const when = localTime(until);
  const review = r.phase === 'review';
  log(`Claude usage limit reached; resets around ${when}`);
  pauseWatch(until, `Claude usage limit (#${r.issue})`);
  if (r.task.kind === 'bug' && !review) {
    handBack(r, `Claude Code reached its usage limit (resets around ${when}), so nothing was judged. The work so far is kept. `
      + `Put \`${LABEL.ready}\` back after the reset, or release with \`${fcmd('release')} ${r.issue}\` to start over.`, 'usage_limit', 7);
  }
  // The ready label would approve an edit from during the run when gh is signed in as a person.
  const unseen = review ? null : notApproved(r.issue);
  if (unseen) handBack(r, `Claude Code reached its usage limit (resets around ${when}), and the issue is not back in the queue. ${unseen}`, 'not_approved', 7);
  let kept = '';
  if (!review) {
    r.agent.question = handbackQuestion('usage_limit');
    r.agent.reason = 'Claude Code reached its usage limit; the last turn was not judged.';
    if (!saveParked(r, 'usage_limit')) {
      if (!savedStateOf(r.issue)) {
        // Ready with its branch on origin and no state, it would never run again.
        r.agent.question = '';
        handBack(r, `Claude Code reached its usage limit (resets around ${when}), and where the work stopped could not be saved.`, 'usage_limit', 7);
      }
      log('could not save where the work stopped: the earlier state stays');
    }
    kept = r.shared?.commit ? ` The work so far is kept, and continues from where it stopped. ${sharedNote(r)} To start over: ${startOver(r)}.`
      : ` The work so far is kept on this machine, and continues from where it stopped.${r.shared ? ` ${sharedNote(r)}` : ''} To start over, or to free the issue for another machine: ${startOver(r)}.`;
  }
  outcome(r, 'requeued', 'usage_limit', `Claude usage limit; back in the queue, resets around ${when}`);
  r.stage = 'requeued';
  if (r.steward) roundUndone(r, true);
  // With the base merged in, the branch is ahead of the pull request: the next round starts from that.
  if (r.steward || r.merge) dropRound(r);
  else if (review) removeWorktree(r);
  const back = r.steward ? LABEL.steward : review ? LABEL.changes : LABEL.ready;
  fs.writeFileSync(inRun(r, 'requeue.md'), byAi('note', `<!-- factory-requeue:v1 -->\n**Factory paused this issue: Claude Code reached its usage limit** (resets around ${when}). `
    + `Nothing is wrong with the issue: it is back in the queue as \`${back}\`, and the watch starts it again after the reset.${kept}\n\n${sharedMark(r)}${signature(r)}`));
  // Before the label, which can start another machine at once.
  const wanted = { remove: [LABEL.progress], add: back };
  const said = standing(r.issue, claimOf(r), wanted) === 'other' || commentOn(r.issue, inRun(r, 'requeue.md'));
  const ended = endLabel(r, wanted.remove, back);
  if (!said) r.owed = { remove: [], add: null, since: utc(), ...r.owed, comment: inRun(r, 'requeue.md') };
  // Not when somebody has it or has moved it since: the loop then starts nothing here.
  if (ended === 'set' || ended === 'owed') {
    newsStarted(`Factory: #${r.issue} paused`, r.title, r.url,
      { issue: r.issue, title: r.title, state: 'paused', what: 'Claude usage limit', next: `the loop starts it again around ${when}`, you: 'nothing to do' });
  }
  notify('Factory paused: Claude usage limit', `resets around ${when}`, { everywhere: true });
  exit(7);
}
