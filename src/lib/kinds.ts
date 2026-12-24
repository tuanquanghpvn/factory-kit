// The kinds of work, and where the work on an issue happens: its branch and its worktree.
import { config } from './config.ts';

export type Kind = 'feature' | 'bug' | 'goal';
const FOLDER: Record<Kind, string> = { feature: 'feat', bug: 'fix', goal: 'goal' };
export const KINDS = Object.keys(FOLDER) as Kind[];
export const isKind = (text: string): text is Kind => KINDS.some((k) => k === text);

const prefixOf = (kind: Kind): string => ({ feature: config.FEATURE_BRANCH_PREFIX, bug: config.BUG_BRANCH_PREFIX, goal: config.GOAL_BRANCH_PREFIX })[kind];
export const branchOf = (kind: Kind, issue: number | string): string => `${prefixOf(kind)}${issue}`;
/** The name of its worktree. */
export const folderOf = (kind: Kind, issue: number | string): string => `${FOLDER[kind]}-${issue}`;
/** The kind whose branches this one is of; undefined for a branch that is not the factory's. */
export const kindOfBranch = (branch: string): Kind | undefined => KINDS.find((k) => branch.startsWith(prefixOf(k)));

/** Of a run or of saved work: the phase says the kind, but a review round has none of its own. */
export const kindOfPhase = (phase: string): Kind => (phase === 'feature' ? 'feature' : phase === 'measure' || phase === 'goal' ? 'goal' : 'bug');
