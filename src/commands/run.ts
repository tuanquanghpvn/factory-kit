// factory-run - take ONE ready issue to its next stop, on this machine.
//
//   factory-run                 # review changes first, then saved work that is ready
//                               # again, then the oldest issue labeled
//                               # factory:ready-to-implement that can run now
//   factory-run 42              # a specific issue
//   factory-run --dry-run [42]  # validate and show what would happen; change nothing
//
// Feature (created with factory-feature):
//   implement the approved plan -> checks -> fresh verifier -> draft PR "feat: ..."
//   (before the verifier: the reviewers and the tester, where they are on)
//   Handed back to you, it keeps its worktree: answer on the issue, put
//   factory:ready-to-implement back, and the next run continues where it stopped.
// Bug (created with factory-bug), two phases:
//   investigate  failing regression test + root cause report. With
//                BUG_FIX_REVIEW=human it stops here: the report is posted and the
//                issue waits in factory:fix-review until you put
//                factory:ready-to-implement back (that is the approval).
//   fix          fix at the root cause with the regression test locked -> checks ->
//                fresh verifier -> draft PR "fix: ...". Handed back, it continues like a feature.
// Goal (created with factory-goal), a number to reach:
//   measure      only when the repository cannot measure it yet: an agent writes the
//                measurement, the runner tries it, and the issue waits in
//                factory:fix-review until you approve it, as a root cause
//   goal         attempt after attempt, each a fresh session: the runner checks and measures
//                it, and keeps it as one commit or takes it back. At the target, at the cost
//                limit or without progress -> checks -> fresh verifier -> draft PR "perf: ..."
//                with every attempt in a table
// Review (an open draft PR whose issue you labeled factory:changes-requested):
//   address your review comments on the same branch with
//   superpowers:receiving-code-review -> checks -> fresh verifier -> push to the PR
//   and answer each comment. Goes before new work, and the review limit does not
//   hold it back: it finishes work you already asked for.
//   With STEWARD=true also for a conflict with the base and for checks that fail because
//   of the change (the factory:steward label, see factory steward), without your asking.
// It never merges a pull request.
//
// Exit codes: 0 done (PR opened, root cause or measurement posted, or nothing to do), 1 error,
//             3 too many decisions waiting for you, 4 already claimed,
//             5 setup, baseline or preflight failed, 6 handed back to a human,
//             7 Claude usage limit reached (the watch pauses until it resets),
//             8 waits for a task it depends on (nothing claimed; it stays ready).
import { inContainers } from '../container/settings.ts';
import { allowedAuthors, isFactoryAccount, knowAccounts, signedIn } from '../lib/accounts.ts';
import { config, configFiles, loadConfig } from '../lib/config.ts';
import { die, err, Exit, log, out, teeTo, usage } from '../lib/io.ts';
import { ensureDataDirs, enterRepo, inKit, kit, requireSetup } from '../lib/kit.ts';
import { leaveClaudeSession, requireCommands, run, start, succeeds, which } from '../lib/proc.ts';
import { claudeDir, SUPERPOWERS, superpowersInstalled } from '../lib/superpowers.ts';
import { build } from '../run/build.ts';
import { end } from '../run/end.ts';
import { writeInputs } from '../run/inputs.ts';
import { writeMeasurement } from '../run/measurement.ts';
import { investigate } from '../run/investigate.ts';
import { mergeBase } from '../run/merge.ts';
import { pick } from '../run/pick.ts';
import { plan } from '../run/plan.ts';
import { finishOpenPr, openPr, updatePr } from '../run/pr.ts';
import { preflight } from '../run/preflight.ts';
import { writeNotes, writeSettings } from '../run/rules.ts';
import { inRun, listenForStops, newRun, type Run } from '../run/run.ts';
import { bringWork } from '../run/shared.ts';
import { readTask } from '../run/task.ts';
import { prepareTester } from '../run/tester.ts';
import { claim, openWorktree } from '../run/worktree.ts';
import { settleOwed } from '../watch/owed.ts';

export default async function factoryRun(args: string[]): Promise<number> {
  let issue = '';
  let dry = false;
  for (const a of args) {
    if (a === '--dry-run') dry = true;
    else if (a === '-h' || a === '--help') { out(usage(import.meta.filename)); return 0; }
    else if (/^[0-9]+$/.test(a)) issue = a;
    else die(`unknown argument: ${a}`);
  }
  process.env['PATH'] = `${inKit('bin')}:${process.env['PATH'] ?? ''}`;   // the kit's helpers for TEST_FILES_CMD and contracts
  loadConfig();
  keepAwake();
  leaveClaudeSession();
  requireCommands('git', 'gh', 'node', inContainers() ? 'docker' : config.CLAUDE_BIN);
  enterRepo();
  requireSetup();
  ensureDataDirs();
  if (!succeeds('gh', ['auth', 'status'])) die('gh is not authenticated (gh auth login)');

  const r = newRun(dry);
  teeTo(inRun(r, 'run.log'));
  listenForStops(r);
  let code = 0;
  try { await work(r, issue); } catch (e) {
    code = e instanceof Exit ? e.code : 1;
    if (!(e instanceof Exit)) err(`[factory] error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  }
  return end(r, code);
}

/** A sleeping laptop stalls a long session. */
function keepAwake(): void {
  if (process.platform !== 'darwin' || !config.USE_CAFFEINATE || process.env['FACTORY_CAFFEINATED'] || !which('caffeinate')) return;
  process.env['FACTORY_CAFFEINATED'] = '1';
  start('caffeinate', ['-i', '-w', String(process.pid)]).child.unref();
}

async function work(r: Run, issue: string): Promise<void> {
  run(inKit('bin', 'factory-history'), ['prune', '--quiet'], { stderr: 'drop' });   // retention: RUN_RETENTION_DAYS
  introduce(r);
  const account = signedIn();
  knowAccounts();
  if (config.FACTORY_ACCOUNT) {
    log(`decides: ${allowedAuthors().join(' ')} | the factory's own account: ${config.FACTORY_ACCOUNT}`);
    if (!isFactoryAccount(account)) log(`warning: gh is signed in as '${account}', not as FACTORY_ACCOUNT: what this run writes on GitHub is in that name`);
  }

  if (!r.dry) settleOwed();   // what GitHub did not take from an earlier run: it can be this issue
  await pick(r, issue);
  readTask(r);
  bringWork(r);
  plan(r);
  await preflight(r);
  await openWorktree(r);
  await claim(r);
  if (r.finishOnly) return finishOpenPr(r);

  writeInputs(r);
  writeSettings(r);
  writeNotes(r);
  prepareTester(r);
  if (r.phase === 'measure') return writeMeasurement(r);
  if (r.phase === 'investigate') await investigate(r);
  if (r.merge) await mergeBase(r);
  const built = await build(r);
  return r.phase === 'review' ? updatePr(r, built) : openPr(r, built);
}

function introduce(r: Run): void {
  log(`run: ${r.id} | kit: ${kit.dir} (${r.json.kit.commit}) | data: ${kit.data} | worktrees: ${kit.worktrees}`);
  const installed = superpowersInstalled();
  if (installed.length > 1) log(`warning: superpowers is installed from several marketplaces (${installed.join(' ')}): every superpowers skill loads twice; keep ${SUPERPOWERS}`);
  const sp = r.json.superpowers;
  if (sp) log(`superpowers: ${sp.version || 'unknown'} (${sp.id}) at ${sp.skills}`);
  else log(`warning: superpowers not found under ${claudeDir()}: the factory depends on it (claude plugin install ${SUPERPOWERS})`);
  log(`config:${configFiles.join(' ') || ' (defaults only)'}`);
  if (inContainers()) log(`programs of the repository and agents run in a container (${config.RUN_IMAGE}); this process keeps the GitHub token`);
  log(`spec in PR: ${config.SPEC_IN_PR} | remote claim: ${config.REMOTE_CLAIM} | bug fix review: ${config.BUG_FIX_REVIEW}`);
  const { mcp, bash, env } = r.tools;
  log(`read-only tools: ${mcp.length} MCP tool(s), ${bash.length} CLI prefix(es), env: ${Object.keys(env).sort().join(',') || '-'}`);
}
