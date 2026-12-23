// Read-only tools that the human granted for this repository (factory tools).
import { config, words } from './config.ts';
import { readJson } from './files.ts';
import { inData, kit } from './kit.ts';
import { run, type Result } from './proc.ts';

export interface Tools { mcp: string[]; bash: string[]; env: Record<string, string>; preflight: string[] }
export const toolsFile = (): string => inData('tools.json');
export function tools(): Tools {
  const t = kit.data ? readJson<Partial<Tools>>(toolsFile()) : null;
  return { mcp: t?.mcp ?? [], bash: t?.bash ?? [], env: t?.env ?? {}, preflight: t?.preflight ?? [] };
}
export const toolsConfigured = (t = tools()): boolean => t.mcp.length + t.bash.length > 0;

/** Runs one preflight command with the tools' environment; no shell reads it. */
export function runPreflight(command: string, env = tools().env): Result {
  const [program = '', ...args] = words(command);
  return run(program, args, { env, stderr: 'keep' });
}

export const validMcpTool = (t: string): boolean => /^mcp__[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+$/.test(t);
export const validEnvKey = (k: string): boolean => /^[A-Z_][A-Z0-9_]*$/.test(k);
/** A command prefix: plain words only. No shell syntax, and nothing that writes to GitHub, the
 *  network or the disk in ways the rest of the factory forbids. */
export const validCliPrefix = (p: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9 ._/=:@,+-]*$/.test(p)
  && !/^(gh$|gh |git push|curl|wget|rm |sudo|bash|sh |zsh|env|eval|xargs|node -e|python)/.test(p);

/** Claude Code's extra flags for every call, as words. */
export const extraArgs = (): string[] => words(config.CLAUDE_EXTRA_ARGS);
