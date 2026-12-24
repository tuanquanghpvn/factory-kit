// A fresh Claude session reads the pull request and gives its verdict.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { isFactoryAccount } from '../lib/accounts.ts';
import { config } from '../lib/config.ts';
import { parseJson, readJsonLines, readText, remove, writeJson } from '../lib/files.ts';
import { die, exit, log } from '../lib/io.ts';
import { inKit, kit, kitFile } from '../lib/kit.ts';
import { pauseWatch, usageLimitReset } from '../lib/loop.ts';
import { agentMcp } from '../lib/mcp.ts';
import { notify } from '../lib/news.ts';
import { runLong } from '../lib/stop.ts';
import { superpowersFile } from '../lib/superpowers.ts';
import { lastJsonBlock, linesOf, render, sanitizeAgentText } from '../lib/text.ts';
import { extraArgs } from '../lib/tools.ts';
import { countBySeverity, hasFindings, normalize, type Findings } from './findings.ts';
import { inReview, updateRecord, type Review, type VerdictName } from './record.ts';
import type { Subject } from './subject.ts';

export interface Verdict extends Findings { verdict: VerdictName }

/** Its verdict, recorded; ends the command when Claude Code gave no reply. */
export async function askClaude(s: Subject, review: Review): Promise<Verdict> {
  const role = s.readOnly ? 'reader' : 'reviewer';
  fs.writeFileSync(inReview(s.id, 'review.prompt.md'), prompt(s, review));
  writeJson(inReview(s.id, 'settings.json'), settings(s));
  const reply = await call(s, review, role, [
    '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk', '--settings', inReview(s.id, 'settings.json'),
    ...agentMcp(inReview(s.id, 'mcp.json'), [], kit.repo).args,   // a code review is given no MCP tool
    ...(config.VERIFY_MODEL ? ['--model', config.VERIFY_MODEL] : []),
    ...(config.VERIFY_EFFORT ? ['--effort', config.VERIFY_EFFORT] : []),
    ...extraArgs(),
  ]);
  const verdict = readVerdict(reply);
  writeJson(inReview(s.id, 'verdict.json'), verdict);
  updateRecord(s.id, { verdict: verdict.verdict, findings: countBySeverity(verdict.findings) });
  return verdict;
}

function prompt(s: Subject, { rel, specNote, gatesLine }: Review): string {
  const checklist = superpowersFile('requesting-code-review/code-reviewer.md');
  if (checklist) fs.copyFileSync(checklist, path.join(s.readOnly ? inReview(s.id, 'review') : s.worktree, rel, 'code-reviewer.md'));
  return render(kitFile('prompts/code-review.md'), {
    PR: s.pr, PR_TITLE: s.title, PR_AUTHOR: s.author, BASE_BRANCH: s.base, HEAD_SHA: s.headSha.slice(0, 12),
    DIFF_PATH: `${rel}pr.diff`, DIFF_STATS: s.diffStats, PR_BODY_PATH: `${rel}pr-body.md`, SPEC_NOTE: specNote,
    MODE_NOTE: s.readOnly
      ? `Read only: ${s.readOnly}, so nothing from this PR may run on this machine. You have no shell; read the files. The repository at the PR's commit is in \`code/\`.`
      : `You may run code: @${s.author} is ${isFactoryAccount(s.author) ? 'the account of the factory' : 'in ALLOWED_AUTHORS'} and the PR is from this repository. The current folder is the repository at the PR's commit; run the narrowest tests that show a suspected problem, or \`bash "${inKit('scripts', 'gates.sh')}" full\`. Do not edit, commit or install anything.`,
    SIZE_NOTE: s.sizeNote,
    EVIDENCE_NOTE: s.readOnly
      ? 'Nothing was run. Where running the tests would settle a doubt, say so as a finding.'
      : `The runner ran the gates on the PR's commit: \`${gatesLine}\`. A red gate is a finding.`,
    REVIEW_CHECKLIST: checklist && `Also review against the checklist in \`${rel}code-reviewer.md\` (the code reviewer of \`superpowers:requesting-code-review\`). Use it as a checklist only, and reply in the format below.`,
  });
}
/** The permissions of a verifier, or of a reader without a shell; without the factory's own plugin. */
function settings(s: Subject): object {
  const file = kitFile(`settings/${s.readOnly ? 'reader' : 'verifier'}.json`);
  const own = parseJson<{ enabledPlugins?: Record<string, boolean> }>(render(file, { GATES: inKit('scripts', 'gates.sh'), HOOK: inKit('hooks', 'guard.sh') }))
    ?? die(`${file} is not JSON`);
  return { ...own, enabledPlugins: { ...own.enabledPlugins, 'factory@factory-kit': false, 'factory@inline': false } };
}

interface ClaudeResult { type: 'result'; result?: string | null; is_error?: boolean; total_cost_usd?: number; num_turns?: number }
const isResult = (v: unknown): v is ClaudeResult => typeof v === 'object' && v !== null && 'type' in v && v.type === 'result';

async function call(s: Subject, review: Review, role: string, args: readonly string[]): Promise<string> {
  log(`claude (${role}) ... this can take a while`);
  const stream = inReview(s.id, 'review.stream.jsonl');
  const out = inReview(s.id, 'review.json.out');
  const code = await runLong(config.CLAUDE_BIN, args, {
    cwd: review.work, stdin: inReview(s.id, 'review.prompt.md'), stdout: stream, stderr: `${out}.err`,
    env: { FACTORY_RUN: '1', FACTORY_ROLE: role, FACTORY_WORKTREE: review.work, FACTORY_BASE_SHA: s.mergeBase, FACTORY_CONTEXT_DIR: config.CONTEXT_DIR, FACTORY_LOCKED_FILES: '' },
  });
  // Its reply counts, not its exit code.
  const result = readJsonLines(stream).filter(isResult).at(-1);
  fs.writeFileSync(out, result ? JSON.stringify(result) + '\n' : '');
  fs.writeFileSync(`${stream}.gz`, gzipSync(fs.readFileSync(stream)));
  remove(stream);
  if (result) {
    const [cost, turns] = [result.total_cost_usd ?? 0, result.num_turns ?? 0];
    updateRecord(s.id, ({ claude: c }) => ({
      claude: { calls: [...c.calls, { role, ok: !result.is_error, cost_usd: cost, turns }], cost_usd: c.cost_usd + cost, turns: c.turns + turns },
    }));
    if (!result.is_error && result.result) return result.result;
  }
  return noReply(s, out, result?.result ?? `exit ${code}`);
}
function noReply(s: Subject, out: string, said: string): never {
  const until = usageLimitReset(out, `${out}.err`);
  if (until !== null) {
    pauseWatch(until, `Claude usage limit (code review of #${s.pr})`);
    notify('Factory paused: Claude usage limit', `the code review of #${s.pr} waits until it resets`, { everywhere: true });
    updateRecord(s.id, { outcome: 'usage_limit' });
    log('Claude usage limit reached; the review is not done (the label stays, so the loop retries after the reset)');
    exit(7);
  }
  updateRecord(s.id, { outcome: 'failed' });
  die(`the Claude Code call failed: ${[said.slice(0, 300), ...linesOf(readText(`${out}.err`) ?? '').slice(-3)].filter(Boolean).join('\n')}`);
}

const isVerdict = (v: unknown): v is VerdictName => v === 'looks_good' || v === 'needs_changes' || v === 'cannot_judge';
/** The reply ends with a fenced json block: verdict, summary, findings. */
function readVerdict(reply: string): Verdict {
  const raw = parseJson(lastJsonBlock(reply));
  if (hasFindings(raw) && isVerdict(raw.verdict)) return { verdict: raw.verdict, ...normalize(raw) };
  log('  the reply had no valid json block: posting it as text');
  return { verdict: 'cannot_judge', ...normalize({ summary: sanitizeAgentText(reply), findings: [] }) };
}
