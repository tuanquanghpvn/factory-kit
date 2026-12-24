// Which MCP servers an agent's session loads.
//
// Claude Code loads every server of the user in every session: hundreds of tool definitions that
// the agent has to read past and is not allowed to call. An agent gets only the servers whose tools
// were granted (factory tools add-mcp), and none when none was.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson, readJson, readText, remove } from './files.ts';
import { extraArgs } from './tools.ts';
import { isFileIn, readIn } from './worktree-files.ts';

type Servers = Record<string, unknown>;
interface Project { mcpServers?: Servers; disabledMcpServers?: string[] }
interface ClaudeConfig { mcpServers?: Servers; projects?: Record<string, Project> }

/** Where Claude Code keeps the servers of the user. */
export const claudeConfigFile = (): string => path.join(process.env['CLAUDE_CONFIG_DIR'] || (process.env['HOME'] ?? ''), '.claude.json');

/** An administrator decides the servers of this machine: Claude Code refuses to choose others then. */
export const mcpManaged = (): boolean =>
  fs.existsSync(process.env['FACTORY_MANAGED_MCP'] || '/etc/claude-code/managed-mcp.json')
  || fs.existsSync('/Library/Application Support/ClaudeCode/managed-mcp.json');

/** The servers of the granted tools. A server of the user, or of the user for this repository, is
 *  taken over. One from the repository's .mcp.json is not: Claude Code starts it only once the human
 *  approved it, and naming it here would skip that. "missing": the tools whose server is none of the
 *  first two. Null when a file cannot be read. */
export function mcpDefinitions(granted: readonly string[], root: string, worktree = ''): { servers: Servers; missing: string[] } | null {
  const shared = new Set<string>();
  for (const d of [root, worktree]) {
    const f = path.join(d, '.mcp.json');
    if (!d || !isFileIn(f)) continue;
    const own = parseJson<{ mcpServers?: Servers }>(readIn(f));
    if (!own) return null;
    Object.keys(own.mcpServers ?? {}).forEach((k) => shared.add(k));
  }
  const text = readText(claudeConfigFile());
  const user = text === null ? {} : readJson<ClaudeConfig>(claudeConfigFile());
  if (!user) return null;
  const project = user.projects?.[root] ?? {};
  const all = Object.fromEntries([
    ...Object.entries(user.mcpServers ?? {}).filter(([k]) => !shared.has(k)),
    ...Object.entries(project.mcpServers ?? {}),
  ].filter(([k]) => !project.disabledMcpServers?.includes(k)));
  const servers: Servers = {};
  const missing: string[] = [];
  for (const tool of granted) {
    const server = Object.keys(all).filter((k) => tool.startsWith(`mcp__${k.replace(/[^A-Za-z0-9_-]/g, '_')}__`))
      .sort((a, b) => a.length - b.length).at(-1);
    if (server === undefined) missing.push(tool);
    else servers[server] = all[server];
  }
  return { servers, missing };
}

/** The flags for Claude Code, and what the log says. FILE gets the definitions when there are any.
 *  They can hold tokens: only the user can read it, and the caller deletes it when the sessions are
 *  over. */
export function agentMcp(file: string, granted: readonly string[], root: string, worktree = ''): { args: string[]; note: string } {
  const every = (why = ''): { args: string[]; note: string } => ({ args: [], note: `every server you have${why}` });
  if (extraArgs().some((a) => a.startsWith('--mcp-config') || a === '--strict-mcp-config')) return { args: [], note: 'as CLAUDE_EXTRA_ARGS says' };
  if (mcpManaged()) return { args: [], note: 'those your administrator set' };
  if (!granted.length) return { args: ['--strict-mcp-config'], note: 'none (no MCP tool is granted)' };
  const found = mcpDefinitions(granted, root, worktree);
  if (!found) return every(' (their definitions could not be read)');
  if (found.missing.length) {
    return every(` (a plugin, a claude.ai connector or .mcp.json provides ${found.missing.join(', ')}, which cannot be loaded by itself)`);
  }
  remove(file);
  try { fs.writeFileSync(file, JSON.stringify({ mcpServers: found.servers }, null, 2) + '\n', { mode: 0o600 }); }
  catch { remove(file); return every(); }
  // --mcp-config takes several values: another flag has to follow it.
  return { args: ['--mcp-config', file, '--strict-mcp-config'], note: `only ${Object.keys(found.servers).sort().join(', ')}` };
}
