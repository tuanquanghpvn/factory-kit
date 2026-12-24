// factory-project - a project: its approved document and milestones, and where each one stands.
//
//   factory project [N] [--json]        where every open project stands, or this one: which milestone,
//                                       which of its issues are merged, and what comes next
//   factory project check FILE          is this document of a project valid?
//   factory project create --document FILE --title T [--overview TEXT] [--dry-run]
//                                       the tracking issue (factory:project) of a document you approved
//   factory project document N          the document, as approved
//   factory project revise N --document FILE --why TEXT [--title T] [--overview TEXT] [--dry-run]
//                                       another document, which you approved: what is merged or being
//                                       built stays as it is
//   ... --repo OWNER/NAME               another repository; one that is not on this machine: only
//                                       where it stands, and the document
//
// The document has ## Product, ## Architecture and ## Milestone 0, 1, 2 ..., each with a fenced yaml list of
// task contracts (docs/running.md, "Projects"). The issue of a task: factory feature --project N --contract ID.
// A milestone gets its issues only once the one before is merged. All of this is read from GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { takeRepo } from '../lib/at-repo.ts';
import { requireCountedAuthor } from '../batch/words.ts';
import { isFactoryAccount, signedIn } from '../lib/accounts.ts';
import { loadConfig } from '../lib/config.ts';
import { contractYaml } from '../lib/contracts.ts';
import { tempDir, withLock } from '../lib/files.ts';
import { commentOn, gh, ghMust, issuesWithLabel } from '../lib/github.ts';
import { die, err, log, numberOf, out, say, usage } from '../lib/io.ts';
import { docText, fillTemplate, finishIssueBody, issueTemplate, mdSection, refuseMarkers } from '../lib/issues.ts';
import { BLOCK, enterRepo, fcmd, inData, kit, LABEL, requireSetup } from '../lib/kit.ts';
import { ensureLabel } from '../lib/labels.ts';
import { enterRepoWith, handoffBlock, overviewSection, readOptions, type Options } from '../lib/new-issue.ts';
import { requireCommands } from '../lib/proc.ts';
import { featureIssues, type TaskIssue } from '../lib/queue.ts';
import { chomp, oneLine } from '../lib/text.ts';
import { readProject, type Project } from '../project/document.ts';
import { approvedProject, carries, childrenOf, documentOf, isOurs, liveOnes, milestonesOver, projectStates, readPrs, stateOf, taskIdOf, trackingIssue, TRACKED, type ProjectState, type Tracked } from '../project/state.ts';
import { projectLines } from '../project/text.ts';

export default function project(args: string[]): number | void {
  const help = usage(import.meta.filename);
  if (args.includes('-h') || args.includes('--help')) return out(help);
  takeRepo(args);
  loadConfig();
  const command = /^[a-z]+$/.test(args[0] ?? '') ? args.shift()! : 'status';
  switch (command) {
    case 'status': return status(args);
    case 'check': return check(args);
    case 'create': return create(args, help);
    case 'document': return printDocument(numberOf(args, 'usage: factory project document N'));
    case 'revise': return revise(numberOf(args, 'usage: factory project revise N --document FILE --why TEXT'), args, help);
    default: return die(`unknown command: ${command} (status, check, create, document, revise)`);
  }
}

function goThere(): void {
  requireCommands('gh');
  if (kit.remote) return;
  enterRepo();
  requireSetup();
}
function status(args: string[]): void {
  const json = args.includes('--json');
  const [n, ...others] = args.filter((a) => a !== '--json');
  if (others.length || (n !== undefined && !/^#?[0-9]+$/.test(n))) die(`unknown argument: ${others[0] ?? n} (see --help)`);
  goThere();
  const unread = 'could not read the projects on GitHub';
  const states: ProjectState[] = n === undefined ? projectStates() ?? die(unread)
    : [stateOf(trackingIssue(Number(n.replace('#', ''))), featureIssues(1000) ?? die(unread), readPrs())];
  if (json) say(JSON.stringify(n === undefined ? states : states[0], null, 2));
  else say(states.length ? states.flatMap(projectLines).join('\n') : 'No open project.');
}
function printDocument(n: number): void {
  goThere();
  const issue = trackingIssue(n);
  const found = approvedProject(issue);
  if (typeof found === 'string') err(`[factory] warning: ${found}\n`);
  say(documentOf(issue.body ?? ''));
}

/** The document in FILE, valid; the command ends without. */
function valid(file: string): { text: string; project: Project } {
  const text = docText(file);
  refuseMarkers(file, text);
  const { project, errors, warnings } = readProject(text, path.basename(file));
  err([...warnings.map((w) => `warning: ${w}\n`), ...errors.map((e) => `error: ${e}\n`)].join(''));
  return { text, project: project ?? die('this is no valid document of a project: nothing was created') };
}
const listed = ({ milestones }: Project): string => milestones.map((m) =>
  [`**Milestone ${m.n}: ${m.title}**`, ...m.tasks.map((t) => `- \`${t.id}\` (${t.risk} risk): ${oneLine(t.goal)}`)].join('\n')).join('\n\n');
function check([file, ...others]: string[]): void {
  if (!file || others.length) die('usage: factory project check FILE');
  const { project } = valid(file!);
  say(`${project.name}: ${project.milestones.map((m) => `milestone ${m.n} (${m.tasks.length})`).join(', ')}`);
}

function bodyOf({ text, project }: { text: string; project: Project }, title: string, overview: string): string {
  return finishIssueBody(fillTemplate(issueTemplate('issue-project.md', ['HANDOFF', 'PROJECT']), {
    HANDOFF: handoffBlock({ kind: 'project', name: project.name }),
    PROJECT: `${BLOCK.project[0]}\n${text}${BLOCK.project[1]}`,
    TITLE: title, OVERVIEW: overview, AT_A_GLANCE: listed(project),
  }), 'project');
}
function bodyFile(body: string): string {
  const file = path.join(tempDir('factory-project'), 'body.md');
  fs.writeFileSync(file, body);
  return file;
}
type Given = Options<'--document' | '--why'>;
function options(args: string[], help: string): Given {
  const given = readOptions(args, ['--document', '--why'], [], help);
  if (given.testChanges.length || given.on('--hold') || (['--gate', '--base', '--done-when'] as const).some((o) => given.value(o))) {
    die('--gate, --base, --done-when, --test-change and --hold belong to the issues of a milestone, not to the project');
  }
  return given;
}
/** The issues of other work that have one of these tasks: a dependency would be taken for theirs. */
function refuseTaken(project: Project, others: readonly TaskIssue[]): void {
  const ids = new Set(project.milestones.flatMap((m) => m.tasks.map((t) => t.id)));
  const taken = others.filter((i) => ids.has(taskIdOf(i)));
  if (taken.length) die(`task ids are used already, by ${taken.map((i) => `#${i.number} (${taskIdOf(i)})`).join(', ')}: give the project another name`);
}

function create(args: string[], help: string): void {
  const given = options(args, help);
  const title = oneLine(given.value('--title'));
  if (!given.value('--document') || !title) { err(help); die('--document and --title are required'); }
  const [file = ''] = enterRepoWith([given.value('--document')]);
  const doc = valid(file);
  const body = bodyOf(doc, title, overviewSection(given));
  if (given.on('--dry-run')) { out(body); err(`\n[factory] dry run: title "${title}", ${Buffer.byteLength(body)} bytes, not created\n`); return; }
  requireCommands('gh');
  requireCountedAuthor(true);
  withLock(inData('projects'), () => {
    const open = issuesWithLabel(LABEL.project, TRACKED) ?? die('could not read the projects on GitHub: nothing was created');
    const same = open.find((i) => { const p = approvedProject(i); return typeof p !== 'string' && p.name === doc.project.name; });
    if (same) {
      if (chomp(documentOf(same.body ?? '')) !== chomp(doc.text)) die(`the project ${doc.project.name} is open already, with another document: ${same.url}. To change that one: ${fcmd('project')} revise ${same.number}`);
      log('this project is there already: nothing was created');
      say(same.url);
      return;
    }
    refuseTaken(doc.project, featureIssues(1000) ?? die('could not read the issues on GitHub: nothing was created'));
    if (!ensureLabel(LABEL.project)) die(`could not create the label ${LABEL.project} on GitHub`);
    const url = ghMust(['issue', 'create', '--title', title, '--body-file', bodyFile(body), '--label', LABEL.project]).trim();
    log(`created: ${url}`);
    if (isFactoryAccount(signedIn())) log('the factory\'s own account (FACTORY_ACCOUNT) created it, so each issue of a milestone waits for a person\'s label');
    log(`its milestones start with /factory:new ${path.basename(url)}`);
    say(url);
  });
}

function revise(n: number, args: string[], help: string): void {
  const given = options(args, help);
  const why = oneLine(given.value('--why'));
  if (!given.value('--document') || !why) { err(help); die('--document and --why are required'); }
  const [file = ''] = enterRepoWith([given.value('--document')]);
  requireCommands('gh');
  const doc = valid(file);
  refuseMarkers('--why', why);
  requireCountedAuthor(true);
  withLock(inData(`project-${n}`), () => {
    const issue = trackingIssue(n);
    if (!isOurs(issue)) die(`#${n} was written by '${issue.author?.login ?? ''}', who is not in ALLOWED_AUTHORS: create the project anew`);
    const old = issue.body ?? '';
    const issues = featureIssues(1000) ?? die('could not read the issues on GitHub: nothing was changed');
    const children = childrenOf(n, issues);
    refuseTaken(doc.project, issues.filter((i) => !children.includes(i)));
    const changes = compare(old, doc.project);
    const title = oneLine(given.value('--title')) || issue.title;
    const before = mdSection('Overview', old.split('\n---\n')[0] ?? '');
    const overview = overviewSection(given) || (before && `## Overview\n\n${before}`);
    const body = bodyOf(doc, title, overview);
    keepWhatIsBuilt(doc.project, issue, children);
    if (given.on('--dry-run')) { out(body); err(`\n[factory] dry run: #${n} not changed. ${changes.join('; ')}\n`); return; }
    // GitHub then names the factory as the last editor, and the approval of a person would be gone.
    if (isFactoryAccount(signedIn()) && !isFactoryAccount(issue.author?.login ?? '')) {
      die(`#${n} is a person's project, and gh is signed in as the factory's own account: what it writes there would not count. Nothing was changed: someone in ALLOWED_AUTHORS runs this with gh signed in as themselves`);
    }
    if (gh(['issue', 'edit', String(n), '--title', title, '--body-file', bodyFile(body)]) === null) die(`could not change #${n}`);
    const note = `<!-- factory-project-changed:v1 -->\n**The plan of this project was changed.** ${why}\n\n${changes.map((c) => `- ${c}`).join('\n')}\n`;
    if (!commentOn(n, bodyFile(note))) log(`changed, but the comment that says why could not be posted on #${n}`);
    say(`#${n} changed: ${changes.join('; ')}`);
  });
}

/** Ends the command when DOC gives another contract to a task that is built or being built, or puts new work into a
 *  milestone that is over. */
function keepWhatIsBuilt({ milestones }: Project, issue: Tracked, children: readonly TaskIssue[]): void {
  const prs = readPrs();
  const live = liveOnes(children, prs);
  const tasks = milestones.flatMap((m) => m.tasks);
  const other = live.filter((i) => { const t = tasks.find((x) => x.id === taskIdOf(i)); return !t || !carries(i, t); });
  if (other.length) {
    die(`${other.map((i) => `#${i.number} (${taskIdOf(i)})`).join(', ')}: built or being built, so the contract stays as it is. Leave it as it was and put the change into a new task, or close the issue first. Nothing was changed`);
  }
  const has = (id: string): boolean => live.some((i) => taskIdOf(i) === id);
  // Without a plan that counts, what has begun is taken for merged.
  const before = approvedProject(issue);
  const over = typeof before === 'string' ? milestones.findLastIndex((m) => m.tasks.some((t) => has(t.id))) : milestonesOver(before, children, prs);
  for (const m of milestones.slice(0, Math.max(over, 0))) {
    const late = m.tasks.filter((t) => !has(t.id)).map((t) => t.id);
    if (late.length) die(`${late.join(', ')}: milestone ${m.n} is merged${typeof before === 'string' ? ', or a later one has begun' : ''}, so new work belongs into a later one. Nothing was changed`);
  }
}
/** What is different, a line for each task. */
function compare(old: string, project: Project): string[] {
  const place = (p: Project | null): Map<string, string> => new Map(p?.milestones.flatMap((m) => m.tasks.map((t): [string, string] => [t.id, `${m.n}\n${contractYaml(t)}`])));
  const [before, after] = [place(readProject(documentOf(old)).project), place(project)];
  const lines = [
    ...[...after].flatMap(([id, t]) => (!before.has(id) ? [`new: \`${id}\``] : before.get(id) !== t ? [`changed: \`${id}\``] : [])),
    ...[...before.keys()].filter((id) => !after.has(id)).map((id) => `gone: \`${id}\``),
  ];
  return lines.length ? lines : ['only the text around the tasks'];
}
