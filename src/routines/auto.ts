// --auto: whether what a routine finds may start without a person.
import type { Routine } from './file.ts';
import { isChanged, stateOf } from './state.ts';

/** What they find comes from outside or is about security: a person looks at it first. */
const NEVER = ['vulnerable-dependencies', 'production-errors'];
/** A command of gh that prints what anybody may write on GitHub, also with options before its name. */
const READS_OUTSIDERS = /\bgh["']?(?:\s+-\S*(?:\s+[^\s-]\S*)??)*\s+["']?(?:issue|pr|api|search|status)\b/;
const readsOutsiders = (collect: string): boolean => READS_OUTSIDERS.test(collect.replace(/\\\r?\n/g, ' '));

/** Why this routine only proposes, or null. */
export function autoRefusal(r: Pick<Routine, 'name' | 'security' | 'tools' | 'outside' | 'collect'>): string | null {
  if (NEVER.includes(r.name)) return `${r.name} only proposes: ${r.name === 'production-errors' ? 'its evidence is text from outside' : 'it is about security'}, so a person looks first`;
  if (r.security) return 'a routine with security: true only proposes';
  if (r.tools) return 'a routine with tools: true reads data from outside the repository, so it only proposes';
  if (r.outside) return 'a routine with outside: true reads what outsiders write, so it only proposes';
  // Also without that key: a copy may be older than it, or have lost it.
  if (readsOutsiders(r.collect)) return 'its collect command reads issues, pull requests or the API of GitHub, where outsiders write, so it only proposes';
  return null;
}

/** The human here has it on with --auto, with this text: what triage clears may start. */
export function mayStart(r: Routine): boolean {
  const s = stateOf(r.name);
  return s.on && s.mode === 'triage' && !isChanged(r, s) && autoRefusal(r) === null;
}
