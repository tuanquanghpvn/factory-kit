// factory-status - the control room: what needs you first, then what is queued.
//
//   factory status            the state of this repository's factory
//   factory status --json     the same for programs: what needs you (what holds up the most work
//                             first, then by risk), what runs, what is held and why
//   factory status --all [--json]
//                             that of every repository of the hub, in one list
//   factory status ... --repo OWNER/NAME
//                             another repository; when it is not on this machine, what GitHub says
//   factory status --too-hard [--json] [--repo OWNER/NAME]
//                             what was given up as too hard, by which model, and how to try it again
//   factory status --paths    where everything is, as JSON (for skills: they never build paths themselves)
//   factory status --check    exit 0 when this repository is set up, 3 with a one-line reason when not

import path from 'node:path';
import { batchStatus, statusLines } from '../batch/status.ts';
import { hubState } from '../desk/all.ts';
import { repoState } from '../desk/state.ts';
import { hubText } from '../desk/text.ts';
import { tooHardLines, tooHardOnes } from '../history/too-hard.ts';
import { startedByTriage } from '../lib/approval.ts';
import { takeRepo } from '../lib/at-repo.ts';
import { config, loadConfig, principles } from '../lib/config.ts';
import { isFile } from '../lib/files.ts';
import { ghJson, isFactoryBranch, issuesShown, issuesWithLabel, type PullRequest } from '../lib/github.ts';
import { die, exit, log, out, say, usage } from '../lib/io.ts';
import { defaultBaseBranch, enterRepo, isSetUp, kit, kitVersion, LABEL, repoProblem, requireSetup } from '../lib/kit.ts';
import { hasBlock } from '../lib/issues.ts';
import { decisionsWaiting, questionLines, questions, type Question } from '../lib/parked.ts';
import { principlesAt } from '../lib/principles.ts';
import { git, requireCommands } from '../lib/proc.ts';
import { reviewerList } from '../lib/reviewers.ts';
import { SUPERPOWERS, superpowers, superpowersInstalled } from '../lib/superpowers.ts';
import { tools } from '../lib/tools.ts';
import { triageQuestion } from '../routines/marker.ts';
import { noAiReview } from '../watch/health.ts';
import { UNFINISHED, unfinished, unfinishedLine } from '../watch/owed.ts';

export default function status(args: string[]): number | void | Promise<number> {
  if (args[0] === '-h' || args[0] === '--help') return out(usage(import.meta.filename));
  if (args.includes('--all') && args.includes('--repo')) die('--all is every repository, --repo is one');
  takeRepo(args);
  const [all, json] = ['--all', '--json'].map((o) => args.includes(o));
  const [option = '', ...others] = args.filter((a) => a !== '--all' && a !== '--json');
  if (others.length || !['', '--paths', '--check', '--too-hard'].includes(option)) die(`unknown argument: ${others[0] ?? option} (see --help)`);
  loadConfig();
  if (option === '--paths') return say(JSON.stringify(paths(), null, 2));
  if (option === '--check') return check();
  requireCommands('gh');
  if (all && option) die('--too-hard is for one repository');
  if (all) return printAll(json!);
  if (!kit.remote) {
    enterRepo();
    requireSetup();
  }
  if (option === '--too-hard') {
    const list = tooHardOnes() ?? die('could not read the issues on GitHub');
    return say(json ? JSON.stringify(list, null, 2) : tooHardLines(list).join('\n'));
  }
  if (!json && !kit.remote) return printStatus();
  const state = repoState();
  return say(json ? JSON.stringify(state, null, 2) : hubText({ decisions: state.decisions, repos: [state], errors: [] }));
}
/** 1 when there are repositories and none could be read. */
async function printAll(json: boolean): Promise<number> {
  const all = await hubState();
  say(json ? JSON.stringify(all, null, 2) : hubText(all));
  return !all.repos.length && all.errors.length ? 1 : 0;
}

function paths() {
  const sp = superpowers();
  const base = `origin/${config.BASE_BRANCH || defaultBaseBranch()}`;   // as last fetched
  const onBase = kit.repo ? principlesAt(base, kit.repo).map((p) => p.path) : [];
  return {
    kit: kit.dir, version: kitVersion(), repo: kit.repo, key: kit.key, hub: kit.hub, data: kit.data, worktrees: kit.worktrees,
    docs: { specs: `${kit.data}/docs/specs`, plans: `${kit.data}/docs/plans`, bugs: `${kit.data}/docs/bugs` },
    superpowers: {
      found: sp !== null, version: sp?.version ?? '', id: sp?.id ?? '', skills: sp?.skills ?? '',
      dependency: SUPERPOWERS, installed: superpowersInstalled(),
    },
    factory_account: config.FACTORY_ACCOUNT, agent_answers: config.AGENT_ANSWERS,
    // in_checkout: it is there, committed or not. on_base: the agents get it.
    principles: principles().map((p) => ({ ...p, in_checkout: kit.repo !== '' && isFile(path.join(kit.repo, p.path)), on_base: onBase.includes(p.path) })),
    reviewers: reviewerList(), set_up: isSetUp(),
  };
}
function check(): number {
  const problem = repoProblem() ?? (isSetUp() ? null : `not set up: run /factory:init in Claude Code (or \`factory init\`) in ${kit.repo}`);
  say(problem ?? `set up: ${kit.key} (${kit.repo}), data in ${kit.data}`);
  return problem === null ? 0 : 3;
}

function printStatus(): void {
  const sp = superpowers();
  say(`Factory ${kitVersion()} · ${kit.key} · ${sp ? `superpowers ${sp.version || 'unknown'}` : `superpowers NOT FOUND (claude plugin install ${SUPERPOWERS})`}\n`);
  const waiting = decisionsWaiting();
  const full = waiting >= config.MAX_REVIEW ? '  <- FULL: no new work starts (review changes and answered issues still do)' : '';
  say(`Decisions waiting for you: ${waiting} / ${config.MAX_REVIEW}${full}`);
  section('On this machine', statusLines(batchStatus()).map((l) => `  ${l}`));

  const left = unfinished();
  if (left.length) section(`${UNFINISHED} (${left.length})`, left.map((u) => `  ${unfinishedLine(u)}`));
  proposals();
  issues(LABEL.review, 'Draft PRs waiting for your review');
  const noReview = noAiReview(kit);
  issues(LABEL.aiReview, 'AI review', { each: noReview ? [`      ${noReview}`] : [] });
  issues(LABEL.fixReview, 'Bug root causes waiting for your approval (put ready-to-implement back to approve)');
  issues(LABEL.needsInfo, 'Handed back to you', { asked: openQuestions() });
  issues(LABEL.changes, 'Review changes requested (the factory will address them, before new work)');
  if (config.STEWARD) issues(LABEL.steward, 'A conflict or a failed check to repair (the steward, before new work)');
  issues(LABEL.progress, 'In progress');
  issues(LABEL.ready, 'Ready to run');

  const prs = ghShown<Pick<PullRequest, 'number' | 'title' | 'headRefName' | 'isDraft' | 'url'>[]>(
    ['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'number,title,headRefName,isDraft,url']);
  section('Open factory PRs', prs.filter((p) => isFactoryBranch(p.headRefName)).map((p) => `  #${p.number}  ${p.isDraft ? '[draft] ' : ''}${p.title}  ${p.url}`));
  const worktrees = (git(['worktree', 'list']) ?? '').split('\n').filter((l) => l.includes(`${kit.worktrees}/`)).map((l) => `  ${l}`);
  section('Local worktrees', worktrees.length ? worktrees : ['  (none)']);
  const t = tools();
  section('Read-only tools for every session', [`  MCP tools: ${t.mcp.length}  CLI prefixes: ${t.bash.length}  env: ${Object.keys(t.env).sort().join(', ')}`]);
}
const section = (heading: string, lines: readonly string[]): void => say(['', heading, ...lines].join('\n'));
const ghShown = <T>(args: readonly string[]): T => ghJson<T>(args, { stderr: 'show' }) ?? exit(1);

/** The open issues with a label, the one that waits longest first; each question under its issue, and
 *  EACH under every one. */
function issues(label: string, heading: string, { asked = [], each = [] }: { asked?: readonly Question[]; each?: readonly string[] } = {}): void {
  const list = issuesShown(label, ['title', 'body', 'author', 'updatedAt'], { stderr: 'show' }) ?? exit(1);
  list.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0));
  section(`${heading} (${list.length})`, list.flatMap((i) => [
    `  #${i.number}  ${i.title}  (updated ${i.updatedAt.slice(0, 10)}${startedByTriage(i.number, i) ? ', started by triage' : ''})`,
    ...asked.filter((q) => q.issue === i.number).flatMap(questionLines),
    ...each,
  ]));
}
/** What routines proposed and nobody approved or rejected yet. Not shown without any. */
function proposals(): void {
  const list = (issuesWithLabel(LABEL.proposed, ['title', 'body', 'labels']) ?? []).filter((i) => i.labels.every((l) => [LABEL.proposed, LABEL.bug, LABEL.feature].some((own) => own === l.name) || !l.name.startsWith('factory:')));
  if (!list.length) return;
  section(`Proposals of routines waiting for your approval (${list.length})`, list.flatMap((i) => {
    const question = triageQuestion(i.body ?? '');
    return [
      // One with a handoff block can be built as it is: a bug, or a feature that triage wrote a spec for.
      `  #${i.number}  ${i.title}  (${hasBlock('handoff', i.body ?? '') ? `approve: put ${LABEL.ready} on` : `plan it: /factory:new ${i.number}`}; reject: close it)`,
      ...(question ? [`      > ${question}`] : []),
    ];
  }));
}
function openQuestions(): Question[] {
  const found = questions([]);
  if (!found) log('could not read the open questions on GitHub');
  return found ?? [];
}
