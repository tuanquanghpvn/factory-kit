// One look of a routine: its command collects evidence, a session reads it, and what it proposes becomes
// issues that wait for the human.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { onEnd, utc } from '../lib/files.ts';
import { gh, repoVisibility, setLabel } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { requireCommands, succeeds } from '../lib/proc.ts';
import { cleanControls, plural } from '../lib/text.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { autoRefusal } from './auto.ts';
import { collect, makeWorkplace, type Workplace } from './collect.ts';
import { dropFromDigest, keepInDigest } from './digest.ts';
import { openOf, whatIsKnown } from './earlier.ts';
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
  updateState(run.routine, { last: { at: clock(), outcome, note }, ...(outcome === 'done' || outcome === 'nothing' ? { covered: clock() } : {}), ...(outcome === 'stopped' || outcome === 'usage_limit' ? { slot } : {}) });
}

type End = { outcome: Outcome; note: string };
const end = (outcome: Outcome, note = ''): End => ({ outcome, note });
async function work(r: Routine, run: RoutineRun, how: How): Promise<End> {
  const told = run.proposals;
  const missing = unmet(r);
  if (missing.length) return end('needs', needsText(missing));
  const known = whatIsKnown();
  if (!known) return end('failed', 'GitHub could not be asked what was proposed before, so nothing was proposed');
  const room = r.maxOpen - openOf(known, r.name);
  if (room <= 0 && !how.preview) return end('full', `${plural(openOf(known, r.name), 'proposal')} of it wait for you (max_open_issues=${r.maxOpen})`);
  const granted = toolsFor(r);
  if (typeof granted === 'string') return end('needs', granted);
  const w = await makeWorkplace(r, run.id);
  if (typeof w === 'string') return end('failed', w);

  log('collecting evidence');
  const found = await collect(r, w, run.id, stateOf(r.name).covered || clock() - 30 * 86_400);
  if (found.state === 'nothing') return end('nothing', 'nothing to look at: collect found no evidence, so Claude was not called');
  if ('why' in found) return end(found.state, found.why);

  const answer = await ask(r, run, w, known, Math.max(room, 1), granted);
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
  for (const j of judge(sound, r, known, { weekly: config.ROUTINES_MAX_WEEKLY, at: clock(), isPrivate })) {
    told.push({ key: j.proposal.key, title: j.proposal.title, kind: r.kind, ...(how.preview ? previewed(r, j) : settle(r, run, w, j)) });
  }
  return end('done', reply.summary);
}

type Settled = Pick<Told, 'fate' | 'why' | 'issue' | 'known'>;
function previewed(r: Routine, { proposal, fate, why }: Judged): Settled {
  say(cleanControls(`\n--- ${proposal.title}\n\n${proposalText(proposal)}\n`));
  return { fate: fate === 'created' ? 'preview' : fate, why: fate === 'created' ? `would be a new ${r.kind} issue` : why, issue: null };
}
function settle(r: Routine, run: RoutineRun, w: Workplace, { proposal, fate, why }: Judged): Settled {
  if (fate === 'digest' || fate === 'private') {
    const isNew = keepInDigest({
      at: utc(), routine: r.name, key: proposal.key, kind: r.kind, title: proposal.title, text: proposalText(proposal), why, private: fate === 'private',
    });
    return { fate, why, issue: null, known: !isNew };
  }
  if (fate !== 'created') return { fate, why, issue: null };
  const auto = stateOf(r.name).mode === 'auto' && autoRefusal(r) === null && !proposal.security;
  const issue = createProposal(r, run, w, proposal, auto);
  if (issue === null) return { fate: 'failed', why: 'GitHub refused the issue', issue: null };
  dropFromDigest(r.name, [proposal.key]);
  if (auto) {
    noteAutoReady(issue);   // first: a run may look as soon as the label is there
    if (setLabel(issue, null, LABEL.ready)) return { fate, why: 'ready: it is built without asking (mode auto)', issue };
  }
  return { fate, why: 'waits for your approval', issue };
}
function createProposal(r: Routine, run: RoutineRun, w: Workplace, p: Proposal, auto: boolean): number | null {
  const file = inLook(run.id, `${p.key}.issue.md`);
  fs.writeFileSync(file, proposalBody(p, r, w.base, auto));
  const labels = [LABEL.proposed, ...(r.kind === 'bug' ? [LABEL.bug] : [])];
  const url = gh(['issue', 'create', '--title', p.title, '--body-file', file, ...labels.flatMap((l) => ['--label', l])])?.trim() ?? '';
  const n = Number(/\/([0-9]+)$/.exec(url)?.[1]);
  if (!n) return null;
  log(`  proposed: ${url}`);
  return n;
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
      [created.map((p) => `#${p.issue} ${p.title}`).join('; '), ...(kept.length ? [`${kept.length} more in the digest: ${fcmd('routines')} digest`] : [])].join('. '));
  } else if (kept.length) notify(`Factory: ${r.name} kept ${plural(kept.length, 'proposal')} in the digest`, `a limit is reached; read them with: ${fcmd('routines')} digest`);
  // Nothing about it in a message that leaves this machine.
  if (of('private').length) notify('Factory: a security finding needs you', `read it on this machine: ${fcmd('routines')} digest`);
  if ((outcome === 'failed' || outcome === 'needs') && !again) notify(`Factory: routine ${r.name} ${outcome === 'needs' ? 'cannot look' : 'failed'}`, note);
  if (outcome === 'usage_limit') notify('Factory paused: Claude usage limit', `the routine ${r.name} is made up after it resets`, { everywhere: true });
}
