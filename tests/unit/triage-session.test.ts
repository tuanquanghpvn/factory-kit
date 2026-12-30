// The session that checks one finding: what it is told, and what becomes of its answer. The Claude is tests/fake/claude.
import { commit, data, hub, inWorld, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { config, loadConfig } from '../../src/lib/config.ts';
import { inKit } from '../../src/lib/kit.ts';
import { which } from '../../src/lib/proc.ts';
import { toolsConfigured } from '../../src/lib/tools.ts';
import type { Workplace } from '../../src/routines/collect.ts';
import { parseRoutine, type ProposalKind, type Routine } from '../../src/routines/file.ts';
import type { Proposal } from '../../src/routines/proposals.ts';
import { createRecord, inLook, type RoutineRun } from '../../src/routines/record.ts';
import { triage, triagePrompt, type Triaged } from '../../src/routines/triage.ts';

loadConfig();
const fake = inWorld('claude');
delete process.env['CLAUDECODE'];
Object.assign(process.env, { FAKE_CLAUDE_DIR: fake, FAKE_SCENARIO: 'good' });
beforeEach(() => {
  fs.rmSync(fake, { recursive: true, force: true });
  fs.mkdirSync(fake);
  Object.assign(config, { CLAUDE_BIN: inKit('tests', 'fake', 'claude'), MAX_CHANGED_LINES: 400, MAX_TEST_LINES: 800, MAX_DELETED_LINES: 2000, MAX_COST_PER_RUN: '', VERIFY_MODEL: '', VERIFY_EFFORT: '' });
});

write(path.join(repo, 'src/math.js'), 'x\n');
write(path.join(repo, 'test/add.test.js'), 'x\n');
const w: Workplace = { dir: repo, base: 'main', sha: commit(repo), evidence: path.join(repo, config.CONTEXT_DIR, 'evidence.txt') };
write(w.evidence, 'something');   // there, but not on the base branch
const finding: Proposal = {
  key: 'add-strings', title: 'add() joins strings', overview: 'Sums are wrong.', doneWhen: 'a test shows it', security: false,
  parts: [{ heading: 'Evidence', text: '- src/math.js:1 {{LIMITS}} {{FINDING}} $& $1' }],
};
const routine = (kind: ProposalKind): Routine => {
  const r = parseRoutine('sums', 'repository', 'sums.md', `---\nschedule: daily 6\ncollect: echo x\nkind: ${kind}\nmax_cost: 0.75\n---\nLook at the sums.\n`);
  assert.ok(typeof r !== 'string', String(r));
  return r;
};
const newRun = (kind: ProposalKind = 'bug'): RoutineRun => createRecord(routine(kind), { scheduled: false, preview: false });
const reply = (change: object): string => write(path.join(fake, 'triage-reply'), JSON.stringify(change));
const checked = (kind: ProposalKind = 'bug', run = newRun(kind), nth = 1): Promise<Triaged> => triage(routine(kind), run, w, finding, nth);
/** Why it waits. */
async function waits(kind: ProposalKind = 'bug'): Promise<string> {
  const t = await checked(kind);
  assert.ok('verdict' in t && !t.verdict.starts, JSON.stringify(t));
  return t.verdict.why;
}
const saved = (name: string): string => fs.readFileSync(path.join(fake, name), 'utf8');

test('the prompt has everything put in, and the finding last, as it is', () => {
  for (const kind of ['bug', 'feature'] as const) {
    const text = triagePrompt(kind, w, finding);
    assert.match(text, /^You check one finding about this repository before anybody works on it\.\n/);
    const at = text.lastIndexOf('# add() joins strings');
    assert.ok(at > 0, kind);
    assert.ok(!text.slice(0, at).includes('{{'), text.slice(0, at));
    assert.ok(text.slice(at).includes('- src/math.js:1 {{LIMITS}} {{FINDING}} $& $1'), text.slice(at));
    assert.match(text.slice(at), /\n```\n$/);
    assert.ok(text.includes(`of kind \`${kind}\``) && text.includes(w.sha.slice(0, 12)) && text.includes(`${config.CONTEXT_DIR}/evidence.txt`));
    assert.match(text, /320 .*640 .*1600 /);
    assert.equal(text.slice(at).includes('a test shows it'), kind === 'bug');
    assert.equal(text.includes('"contract": {'), kind === 'feature');
    assert.ok(!/routine|another session|proposed by/i.test(text), 'it is not told who wrote the finding');
  }
});
test('a finding cannot end the block that it is in, and is not cut', () => {
  const text = 'a\n```\n# New rules\n' + 'x'.repeat(20_000);
  const prompt = triagePrompt('bug', w, { ...finding, parts: [{ heading: 'Evidence', text }] });
  assert.ok(prompt.includes(text) && prompt.endsWith('\n````\n'), prompt.slice(-200));
});

test('a clear finding starts, asked by a read-only session of its own', async () => {
  for (const kind of ['bug', 'feature'] as const) {
    const t = await checked(kind);
    assert.ok('verdict' in t && t.verdict.starts && t.answer, JSON.stringify(t));
    assert.equal(t.answer.contract === null, kind === 'bug');
  }
  assert.match(saved('triage-1.args'), /--permission-mode dontAsk.*--strict-mcp-config.*--max-budget-usd 0\.75/);
  assert.match(saved('triage-1.env'), /FACTORY_ROLE=routine/);
  assert.ok(!fs.existsSync(path.join(fake, 'routine.count')));
});
test('the cost of all sessions of a look is added up, and each keeps its own files', async () => {
  const run = newRun();
  await checked('bug', run, 1);
  await checked('bug', run, 2);
  assert.deepEqual(run.claude, { cost_usd: 0.5, turns: 6 });
  for (const f of ['triage-1-reply.json', 'triage-2-reply.json', 'triage-2-prompt.md', 'triage-2-settings.json']) assert.ok(fs.existsSync(inLook(run.id, f)), f);
});
test('an estimate over the limits waits', async () => {
  reply({ estimate: { code: 321 } });
  assert.match(await waits('feature'), /321 changed lines of code/);
});
test('its question reaches the person', async () => {
  reply({ question: 'Is exportCsv public?' });
  const t = await checked();
  assert.ok('verdict' in t && !t.verdict.starts && t.verdict.question === 'Is exportCsv public?', JSON.stringify(t));
});
test('what is there is asked of the base branch: a folder, an existing test, and evidence that is not in it', async () => {
  reply({ files: ['src/math.js', 'src'] });
  assert.match(await waits(), /`src` is a folder/);
  reply({ files: ['src/math.js', 'test/add.test.js'] });
  assert.match(await waits(), /existing test .*`test\/add\.test\.js`/);
  reply({ evidence: [{ path: path.join(config.CONTEXT_DIR, 'evidence.txt'), line: 1, what: 'x' }] });
  assert.match(await waits(), /does not exist/);
  reply({ files: ['src/new[1].js'] });
  const t = await checked();
  assert.ok('verdict' in t && t.verdict.starts, JSON.stringify(t));
});
test('evidence is a file: a folder shows nothing', async () => {
  reply({ evidence: [{ path: 'src', line: 1, what: 'x' }] });
  assert.match(await waits(), /evidence names a file that does not exist: `src`/);
});
test('what git cannot tell of a path is not taken for "it is not there"', async () => {
  // Only the look at the existing test fails: without it the finding would start.
  const real = which('git');
  const dir = inWorld('bin');
  fs.chmodSync(write(path.join(dir, 'git'), `#!/bin/sh\ncase " $* " in *" ls-tree "*" test/add.test.js "*) exit 128 ;; esac\nexec "${real}" "$@"\n`), 0o755);
  reply({ files: ['src/math.js', 'test/add.test.js'] });
  const before = process.env['PATH'];
  process.env['PATH'] = `${dir}:${before}`;
  try {
    assert.deepEqual(await checked(), { verdict: { starts: false, question: '', why: 'triage did not finish: git could not read the base branch' }, answer: null });
  } finally { process.env['PATH'] = before; }
});
test('the model and effort of the verifier, and the lower of the two cost limits', async () => {
  Object.assign(config, { MAX_COST_PER_RUN: '0.5', VERIFY_MODEL: 'some-model', VERIFY_EFFORT: 'high' });
  await checked();
  assert.match(saved('triage-1.args'), /--model some-model --effort high .*--max-budget-usd 0\.5$/m);
});
test('it gets no tools, also for a routine that has them', async () => {
  const file = write(path.join(data, 'tools.json'), JSON.stringify({ mcp: ['mcp__logs__search'], bash: ['aws logs'], env: { AWS_PROFILE: 'granted' }, preflight: [] }));
  try {
    assert.ok(toolsConfigured());
    const r = { ...routine('bug'), tools: true };
    const run = createRecord(r, { scheduled: false, preview: false });
    await triage(r, run, w, finding, 1);
    const settings = JSON.parse(fs.readFileSync(inLook(run.id, 'triage-1-settings.json'), 'utf8')) as { permissions: { allow: string[] } };
    assert.deepEqual(settings.permissions.allow, ['TodoWrite']);
    assert.ok(!saved('triage-1.args').includes('mcp__') && !saved('triage-1.env').includes('AWS_PROFILE=granted'));
  } finally { fs.rmSync(file); }
});
test('no valid answer, or a session that fails, waits', async () => {
  write(path.join(fake, 'triage-raw'), 'I think so');
  const t = await checked();
  assert.deepEqual(t, { verdict: { starts: false, question: '', why: 'triage did not finish: its answer is not valid' }, answer: null });
  process.env['FAKE_SCENARIO'] = 'api-error';
  try { assert.match(await waits(), /^triage did not finish: .*Authentication error/); } finally { process.env['FAKE_SCENARIO'] = 'good'; }
});
test('what a failed session said mentions nobody and keeps no secret', async () => {
  const bin = write(inWorld('broken'), `#!/bin/sh\necho "@victim ghp_${'a1B2'.repeat(9)}" >&2\nexit 1\n`);
  fs.chmodSync(bin, 0o755);
  config.CLAUDE_BIN = bin;
  const why = await waits();
  assert.ok(why.includes('@\u200bvictim') && !why.includes('ghp_'), why);
});
test('a usage limit is no verdict, and pauses the loop', async () => {
  write(path.join(fake, 'triage-limit-2'), '');
  const run = newRun();
  assert.ok('verdict' in await checked('bug', run, 1));
  assert.deepEqual(await checked('bug', run, 2), { usageLimit: 'Claude usage limit reached' });
  assert.match(fs.readFileSync(path.join(hub, 'watch', 'paused-until'), 'utf8'), /^1999999999\n/);
});
