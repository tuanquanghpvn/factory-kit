// The state of every repository of the hub, each read in a process of its own with its own settings, a few
// at a time. One that cannot be read says why, and never stops the others.
import fs from 'node:fs';
import path from 'node:path';
import { names, parseJson, readText, tempDir } from '../lib/files.ts';
import { otherOrigin } from '../lib/at-repo.ts';
import { inHub, inKit, repoKeyOfUrl, repoOfKey } from '../lib/kit.ts';
import { hubRepos, type HubRepo } from '../lib/loop.ts';
import { git, limitedCommand, start } from '../lib/proc.ts';
import { linesOf } from '../lib/text.ts';
import { inOrder, type Decision } from './order.ts';
import type { RepoState } from './state.ts';

export interface HubState { decisions: Decision[]; repos: RepoState[]; errors: { repo: string; why: string }[] }
const AT_ONCE = 4;
const SECONDS = 120;

export async function hubState(): Promise<HubState> {
  const repos = hubRepos();
  const errors = lost(repos);
  const states: RepoState[] = [];
  const folder = tempDir('factory-desk');
  const next = repos.values();
  const work = async (): Promise<void> => {
    for (const r of next) {
      const s = await stateApart(r, path.join(folder, r.key));
      if (typeof s === 'string') errors.push({ repo: repoOfKey(r.key), why: s });
      else states.push(s);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const byName = <T extends { repo: string }>(list: T[]): T[] => list.sort((a, b) => a.repo.localeCompare(b.repo));
  return { decisions: inOrder(states.flatMap((s) => s.decisions)), repos: byName(states), errors: byName(errors) };
}
/** What it is, or why it cannot be read. */
async function stateApart({ key, checkout }: HubRepo, out: string): Promise<RepoState | string> {
  try { fs.readdirSync(checkout); } catch { return `cannot read ${checkout}`; }
  const now = repoKeyOfUrl(git(['remote', 'get-url', 'origin'], checkout) ?? '') ?? '';
  if (now !== key) return otherOrigin({ key, checkout }, now);
  const [command, args] = limitedCommand(SECONDS, `${out}.status`, [inKit('bin', 'factory-status'), '--json']);
  const code = await start(command, args, { cwd: checkout, env: { FACTORY_REPO: checkout, GH_REPO: undefined }, stdout: out, stderr: `${out}.err` }).done;
  const state = code === 0 ? parseJson<RepoState>(readText(out)) : null;
  if (state) return state;
  if (code === 124) return `no answer within ${SECONDS} s`;
  return linesOf(readText(`${out}.err`) ?? '').filter(Boolean).at(-1)?.replace(/^\[factory\] (error: )?/, '') ?? `it ended with exit ${code}`;
}
/** Set up once, and the checkout is gone. */
const lost = (found: readonly HubRepo[]): HubState['errors'] => names(inHub('repos')).filter((key) => !found.some((r) => r.key === key)).flatMap((key) => {
  const checkout = readText(inHub('repos', key, 'checkout'))?.trim();
  return checkout ? [{ repo: repoOfKey(key), why: `its checkout is gone: ${checkout}` }] : [];
});
