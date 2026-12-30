// Phase 1 of a bug: a failing regression test and a root cause report, checked and posted on the issue.
import fs from 'node:fs';
import path from 'node:path';
import { byAi } from '../lib/ai-comment.ts';
import { NOT_REVIEWED } from '../lib/approval.ts';
import { config, isTestFile, words } from '../lib/config.ts';
import { remove, utc } from '../lib/files.ts';
import { commentOn } from '../lib/github.ts';
import { exit, log } from '../lib/io.ts';
import { rootcauseSummary } from '../lib/issues.ts';
import { fcmd, LABEL, ROOTCAUSE_MARK } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { saveEnv } from '../lib/parked.ts';
import { gitMust } from '../lib/proc.ts';
import { investigatedMarker } from '../lib/saved-marks.ts';
import { chomp, detailsBlock, fence, linesOf, sanitizeAgentText, scrubSecrets } from '../lib/text.ts';
import { copyOut, isFileIn } from '../lib/worktree-files.ts';
import { agentTurn, investigationStopped, prompt, recordRound, statusOf, stopInvestigation } from './agent.ts';
import { changes, checkCommitted, checkGates, checking, fatal, fix, passes, pathsOf, protectedOnes, stopWhenFatal } from './checks.ts';
import { clearScratch, handBack, removeProbes } from './handback.ts';
import { allowAnsweredTests, contextFile, giveInvestigationGuidance } from './inputs.ts';
import { endLabel, sayNext } from './labels.ts';
import { addInvestigationAnswers, dropInvestigation } from './plan.ts';
import { FINAL_INVESTIGATE, FIX_NAMED } from './rules.ts';
import { keepWork, sharedMark, sharedNote, shareWork } from './shared.ts';
import { bugDir, checkCommand, endWith, head, headOf, inContext, inRun, inWorktree, lastLine, noChecks, record, step, stopPoint, tail, textOf, type Checks, type INVESTIGATED_KEYS, type Run } from './run.ts';

/** Ends the run when the human has to approve the root cause; with BUG_FIX_REVIEW=auto the fix follows in
 *  this run. */
export async function investigate(r: Run): Promise<void> {
  giveInvestigationGuidance(r);
  await untilAccepted(r);
  saveInvestigated(r);
  await postRootcause(r);
  if (config.BUG_FIX_REVIEW !== 'auto') await waitForApproval(r);

  // Nothing of the investigator's may be saved as the fix's.
  r.implBase = r.bug.sha;
  Object.assign(r.agent, { session: '', lastSession: '', summary: '' });
  r.parked = null;
  r.checks = noChecks();
  r.phase = 'fix';
  r.bug.status = NOT_REVIEWED;
  record(r, { phases: [...r.json.phases, 'fix'] });
  if (r.bug.askedAt) { addInvestigationAnswers(r); allowAnsweredTests(r); }
}

async function untilAccepted(r: Run): Promise<void> {
  const inputs = { TEST_RULE: r.notes.lockedTestRule };
  for (r.round = 1; r.round <= config.MAX_ROUNDS; r.round++) {
    await step(r, `5.${r.round} investigate (round ${r.round}/${config.MAX_ROUNDS})`);
    const name = `investigate-${r.round}.prompt.md`;
    const file = r.round === 1
      ? prompt(r, 'bug-investigate.md', name, { ...inputs, BUG_PATH: contextFile('bug.md'), GUIDANCE_PATH: contextFile('guidance.md'), PREVIOUS_NOTE: previousNote(r) })
      : prompt(r, 'revise.md', name, { ...inputs, ROUND: r.round, SENT_BACK: `after round ${config.MAX_ROUNDS} the issue goes back to the human`, FEEDBACK: r.agent.feedback, FIX_RULE: FIX_NAMED,
        INPUTS: `the bug report \`${contextFile('bug.md')}\` and the human's guidance \`${contextFile('guidance.md')}\`; only new test files and \`${contextFile('rootcause.md')}\` may change`,
        GATE_LEVEL: 'fast', GATE_NOTE: ' (types and lint only: the regression test is supposed to fail until the fix)', FINAL_LINES: FINAL_INVESTIGATE });
    const call = await agentTurn(r, 'investigator', file, inRun(r, `investigate-${r.round}.json`));
    const line = lastLine(call.result, 'FACTORY_INVESTIGATE:');
    log(`  ${line || 'no FACTORY_INVESTIGATE line'}`);
    if (investigationStopped(line)) stopInvestigation(r, call, line);

    await step(r, `6.${r.round} investigation checks`);
    await checkInvestigation(r);
    recordRound(r, statusOf(line) || 'none');
    stopWhenFatal(r);
    if (passes(r.checks)) return;
    log('  not accepted; feeding the findings back');
    r.agent.feedback = r.checks.report;
  }
  handBack(r, `The investigation was not accepted after ${config.MAX_ROUNDS} round(s). The last findings were:\n\n${r.agent.feedback}`, 'rounds_exhausted');
}

/** For an investigation that goes on after a hand-back. */
function previousNote(r: Run): string {
  if (!r.parked) return '';
  const { PARKED_AT: at, PARKED_RUN: run } = r.parked;
  const since = `${r.bug.investigateBase}..HEAD`;
  const full = isFileIn(inContext(r, 'previous-rootcause.md')) ? ` (the full report: \`${contextFile('previous-rootcause.md')}\`)` : '';
  return `## A previous investigation

This branch already holds an investigation of this bug that was handed back to the human
on ${at} (run \`${run}\`). Its commits (\`git log ${since}\`):

${fence(head(inWorktree(r, ['log', '--oneline', since]) ?? '', 30), 'text')}

Its report and open questions are the last section of \`${contextFile('guidance.md')}\`${full}; the human may have answered them above it. Continue from
this work, do not start over: keep the committed regression test when it still matches the
bug report and the guidance, and change or replace it (it is not an existing test) when they
say otherwise. Write a new \`${contextFile('rootcause.md')}\`. ${r.treeNote}`;
}

// ---- its checks ----------------------------------------------------------------------------
const SECTIONS = ['Reproduction', 'Root cause', 'Evidence', 'Hypotheses ruled out', 'Proposed fix', 'Files to change', 'Blast radius', 'Open questions'];

const checkInvestigation = (r: Run): Promise<void> => checking(r, async (c) => {
  r.bug.locked = [];
  r.bug.repro = 'REPRODUCE: status=NOT_RUN';
  removeProbes(r);
  clearScratch(r);
  checkCommitted(r, c, 'Commit the regression test and discard the rest:', 'No regression test was committed.');
  if (!passes(c)) return;
  const tests = checkOnlyTests(r, c);
  if (tests === null) return;
  checkReport(r, c);
  if (!passes(c)) return;

  const gates = await checkGates(r, c, 'fast');
  if (gates === 'misconfigured') fatal(c, 'gates_misconfigured', `Gates are misconfigured in the worktree: \`${c.gates}\`.`);
  if (gates === 'red') {
    fix(c, 'types_or_lint_red', `Types or lint fail: \`${c.gates}\`. The regression test must compile cleanly and fail on its assertion. Last output:\n${fence(tail(textOf(inRun(r, `gates-${r.round}.log`)), 40))}`);
  }
  if (gates !== 'green') return;
  await reproduce(r, c, tests);
  if (passes(c)) r.bug.locked = tests;
});

/** The new regression tests; null when nothing else needs a look. */
function checkOnlyTests(r: Run, c: Checks): string[] | null {
  const list = changes(r);
  const isNewTest = (f: { status: string; path: string }): boolean => f.status === 'A' && isTestFile(f.path);
  const isProbe = (f: string): boolean => /factory-probe|scratch|probe/i.test(path.basename(f));
  const added = list.filter(isNewTest).map((f) => f.path);
  const tests = added.filter((f) => !isProbe(f));
  const probes = added.filter(isProbe);
  const other = list.filter((f) => !isNewTest(f)).map((f) => f.to ?? f.path);
  const prot = protectedOnes(pathsOf(list));
  if (prot) { fatal(c, 'investigation_protected_path', `The investigation touched protected paths:${prot}.`); return null; }
  if (other.length) fix(c, 'investigation_touched_product', `The investigation may only add new test files. Undo these: ${other.join(' ')} (product code changes belong to the fix stage; existing tests stay untouched).`);
  if (probes.length) {
    fix(c, 'probe_committed', `Probe tests were committed: ${probes.map((p) => `\`${p}\``).join(' ')}. Drop them (\`git rm <file>\`, then commit): the only committed test is the one that reproduces the bug. If one of these is that test, give it a name that says what behavior it checks, without "probe" or "scratch".`);
  }
  if (!tests.length) fix(c, 'no_regression_test', 'No new regression test file. Add one that fails now for the reason the bug report describes.');
  return tests;
}

function checkReport(r: Run, c: Checks): void {
  const report = textOf(inContext(r, 'rootcause.md'));
  if (!report) { fix(c, 'rootcause_missing', `The root cause report ${contextFile('rootcause.md')} is missing or empty.`); return; }
  const lines = linesOf(report);
  const has = (section: string): boolean => lines.some((l) => /^## +/.test(l) && l.replace(/^## +/, '').startsWith(section));
  const missing = SECTIONS.filter((s) => !has(s));
  if (missing.length) fix(c, 'rootcause_sections_missing', `The root cause report is missing sections: ${missing.map((s) => `"${s}"`).join(' ')}.`);
  const from = lines.findIndex((l) => /^## +Files to change/.test(l));
  const rest = from < 0 ? [] : lines.slice(from + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  const files = [...rest.slice(0, end < 0 ? undefined : end).join('\n').matchAll(/`([^`\n]*)`/g)].map((m) => m[1]!).filter(Boolean);
  const prot = protectedOnes(files);
  if (prot) fatal(c, 'proposed_fix_protected', `The proposed fix touches protected paths:${prot}. That needs a human, not an unattended fix.`);
}

/** The regression tests, and only they, must fail on the unfixed code. */
async function reproduce(r: Run, c: Checks, tests: readonly string[]): Promise<void> {
  const logFile = inRun(r, `repro-${r.round}.log`);
  remove(logFile);
  const code = await checkCommand(r, [...words(config.TEST_FILES_CMD), ...tests], logFile);
  const line = (status: string): string => `REPRODUCE: status=${status} tests=${tests.length}`;
  if (code === 0) {
    r.bug.repro = line('PASSES_ON_UNFIXED_CODE');
    fix(c, 'repro_passes_unfixed', 'The regression test passes on the unfixed code, so it does not reproduce the bug. Make it assert the expected behavior from the bug report.');
  } else if (code === 124) {
    r.bug.repro = line('TIMEOUT');
    fix(c, 'repro_timeout', `The regression test never ended on the unfixed code (stopped after ${config.CHECK_TIMEOUT} s). It must fail on its assertion, not hang: give every wait in it a limit, then fail.`);
  } else if (code === 126 || code === 127) {
    r.bug.repro = `REPRODUCE: status=ERROR exit=${code}`;
    fatal(c, 'repro_error', `The test command could not run (exit ${code}): \`${config.TEST_FILES_CMD}\`. This is a setup problem (\`TEST_FILES_CMD\`), not the agent's. See ${logFile}.`);
  } else r.bug.repro = line('FAILS_ON_UNFIXED_CODE');
  log(`  ${r.bug.repro}`);
}

// ---- accepted ------------------------------------------------------------------------------
/** Where the fix starts, in this run or a later one. */
function saveInvestigated(r: Run): void {
  const { bug } = r;
  bug.sha = headOf(r);
  bug.at = utc();
  bug.baseSha = r.baseSha;
  fs.mkdirSync(bugDir(r), { recursive: true });
  copyOut(inContext(r, 'rootcause.md'), path.join(bugDir(r), 'rootcause.md'));
  saveEnv(path.join(bugDir(r), 'state.env'), {
    INVESTIGATED_SHA: bug.sha, INVESTIGATED_AT: bug.at, INVESTIGATE_BASE: bug.investigateBase, SAVED_BASE_SHA: bug.baseSha,
    LOCKED_TESTS: bug.locked.join('\n'), REPRO_LINE: bug.repro, ASKED_RUN: bug.askedRun, ASKED_AT: bug.askedAt,   // ASKED_*: '' when it was never handed back
  } satisfies Record<(typeof INVESTIGATED_KEYS)[number], string>);
  dropInvestigation(r);
  if (config.REMOTE_CLAIM) gitMust(['push', '-q', 'origin', `HEAD:refs/heads/${r.branch}`], r.worktree);
  // It waits for the approval, and any machine may do the fix; with auto it goes on here at once.
  if (config.BUG_FIX_REVIEW === 'auto') keepWork(r);
  else shareWork(r);
}

async function postRootcause(r: Run): Promise<void> {
  await stopPoint(r);
  const file = inRun(r, 'rootcause-comment.md');
  const text = rootcauseComment(r, sanitizeAgentText(textOf(inContext(r, 'rootcause.md'))));
  fs.writeFileSync(file, byAi(config.BUG_FIX_REVIEW === 'auto' ? 'note' : 'question', scrubSecrets(text)));
  if (!commentOn(r.issue, file)) exit(1);
  log(`root cause posted on #${r.issue}`);
  await stopPoint(r);
}
function rootcauseComment(r: Run, report: string): string {
  const auto = config.BUG_FIX_REVIEW === 'auto';
  const approve = `put \`${LABEL.ready}\` back and run \`${fcmd('run')} ${r.issue}\``;
  const stop = `run \`${fcmd('release')} ${r.issue} --to info\``;
  const evidence = `${fence(r.bug.repro, 'text')}\n\nRegression tests (committed on \`${r.branch}\`, locked during the fix): ${r.bug.locked.map((t) => `\`${t}\``).join(' ')}`;
  const marks = `${investigatedMarker(r.bug.sha)}\n${sharedMark(r)}`;
  const where = r.shared ? `\n\nThe fix: ${sharedNote(r)}` : '';
  const summary = chomp(rootcauseSummary(report));
  if (!summary) {
    // No root cause section to show: everything inline, so nothing is hidden.
    const next = auto ? 'BUG_FIX_REVIEW=auto: the fix starts now, without waiting for a human.'
      : `**Your decision.** Read the root cause below. To steer the fix, comment on this issue first (your comments are passed to the fixer). To approve, put the \`${LABEL.ready}\` label back and run \`${fcmd('run')} ${r.issue}\`. To stop, close the issue or ${stop}.`;
    return `${ROOTCAUSE_MARK}\n**Factory investigated this bug.**\n\n${evidence}\n\n${next}${where}\n\n---\n\n${report}\n${marks}`;
  }
  // The part a person decides on first; the full investigation collapsed below it.
  const full = detailsBlock('Full investigation: reproduction, regression tests, evidence, ruled-out hypotheses, blast radius', `${evidence}\n\n${report}`);
  if (auto) return `${ROOTCAUSE_MARK}\n**Factory investigated this bug. The fix starts now (BUG_FIX_REVIEW=auto).**\n\n${summary}\n\n${full}\n${marks}`;
  return `${ROOTCAUSE_MARK}\n**Factory investigated this bug. Your decision is needed.**\n\n${summary}\n\n**Your decision**\n`
    + `- Approve: ${approve}.\n- Steer: comment on this issue first; your comments go to the fixer.\n- Stop: close the issue, or ${stop}.${where}\n\n${full}\n${marks}`;
}

async function waitForApproval(r: Run): Promise<never> {
  const ended = endLabel(r, [LABEL.progress], LABEL.fixReview);
  await stopPoint(r);
  r.stage = 'done';
  const move = `read the root cause, comment to steer, put ${LABEL.ready} back to approve`;
  sayNext(r, ended, LABEL.fixReview, `Your move: ${move}.`);
  notify('Factory: root cause ready', `#${r.issue} ${r.title}`,
    { link: r.url, about: { issue: r.issue, title: r.title, state: 'turn', what: 'the root cause is posted', you: move } });
  return endWith(r, 0, 'root_cause_posted', 'none', 'waiting for approval');
}
