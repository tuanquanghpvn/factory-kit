// A project for a person to read: factory project, factory status, and the desk.
import { linesOf } from '../lib/text.ts';
import type { ProjectState, ProjectTask } from './state.ts';

const STATE: Record<ProjectTask['state'], string> = { none: 'no issue yet', building: 'to build', review: 'waits for your review', merged: 'merged', dropped: 'closed without a merge' };

/** One line: where it stands. */
export const projectLine = (p: ProjectState): string => `#${p.issue}  ${p.title.replace(/\s+/g, ' ')}  ${linesOf(p.why)[0] ?? ''}`;
/** With each task of the milestone. */
export const projectLines = (p: ProjectState): string[] => [
  projectLine(p), `    ${p.url}`,
  ...p.tasks.map((t) => `    ${t.issue === null ? '-' : `#${t.issue}`}  ${t.id}  ${t.goal.replace(/\s+/g, ' ')}  (${STATE[t.state]})`),
];
