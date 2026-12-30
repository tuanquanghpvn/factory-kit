// factory-routines - look for work on a schedule, and propose it. Nothing is built before you approve it,
// or before triage clears it where you turned that on (--auto).
//
//   factory routines [list] [--json]    what there is, what is on, what each one needs, when it runs next
//   factory routines preview NAME       look now and show what it would propose; creates nothing
//   factory routines on NAME [--auto] [--yes]
//                                       turn it on, after a preview of exactly this text. --yes: do not
//                                       ask; only for a text that was previewed. --auto: a session of its
//                                       own (triage) checks each finding, what is clear is built without
//                                       asking, and the rest waits with its question; you still merge
//   factory routines off NAME
//   factory routines run NAME           look now, and create the issues
//   factory routines digest [--clear]   what was kept back: over a limit, and security findings that a
//                                       repository others can read must not show
//   factory routines new NAME [--from TEMPLATE]
//                                       a copy of a template in .factory/routines/, for this repository
//                                       to change; you commit it
//
// A routine is a Markdown file: the kit has templates (routines/), and a repository its own in
// .factory/routines/. Its collect command gathers evidence; without any, it ends before Claude is
// called. Then a read-only session proposes, and the runner creates issues with the label
// factory:proposed, ready to run only with --auto and when triage cleared it: at most
// max_open_issues of one routine at a time, and ROUTINES_MAX_WEEKLY a week. Approve a bug by
// putting factory:ready-to-implement on, a feature with /factory:new N. Close one to reject it:
// it is not proposed again.
//
// Off until you turn one on, on this machine; the loop (factory loop) then runs it when it is due and
// nothing else waits. One whose text changes in the repository stops until you turn it on again.
import fs from 'node:fs';
import path from 'node:path';
import { config, loadConfig } from '../lib/config.ts';
import { readText, utc } from '../lib/files.ts';
import { die, log, out, readLine, say, usage } from '../lib/io.ts';
import { enterRepo, fcmd, inKit, kit, LABEL, requireSetup } from '../lib/kit.ts';
import { leaveClaudeSession, requireCommands } from '../lib/proc.ts';
import { cleanControls, plural } from '../lib/text.ts';
import { autoRefusal, mayStart } from '../routines/auto.ts';
import { digest, digestText, dropFromDigest } from '../routines/digest.ts';
import { dueRoutine } from '../routines/due.ts';
import { findRoutine, repoFileOf, REPO_DIR, templateNames, validName, type Routine } from '../routines/file.ts';
import { listRoutines, printList } from '../routines/list.ts';
import { look } from '../routines/look.ts';
import { needsText, unmet } from '../routines/needs.ts';
import { OUTCOMES, type RoutineRun } from '../routines/record.ts';
import { clock, nextTime } from '../routines/schedule.ts';
import { isChanged, stateOf, updateState } from '../routines/state.ts';
import { ensureLabel } from '../lib/labels.ts';

export default function routines([command = 'list', ...args]: string[]): number | void | Promise<number | void> {
  if (['-h', '--help', 'help'].includes(command)) return out(usage(import.meta.filename));
  loadConfig();
  leaveClaudeSession();
  enterRepo();
  requireSetup();
  if (command.startsWith('--')) { args.unshift(command); command = 'list'; }
  switch (command) {
    case 'list': { const { json } = optionsOf(args, 0, 'json'); return json ? say(JSON.stringify(listRoutines(), null, 2)) : printList(); }
    case 'preview': return preview(optionsOf(args, 1).name);
    case 'on': { const { name, auto, yes } = optionsOf(args, 1, 'auto', 'yes'); return turnOn(name, auto === true, yes === true); }
    case 'off': return turnOff(optionsOf(args, 1).name);
    case 'run': { const { name, scheduled } = optionsOf(args, 1, 'scheduled'); return scheduled ? runScheduled(name) : runNow(name); }
    case 'digest': return showDigest(optionsOf(args, 0, 'clear').clear === true);
    case 'new': return create(args);
    default: die(`unknown command: ${command} (list, on, off, run, preview, new, digest)`);
  }
}

/** The name, when one is needed, and the switches that were given. */
function optionsOf<F extends string>(args: readonly string[], names: 0 | 1, ...flags: F[]): { name: string } & Partial<Record<F, true>> {
  const given = args.filter((a) => a.startsWith('-'));
  const other = given.find((a) => !flags.some((f) => a === `--${f}`));
  const plain = args.filter((a) => !a.startsWith('-'));
  if (other !== undefined || plain.length > names) die(`unknown argument: ${other ?? plain[names]} (see --help)`);
  if (names && !plain.length) die('name a routine; factory routines list shows them');
  return { name: plain[0] ?? '', ...Object.fromEntries(given.map((a) => [a.slice(2), true])) } as { name: string } & Partial<Record<F, true>>;
}
function routineNamed(name: string): Routine {
  const found = findRoutine(name) ?? die(`no routine named '${name}'; factory routines list shows them`);
  return found.routine ?? die(`${found.file}: ${found.problem}`);
}

const codeOf = ({ outcome }: RoutineRun): number => (outcome === 'failed' ? 1 : outcome === 'needs' ? 4 : outcome === 'usage_limit' ? 7 : 0);
/** What runs, before it runs. TRIAGE: with a session that checks each finding. */
function show(r: Routine, triage: boolean): void {
  const indented = (text: string): string => text.split('\n').map((l) => `    ${l}`).join('\n');
  say(cleanControls([
    `${r.name}, ${r.source === 'kit' ? 'as the kit has it' : `from ${path.relative(kit.repo, r.file)}`}`,
    `  ${r.when} · proposes ${r.kind}s · at most ${r.maxOpen} open · at most $${r.maxCost} for each session${triage ? ', and one more session for each finding' : ''}${
      r.setup ? ' · installs the dependencies' : ''}${r.tools ? ' · reads with your granted tools' : ''}${r.security ? ' · security: never in a public issue' : ''}`,
    '  collects its evidence with:', indented(r.collect), '  looks for:', indented(r.goal), '',
  ].join('\n')));
}
/** AUTO: with triage, as --auto would look. Not given: when the routine is on that way. */
async function preview(name: string, auto = stateOf(name).on && stateOf(name).mode === 'triage'): Promise<number> {
  const r = routineNamed(name);
  const triage = auto && autoRefusal(r) === null;
  show(r, triage);
  const run = await look(r, { scheduled: false, preview: true, triage });
  const code = codeOf(run);
  if (code === 0) updateState(name, { seen: r.sha, ...(triage ? { seenTriaged: r.sha } : {}) });
  return code;
}

async function turnOn(name: string, auto: boolean, yes: boolean): Promise<number> {
  const r = routineNamed(name);
  const refusal = auto ? autoRefusal(r) : null;
  if (refusal) die(`--auto is refused: ${refusal}`);
  const missing = unmet(r);
  if (missing.length) die(`${name} cannot look here yet. It needs ${needsText(missing)}${missing.some((n) => n.word === 'collect') ? `. Make its own copy with: ${fcmd('routines')} new ${name}` : ''}`, 4);
  const again = `${fcmd('routines')} on ${name}${auto ? ' --auto' : ''}`;
  const seen = (auto ? stateOf(name).seenTriaged : stateOf(name).seen) === r.sha;
  if (yes && !seen) die(`this text of ${name} was not previewed yet${auto ? ' with triage' : ''}: ${again} shows what it would ${auto ? 'start and what would wait' : 'propose'}`);
  if (!yes) {
    if (!seen || !process.stdin.isTTY) {
      const code = await preview(name, auto);
      if (code !== 0) { log(`${name} stays as it was: its preview did not work`); return code; }
    } else show(r, auto);
    if (!process.stdin.isTTY) { say(`Not turned on: this was the preview. Turn it on with: ${again} --yes`); return 0; }
    out(`Turn ${name} on${auto ? ', and build what triage clears without asking' : ''}? [y/N] `);
    if (!/^y(es)?$/i.test(readLine().trim())) { say('not turned on'); return 0; }
  }
  requireCommands('gh');
  if (!ensureLabel(LABEL.proposed)) die(`could not create the label ${LABEL.proposed} on GitHub`);
  const before = stateOf(name);
  updateState(name, {
    on: true, mode: auto ? 'triage' : 'propose', source: r.source, sha: r.sha, told: '',
    ...(before.on ? {} : { enabledAt: clock(), slot: 0, last: null }),
  });
  say(`${name}: on (${auto ? 'runs what triage clears' : 'proposes'}), next ${when(nextTime(r.schedule, clock()))}${
    config.WATCH ? '' : `. The loop is off here, and only it runs routines: ${fcmd('loop')} start`}`);
  return 0;
}
/** Local, as the schedule is. */
const when = (epoch: number): string => new Date(epoch * 1000).toLocaleString('sv').slice(0, 16);

function turnOff(name: string): void {
  if (!stateOf(name).on) return say(`${name}: was not on`);
  updateState(name, { on: false });
  say(`${name}: off. Its open proposals stay as they are.`);
}

async function runNow(name: string): Promise<number> {
  const r = routineNamed(name);
  const s = stateOf(name);
  // A text of the repository can come from anyone who may merge there: the human looks at it first.
  if (r.source === 'repository' && s.seen !== r.sha && isChanged(r, s)) die(`you have not seen this text of ${name} yet: ${fcmd('routines')} preview ${name}`);
  if (!ensureLabel(LABEL.proposed)) die(`could not create the label ${LABEL.proposed} on GitHub`);
  return codeOf(await look(r, { scheduled: false, preview: false, triage: mayStart(r) }));
}
/** From the loop, which saw that it is due. */
async function runScheduled(name: string): Promise<number> {
  if (dueRoutine() !== name) { log(`${name} is not due (any more)`); return 0; }
  const r = routineNamed(name);
  const run = await look(r, { scheduled: true, preview: false, triage: mayStart(r) });
  log(`${utc()} ${name}: ${OUTCOMES[run.outcome!]}`);
  return codeOf(run);
}

function showDigest(clear: boolean): void {
  out(digestText());
  if (!clear) return;
  const n = digest().length;
  dropFromDigest();
  say(`cleared ${plural(n, 'entry', 'entries')}`);
}

function create(args: string[]): void {
  const name = args.shift() ?? '';
  if (!validName(name)) die('usage: factory routines new NAME [--from TEMPLATE]; a name has lower-case letters, digits and single hyphens');
  const from = args[0] === '--from' ? args[1] : args.length ? die(`unknown argument: ${args[0]}`) : templateNames().includes(name) ? name : undefined;
  if (args.length > 2) die(`unknown argument: ${args[2]}`);
  if (from !== undefined && !templateNames().includes(from)) die(`no template named '${from}': ${templateNames().join(', ')}`);
  if (args.length === 1) die('--from needs a template');
  const file = repoFileOf(name);
  if (fs.existsSync(file)) die(`${file} exists already: edit it`);
  const text = from === undefined ? BLANK : readText(inKit('routines', `${from}.md`))!;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  say(file);
  log(`change it for this repository${/^ {2}- collect:/m.test(text) ? ' (write its collect command, then remove the line "- collect: ..." under needs)' : ''}, and look at what it would propose: ${fcmd('routines')} preview ${name}`);
  log(`commit ${REPO_DIR}/${name}.md so that the team has it; each person turns it on for their own machine`);
}
const BLANK = `---
schedule: weekly monday 6:00
# Prints the evidence. No output, or exit 3: nothing to look at, and Claude is not called.
# Exit 4: something is missing here; the last line on stderr says what.
collect: |
  git log --since="$SINCE" --stat
max_open_issues: 2
max_cost: 1
kind: feature
---
Say in plain words what to look for in the evidence, what is worth proposing, and what is not.

Evidence is: say what a proposal has to show, with the link to it when the command prints one.
`;
