// Tests the plan on DEV: a fresh Claude session for each pull request, one after the other, then one for the main flows.
import fs from 'node:fs';
import path from 'node:path';
import { session as claude } from '../lib/claude.ts';
import { config } from '../lib/config.ts';
import { names, onEnd, parseJson, readJson, readText, remove, utc, writeJson } from '../lib/files.ts';
import { die, log } from '../lib/io.ts';
import { inKit, kit, kitFile, makeSelfIgnoring } from '../lib/kit.ts';
import { pauseWatch, usageLimitReset } from '../lib/loop.ts';
import { agentMcp } from '../lib/mcp.ts';
import { git, gitOk, limitedCommand, NO_GITHUB } from '../lib/proc.ts';
import { runLong } from '../lib/stop.ts';
import { linesOf, oneLine, render } from '../lib/text.ts';
import { mdSection } from '../lib/issues.ts';
import { extraArgs } from '../lib/tools.ts';
import { fetchBase } from './inputs.ts';
import { planProblems, type Input, type Plan, type PlannedCriterion, type PlannedPr } from './plan.ts';
import { cleanSeen, outcomes, readReply, unchecked, type Reply, type Seen } from './result.ts';
import { flowsOf, inSession, removeRaw, resultOf, save, saveFlows, saveResult, type Session, type Tested } from './session.ts';
import { DEV_SKILL, devSkill, hasProblem, mainFlows, qaHosts, qaRules, readAccounts, scrubber } from './setup.ts';

const CHECK_SECONDS = 120;
interface Place { dir: string; context: string; accounts: Record<string, string>; clean: (text: string) => string; rules: string[]; costlySkill: boolean; flows: string[] }

/** 0 tested, 7 usage limit, 8 DEV cannot be used. What was tested before stays. */
export async function runTests(s: Session): Promise<number> {
  const plan = readJson<Plan>(inSession(s, 'plan.json')) ?? die(`${inSession(s, 'plan.json')} is missing, or is not JSON`);
  const problems = planProblems(plan, s.inputs);
  if (problems.length) die(`the plan cannot run:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  const place = makePlace(s);
  for (const pr of plan.prs) {
    if (resultOf(s, pr.number)) continue;
    const code = await testOne(s, place, s.inputs.find((i) => i.number === pr.number)!, pr);
    if (code) return code;
  }
  if (!flowsOf(s)?.seen) {
    const code = await testFlows(s, place);
    if (code) return code;
  }
  save({ ...s, state: 'tested' });
  return 0;
}

/** A worktree of the base branch, gone when the command ends, with the skill that says how to use DEV. */
function makePlace(s: Session): Place {
  const accounts = readAccounts();
  const rules = qaRules();
  if (hasProblem(accounts) || !Array.isArray(rules)) return die('the setup is not complete: see --check-setup');
  fetchBase(s.base);
  const skill = devSkill(s.base) ?? die(`${DEV_SKILL}/SKILL.md is missing`);
  const dir = path.join(kit.worktrees, 'qa');
  const clear = (): void => { git(['worktree', 'remove', '--force', dir], kit.repo); remove(dir); git(['worktree', 'prune'], kit.repo); };
  clear();   // of one that was killed
  if (!gitOk(['worktree', 'add', '-q', '--detach', dir, `origin/${s.base}`], kit.repo)) die(`could not make a worktree at ${dir}`);
  onEnd(clear);
  if (!skill.onBase) {
    log(`${DEV_SKILL} is not on ${s.base} yet: the one in this checkout is used. Commit it`);
    fs.cpSync(path.join(kit.repo, DEV_SKILL), path.join(dir, DEV_SKILL), { recursive: true });
  }
  const context = path.join(dir, config.CONTEXT_DIR);
  makeSelfIgnoring(context);
  const clean = scrubber(accounts);
  removeRaw(s);
  return { dir, context, accounts, clean, rules, costlySkill: mdSection('Costly operations', skill.text) !== '', flows: mainFlows(skill.text).slice(0, 10) };
}

/** Whether the command of the setup says so. Never the fault of a pull request. */
async function devWorks(s: Session, p: Place): Promise<boolean> {
  tidy(p);   // it can be a script of the repository: as it is there, not as a session left it
  const out = inSession(s, 'dev-check.log');
  const [command, args] = limitedCommand(CHECK_SECONDS, inSession(s, 'dev-check.status'), ['bash', '-c', config.QA_CHECK_CMD]);
  const code = await runLong(command, args, { cwd: p.dir, stdout: out, env: { ...p.accounts, ...NO_GITHUB } });
  const said = p.clean(readText(out) ?? '');
  fs.writeFileSync(out, said);
  if (code !== 0) log(`DEV cannot be used: QA_CHECK_CMD ended with ${code}${code === 124 ? ` after ${CHECK_SECONDS} s` : ''}: ${linesOf(said).findLast((l) => l.trim())?.trim().slice(0, 300) ?? '(no output)'}`);
  return code === 0;
}

// ---- a Claude session --------------------------------------------------------------------------
interface Settings { enabledPlugins?: Record<string, boolean>; permissions?: { allow?: string[] } }
function writeSettings(file: string, rules: readonly string[]): void {
  const base = parseJson<Settings>(render(kitFile('settings/qa.json'), { HOOK: inKit('hooks', 'guard.sh') })) ?? die('settings/qa.json is not JSON');
  writeJson(file, {
    ...base, enabledPlugins: { ...base.enabledPlugins, 'factory@factory-kit': false, 'factory@inline': false },
    permissions: { ...base.permissions, allow: [...base.permissions?.allow ?? [], ...rules] },
  });
}
type Answer = { reply: Reply } | { limit: number; turns: number } | { failed: string; once: boolean };
/** ONCE: a second try would only repeat it. */
async function ask(s: Session, p: Place, folder: string, name: string, prompt: string, criteria: readonly string[]): Promise<Answer> {
  const file = (what: string): string => path.join(folder, `${name}-${what}`);
  fs.writeFileSync(file('prompt.md'), prompt);
  writeSettings(file('settings.json'), p.rules);
  const shots = path.join(p.context, 'screenshots');
  remove(shots);
  fs.mkdirSync(shots, { recursive: true });
  // A rule for a whole server, mcp__NAME, is written like one for its tools.
  const tools = p.rules.filter((r) => r.startsWith('mcp__')).map((r) => (/^mcp__.+__/.test(r) ? r : `${r}__*`));
  const stream = file('session.jsonl');
  const gone = (): void => { remove(file('mcp.json')); remove(stream); };   // tokens; what nothing was taken out of yet
  onEnd(gone);
  const [model, effort] = [config.QA_MODEL || config.VERIFY_MODEL, config.QA_EFFORT || config.VERIFY_EFFORT];
  const out = file('reply.json');
  const { code, result } = await claude({
    args: [
      '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--permission-mode', 'dontAsk', '--settings', file('settings.json'),
      ...agentMcp(file('mcp.json'), tools, kit.repo, p.dir).args,
      ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
      ...extraArgs(), ...(config.MAX_COST_PER_RUN ? ['--max-budget-usd', config.MAX_COST_PER_RUN] : []),
    ],
    cwd: p.dir, prompt: file('prompt.md'), stream, out, seconds: config.QA_TIMEOUT, clean: p.clean,
    env: {
      ...p.accounts, ...NO_GITHUB, FACTORY_RUN: '1', FACTORY_ROLE: 'qa', FACTORY_WORKTREE: path.resolve(p.dir), FACTORY_BASE_SHA: s.sha, FACTORY_CONTEXT_DIR: config.CONTEXT_DIR,
      FACTORY_LOCKED_FILES: '', FACTORY_QA_HOSTS: qaHosts().join('\n'), FACTORY_GRANTED_MCP: tools.join('\n'),
      FACTORY_QA_COMMANDS: p.rules.flatMap((r) => /^Bash\(([^\s:*)]+)/.exec(r)?.[1] ?? []).join('\n'), FACTORY_QA_AWS_PROFILE: config.QA_AWS_PROFILE, FACTORY_SCREENSHOTS: shots,
    },
  });
  gone();
  for (const f of names(shots)) if (/\.(?:png|jpe?g|webp)$/i.test(f)) fs.cpSync(path.join(shots, f), path.join(folder, 'screenshots', f));
  const turns = result?.num_turns ?? 0;
  s.claude = { cost_usd: Number((s.claude.cost_usd + (result?.total_cost_usd ?? 0)).toFixed(6)), turns: s.claude.turns + turns };
  save(s);
  if (result && !result.is_error && result.result) {
    const reply = readReply(result.result, criteria);
    return reply?.valid ? { reply } : { failed: 'what the agent replied is not valid', once: false };
  }
  const limit = usageLimitReset(out, `${out}.err`);
  if (limit !== null) return { limit, turns };
  if (code === 124) return { failed: `it did not end within ${config.QA_TIMEOUT} s (QA_TIMEOUT)`, once: true };
  if (/budget/.test(result?.subtype ?? '')) return { failed: 'it reached MAX_COST_PER_RUN', once: true };
  return { failed: `the Claude Code call failed (exit ${code}): ${oneLine(result?.result || readText(`${out}.err`) || 'no answer').slice(0, 200)}`, once: false };
}
/** The same, a second time when that can help and repeats nothing that costs. */
async function askTwice(s: Session, p: Place, folder: string, costly: boolean, prompt: string, criteria: readonly string[]): Promise<Answer> {
  const first = await ask(s, p, folder, 'try-1', prompt, criteria);
  if (!('failed' in first) || first.once || costly) return first;
  log(`  ${first.failed}: once more`);
  return ask(s, p, folder, 'try-2', prompt, criteria);
}
function limited({ limit }: { limit: number }): number {
  pauseWatch(limit, 'Claude usage limit');
  log(`Claude usage limit reached, until ${utc(limit)}: run the same command again then. What was tested stays`);
  return 7;
}

// ---- a pull request ------------------------------------------------------------------------------
async function testOne(s: Session, p: Place, input: Input, planned: PlannedPr): Promise<number> {
  const folder = inSession(s, 'results', String(input.number));
  const costly = planned.costly ?? [];
  const result = (t: Partial<Tested>): number => {
    const all: Tested = { number: input.number, outcome: 'not_tested', seen: [], again: [], left_out: [], note: '', costly: { planned: costly, done: [] }, tested_at: utc(), ...t };
    const { clean } = p;
    const what = <T extends { what: string }>(c: readonly T[]): T[] => c.map((x) => ({ ...x, what: clean(x.what) }));
    saveResult(s, {
      ...all, seen: all.seen.map((x) => cleanSeen(x, clean)), again: all.again.map((a) => ({ ...a, seen: a.seen.map((x) => cleanSeen(x, clean)) })), note: clean(all.note),
      left_out: all.left_out.map((l) => ({ text: clean(l.text), why: clean(l.why) })), costly: { planned: what(all.costly.planned), done: what(all.costly.done) },
    });
    log(`#${input.number}: ${all.outcome}${all.note && ` (${clean(all.note)})`}`);
    return 0;
  };
  if (planned.skip !== undefined) return result({ outcome: 'skipped', note: oneLine(planned.skip) });
  // In the words that were approved, whatever their spaces are in the plan.
  const same = (a: string, b: string): boolean => oneLine(a.trim()) === oneLine(b.trim());
  const known = [...input.approved, ...input.carried.flatMap((c) => c.criteria.map((x) => x.text))];
  const all = (planned.criteria ?? []).map((c): PlannedCriterion => ({ ...c, text: known.find((k) => c.source !== 'derived' && same(k, c.text)) ?? c.text }));
  const left_out = all.filter((c) => c.how === 'none').map((c) => ({ text: c.text, why: c.why ?? '' }));
  const criteria = all.filter((c) => c.how !== 'none');
  const byAgent = criteria.filter((c) => c.how !== 'manual');
  let reply: Reply = { seen: [], valid: true, costly: [] };
  if (byAgent.length) {
    fs.mkdirSync(folder, { recursive: true });
    const started = path.join(folder, 'started');
    if (costly.length && fs.existsSync(started)) return result({ left_out, note: 'it was stopped half way, and trying again would repeat what costs money' });
    if (!await devWorks(s, p)) return 8;
    fs.writeFileSync(started, '');
    log(`#${input.number}: testing ${byAgent.length} criteria ... this can take a while`);
    tidy(p);
    const answer = await askTwice(s, p, folder, costly.length > 0, promptFor(p, input, planned, byAgent), byAgent.map((c) => c.text));
    if ('limit' in answer) {
      if (answer.turns <= 1) remove(started);   // it did nothing yet
      return limited(answer);
    }
    if ('failed' in answer) return result({ left_out, note: answer.failed });
    reply = answer.reply;
    // A failure while DEV goes down says nothing about the change.
    if (reply.seen.some((x) => x.result === 'fail') && !await devWorks(s, p)) return 8;
  }
  const seen = criteria.map((c): Seen => (c.how === 'manual' ? unchecked(c.text, `For a person: ${oneLine(c.why ?? '')}`) : reply.seen[byAgent.indexOf(c)]!));
  return result({ ...outcomes(criteria, seen, input.carried), left_out, costly: { planned: costly, done: reply.costly } });
}
function tidy(p: Place): void {
  git(['reset', '-q', '--hard'], p.dir);
  git(['clean', '-fdxq', '-e', config.CONTEXT_DIR, '-e', DEV_SKILL], p.dir);
}
const list = (items: readonly string[], none: string): string => (items.length ? items.map((i) => `- ${i}`).join('\n') : `- ${none}`);
function common(p: Place): Record<string, string> {
  const secrets = Object.keys(p.accounts);
  return {
    SKILL_PATH: `${DEV_SKILL}/SKILL.md`, FILES: config.CONTEXT_DIR, SCREENSHOTS: `${config.CONTEXT_DIR}/screenshots`, HOSTS: qaHosts().map((h) => `\`${h}\``).join(', '),
    ACCOUNTS: secrets.length ? `The test accounts are in the variables ${secrets.map((n) => `\`${n}\``).join(', ')}.` : 'There is no test account.',
    TOOLS: p.rules.map((r) => `\`${r}\``).join(', '),
    AWS: config.QA_AWS_PROFILE ? `\`aws\` only reads, and only with \`--profile ${config.QA_AWS_PROFILE}\` in the command.` : 'No `aws`.',
  };
}
function promptFor(p: Place, input: Input, planned: PlannedPr, criteria: readonly PlannedCriterion[]): string {
  fs.copyFileSync(path.join(input.folder, 'change.diff'), path.join(p.context, 'change.diff'));
  remove(path.join(p.context, 'approved.md'));
  if (input.approvedText) fs.copyFileSync(input.approvedText, path.join(p.context, 'approved.md'));
  return render(kitFile('prompts/qa-pr.md'), {
    ...common(p), DIFF: `${config.CONTEXT_DIR}/change.diff`,
    APPROVED: input.approvedText ? `What a person approved for it, binding: \`${config.CONTEXT_DIR}/approved.md\`` : 'There is no approved text: what is right are the criteria',
    COSTLY: list((planned.costly ?? []).map((c) => `${oneLine(c.what)}: at most ${c.max} in all`), 'nothing: do none of what the skill calls costly'),
    // Last: nothing in them is replaced.
    NUMBER: input.number, DATA: planned.data?.trim() || '(nothing was named)', TITLE: oneLine(input.title),
    CRITERIA: criteria.map((c, i) => `${i + 1}. ${c.text.trim().replaceAll('\n', '\n   ')}\n   (${c.how === 'browser' ? 'in the browser' : 'through the API'})`).join('\n'),
  });
}

// ---- the main flows ------------------------------------------------------------------------------
async function testFlows(s: Session, p: Place): Promise<number> {
  const folder = inSession(s, 'results', 'flows');
  fs.mkdirSync(folder, { recursive: true });
  if (p.costlySkill && fs.existsSync(path.join(folder, 'started'))) {
    saveFlows(s, { seen: null, note: 'it was stopped half way, and trying again could repeat what costs money' });
    return 0;
  }
  if (!await devWorks(s, p)) return 8;
  fs.writeFileSync(path.join(folder, 'started'), '');
  log(`the main flows (${p.flows.length}) ... this can take a while`);
  tidy(p);
  for (const f of ['change.diff', 'approved.md']) remove(path.join(p.context, f));
  const answer = await askTwice(s, p, folder, p.costlySkill, render(kitFile('prompts/qa-flows.md'), {
    ...common(p), PRS: list(s.inputs.map((i) => `#${i.number} ${oneLine(i.title)} (${i.files.slice(0, 5).join(', ')}${i.files.length > 5 ? ', ...' : ''})`), '(none)'),
    CRITERIA: p.flows.map((f, i) => `${i + 1}. ${f}`).join('\n'),
  }), p.flows);
  if ('limit' in answer) {
    if (answer.turns <= 1) remove(path.join(folder, 'started'));
    return limited(answer);
  }
  if ('failed' in answer) { log(`the main flows: ${answer.failed}`); saveFlows(s, { seen: null, note: answer.failed }); return 0; }
  if (answer.reply.seen.some((x) => x.result === 'fail') && !await devWorks(s, p)) return 8;
  const known = s.inputs.map((i) => i.number);
  saveFlows(s, { seen: answer.reply.seen.map((x) => ({ ...cleanSeen(x, p.clean), suspects: x.suspects.filter((n) => known.includes(n)) })), note: '' });
  return 0;
}
