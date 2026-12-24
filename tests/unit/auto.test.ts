import { repo } from './world.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deniedCommands, runsDenied } from '../../src/lib/denied.ts';
import { readJson } from '../../src/lib/files.ts';
import { inKit } from '../../src/lib/kit.ts';
import { autoSettings, endedByAuto, refusedCalls, type Settings } from '../../src/run/auto.ts';

const kitSettings = readJson<Settings>(inKit('settings', 'implementer.json'))!;
const denied = deniedCommands(kitSettings.permissions!.deny!);
test('the commands of the deny list', () => {
  assert.deepEqual(denied, ['git push', 'gh', 'git merge', 'git rebase', 'git worktree', 'git switch', 'curl', 'wget', 'sudo']);
  assert.deepEqual(deniedCommands(['Bash(make deploy *)', 'Bash(npm publish)', 'WebFetch', 'Bash', 'Bash(* --force)']), ['make deploy', 'npm publish']);
});

test('a denied command is found in the forms that a deny rule does not match', () => {
  for (const [command, found] of [
    ['curl https://x.test', 'curl'], ['/usr/bin/curl -s https://x.test', 'curl'], ["sh -c 'curl https://x.test'", 'curl'],
    ['bash -lc "cd a && gh pr merge 1"', 'gh'], ['/bin/bash -c "gh pr list"', 'gh'], ['echo x | xargs -n 1 curl', 'curl'],
    ['env A=1 gh pr list', 'gh'], ['A="b c" gh pr list', 'gh'], ['timeout 10 wget x', 'wget'], ['timeout -k 5 10s wget x', 'wget'],
    ['x=$(curl y)', 'curl'], ['echo `curl y`', 'curl'], ['npm test\n  curl y', 'curl'], ['if true; then sudo ls; fi', 'sudo'],
    ['git -C . push origin main', 'git push'], ['git -c push.default=current push', 'git push'], ['git --git-dir=.git push', 'git push'],
    ['git -C "a b" push', 'git push'], ['/usr/bin/git push', 'git push'], ["bash -c 'git push'", 'git push'], ['"git" push', 'git push'],
    ['git --no-pager -C . merge x', 'git merge'], ['git \\\n push', 'git push'], ['\\curl x', 'curl'],
  ] as const) assert.equal(runsDenied(command, denied), found, command);
});
test('ordinary commands are not', () => {
  for (const command of ['npm test', 'git status', 'git merge-base HEAD main', 'git commit -m "add push and merge"', 'git log --grep push',
    'grep -rn curl src', 'grep -c curl README.md', 'grep --include=*.sh curl -r .', 'node scripts/curl.js', 'cat src/gh.ts', 'npx vitest run test/curl.test.ts',
    'ls /usr/share/curl', 'mkdir -p src/sudo', 'curl-config --version', 'git stash', 'echo ghost'])
    assert.equal(runsDenied(command, denied), null, command);
  assert.equal(runsDenied('curl x', []), null);
});

test('auto mode only adds to what is denied, and asks the guard about MCP tools', () => {
  const s = autoSettings(kitSettings);
  assert.deepEqual(s.permissions!.allow, kitSettings.permissions!.allow);
  assert.deepEqual(s.permissions!.deny!.slice(0, kitSettings.permissions!.deny!.length), kitSettings.permissions!.deny);
  for (const t of ['Monitor', 'PowerShell', 'REPL', 'RemoteTrigger']) assert.ok(s.permissions!.deny!.includes(t), t);
  assert.equal(s.permissions!.denyInsteadOfPrompting, true);
  assert.deepEqual(s.hooks!.PreToolUse!.map((h) => (h as { matcher: string }).matcher), ['Bash|Edit|Write|MultiEdit|NotebookEdit', 'mcp__.*']);
  assert.equal(autoSettings({}).hooks!.PreToolUse!.length, 1);
});

const refusal = { tool_name: 'Bash', tool_input: { command: 'terraform  apply\nx' } };
test('a turn that auto mode ended', () => {
  const ended = (errors: string[], n = 1) => endedByAuto({ subtype: 'error_during_execution', is_error: true, errors, permission_denials: Array(n).fill(refusal) });
  assert.match(ended(['20 actions were refused and no work went ahead in between, so Claude stopped.']), /^20 actions were refused/);
  assert.match(ended(['Auto mode is unavailable — the server returned no safety verdict for the last 10 responses']), /no safety verdict/);
  assert.equal(ended(['something new'], 20), '20 actions were refused.');
  assert.equal(ended(['API Error: 500'], 3), '');
});
test('a turn that went to its end counts, unless nothing could be checked and it says nothing', () => {
  const end = (result: string, unchecked?: string) => endedByAuto({ subtype: 'success', result, permission_denials: [{ ...refusal, ...(unchecked ? { auto_mode_unchecked: unchecked } : {}) }] });
  assert.equal(end('x', 'no_verdict'), '');
  assert.equal(end('x'), '');
  assert.equal(end('x\nFACTORY_IMPLEMENT: status=done', 'no_check_in_session'), '');
  assert.match(end('x', 'no_check_in_session'), /does not run in this session/);
  assert.equal(end('20 actions were refused, I went on\nFACTORY_IMPLEMENT: status=done'), '');
});
test('the refused calls, each once and on one line', () => {
  assert.deepEqual(refusedCalls([refusal, { tool_name: 'Edit', tool_input: { file_path: '/a' } }, refusal, { tool_name: 'Agent' }]), ['Edit: /a', 'Bash: terraform apply x', 'Agent']);
  assert.equal(refusedCalls(Array.from({ length: 9 }, (_, i) => ({ tool_name: `T${i}` }))).join(), 'T4,T5,T6,T7,T8');
  assert.ok(repo);
});
