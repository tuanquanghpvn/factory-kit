// mode auto: whether what a routine finds may be built without asking first.
import type { Routine } from './file.ts';

/** What they find comes from outside or is about security: a person looks at it first. */
const NEVER = ['vulnerable-dependencies', 'production-errors'];
/** Why this routine only proposes, or null. */
export function autoRefusal(r: Pick<Routine, 'name' | 'kind' | 'security' | 'tools'>): string | null {
  if (NEVER.includes(r.name)) return `${r.name} only proposes: ${r.name === 'production-errors' ? 'its evidence is text from outside' : 'it is about security'}, so a person looks first`;
  if (r.security) return 'a routine with security: true only proposes';
  if (r.tools) return 'a routine with tools: true reads data from outside the repository, so it only proposes';
  if (r.kind !== 'bug') return `a ${r.kind} needs a spec that you approve, so only a routine of kind bug can build without asking`;
  return null;
}
