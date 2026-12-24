// A project for a person to read: factory project, factory status, and the desk.
import { linesOf } from '../lib/text.ts';
import type { ProjectState, ProjectTask } from './state.ts';

const STATE: Record<ProjectTask['state'], string> = { none: 'no issue yet', building: 'to build', review: 'waits for your review', merged: 'merged', elsewhere: 'merged into another branch', dropped: 'closed without a merge' };

/** One line: where it stands. */
export const projectLine = (p: ProjectState): string => `#${p.issue}  ${p.title.replace(/\s+/g, ' ')}  ${linesOf(p.why)[0] ?? ''}`;
/** With each task of the milestone. */
export const projectLines = (p: ProjectState): string[] => [
  projectLine(p), `    ${p.url}`,
  ...p.tasks.map((t) => `    ${t.issue === null ? '-' : `#${t.issue}`}  ${t.id}  ${t.goal.replace(/\s+/g, ' ')}  (${STATE[t.state]})`),
  ...p.tasks.filter((t) => t.state === 'dropped').map((t) => `    Did you merge ${t.id} from a branch of your own? It counts when that pull request says "Closes #${t.issue}".`),
];
