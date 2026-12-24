// The document of a project: what it is for, its architecture, and milestones of task contracts.
//
//   ## Product            for whom, what it does, what it is not
//   ## Architecture       the parts, how they talk, the decisions
//   ## Milestone 0: The skeleton
//   what is there afterwards, then a fenced yaml list of task contracts (lib/contracts.ts)
//   ## Milestone 1: ...
//
// Milestones follow each other: a task depends only on tasks of its own milestone or an earlier one. The last
// task of a milestone depends on all its others, so its acceptance criteria can be about the whole.
import { checkPlanText, contractsIn, type Contract } from '../lib/contracts.ts';
import { mdSection } from '../lib/issues.ts';
import { fenceAfter } from '../lib/text.ts';

export interface Milestone { n: number; title: string; tasks: Contract[] }
/** NAME: the workstream that every task id begins with. */
export interface Project { name: string; milestones: Milestone[] }

const PARTS = ['Product', 'Architecture'];
const workstream = (id: string): string => id.replace(/-t\d{2}[a-z]?$/, '');

/** The sections "## Milestone N: TITLE", each with its text. */
function sections(document: string): { n: number; title: string; text: string }[] {
  const found: { n: number; title: string; text: string }[] = [];
  let fence = '';
  let open = false;
  for (const line of document.replaceAll('\r', '').split('\n')) {
    const inFence = fence !== '';
    fence = fenceAfter(line, fence);
    if (!inFence && !fence && /^##?[ \t]/.test(line)) {
      const [, n, title] = /^## Milestone (\d+): *(\S.*?)\s*$/.exec(line) ?? [];
      open = n !== undefined;
      if (open) found.push({ n: Number(n), title: title!, text: '' });
    } else if (open) found.at(-1)!.text += `${line}\n`;
  }
  return found;
}
/** The tasks that ID waits for, also through others. */
function needs(id: string, tasks: readonly Contract[]): Set<string> {
  const found = new Set<string>();
  for (const next = [id]; next.length;) {
    for (const d of tasks.find((t) => t.id === next[0])?.depends_on ?? []) if (!found.has(d)) { found.add(d); next.push(d); }
    next.shift();
  }
  return found;
}

export interface ReadProject { project: Project | null; errors: string[]; warnings: string[] }
/** NAME is for the messages. */
export function readProject(document: string, name = 'the document'): ReadProject {
  const plan = checkPlanText(document, name);
  const errors = [...plan.errors];
  const wrong = (what: string): void => { errors.push(`${name}: ${what}`); };
  for (const part of PARTS) if (!mdSection(part, document)) wrong(`needs a filled-in section "## ${part}"`);
  const milestones = sections(document).map(({ n, title, text }): Milestone => ({ n, title, tasks: contractsIn(text) }));
  if (!milestones.length) wrong('has no "## Milestone 0: TITLE"');
  milestones.forEach((m, i) => { if (m.n !== i) wrong(`milestones are numbered 0, 1, 2 ... in their order: "Milestone ${m.n}" stands where ${i} belongs`); });
  if (!errors.length) checkOrder(milestones, plan.contracts.length, wrong);
  const project = { name: workstream(milestones[0]?.tasks[0]?.id ?? ''), milestones };
  return { project: errors.length ? null : project, errors, warnings: plan.warnings };
}
function checkOrder(milestones: readonly Milestone[], contracts: number, wrong: (what: string) => void): void {
  const all = milestones.flatMap((m) => m.tasks);
  if (all.length !== contracts) wrong('has task contracts outside its milestones');
  const names = [...new Set(all.map((t) => workstream(t.id)))];
  if (names.length > 1) wrong(`every task id begins with the name of the project, and here are ${names.join(', ')}`);
  const earlier = new Set<string>();
  for (const { n, tasks } of milestones) {
    if (!tasks.length) { wrong(`milestone ${n} has no task contract`); continue; }
    const own = tasks.map((t) => t.id);
    for (const t of tasks) {
      const late = t.depends_on.filter((d) => !earlier.has(d) && !own.includes(d));
      if (late.length) wrong(`${t.id} of milestone ${n} depends on a later milestone: ${late.join(', ')}`);
    }
    const last = own.at(-1)!;
    const waited = needs(last, tasks);
    const loose = own.filter((id) => id !== last && !waited.has(id));
    if (loose.length) wrong(`${last} closes milestone ${n}, so it must depend on all its other tasks, also through others: ${loose.join(', ')} missing`);
    own.forEach((id) => earlier.add(id));
  }
}
