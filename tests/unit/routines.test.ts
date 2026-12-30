import { commit, data, heard, repo, write } from './world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { inKit, kit } from '../../src/lib/kit.ts';
import { config } from '../../src/lib/config.ts';
import { autoRefusal, mayStart } from '../../src/routines/auto.ts';
import { digest, dropFromDigest, keepInDigest, keptPrivate } from '../../src/routines/digest.ts';
import { dueRoutine, suggestRoutines } from '../../src/routines/due.ts';
import type { Earlier, Known } from '../../src/routines/earlier.ts';
import { findRoutine, parseRoutine, templateNames, type Routine } from '../../src/routines/file.ts';
import { listRoutines, printList } from '../../src/routines/list.ts';
import { dropAutoReady, isAutoReady, isTriaged, noteAutoReady, proposalOf, triageQuestion } from '../../src/routines/marker.ts';
import { unmet } from '../../src/routines/needs.ts';
import { judge, plainText, proposalBody, readReply, reportProblem, type Proposal } from '../../src/routines/proposals.ts';
import { lastTime, nextTime, parseSchedule } from '../../src/routines/schedule.ts';
import { stateOf, updateState } from '../../src/routines/state.ts';
import type { Verdict } from '../../src/routines/triage-answer.ts';
import { contentHash } from '../../src/lib/issues.ts';
import { sha256 } from '../../src/lib/text.ts';

const at = (text: string): number => Math.floor(new Date(text).getTime() / 1000);   // local time
const setClock = (text: string): void => { process.env['FACTORY_ROUTINES_NOW'] = String(at(text)); };
const file = (more = '', goal = 'Look.'): string => `---\nschedule: daily 6:00\ncollect: echo x\nkind: bug\n${more}---\n${goal}\n`;
const parsed = (text: string): Routine => { const r = parseRoutine('r', 'kit', 'f', text); assert.ok(typeof r === 'object', String(r)); return r; };
const news = (): string => { try { return fs.readFileSync(path.join(data, 'news.jsonl'), 'utf8'); } catch { return ''; } };

beforeEach(() => {
  config.NOTIFY = false;
  fs.rmSync(path.join(data, 'routines'), { recursive: true, force: true });
  fs.rmSync(path.join(data, 'news.jsonl'), { force: true });
  fs.rmSync(path.join(repo, '.factory'), { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
});

test('a schedule: words, defaults, and what is none', () => {
  assert.deepEqual(parseSchedule('hourly'), { every: 'hourly', weekday: null, hour: 0 });
  assert.deepEqual(parseSchedule('daily'), { every: 'daily', weekday: null, hour: 6 });
  assert.deepEqual(parseSchedule('Weekly Fri 22:00'), { every: 'weekly', weekday: 5, hour: 22 });
  assert.deepEqual(parseSchedule('weekly 7'), { every: 'weekly', weekday: 1, hour: 7 });
  assert.deepEqual(parseSchedule('monthly'), { every: 'monthly', weekday: null, hour: 6 });
  for (const bad of ['', 'yearly', 'hourly 5', 'daily monday', 'daily 24', 'daily 6:30', 'weekly someday', 'weekly mo', 'weekly monday 6 7']) assert.equal(parseSchedule(bad), null, bad);
});
test('the last and the next time, around the time itself, a week, a month and a year', () => {
  const both = (schedule: string, now: string): string[] =>
    [lastTime, nextTime].map((f) => new Date(f(parseSchedule(schedule)!, at(now)) * 1000).toLocaleString('sv').slice(0, 16));
  assert.deepEqual(both('hourly', '2026-12-24T10:20'), ['2026-12-24 10:00', '2026-12-24 11:00']);
  assert.deepEqual(both('daily 6', '2026-12-24T05:59'), ['2026-12-23 06:00', '2026-12-24 06:00']);
  assert.deepEqual(both('daily 6', '2026-12-24T06:00'), ['2026-12-24 06:00', '2026-12-25 06:00']);
  assert.deepEqual(both('weekly monday 6', '2026-12-24T12:00'), ['2026-12-21 06:00', '2026-12-28 06:00']);   // a Thursday
  assert.deepEqual(both('weekly sunday 6', '2026-12-26T12:00'), ['2026-12-20 06:00', '2026-12-27 06:00']);
  assert.deepEqual(both('monthly', '2027-01-01T05:00'), ['2026-12-01 06:00', '2027-01-01 06:00']);
  assert.deepEqual(both('monthly monday 6', '2026-12-24T12:00'), ['2026-12-07 06:00', '2027-01-04 06:00']);
});

test('a routine: values, a block, needs, and what to look for', () => {
  const r = parsed('---\n# a comment\nschedule: weekly\ncollect: |\n  if true; then\n    echo a\n\n  fi\nkind: feature\nmax_open_issues: 4\nmax_cost: 0.5\nneeds:\n  - ci: the workflows\n  - tests\nsecurity: true\n---\n\nFind it.\nAll of it.\n\nMore.\n');
  assert.equal(r.collect, 'if true; then\n  echo a\n\nfi');
  assert.deepEqual([r.kind, r.maxOpen, r.maxCost, r.security, r.tools, r.setup], ['feature', 4, 0.5, true, false, false]);
  assert.deepEqual(r.needs, [{ word: 'ci', why: 'the workflows' }, { word: 'tests', why: '' }]);
  assert.equal(r.goal, 'Find it.\nAll of it.\n\nMore.');
  assert.equal(r.summary, 'Find it. All of it.');
});
test('a text that is no routine says why', () => {
  const says = (text: string, what: RegExp): void => assert.match(String(parseRoutine('r', 'kit', 'f', text)), what);
  says('Look.', /front matter/);
  says(file('mode: auto\n'), /mode is no key/);
  says(file('ready: true\n'), /unknown key: ready/);
  says(file('kind: bug\n'), /kind is there twice/);
  says(file('max_cost: none\n'), /max_cost/);
  says(file('max_cost: 0\n'), /max_cost/);
  says(file('max_open_issues: 0\n'), /max_open_issues/);
  says(file('tools: yes\n'), /tools must be true or false/);
  says(file('outside: yes\n'), /outside must be true or false/);
  says(file('needs: ci\n'), /needs is a list/);
  says(file('', ''), /goal is missing/);
  says(file().replace('daily 6:00', 'sometimes'), /schedule 'sometimes'/);
  says(file().replace('kind: bug', 'kind: chore'), /kind must be/);
  says(file().replace('collect: echo x\n', ''), /collect is missing/);
  says(file().replace('collect: echo x', 'collect: echo x\n  echo y'), /lines below/);
});

test('the kit has the 17 templates, and each can be read', () => {
  assert.deepEqual(templateNames(), ['broken-tests', 'bundle-size', 'ci-speed', 'dead-code', 'duplicate-code', 'finished-flags', 'forgotten-work', 'fuzz',
    'improve-factory', 'main-flows', 'missing-tests', 'old-dependencies', 'old-todos', 'production-errors', 'slower', 'stale-docs', 'vulnerable-dependencies']);
  for (const n of templateNames()) assert.equal(findRoutine(n)?.problem, '', n);
  // What only the repository can say is asked for, by exactly those whose command says so.
  for (const n of templateNames()) {
    const r = findRoutine(n)!.routine!;
    assert.equal(r.needs.some((x) => x.word === 'collect'), r.collect.includes('write here:'), n);
  }
});
test('--auto is refused for security and for what outsiders write, not for maintenance', () => {
  const refused = templateNames().filter((n) => autoRefusal(findRoutine(n)!.routine!) !== null);
  assert.deepEqual(refused, ['forgotten-work', 'production-errors', 'vulnerable-dependencies']);
  const plain = parsed(file());
  assert.equal(autoRefusal(plain), null);
  assert.equal(autoRefusal(parsed(file().replace('kind: bug', 'kind: feature'))), null);
  assert.match(autoRefusal(parsed(file('outside: true\n')))!, /outside: true/);
  assert.equal(autoRefusal(parsed(file('outside: false\n'))), null);
  assert.ok(autoRefusal({ ...plain, name: 'vulnerable-dependencies' }) && autoRefusal({ ...plain, name: 'production-errors' }));
  assert.ok(autoRefusal(parsed(file('security: true\n'))) && autoRefusal(parsed(file('tools: true\n'))));
});
test('--auto is refused for a command that calls gh, unless it reads only runs that no outsider can start', () => {
  const refusal = (collect: string): string | null => autoRefusal({ ...parsed(file()), collect });
  const loop = (body: string, words = 'push schedule workflow_dispatch'): string => `for event in ${words}; do\n  ${body}\ndone`;
  const list = 'gh run list --event "$event"';
  for (const c of ['gh issue list', 'gh pr list', 'gh api x', 'x="$(gh  pr view 3)"', 'git log\ngh api x', 'gh \\\n  issue list', 'gh -R me/demo issue list',
    'gh --repo me/demo --x=y pr list', '/usr/bin/gh api x', '"gh" issue list', "gh 'issue' list", 'gh search issues x', 'gh status',
    // Not in the list of what is allowed, whatever it is.
    'gh release list', 'gh gist list', 'gh repo view', 'gh workflow run x', 'gh run download 3', 'gh run', 'gh', 'gh "$what" list', 'gh run "$what"', 'GH api x',
    // Written so that it is not seen at once.
    "g'h' api x", 'g\\h api x', 'x=gh; $x api y', '${GH:-gh} api x', "bash -c 'gh api x'", 'gh run view 3; gh api x', 'gh run view 3 | gh api x', '# $(gh api x)',
    // Runs that an outsider can start, or where that cannot be told.
    'gh run list', 'gh run list | grep push', "gh run list --json event --jq 'select(.event != \"pull_request\")'", 'gh run list --event pull_request', 'gh run list --event',
    'gh run list --event push --event pull_request', 'gh run list --event=pull_request', 'gh run list -e issue_comment', 'gh run list -epush', 'gh run list "--event push"',
    'gh run list --branch --event push', 'gh run list --event push $more', 'gh run list --event push --limit $more', 'gh run list --event {push,pull_request}', 'gh run list --event pus*',
    'gh run list --event push > x --event pull_request', 'gh run list --event push &> x --event pull_request', 'gh run list --event "$(cat x)"', 'gh run list --event "push', 'gh run list --new push --event push',
    'gh run list --user x # --event push', 'echo --event push; gh run list', 'gh run list; echo --event push',
    // Of another repository, where others can push.
    'gh run list -R a/b --event push', 'gh run list --event push --repo a/b', 'gh run view 3 -R a/b', 'gh run view 3 -vRa/b', 'gh run view 3 --repo=a/b', 'GH_REPO=a/b gh run list --event push',
    // An event from anything but a loop over exactly the allowed ones.
    list, "event=pull_request\n" + list, loop(list, 'push pull_request'), loop(list, '$events'), loop(list, '"$@"'), loop(':') + '\n' + list, list + '\n' + loop(':'),
    loop(`event=pull_request; ${list}`), loop(`read -r event < x; ${list}`), loop(list) + '\n' + loop(list, 'pull_request'), loop('gh run list --event "$other"'), loop('gh run list --event "x$event"'),
    loop('gh run list --event "${event:-pull_request}"'), `echo "for event in push; do"\n${list}`]) assert.match(refusal(c) ?? '', /only proposes/, c);
  const view = 'gh run view 3';
  // Everything but the few shapes, and what changes what one of them means.
  for (const c of ['xargs gh run view', 'echo 3 | xargs gh run view', 'gh run view "$@"', 'gh run view "${more[@]}"', 'gh run view 3 "$@"', 'gh run view $o', 'gh run view "$o"', 'gh run view 3 {-R,evil/x}', "gh run view 3 $'-R' evil/x", 'gh run view "$id"', 'gh run view "${id}"',
    'gh run list --event push "$@"', 'gh run list --event push "${more[@]}"', 'gh run list --event push $o', 'gh run list --event push {-R,evil/x}', "gh run list --event push $'-R' evil/x", 'gh run list --event push --branch -R', 'gh run list --event push --event push',
    'export x=gh run view', 'for c in gh run view; do $c 3 -R evil/x; done', 'x=(gh run view 3)', 'x=(\ngh run view 3\n)\n"${x[@]}" -R evil/x', 'time gh run view 3', 'gh run view 3\\\n#x -R evil/x', 'gh run view 3 & x', 'gh run view 3 > x',
    'BASE_BRANCH="-Revil/x"; gh run list --branch "$BASE_BRANCH" --event push', 'read -r BASE_BRANCH < x\ngh run list --branch "$BASE_BRANCH" --event push', "BASE_BRA''NCH=x; gh run list --event push", 'SINCE=x; gh run list --event push --created ">=$SINCE"',
    ...['cd ../other', 'cd ../other &&', '(cd x)', 'c""d x', 'pushd x', 'popd', 'source ./x', '. ./x', 'true && . ./x', '. "./x"', 'eval "$x"', 'alias a=b', 'function a { :; }', 'a() { :; }', 'a () { :; }', 'command cd x', '2> /dev/null . ./x', '< x . ./x', '> x $c x', 'time $c x', '"$c" x', '$c x', 'true; $c x', 'if $c x; then :; fi', '( $c x )', 'x=1 $c x', '`echo cd` x',
      "$'c\\144' x", 'GH_REPO=a/b', 'export GH_HOST=x', 'G"H"_REPO=a/b', 'GIT_DIR=x', 'export PATH=x', 'HOME=x', 'git remote add upstream x', 'git config x y', 'exec x', 'x | bash', '/bin/sh x', "trap 'x=1' DEBUG", 'shopt -s expand_aliases', 'declare -n event=x', 'readonly event'].flatMap((x) => [`${x}\n${view}`, `${x}; ${loop(list)}`]),
    loop(`. ./x; ${list}`), loop(`source ./x\n  ${list}`), loop(`x; ${list}`), `. ./x; ${loop(list)}`, `for event in pull_request; do #;for event in push; do\n${list}\ndone`, `echo 'a;gh run view 3 --jq '; gh api x; echo ''`, `echo 'a;gh run view 3 --jq '; cd x; gh run view 3`,
    `for event in pull_request x \\;for event in push; do\n${list}\ndone`, `true; ${loop(list)}`, 'gh run list --jq "--event push"', "gh run list --jq '--event push'", 'gh run list --workflow "x --event push"',
    // What JavaScript takes for the end of a line and bash does not, and what nobody sees.
    ...['\u2028', '\u2029', '\u0085', '\u00a0', '\u3000', '\u200b', '\u202e', '\ufeff', '\u0007', '\r'].flatMap((x) => [`gh run list --event push --limit 2 --json event,url --jq '.[]|.url#'${x} --event pull_request -R cli/cli`, `echo "${x}"\n${view}`, `${view}${x}`]),
    // Ways to set GH_REPO beside a call.
    ...['.</dev/null ./f', '.>x ./f', '.$x ./f', '.& ./f', 'echo a\\\\\n. ./f', 'echo a\\\\\n.</dev/null ./f', 'echo a\\\\\\\\\n$c ./f', 'export $(cat .env)', 'export A=1 $(cat .env)', 'export "$x"', 'export A="$x" $y', 'export -n A', 'export -- $x', 'case x in x). ./f;; esac', '{.,./f}',
      'declare -x $(cat .env)', 'typeset -x A=1', 'readonly $x', 'set -a', 'set -o allexport', 'set -ea', 's"et" -a'].flatMap((x) => [`${x}\n${view}`, `${x}\n${loop(list)}`]),
    'gh run view 3 --web', 'gh run view 3 -v', 'gh run list --event=push', 'gh run list -e push', '# Ask GitHub with gh.\ngh run list --event push', 'echo gh', 'gh() { x; }', 'alias gh=x'])
    assert.match(refusal(c) ?? '', /outsiders.*only proposes.*accepted.*gh run view.*gh run list/, c);
  for (const c of [view, 'gh run view "3" --json jobs,url --jq ".jobs[]" < /dev/null', 'gh run view "${id//[!0-9]/}" --log-failed 2>&1 | tail -n 5', 'gh run list --event push', 'gh run list --limit 5 --event schedule; ls', 'gh run list --event "workflow_dispatch" --workflow "Nightly build"',
    'gh \\\n  run list --branch "$BASE_BRANCH" \\\n --event push 2> /dev/null || true', 'x="$(gh run list --branch main --event push --json url --jq \'.[] | "\(.url)"\')"', 'gh run list --event push --created ">=${SINCE%T*}" && gh run view 3',
    loop(list), loop(list, 'push schedule'), `x="$(${loop(`${list} || exit 1`)})"`, `echo "== $BASE_BRANCH:"; cat "$dir/x"\n${view}`,
    ...['export LC_ALL=C', 'export A=1 B="x y" C', 'set -euo pipefail', 'set -e', 'echo a\\\\', 'echo a\\\n  b', 'printf "é\t…"', './f x', 'ls ../x'].map((x) => `${x}\n${view}`),
    'git log --grep issue', 'echo high pr', 'curl https://github.com/x', 'cat ghost', 'cd x; . ./y; eval z']) assert.equal(refusal(c), null, c);
});
test('the kit\'s broken-tests and ci-speed may use --auto; a copy from before they named the events may not', () => {
  for (const name of ['broken-tests', 'ci-speed']) {
    const r = findRoutine(name)!.routine!;
    assert.equal(autoRefusal(r), null, name);
    const older = r.collect.replaceAll(' --event "$event"', '');
    assert.ok(older !== r.collect, name);
    assert.match(autoRefusal({ ...r, collect: older }) ?? '', /outsiders/, name);
    assert.notEqual(autoRefusal({ ...r, collect: r.collect.replace('in push ', 'in push pull_request ') }), null, name);
  }
});
test("the kit's forgotten-work is refused, and so is a copy of it under another name", () => {
  const { text } = findRoutine('forgotten-work')!.routine!;
  const copy = (t: string): Routine => { const r = parseRoutine('mine', 'repository', 'f', t); assert.ok(typeof r === 'object', String(r)); return r; };
  assert.equal(copy(text).outside, true);
  assert.notEqual(autoRefusal(copy(text)), null);
  const older = text.replace('outside: true\n', '');   // a copy from before that key
  assert.ok(older !== text && !copy(older).outside);
  assert.notEqual(autoRefusal(copy(older)), null);
});

const own = (name: string, text: string): void => { write(path.join(repo, '.factory/routines', `${name}.md`), text); };
const on = (name: string, since: string): void => {
  const r = findRoutine(name)!.routine!;
  updateState(name, { on: true, source: r.source, sha: r.sha, enabledAt: at(since), slot: 0, told: '' });
};
test('a file of the repository wins over the kit\'s; a name cannot leave the folder', () => {
  own('fuzz', file('', 'Ours.'));
  assert.deepEqual([findRoutine('fuzz')?.source, findRoutine('fuzz')?.routine?.goal, findRoutine('slower')?.source], ['repository', 'Ours.', 'kit']);
  for (const bad of ['../fuzz', 'a/b', '', 'A', 'a--b']) assert.equal(findRoutine(bad), null, bad);
});
test('due: not before its first time, once for many missed ones, the one that waits longest first', () => {
  own('a', file());
  own('b', file());
  assert.equal(dueRoutine(), null);
  setClock('2026-12-20T12:00');
  on('a', '2026-12-20T12:00');
  on('b', '2026-12-20T11:00');
  assert.equal(dueRoutine(), null);
  setClock('2026-12-24T12:00');
  assert.equal(dueRoutine(), 'b');
  updateState('b', { slot: at('2026-12-24T06:00') });
  assert.equal(dueRoutine(), 'a');
  updateState('a', { slot: at('2026-12-24T06:00') });
  assert.equal(dueRoutine(), null);
  setClock('2026-12-25T06:00');
  assert.equal(dueRoutine(), 'a');
  updateState('a', { on: false });
  updateState('b', { on: false });
  assert.equal(dueRoutine(), null);
});
test('due: a time that was taken while the clock was ahead does not hold it back', () => {
  own('a', file());
  setClock('2026-12-24T12:00');
  on('a', '2027-06-01T12:00');
  assert.equal(dueRoutine(), 'a');
  on('a', '2026-12-20T12:00');
  updateState('a', { slot: at('2027-06-01T06:00') });
  assert.equal(dueRoutine(), 'a');
  updateState('a', { slot: at('2026-12-24T06:00') });
  assert.equal(dueRoutine(), null);
});
test('a changed text stops it, told once; the old text, or a new look, starts it again', () => {
  own('a', file());
  setClock('2026-12-24T12:00');
  on('a', '2026-12-20T12:00');
  own('a', file('max_cost: 50\n'));
  assert.equal(dueRoutine(), null);
  assert.equal(dueRoutine(), null);
  assert.equal(news().match(/routine a stopped/g)?.length, 1);
  own('a', 'broken');
  assert.equal(dueRoutine(), null);
  assert.match(news(), /cannot be used/);
  own('a', file());
  assert.equal(dueRoutine(), 'a');
  own('a', file('max_cost: 2\n'));
  on('a', '2026-12-20T12:00');
  assert.equal(dueRoutine(), 'a');
});
test('the old mode auto is told once, and the routine still runs', () => {
  own('sums', file());
  setClock('2026-12-24T12:00');
  on('sums', '2026-12-20T12:00');
  updateState('sums', { mode: 'triage' });
  assert.equal(dueRoutine(), 'sums');
  assert.equal(news(), '');
  updateState('sums', { mode: 'auto', told: 'a changed text' });
  assert.equal(dueRoutine(), 'sums');
  assert.equal(dueRoutine(), 'sums');
  assert.deepEqual([stateOf('sums').toldAuto, stateOf('sums').told], [true, 'a changed text']);
  assert.equal(news().split('\n').filter(Boolean).length, 1);
  assert.match(news(), /factory routines on sums --auto/);
});
test('the old mode auto of a routine that may not use --auto is told why, and not to turn it on', () => {
  own('sums', file().replace('collect: echo x', 'collect: gh issue list'));
  setClock('2026-12-24T12:00');
  on('sums', '2026-12-20T12:00');
  updateState('sums', { mode: 'auto' });
  assert.equal(dueRoutine(), 'sums');
  assert.match(news(), /outsiders/);
  assert.doesNotMatch(news(), /on sums --auto/);
});
test('the list says that one that is on with --auto only proposes when --auto is refused for it now, and why', () => {
  own('sums', file().replace('collect: echo x', 'collect: gh run list'));
  own('clear', file());
  setClock('2026-12-24T12:00');
  for (const name of ['sums', 'clear']) { on(name, '2026-12-20T12:00'); updateState(name, { mode: 'triage' }); }
  const listed = (name: string): string => listRoutines().routines.find((r) => r.name === name)!.refused;
  assert.match(listed('sums'), /outsiders/);
  assert.deepEqual([listed('clear'), listed('broken-tests')], ['', '']);
  const { text } = heard(printList);
  assert.match(text, /  sums .*\n      daily 6:00, next .*, only proposes: --auto is refused for it now\n      its collect command .*outsiders/);
  assert.match(text, /  clear .*\n      daily 6:00, next .*, runs what triage clears\n/);
  updateState('sums', { mode: 'propose' });
  assert.equal(listed('sums'), '');
});
test('a file of the repository that takes the place of the kit\'s stops it, and so does one that is gone', () => {
  setClock('2026-12-24T12:00');
  on('broken-tests', '2026-12-20T12:00');
  assert.equal(dueRoutine(), 'broken-tests');
  updateState('broken-tests', { sha: 'of an older kit' });   // an update of the kit does not stop it
  assert.equal(dueRoutine(), 'broken-tests');
  own('broken-tests', file());
  assert.equal(dueRoutine(), null);
  on('broken-tests', '2026-12-20T12:00');
  assert.equal(dueRoutine(), 'broken-tests');
  fs.rmSync(path.join(repo, '.factory'), { recursive: true });
  assert.equal(dueRoutine(), null);
});

test('needs: what is there, and a word nobody knows', () => {
  const missing = (word: string): boolean => unmet({ needs: [{ word, why: '' }] }).length === 1;
  assert.ok(missing('ci') && missing('history') && missing('tools') && missing('collect') && missing('new-word'));
  write(path.join(repo, '.github/workflows/ci.yml'), 'on: push\n');
  write(path.join(data, 'history/runs.jsonl'), '{}\n'.repeat(10));
  write(path.join(data, 'tools.json'), '{"mcp":["mcp__a__b"]}');
  assert.ok(missing('constructor') && missing('__proto__'));
  assert.ok(!missing('ci') && !missing('history') && !missing('tools') && missing('collect'));
  for (const f of [path.join(repo, '.github'), path.join(data, 'history'), path.join(data, 'tools.json')]) fs.rmSync(f, { recursive: true });
});
test('a routine is suggested once, when what it needs has appeared, and not for how things were', () => {
  setClock('2026-12-20T12:00');
  suggestRoutines();
  assert.equal(news(), '');
  write(path.join(repo, '.github/workflows/ci.yml'), 'on: push\n');
  setClock('2026-12-20T18:00');
  suggestRoutines();
  assert.equal(news(), '', 'one look a day');
  setClock('2026-12-21T13:00');
  suggestRoutines();
  assert.match(news(), /the routine ci-speed fits/);
  fs.rmSync(path.join(repo, '.github'), { recursive: true });
  setClock('2026-12-23T13:00');
  suggestRoutines();
  write(path.join(repo, '.github/workflows/ci.yml'), 'on: push\n');
  setClock('2026-12-25T13:00');
  suggestRoutines();
  assert.equal(news().split('\n').filter(Boolean).length, 1);
  fs.rmSync(path.join(repo, '.github'), { recursive: true });
});

const fence = '\u0060\u0060\u0060';
const reply = (...proposals: unknown[]): string => `Text.\n\n${fence}json\n${JSON.stringify({ summary: 'S', proposals })}\n${fence}\n`;
const bug = (more: object = {}): object => ({ key: 'add-strings', title: 'add() joins strings', overview: 'It is wrong.', expected: '5', actual: "'23'", steps: 'add', evidence: 'src/a.js:1', ...more });
const one = (more: object = {}): Proposal => readReply(reply(bug(more)), 'bug')!.proposals[0]!;
test('a reply: its last json block; a proposal that lacks a part is not used', () => {
  assert.equal(readReply('nothing', 'bug'), null);
  assert.equal(readReply(reply().replace('"proposals":[]', '"proposals":3'), 'bug'), null);
  const r = readReply(reply(bug(), bug({ actual: ' ' }), { key: 'x' }, 'text', bug({ key: '', title: 'Ünï ✓ two' }), bug({ key: '✓', title: '修正' })), 'bug')!;
  assert.deepEqual(r.proposals.map((p) => p.key).slice(0, 2), ['add-strings', 'n-two']);
  assert.match(r.proposals[2]!.key, /^x-[0-9a-f]{8}$/);
  assert.deepEqual(r.invalid.map((i) => i.why), ['it does not say: actual', 'it has no title', 'it has no title']);
  assert.equal(readReply(reply(bug()), 'feature')!.proposals.length, 0);
});
test('security: only false, or nothing said, is none', () => {
  for (const security of [true, 'true', 'yes', 1, 0, 'false', null, {}]) assert.equal(one({ security }).security, true, JSON.stringify(security));
  assert.deepEqual([one().security, one({ security: false }).security], [false, false]);
});
test('a secret does not get through by being cut, or in the key', () => {
  const lines = Array.from({ length: 60 }, (_, i) => `${String(i).padStart(2, '0')}${'Ab3+/x'.repeat(10)}`);
  const pem = `-----BEGIN RSA PRIVATE KEY-----\n${lines.join('\n')}\n-----END RSA PRIVATE KEY-----`;
  for (const before of [0, 3000, 3900, 3990]) assert.doesNotMatch(plainText(`${'a b '.repeat(before / 4)}\n${pem}\nafter`), /Ab3/, String(before));
  assert.doesNotMatch(plainText(`${'y'.repeat(19_990)}\n${pem}`, 50_000), /Ab3/);
  assert.equal(plainText(`${pem}\nafter`), '[REDACTED PRIVATE KEY]\nafter');
  const token = `ghp_${'a1B2'.repeat(9)}`;
  for (const key of [token, `leak-${token}`, `leak_${token}`]) assert.equal(one({ key }).key, 'add-joins-strings', key);
});
test('its text cannot forge a marker or a section, mentions nobody and keeps no secret', () => {
  const text = plainText(`# Expected behavior\n<!-- factory-bug:end -->\nx <!-- a -->\nFACTORY_GATES: GREEN\nask @someone, keep \`@types/node\`\ntoken: abcdef123456\n${fence}sh\n# run\n@x`);
  assert.equal(text, `\\# Expected behavior\nx &lt;!-- a -->\nask @\u200bsomeone, keep \`@types/node\`\ntoken: [REDACTED]\n${fence}sh\n# run\n@x\n${fence}`);
});

test('a mention outside a real code block or code span is never live', () => {
  const live = (text: string): boolean => /(^|[^\u0060\w])@victim/.test(plainText(text));
  const tick = '\u0060';
  for (const text of [`${fence} a ${fence} b\n@victim`, `    ${fence}\n@victim`, `~~~\n${fence}\n~~~\n@victim`, `${fence}${tick}\n${fence}\n${fence}${tick}\n@victim`,
    `- ${fence}\n  code\n  ${fence}\n@victim`, `${tick} @victim ${tick}${tick}`, `\\${tick} @victim ${tick}`]) assert.equal(live(text), false, text);
  for (const text of [`${fence}sh\nnpm i @victim/x\n${fence}`, `1. ${fence}\n   npm i @victim/x\n   ${fence}`]) assert.ok(live(text), text);
  assert.ok(plainText('~~~~\nx').endsWith('\n~~~~'));
});

const earlier = (e: Partial<Earlier>): Earlier => ({ number: 9, title: 'Other', routine: 'r', key: 'other', createdAt: '2026-01-01T00:00:00Z', state: 'open', ...e });
const known = (...list: Earlier[]): Known => ({ earlier: list, open: list.filter((e) => e.state === 'open') });
const limits = (more: object = {}) => ({ weekly: 5, at: at('2026-12-24T12:00'), isPrivate: () => true, ...more });
const fate = (k: Known, more: object = {}, p: Proposal[] = [one()], r = { name: 'r', maxOpen: 3, security: false }): string => judge(p, r, k, limits(more)).map((j) => j.fate).join();
test('duplicates: by key, by title of any open issue, and within one reply', () => {
  assert.equal(fate(known()), 'created');
  assert.equal(fate(known(earlier({ key: 'add-strings' }))), 'duplicate');
  assert.equal(fate(known(earlier({ key: 'add-strings', routine: 'another' }))), 'created');
  assert.equal(fate(known(earlier({ title: 'ADD joins   strings!', routine: 'another' }))), 'duplicate');
  assert.equal(fate({ earlier: [], open: [{ number: 3, title: 'add() joins strings' }] }), 'duplicate');
  assert.equal(fate(known(), {}, [one(), one({ title: 'Again' }), one({ key: 'z' })]), 'created,duplicate,duplicate');
});
test('a rejected one is never proposed again; one that was built can come back', () => {
  assert.equal(fate(known(earlier({ key: 'add-strings', state: 'rejected' }))), 'rejected');
  assert.equal(fate(known(earlier({ title: 'add() joins strings', state: 'rejected', routine: '' }))), 'rejected');
  assert.equal(fate(known(earlier({ key: 'add-strings', state: 'built' }))), 'created');
});
test('limits: open ones of the routine, and seven days for all routines together', () => {
  const three = ['a', 'b', 'c'].map((key) => one({ key, title: key }));
  assert.equal(fate(known(earlier({}), earlier({ routine: 'another' })), {}, three), 'created,created,digest');
  const lately = [1, 2, 3, 4].map((n) => earlier({ routine: 'another', key: `k${n}`, title: `t${n}`, state: n % 2 ? 'rejected' : 'open', createdAt: '2026-12-20T00:00:00Z' }));
  assert.equal(fate(known(...lately), {}, three), 'created,digest,digest');
  assert.equal(fate(known(...lately), { at: at('2026-12-28T12:00') }, three), 'created,created,created');
  assert.equal(fate(known(), { weekly: 0 }), 'digest');
});
test('a security finding stays here unless the repository is private', () => {
  const open = { isPrivate: () => false };
  assert.equal(fate(known(), open, [one({ security: true })]), 'private');
  assert.equal(fate(known(), open, [one()], { name: 'r', maxOpen: 3, security: true }), 'private');
  assert.equal(fate(known(), {}, [one({ security: true })]), 'created');
  let asked = 0;
  fate(known(), { isPrivate: () => { asked++; return true; } });
  assert.equal(asked, 0);
});

test('what was kept private stays private, whatever the session says the next time', () => {
  const kept = [{ key: 'old-key', title: 'Add() joins  strings' }, { key: 'add-strings', title: 'Other' }];
  const open = (k: object[], p: Proposal[] = [one()]): string => fate(known(), { isPrivate: () => false, kept: k }, p);
  assert.equal(open([]), 'created');
  assert.equal(open([kept[0]!]), 'private');
  assert.equal(open([kept[1]!]), 'private');
  assert.equal(open([], [one({ title: 'A' }), one({ title: 'B', security: true })]), 'private,duplicate');
  assert.equal(judge([one()], { name: 'r', maxOpen: 3, security: false }, known(), { ...limits(), kept })[0]!.proposal.security, true);
});
test('one of which no issue can be made is kept, says why and takes no place; known, rejected and private go first', () => {
  const problem = (p: Proposal): string => (p.title === 'Big' ? 'too large' : '');
  const big = one({ key: 'big', title: 'Big' });
  const list = judge([big, one()], { name: 'r', maxOpen: 1, security: false }, known(), limits({ weekly: 1, problem }));
  assert.deepEqual(list.map((j) => [j.fate, j.why]), [['digest', 'too large'], ['created', '']]);
  assert.equal(fate(known(earlier({ title: 'Big' })), { problem }, [big]), 'duplicate');
  assert.equal(fate(known(earlier({ title: 'Big', state: 'rejected' })), { problem }, [big]), 'rejected');
  assert.equal(fate(known(), { problem, isPrivate: () => false }, [{ ...big, security: true }]), 'private');
});
test('a private entry of the digest is not replaced, dropped or made public by a later one', () => {
  const entry = { at: '2026-12-24T00:00:00Z', routine: 'r', key: 'k', kind: 'bug' as const, title: 'T', text: 'secret', why: 'w', private: true };
  keepInDigest(entry);
  assert.equal(keepInDigest({ ...entry, title: 'T2', text: 'two', private: false }), false);
  dropFromDigest('r', ['k']);
  assert.deepEqual(keptPrivate().map((e) => e.title), ['T', 'T2']);
  assert.ok(digest().every((e) => e.private));
  dropFromDigest();   // digest --clear: read, and still known
  assert.deepEqual([digest().length, keptPrivate().map((e) => e.key + e.text).join()], [0, 'k,k']);
  assert.equal(keepInDigest(entry), true);
  assert.deepEqual(digest().map((e) => e.text), ['secret']);
});

function bodyOf(...[p, r, verdict]: [Proposal, { name: string; kind: 'bug' | 'feature' }, Verdict | null]): string {
  const made = proposalBody(p, r, 'main', verdict);
  assert.ok('body' in made, JSON.stringify(made));
  return made.body;
}
test('the note of one that starts names at most five places, and ends its reason once', () => {
  const note = (why: string, evidence: string[]): string => /Why: .*? It runs/.exec(bodyOf(one(), { name: 'r', kind: 'bug' }, { starts: true, why, evidence }))![0];
  assert.equal(note('Gone', ['a:1', 'b:2', 'a:1', 'c:3', 'd:4', 'e:5', 'f:6']), 'Why: Gone. Evidence: `a:1`, `b:2`, `c:3`, `d:4`, `e:5`. It runs');
  assert.equal(note('Who uses it?', ['a:1']), 'Why: Who uses it? Evidence: `a:1`. It runs');
});
test('a bug that cannot become an issue has a problem, and does not end the command', () => {
  const problem = (p: Proposal): string => {
    let found = '';
    const { text, ended } = heard(() => { const made = proposalBody(p, { name: 'r', kind: 'bug' }, 'main', null); found = 'problem' in made ? made.problem : ''; });
    assert.deepEqual([text, ended], ['', false]);
    return found;
  };
  const long = 'あ'.repeat(4000);
  assert.match(problem(one({ expected: long, actual: long, steps: long, evidence: long, scope: long })), /GitHub allows 65536/);
  const [issue, report] = ['issue-bug.md', 'bug-report.md'].map((f) => path.join(data, 'templates', f)) as [string, string];
  try {
    write(issue, '{{HANDOFF}}\n');
    assert.match(problem(one()), /must contain the line \{\{BUG_REPORT\}\} exactly once/);
    fs.rmSync(issue);
    write(report, '<!-- factory-bug:begin -->\n');
    assert.match(problem(one()), /bug-report\.md contains a factory marker/);
    assert.deepEqual(heard(() => reportProblem(one())), { text: '', ended: false });
  } finally { fs.rmSync(issue, { force: true }); fs.rmSync(report, { force: true }); }
});
test('a bug proposal is a bug issue that only lacks the label; a feature proposal has no handoff', () => {
  commit(repo);
  const body = bodyOf(one(), { name: 'r', kind: 'bug' }, null);
  const hash = /^content_sha256: (.*)$/m.exec(body)?.[1];
  assert.equal(hash, contentHash('bug', body));
  assert.match(body, /## Expected behavior\n5\n/);
  assert.match(body, /To approve it.*factory:ready-to-implement/);
  assert.deepEqual(proposalOf(body), { routine: 'r', kind: 'bug', key: 'add-strings' });
  const feature = readReply(reply({ title: 'Remove x', problem: 'p', proposal: 'q', evidence: 'e' }), 'feature')!.proposals[0]!;
  const other = bodyOf(feature, { name: 'r', kind: 'feature' }, null);
  assert.ok(!other.includes('factory-handoff') && other.includes('/factory:new N') && proposalOf(other)?.kind === 'feature');
  assert.equal(proposalOf('text <!-- factory-proposal:v1 routine=r kind=bug key=k -->'), null);
});
test('a proposal after triage: what starts says who checked it, what waits begins with what to decide', () => {
  const bug = { name: 'r', kind: 'bug' as const };
  const started = bodyOf(one(), bug, { starts: true, why: 'It is there.', evidence: ['docs/a.md:3', 'src/b.js:10'] });
  assert.match(started, /^checked_by: triage$/m);
  assert.equal(/^content_sha256: (.*)$/m.exec(started)?.[1], contentHash('bug', started));
  assert.ok(started.includes('Why: It is there. Evidence: `docs/a.md:3`, `src/b.js:10`. It runs by itself while') && started.includes('You still approve the root cause') && !started.includes('To approve it'));
  const top = (question: string): string => bodyOf(one(), bug, { starts: false, question, why: 'it is protected' }).split('\n')[0]!;
  assert.deepEqual([top('Is it public?'), top('')], ['**Your decision:** Is it public?', '**Your decision:** it is protected']);
  for (const verdict of [null, { starts: false, question: '', why: 'x' }] as const) assert.ok(!bodyOf(one(), bug, verdict).includes('checked_by'));
});
test('an older template of the repository without {{OVERVIEW}} hides neither the question nor who checked it', () => {
  const file = path.join(data, 'templates/issue-bug.md');
  const bug = { name: 'r', kind: 'bug' as const };
  try {
    write(file, '# Ours\n\n{{AT_A_GLANCE}}\n\n{{HANDOFF}}\n\n{{BUG_REPORT}}\n');
    const waits = bodyOf(one(), bug, { starts: false, question: 'Is it | public?', why: 'x' });
    assert.ok(waits.startsWith('**Your decision:** Is it | public?\n\n## Overview\n\nIt is wrong.\n'), waits.slice(0, 200));
    assert.equal(triageQuestion(waits), 'Is it | public?');
    const starts = bodyOf(one(), bug, { starts: true, why: 'It is there.', evidence: ['src/a.js:1'] });
    assert.ok(starts.includes('**Checked by triage, not by a person.**') && starts.indexOf('Checked by triage') < starts.indexOf('# Ours'), starts.slice(0, 300));
  } finally { fs.rmSync(file, { force: true }); }
});
test('only a routine that is on with --auto, with this text, may start something', () => {
  const r = { ...parsed(file()), source: 'repository' as const };
  const on = { on: true, mode: 'triage' as const, source: r.source, sha: r.sha };
  const may = (state: object, more: object = {}): boolean => { updateState('r', { ...on, ...state }); return mayStart({ ...r, ...more }); };
  assert.equal(may({}), true);
  for (const state of [{ on: false }, { mode: 'auto' }, { mode: 'propose' }, { sha: 'another' }, { source: 'kit' }]) assert.equal(may(state), false, JSON.stringify(state));
  for (const more of [{ security: true }, { tools: true }, { outside: true }, { collect: 'gh issue list' }]) assert.equal(may({}, more), false, JSON.stringify(more));
});
test('the evidence of a bug proposal is where a person reads it, with its links as they were', () => {
  const link = 'https://acme.sentry.io/issues/WEB-1A';
  const body = bodyOf(one({ evidence: `- ${link}\n- src/a.js:1` }), { name: 'r', kind: 'bug' }, null);
  const people = body.slice(0, body.indexOf('## For the factory'));
  assert.ok(people.includes(`**Evidence**\n- ${link}\n- src/a.js:1\n`), people);
});
test('the digest keeps the latest text of each finding, and says whether it is new', () => {
  const entry = { at: '2026-12-24T00:00:00Z', routine: 'r', key: 'k', kind: 'bug' as const, title: 'T', text: 'one', why: 'w', private: false };
  assert.equal(keepInDigest(entry), true);
  assert.equal(keepInDigest({ ...entry, text: 'two' }), false);
  assert.deepEqual(digest().map((e) => e.text), ['two']);
});
const words = { title: 'T', body: 'B' };
const autoFile = path.join(data, 'routines/auto.json');
test('a trust entry of an older version is auto-ready and not triaged', () => {
  write(autoFile, JSON.stringify({ 7: sha256('T\nB') }));
  assert.deepEqual([isAutoReady(7, words), isTriaged(7, words)], [true, false]);
  assert.equal(isAutoReady(7, { ...words, body: 'C' }), false);
});
test('what triage started is noted with its text, and can be taken back', () => {
  write(autoFile, JSON.stringify({ 7: sha256('T\nB') }));
  noteAutoReady(8, words);
  noteAutoReady(9, words);
  assert.deepEqual([isAutoReady('8', words), isTriaged('8', words), isTriaged(9, words)], [true, true, true]);
  for (const other of [{ ...words, title: 'U' }, { ...words, body: 'C' }]) assert.ok(!isAutoReady(8, other) && !isTriaged(8, other));
  dropAutoReady(8);
  assert.deepEqual([isAutoReady(8, words), isTriaged(8, words), isTriaged(9, words), isAutoReady(7, words)], [false, false, true, true]);
});
test('an entry of any other form is no trust', () => {
  const hash = sha256('T\nB');
  for (const entry of [null, true, 1, [hash], {}, { hash }, { hash, triaged: 'true' }, { hash: 'x', triaged: true }, { triaged: true }]) {
    write(autoFile, JSON.stringify({ 7: entry }));
    assert.deepEqual([isAutoReady(7, words), isTriaged(7, words)], [false, false], JSON.stringify(entry));
  }
});
test('state is kept for this machine, not in the repository', () => {
  updateState('a', { on: true });
  assert.ok(stateOf('a').on && !stateOf('b').on && fs.existsSync(path.join(data, 'routines/state.json')));
  assert.ok(!fs.existsSync(path.join(kit.repo, '.factory')) && fs.existsSync(inKit('routines')));
  assert.equal(heard(() => stateOf('a')).ended, false);
});
