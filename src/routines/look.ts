// One look of a routine: its command collects evidence, a session reads it, and what it proposes becomes
// issues that wait for the human.
import fs from 'node:fs';
import { config } from '../lib/config.ts';
import { onEnd, readText, utc } from '../lib/files.ts';
import { gh, repoVisibility, setLabel, unlabel } from '../lib/github.ts';
import { die, log, say } from '../lib/io.ts';
import { fcmd, LABEL } from '../lib/kit.ts';
import { notify } from '../lib/news.ts';
import { requireCommands, succeeds } from '../lib/proc.ts';
import { cleanControls, plural, shorten } from '../lib/text.ts';
import { cleanUpWhenStopped } from '../lib/stop.ts';
import { autoRefusal, mayStart } from './auto.ts';
import { collect, makeWorkplace, type Workplace } from './collect.ts';
import { dropFromDigest, keepInDigest, keptPrivate } from './digest.ts';
import { openOf, whatIsKnown, type Earlier, type Known } from './earlier.ts';
import type { Routine } from './file.ts';
import { dropAutoReady, noteAutoReady } from './marker.ts';
import { needsText, unmet } from './needs.ts';
import { decisionOf, judge, proposalBody, proposalText, readReply, reportProblem, type Judged, type Proposal } from './proposals.ts';
import { createRecord, dropRoutineHold, inLook, OUTCOMES, save, takeRoutineHold, type Outcome, type RoutineRun, type Told } from './record.ts';
import { clock, lastTime } from './schedule.ts';
import { ask, toolsFor } from './session.ts';
import { stateOf, updateState } from './state.ts';
import type { Verdict } from './triage-answer.ts';
import { triage, triagedFeatureBody, waits, type Triaged } from './triage.ts';

/** triage: each finding is checked by a session of its own. Whether one that is clear starts is asked of the state. */
export interface How { scheduled: boolean; preview: boolean; triage: boolean }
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

  const { outcome, note, news } = await work(r, run, how);
  finish(run, outcome, note, before.slot);
  tell(r, run, news, before.last?.outcome === outcome && before.last.note === note);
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
/** news: the note as it may leave this machine. */
type End = { outcome: Outcome; note: string; news: string };
const end = (outcome: Outcome, note = ''): End => ({ outcome, note, news: note });
/** SAID: words of a session or a command, for the note only. The news says where to read them. */
const endQuoting = (run: RoutineRun, outcome: Outcome, why: string, said = ''): End =>
  (said ? { outcome, note: `${why}: ${said}`, news: `${why}; what it said: ${inLook(run.id, 'run.json')}` } : end(outcome, why));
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
  if ('why' in found) return endQuoting(run, found.state, found.why, 'said' in found ? found.said : '');

  const answer = await ask(r, run, w, before, Math.max(room, 1), granted);
  if (!('reply' in answer)) return endQuoting(run, answer.outcome, answer.why, answer.said);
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
  const problem = (p: Proposal): string => { const made = proposalBody(p, r, w.base, null); return 'problem' in made ? made.problem : ''; };
  const limits = { weekly: config.ROUTINES_MAX_WEEKLY, at: clock(), isPrivate, kept: keptPrivate(), problem };
  // The session took a while, and so does each issue: GitHub is asked again before each decision.
  const made: Earlier[] = [];
  const known = (): Known | null => { const now = whatIsKnown(); return now && withMade(now, made); };
  const fresh = known();
  const triaging = how.triage && autoRefusal(r) === null;
  let [asked, limit] = [0, ''];   // LIMIT: why triage could not go on; what it did not check is made up
  for (const first of judge(sound, r, fresh ?? before, limits)) {
    let checked: Checked | null = null;
    if (first.fate === 'created' && limit) continue;
    if (first.fate === 'created' && triaging && !first.proposal.security && (fresh || how.preview)) {
      const t = await triage(r, run, w, first.proposal, ++asked);
      if ('usageLimit' in t) { limit = t.usageLimit; continue; }
      checked = t;
    }
    const now = first.fate === 'created' && !how.preview && fresh ? known() : fresh;
    const j = first.fate !== 'created' || how.preview ? first : now ? judge([first.proposal], r, now, limits)[0]! : unasked(first);
    const s = how.preview ? previewed(r, w, j, checked) : settle(r, run, w, j, checked);
    const { key, title, security } = j.proposal;
    told.push({ key, title, kind: r.kind, ...s, ...(security ? { security } : {}) });
    if (s.issue !== null) made.push({ number: s.issue, title, routine: r.name, key, createdAt: utc(), state: 'open' });
  }
  if (limit) return end('usage_limit', limit);
  const lost = told.filter((p) => p.fate === 'failed').length;
  return lost ? end('failed', `${plural(lost, 'proposal')} could not become an issue${how.preview ? '' : `, see: ${fcmd('routines')} digest`}`) : end('done', reply.summary);
}
/** What GitHub does not list yet right after it was created. */
const withMade = ({ earlier, open }: Known, made: readonly Earlier[]): Known => {
  const missing = made.filter((m) => !earlier.some((e) => e.number === m.number));
  return { earlier: [...earlier, ...missing], open: [...open, ...missing] };
};
const unasked = (j: Judged): Judged => ({ ...j, fate: 'failed', why: 'GitHub could not be asked what is known by now' });

type Checked = Exclude<Triaged, { usageLimit: string }>;
interface Draft { body: string; verdict: Verdict | null }
/** The issue of a proposal. Its verdict waits when the spec of triage cannot be built, or when only the words of triage make
 *  it too large. A problem: there can be no issue. */
function draftOf(r: Routine, w: Workplace, p: Proposal, checked: Checked | null): Draft | { problem: string } {
  let verdict = checked?.verdict ?? null;
  if (verdict?.starts && r.kind === 'feature') {
    const made = checked?.answer ? triagedFeatureBody(p, r, w.base, checked.answer, verdict) : { problem: 'triage wrote no spec' };
    if ('body' in made) return { body: made.body, verdict };
    verdict = waits(made.problem);
  }
  let made = proposalBody(p, r, w.base, verdict);
  if ('problem' in made && verdict) {   // without these words there can be an issue, or triage would not have been asked
    verdict = waits('too large with what triage wrote');
    made = proposalBody(p, r, w.base, verdict);
  }
  return 'problem' in made ? made : { body: made.body, verdict };
}

type Settled = Pick<Told, 'fate' | 'why' | 'issue' | 'url' | 'known' | 'triage' | 'question'>;
const waiting = (v: Verdict): Pick<Told, 'triage' | 'question'> => ({ triage: 'waits', question: decisionOf(v) });
function keep(r: Routine, p: Proposal, fate: 'digest' | 'private' | 'failed', why: string): Settled {
  const isNew = keepInDigest({ at: utc(), routine: r.name, key: p.key, kind: r.kind, title: p.title, text: proposalText(p), why, private: p.security });
  return { fate, why, issue: null, known: !isNew };
}
function previewed(r: Routine, w: Workplace, { proposal, fate, why }: Judged, checked: Checked | null): Settled {
  if (fate === 'private') keep(r, proposal, fate, why);   // so that a later look cannot make it public
  say(cleanControls(`\n--- ${proposal.title}\n\n${proposalText(proposal)}\n`));
  if (fate !== 'created') return { fate, why, issue: null };
  const draft = draftOf(r, w, proposal, checked);
  if ('problem' in draft) return { fate: 'digest', why: draft.problem, issue: null };
  const { verdict } = draft;
  if (!verdict) return { fate: 'preview', why: `would be a new ${r.kind} issue`, issue: null };
  return verdict.starts ? { fate: 'preview', why: `would run: ${verdict.why}`, issue: null, triage: 'runs' }
    : { fate: 'preview', why: `would wait: ${decisionOf(verdict)}`, issue: null, ...waiting(verdict) };
}
function settle(r: Routine, run: RoutineRun, w: Workplace, { proposal, fate, why }: Judged, checked: Checked | null): Settled {
  if (fate === 'digest' || fate === 'private' || fate === 'failed') return keep(r, proposal, fate, why);
  if (fate !== 'created') return { fate, why, issue: null };
  // Triage took a while: asked now, right before it would start.
  const stop = proposal.security ? 'it is a security finding' : mayStart(r) ? '' : `the routine ${r.name} is not on with --auto any more`;
  const draft = draftOf(r, w, proposal, checked?.verdict.starts && stop ? { ...checked, verdict: waits(stop) } : checked);
  if ('problem' in draft) return keep(r, proposal, 'digest', draft.problem);
  const { body, verdict } = draft;
  const starts = verdict?.starts === true;
  const created = createProposal(r, run, proposal, body, starts);
  if (created === null) return keep(r, proposal, 'failed', 'GitHub did not take the issue');
  const { issue, url } = created;
  dropFromDigest(r.name, [proposal.key]);
  if (starts) {
    noteAutoReady(issue, { title: proposal.title, body: readText(issueFile(run, proposal)) });   // first: a run may look as soon as the label is there
    if (setLabel(issue, [], LABEL.ready)) return { fate, why: 'ready: triage cleared it, so it runs without you', issue, url, triage: 'runs' };
    // Who puts the label on now is a person. It may be there although GitHub gave an error.
    dropAutoReady(issue);
    if (!unlabel(issue, LABEL.ready)) labelMayStay(issue, url);
    const failed = waits(`GitHub did not take the label ${LABEL.ready}: put it on to start it`);
    return { fate, why: failed.why, issue, url, ...waiting(failed) };
  }
  return verdict ? { fate, why: `waits for your decision: ${decisionOf(verdict)}`, issue, url, ...waiting(verdict) } : { fate, why: 'waits for your approval', issue, url };
}
/** Neither on nor off, as far as GitHub said: when it is on, the issue can run as if a person had approved it. */
function labelMayStay(issue: number, url: string): void {
  const what = `${LABEL.ready} may still be on #${issue}, though GitHub refused to put it on and to take it off`;
  const check = 'look at the issue; if the label is there and you do not want it to run, take it off';
  log(`  ${what}: ${check}`);
  notify(`Factory: check the label of #${issue}`, `${what}: ${check}`, { link: url, attention: true });
}
const issueFile = (run: RoutineRun, p: Proposal): string => inLook(run.id, `${p.key}.issue.md`);
function createProposal(r: Routine, run: RoutineRun, p: Proposal, body: string, starts: boolean): { issue: number; url: string } | null {
  const file = issueFile(run, p);
  fs.writeFileSync(file, body);
  // A feature that waits is no work yet: it has no spec that can be built.
  const labels = [LABEL.proposed, ...(r.kind === 'bug' ? [LABEL.bug] : starts ? [LABEL.feature] : [])];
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
/** After its title in the news. Nothing more of a security finding, not even what is to be decided. */
const triageSaid = (p: Told): string => (p.triage === 'runs' ? ' starts by itself: triage cleared it'
  : p.triage === 'waits' ? ` waits for your decision${p.security || !p.question ? '' : `: ${shorten(p.question, 300)}`}` : '');
/** What it did, for the one who runs it, and as news what the human has to know. */
function tell(r: Routine, run: RoutineRun, news: string, again: boolean): void {   // NEWS: the note as it may leave this machine; AGAIN: it ended like the time before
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
    const [runs, waiting] = (['runs', 'waits'] as const).map((t) => created.filter((p) => p.triage === t).length) as [number, number];
    const what = [...(runs ? [runs === 1 ? '1 starts by itself' : `${runs} start by themselves`] : []), ...(waiting ? [`${waiting} ${waiting === 1 ? 'waits' : 'wait'} for you`] : [])];
    notify(`Factory: ${plural(created.length, 'proposal')} from ${r.name}${what.length ? `: ${what.join(', ')}` : ''}`,
      [...created.map((p) => `#${p.issue} ${p.security ? 'a security finding' : p.title}${triageSaid(p)}\n🔗 ${p.url}`), ...(kept.length ? [`${kept.length} more in the digest: ${fcmd('routines')} digest`] : [])].join('\n\n'));
  } else if (kept.length) notify(`Factory: ${r.name} kept ${plural(kept.length, 'proposal')} in the digest`, `no issue was made of them; what they say, and why: ${fcmd('routines')} digest`);
  // Nothing about it in a message that leaves this machine.
  if (of('private').length) notify('Factory: a security finding needs you', `read it on this machine: ${fcmd('routines')} digest`, { attention: true });
  if ((outcome === 'failed' || outcome === 'needs') && !again) notify(`Factory: routine ${r.name} ${outcome === 'needs' ? 'cannot look' : 'failed'}`, news, { attention: true });
  if (outcome === 'usage_limit') notify('Factory paused: Claude usage limit', `the routine ${r.name} is made up after it resets`, { everywhere: true });
}
