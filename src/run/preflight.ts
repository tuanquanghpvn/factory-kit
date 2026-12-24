// What must hold before anything is claimed: working tools, valid settings of the reviewers and the tester, Claude Code starts.
import { containerProblem, inContainers } from '../container/settings.ts';
import { config } from '../lib/config.ts';
import { repoVisibility } from '../lib/github.ts';
import { log } from '../lib/io.ts';
import { claudeProblem } from '../lib/loop.ts';
import { reviewersProblem } from '../lib/reviewers.ts';
import { testerProblem } from '../lib/tester.ts';
import { runPreflight, toolsConfigured } from '../lib/tools.ts';
import { endWith, inRun, stopPoint, show, tail, type Run } from './run.ts';

export async function preflight(r: Run): Promise<void> {
  if (inContainers()) checkEngine(r);
  if (!r.finishOnly) {
    checkTools(r);
    // Reviewers read the change of a feature or a fix; a review round and a run that only finishes have
    // none. Nor has an investigation, also with BUG_FIX_REVIEW=auto; they are checked all the same, since
    // its fix needs them, with auto in this very run. One that is not installed or signed in is no reason
    // to stop here.
    const problem = reviewersProblem();
    if (problem) {
      log(`reviewer settings: ${problem}`);
      log('nothing was claimed. Correct the setting in the hub\'s config.conf, then rerun.');
      endWith(r, 5, 'preflight_failed', 'reviewer_config', problem);
    }
    const tester = testerProblem();
    if (tester) {
      log(`tester settings: ${tester}`);
      log('nothing was claimed. Correct the setting in the hub\'s config.conf, then rerun.');
      endWith(r, 5, 'preflight_failed', 'tester_config', tester);
    }
  }
  if (r.dry) {
    log(`dry run: issue is valid; next phase would be '${r.phase}'; nothing claimed or changed`);
    endWith(r, 0, 'dry_run', 'none', r.phase);
  }
  // In a container it is asked there (enterContainer), as soon as there is one.
  if (!r.finishOnly && !inContainers()) checkClaude(r);
  await stopPoint(r);
}

function checkEngine(r: Run): void {
  const problem = containerProblem();
  if (!problem) return;
  log(`no run in a container (RUN_IN=container): ${problem}`);
  log('nothing was claimed. Correct that, then rerun.');
  endWith(r, 5, 'preflight_failed', 'container', problem);
}

/** Read-only tools: never on a public repository unless you said so, and only with working credentials
 *  (an expired SSO login stops here, before any claim). */
function checkTools(r: Run): void {
  if (!toolsConfigured(r.tools)) return;
  if (repoVisibility() === 'PUBLIC' && !config.ALLOW_TOOLS_ON_PUBLIC_REPO) {
    log('this repository is PUBLIC and read-only production tools are configured: what the runner posts (scrubbed, but pattern-based) would be public. Set ALLOW_TOOLS_ON_PUBLIC_REPO=true to accept that, or clear the tools.');
    endWith(r, 1, 'refused', 'public_repo_tools', 'tools configured on a public repository');
  }
  for (const command of r.tools.preflight) {
    const done = runPreflight(command, r.tools.env);
    if (done.code === 0) { log(`preflight ok: ${command}`); continue; }
    show(tail(done.stdout + done.stderr, 5));
    log(`preflight failed: ${command} (sign in again, then rerun)`);
    endWith(r, 5, 'preflight_failed', 'preflight', command);
  }
}

/** Otherwise the first agent fails after the claim and the issue needs a manual release. factory batch
 *  checks once per batch and tells its runs. */
function checkClaude(r: Run): void {
  if (!config.CLAUDE_PREFLIGHT || process.env['FACTORY_CLAUDE_CHECKED'] === '1') return;
  const problem = claudeProblem(inRun(r, 'claude-check.json'));
  if (problem === null) { log('claude check ok'); return; }
  log(`Claude Code did not start: ${problem}`);
  log(`nothing was claimed. Check \`${config.CLAUDE_BIN}\` in a terminal (sign-in, usage limits), then rerun.`);
  endWith(r, 5, 'preflight_failed', 'claude_unavailable', problem);
}
