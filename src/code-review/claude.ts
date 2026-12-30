// A fresh Claude session reads the pull request and gives its verdict.
import fs from 'node:fs';
import path from 'node:path';
import { isFactoryAccount } from '../lib/accounts.ts';
import { session } from '../lib/claude.ts';
import { config } from '../lib/config.ts';
import { parseJson, readText, writeJson } from '../lib/files.ts';
import { die, exit, log } from '../lib/io.ts';
import { inKit, kit, kitFile } from '../lib/kit.ts';
import { pauseWatch, usageLimitReset } from '../lib/loop.ts';
import { agentMcp } from '../lib/mcp.ts';
import { notify } from '../lib/news.ts';
import { NO_GITHUB } from '../lib/proc.ts';
import { superpowersFile } from '../lib/superpowers.ts';
import { lastJsonBlock, linesOf, render, sanitizeAgentText } from '../lib/text.ts';
import { extraArgs } from '../lib/tools.ts';
import type { Round } from './ai.ts';
import { countBySeverity, hasFindings, normalize, type Findings } from './findings.ts';
import { inReview, updateRecord, type Review, type VerdictName } from './record.ts';
import { changedSince, type Subject } from './subject.ts';

export interface Verdict extends Findings { verdict: VerdictName }

/** Its verdict, recorded; ends the command when Claude Code gave no reply. ROUND: null when it is no review of the loop. */
export async function askClaude(s: Subject, review: Review, round: Round | null): Promise<Verdict> {
  const role = s.readOnly ? 'reader' : 'reviewer';
  fs.writeFileSync(inReview(s.id, 'review.prompt.md'), prompt(s, review, round));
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

/** Where its code may run, the session calls the code-review skill of Claude Code; else it only reads. */
function prompt(s: Subject, review: Review, round: Round | null): string {
  const { rel, specNote, gatesLine } = review;
  const checklist = superpowersFile('requesting-code-review/code-reviewer.md');
  if (checklist) fs.copyFileSync(checklist, path.join(review.work, rel, 'code-reviewer.md'));
  return render(kitFile(`prompts/code-review${s.readOnly ? '' : '-skill'}.md`), {
    LEVEL: config.AI_REVIEW_LEVEL,
    PR: s.pr, PR_TITLE: s.title, PR_AUTHOR: s.author, BASE_BRANCH: s.base, HEAD_SHA: s.headSha.slice(0, 12),
    DIFF_PATH: `${rel}pr.diff`, DIFF_STATS: s.diffStats, PR_BODY_PATH: `${rel}pr-body.md`, SPEC_NOTE: specNote,
    MODE_NOTE: s.readOnly
      ? `Read only: ${s.readOnly}, so nothing from this PR may run on this machine. You have no shell; read the files. The repository at the PR's commit is in \`code/\`.`
      : `You may run code: @${s.author} is ${isFactoryAccount(s.author) ? 'the account of the factory' : 'in ALLOWED_AUTHORS'} and the PR is from this repository. The current folder is the repository at the PR's commit; run the narrowest tests that show a suspected problem, or \`bash "${inKit('scripts', 'gates.sh')}" full\`. Do not edit, commit or install anything.`,
    SIZE_NOTE: s.sizeNote, EARLIER_NOTE: earlierNote(s, review, round),
    EVIDENCE_NOTE: s.readOnly
      ? 'Nothing was run. Where running the tests would settle a doubt, say so as a finding.'
      : `The runner ran the gates on the PR's commit: \`${gatesLine}\`. A red gate is a finding.`,
    REVIEW_CHECKLIST: checklist && `Also review against the checklist in \`${rel}code-reviewer.md\` (the code reviewer of \`superpowers:requesting-code-review\`). Use it as a checklist only, and reply in the format below.`,
  });
}
/** What it is told about the rounds before, and writes earlier.md and since.diff for it, beside the diff. */
function earlierNote(s: Subject, { work, rel }: Review, round: Round | null): string {
  if (!round?.earlier) return '';
  const give = (name: string, text: string): string => { fs.writeFileSync(path.join(work, rel, name), text); return `\`${rel}${name}\``; };
  const file = give('earlier.md', round.earlier);
  const people = `What the people who decide said on the pull request is in ${file}, when they said something: do not raise again what they settled there.`;
  const { last } = round;
  if (!last) return `## What was said\n\n${people}`;
  const since = changedSince(last.head, s);
  return `## The rounds before

This is round ${round.round} of ${round.limit}. ${file} holds each finding of the rounds before with its number, and what the agent that wrote the change answered. An answer is a claim, not a fact.

1. Check each earlier finding first, in the code: is it solved, and does the fix bring a new defect? Report one that is not solved again, with its number in \`repeats\`. One that was declined: read the reason, and report it again only when it does not hold.
${since === null
    ? '2. Then read the whole change again: the commit that the last round read is not in the repository any more.'
    : `2. Then read \`git diff ${last.head}..HEAD\`, which is also in ${give('since.diff', since)}: what changed since the last round.
3. Report something new in code that did not change since then only when it is \`critical\`.`}

${people}`;
}
/** The permissions of a reviewer who may run code, or of a reader without a shell; without the factory's own plugin. */
function settings(s: Subject): object {
  const file = kitFile(`settings/${s.readOnly ? 'reader' : 'reviewer'}.json`);
  const own = parseJson<{ enabledPlugins?: Record<string, boolean> }>(render(file, { GATES: inKit('scripts', 'gates.sh'), HOOK: inKit('hooks', 'guard.sh') }))
    ?? die(`${file} is not JSON`);
  return { ...own, enabledPlugins: { ...own.enabledPlugins, 'factory@factory-kit': false, 'factory@inline': false } };
}

async function call(s: Subject, review: Review, role: string, args: readonly string[]): Promise<string> {
  log(`claude (${role}) ... this can take a while`);
  const out = inReview(s.id, 'review.json.out');
  const { code, result } = await session({
    args, cwd: review.work, prompt: inReview(s.id, 'review.prompt.md'), stream: inReview(s.id, 'review.stream.jsonl'), out,
    env: { FACTORY_RUN: '1', FACTORY_ROLE: role, FACTORY_WORKTREE: review.work, FACTORY_BASE_SHA: s.mergeBase, FACTORY_CONTEXT_DIR: config.CONTEXT_DIR, FACTORY_LOCKED_FILES: '', ...NO_GITHUB },
  });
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
