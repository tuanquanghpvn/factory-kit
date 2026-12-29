// One look of a routine: its command collects evidence, a session reads it, and what it proposes becomes
// issues that wait for the human.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { onEnd, readText, utc } from '../lib/files.ts';
import { gh, repoVisibility, setLabel } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { requireCommands, succeeds } from '../lib/proc.ts';
import { cleanControls, plural } from '../lib/text.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { autoRefusal } from './auto.ts';
import { collect, makeWorkplace, type Workplace } from './collect.ts';
import { dropFromDigest, keepInDigest, keptPrivate } from './digest.ts';
import { openOf, whatIsKnown, type Earlier, type Known } from './earlier.ts';
import type { Routine } from './file.ts';
import { noteAutoReady } from './marker.ts';
import { needsText, unmet } from './needs.ts';
import { judge, proposalBody, proposalText, readReply, reportProblem, type Judged, type Proposal } from './proposals.ts';
import { createRecord, dropRoutineHold, inLook, OUTCOMES, save, takeRoutineHold, type Outcome, type RoutineRun, type Told } from './record.ts';
import { clock, lastTime } from './schedule.ts';
import { ask, toolsFor } from './session.ts';
import { stateOf, updateState } from './state.ts';

export interface How { scheduled: boolean; preview: boolean }
/** Runs it. A preview does the same and creates nothing. */
export async function look(r: Routine, how: How): Promise<RoutineRun> {
  requireCommands('git', 'gh', 'bash', config.CLAUDE_BIN);
  if (!succeeds('gh', ['auth', 'status'])) die('gh is not authenticated (gh auth login)');
  if (!takeRoutineHold({ routine: r.name, preview: how.preview })) die('a routine runs in this repository already: one at a time');
  onEnd(dropRoutineHold);
  cleanUpWhenStopped();
  const run = createRecord(r, how);
  const before = stateOf(r.name);
  // The time is taken now, so that one that fails is not tried again at every check. A stop or a usage
  // limit gives it back: then it is made up.
  if (!how.preview) updateState(r.name, { slot: lastTime(r.schedule, clock()) });
  onEnd(() => { if (run.outcome === null) finish(run, 'stopped', 'stopped before it ended', before.slot); });
  log(`routine ${r.name} (${r.source === 'kit' ? 'from the kit' : r.file})${how.preview ? ': a preview, which creates nothing' : ''}`);

  const { outcome, note } = await work(r, run, how);
  finish(run, outcome, note, before.slot);
  tell(r, run, before.last?.outcome === outcome && before.last.note === note);
  return run;
}

function finish(run: RoutineRun, outcome: Outcome, note: string, slot: number): void {
  Object.assign(run, { outcome, note, finished_at: utc() });
  save(run);
  if (run.preview) return;
  updateState(run.routine, { last: { at: clock(), outcome, note }, ...(outcome === 'done' || outcome === 'nothing' ? { covered: run.collected_at ?? clock() } : {}), ...(outcome === 'stopped' || outcome === 'usage_limit' ? { slot } : {}) });
}

/** Where the last look that worked began; a month back without one, or when the clock was ahead then. */
function since(name: string): number {
  const { covered } = stateOf(name);
  return covered > 0 && covered <= clock() ? covered : clock() - 30 * 86_400;
}
type End = { outcome: Outcome; note: string };
const end = (outcome: Outcome, note = ''): End => ({ outcome, note });
async function work(r: Routine, run: RoutineRun, how: How): Promise<End> {
  const told = run.proposals;
  const missing = unmet(r);
  if (missing.length) return end('needs', needsText(missing));
  const before = whatIsKnown();
  if (!before) return end('failed', 'GitHub could not be asked what was proposed before, so nothing was proposed');
  const room = r.maxOpen - openOf(before, r.name);
  if (room <= 0 && !how.preview) return end('full', `${plural(openOf(before, r.name), 'proposal')} of it wait for you (max_open_issues=${r.maxOpen})`);
  const granted = toolsFor(r);
  if (typeof granted === 'string') return end('needs', granted);
  run.collected_at = clock();   // before the worktree is made: what comes after that is for the next look
  const w = await makeWorkplace(r, run.id);
  if (typeof w === 'string') return end('failed', w);

  log('collecting evidence');
  const found = await collect(r, w, run.id, since(r.name));
  if (found.state === 'nothing') return end('nothing', 'nothing to look at: collect found no evidence, so Claude was not called');
  if ('why' in found) return end(found.state, found.why);

  const answer = await ask(r, run, w, before, Math.max(room, 1), granted);
  if (!('reply' in answer)) return end(answer.outcome, answer.why);
  const reply = readReply(answer.reply, r.kind);
  if (!reply) return end('failed', `the session gave no valid list of proposals, see ${inLook(run.id, 'reply.json')}`);
  for (const { title, why } of reply.invalid) told.push({ key: '', title, kind: r.kind, fate: 'invalid', why, issue: null });
  const sound = reply.proposals.filter((p) => {
    const why = r.kind === 'bug' ? reportProblem(p) : '';
    if (why) told.push({ key: p.key, title: p.title, kind: r.kind, fate: 'invalid', why, issue: null });
    return !why;
  });
  let visibility: string | undefined;
  const isPrivate = (): boolean => (visibility ??= repoVisibility()) === 'PRIVATE';
  const limits = { weekly: config.ROUTINES_MAX_WEEKLY, at: clock(), isPrivate, kept: keptPrivate() };
  // The session took a while, and so does each issue: GitHub is asked again before each decision.
  const made: Earlier[] = [];
  const known = (): Known | null => { const now = whatIsKnown(); return now && withMade(now, made); };
  const fresh = known();
  for (const first of judge(sound, r, fresh ?? before, limits)) {
    const now = first.fate === 'created' && !how.preview && fresh ? known() : fresh;
    const j = first.fate !== 'created' || how.preview ? first : now ? judge([first.proposal], r, now, limits)[0]! : unasked(first);
    const s = how.preview ? previewed(r, j) : settle(r, run, w, j);
    const { key, title, security } = j.proposal;
    told.push({ key, title, kind: r.kind, ...s, ...(security ? { security } : {}) });
    if (s.issue !== null) made.push({ number: s.issue, title, routine: r.name, key, createdAt: utc(), state: 'open' });
  }
  const lost = told.filter((p) => p.fate === 'failed').length;
  return lost ? end('failed', `${plural(lost, 'proposal')} could not become an issue on GitHub, see: ${fcmd('routines')} digest`) : end('done', reply.summary);
}
/** What GitHub does not list yet right after it was created. */
const withMade = ({ earlier, open }: Known, made: readonly Earlier[]): Known => {
  const missing = made.filter((m) => !earlier.some((e) => e.number === m.number));
  return { earlier: [...earlier, ...missing], open: [...open, ...missing] };
};
const unasked = (j: Judged): Judged => ({ ...j, fate: 'failed', why: 'GitHub could not be asked what is known by now' });

type Settled = Pick<Told, 'fate' | 'why' | 'issue' | 'url' | 'known'>;
function keep(r: Routine, p: Proposal, fate: 'digest' | 'private' | 'failed', why: string): Settled {
  const isNew = keepInDigest({ at: utc(), routine: r.name, key: p.key, kind: r.kind, title: p.title, text: proposalText(p), why, private: p.security });
  return { fate, why, issue: null, known: !isNew };
}
function previewed(r: Routine, { proposal, fate, why }: Judged): Settled {
  if (fate === 'private') keep(r, proposal, fate, why);   // so that a later look cannot make it public
  say(cleanControls(`\n--- ${proposal.title}\n\n${proposalText(proposal)}\n`));
  return { fate: fate === 'created' ? 'preview' : fate, why: fate === 'created' ? `would be a new ${r.kind} issue` : why, issue: null };
}
function settle(r: Routine, run: RoutineRun, w: Workplace, { proposal, fate, why }: Judged): Settled {
  if (fate === 'digest' || fate === 'private' || fate === 'failed') return keep(r, proposal, fate, why);
  if (fate !== 'created') return { fate, why, issue: null };
  const auto = stateOf(r.name).mode === 'auto' && autoRefusal(r) === null && !proposal.security;
  const created = createProposal(r, run, w, proposal, auto);
  if (created === null) return keep(r, proposal, 'failed', 'GitHub did not take the issue');
  const { issue, url } = created;
  dropFromDigest(r.name, [proposal.key]);
  if (auto) {
    noteAutoReady(issue, { title: proposal.title, body: readText(issueFile(run, proposal)) });   // first: a run may look as soon as the label is there
    if (setLabel(issue, [], LABEL.ready)) return { fate, why: 'ready: it is built without asking (mode auto)', issue, url };
  }
  return { fate, why: 'waits for your approval', issue, url };
}
const issueFile = (run: RoutineRun, p: Proposal): string => inLook(run.id, `${p.key}.issue.md`);
function createProposal(r: Routine, run: RoutineRun, w: Workplace, p: Proposal, auto: boolean): { issue: number; url: string } | null {
  const file = issueFile(run, p);
  fs.writeFileSync(file, proposalBody(p, r, w.base, auto));
  const labels = [LABEL.proposed, ...(r.kind === 'bug' ? [LABEL.bug] : [])];
  const url = gh(['issue', 'create', '--title', p.title, '--body-file', file, ...labels.flatMap((l) => ['--label', l])])?.trim() ?? '';
  const issue = Number(/\/([0-9]+)$/.exec(url)?.[1]);
  if (!issue) return null;
  log(`  proposed: ${url}`);
  return { issue, url };
}

const FATES: Record<Told['fate'], string> = {
  created: 'new issue', preview: 'new', duplicate: 'known already', rejected: 'rejected before', digest: 'kept in the digest',
  private: 'security, kept on this machine', invalid: 'not usable', failed: 'not created',
};
/** What it did, for the one who runs it, and as news what the human has to know. */
function tell(r: Routine, run: RoutineRun, again: boolean): void {   // AGAIN: it ended like the time before
  const { outcome, note, proposals } = run;
  say(cleanControls([
    '', `${r.name}: ${OUTCOMES[outcome!]}${note && ` - ${note}`}`,
    ...proposals.map((p) => `  ${p.issue === null ? '' : `#${p.issue}  `}${p.title}  (${FATES[p.fate]}${p.why && `: ${p.why}`})`),
    `Claude: $${run.claude.cost_usd}. Record: ${inLook(run.id, '')}`,
  ].join('\n')));
  if (run.preview) return;
  const of = (fate: Told['fate']): Told[] => proposals.filter((p) => p.fate === fate && !p.known);
  const [created, kept] = [of('created'), of('digest')];
  if (created.length) {
    notify(`Factory: ${plural(created.length, 'proposal')} from ${r.name}`,
      [...created.map((p) => `#${p.issue} ${p.security ? 'a security finding' : p.title}\n🔗 ${p.url}`), ...(kept.length ? [`${kept.length} more in the digest: ${fcmd('routines')} digest`] : [])].join('\n\n'));
  } else if (kept.length) notify(`Factory: ${r.name} kept ${plural(kept.length, 'proposal')} in the digest`, `a limit is reached; read them with: ${fcmd('routines')} digest`);
  // Nothing about it in a message that leaves this machine.
  if (of('private').length) notify('Factory: a security finding needs you', `read it on this machine: ${fcmd('routines')} digest`, { attention: true });
  if ((outcome === 'failed' || outcome === 'needs') && !again) notify(`Factory: routine ${r.name} ${outcome === 'needs' ? 'cannot look' : 'failed'}`, note, { attention: true });
  if (outcome === 'usage_limit') notify('Factory paused: Claude usage limit', `the routine ${r.name} is made up after it resets`, { everywhere: true });
}
