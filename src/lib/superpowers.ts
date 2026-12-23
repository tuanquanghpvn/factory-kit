// Where the superpowers plugin is that the agents' sessions load.
//
// The factory depends on it (declared in .claude-plugin/plugin.json) and uses the copy Claude Code
// loads: the installPath of superpowers@... in installed_plugins.json (superpowers@claude-plugins-official
// first; local, then project scope for this repository, then user scope). Old version folders that
// Claude Code keeps in its cache for a while, marketplace clones and other plugins' skills of the
// same names are never used. Without an install record (superpowers copied by hand), the highest
// cached version, then ~/.claude/skills.
import path from 'node:path';
import { config, words } from './config.ts';
import { isDir, isFile, names, readJson, realDir } from './files.ts';
import { kit } from './kit.ts';

export const SUPERPOWERS = 'superpowers@claude-plugins-official';
export interface Superpowers {
  skills: string;    // the folder that holds its skill folders
  version: string;
  id: string;        // superpowers@marketplace, or "cache" / "skills" for the fallbacks
}
interface Install { scope?: string; projectPath?: string; installPath?: string; version?: string }

export const claudeDir = (): string => process.env['CLAUDE_CONFIG_DIR'] || path.join(process.env['HOME'] ?? '', '.claude');
const installs = (): [string, Install[]][] => {
  const all = readJson<{ plugins?: Record<string, Install[]> }>(path.join(claudeDir(), 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  return Object.entries(all).filter(([id]) => id.startsWith('superpowers@'));
};
const versionIn = (plugin: string): string => readJson<{ version?: string }>(path.join(plugin, '.claude-plugin', 'plugin.json'))?.version ?? '';

export function superpowers(): Superpowers | null {
  const scope = (s?: string): number => (s === 'local' ? 0 : s === 'project' ? 1 : 2);
  const found = installs().flatMap(([id, list]) => (Array.isArray(list) ? list : []).map((i) => ({ ...i, id })))
    .filter((i) => i.scope === 'user' || i.scope === 'managed' || (i.projectPath ?? '') === kit.repo)
    .sort((a, b) => Number(a.id !== SUPERPOWERS) - Number(b.id !== SUPERPOWERS) || scope(a.scope) - scope(b.scope))
    .find((i) => i.installPath && isDir(path.join(i.installPath, 'skills')));
  if (found) return { skills: path.join(found.installPath!, 'skills'), version: versionIn(found.installPath!) || (found.version ?? ''), id: found.id };

  const cache = path.join(claudeDir(), 'plugins', 'cache');
  const cached = names(cache).flatMap((m) => names(path.join(cache, m, 'superpowers')).map((v) => path.join(cache, m, 'superpowers', v)))
    .filter((d) => isDir(path.join(d, 'skills')))
    .sort((a, b) => compareVersions(path.basename(a), path.basename(b))).at(-1);
  if (cached) return { skills: path.join(cached, 'skills'), version: versionIn(cached) || path.basename(cached), id: 'cache' };

  const own = path.join(claudeDir(), 'skills');
  return isDir(path.join(own, 'subagent-driven-development')) ? { skills: own, version: 'unknown', id: 'skills' } : null;
}
/** Every superpowers@marketplace that is installed (two means two copies of every skill). */
export const superpowersInstalled = (): string[] => installs().map(([id]) => id).sort();

/** By the first three numbers; anything after them is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split(/[^0-9]+/).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

/** The superpowers execution skills run helper scripts by absolute path. Headless runs deny any
 *  command that was not approved before, so the runner allows exactly the files in these folders. */
export function superpowersScriptDirs(): string[] {
  if (config.SUPERPOWERS_SCRIPT_DIRS) return words(config.SUPERPOWERS_SCRIPT_DIRS);
  const sp = superpowers();
  if (!sp) return [];
  return ['subagent-driven-development/scripts', 'executing-plans/scripts', 'systematic-debugging']
    .map((d) => path.join(sp.skills, d)).filter(isDir).flatMap((d) => [...new Set([d, realDir(d) ?? d])]);
}
/** A file shipped with superpowers, such as requesting-code-review/code-reviewer.md; '' without it. */
export function superpowersFile(rel: string): string {
  const f = path.join(superpowers()?.skills ?? '', rel);
  return path.isAbsolute(f) && isFile(f) ? f : '';
}
