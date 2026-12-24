// Auto mode for the agents that write code (IMPLEMENT_PERMISSION_MODE=auto): what keeps the deny list, the
// guard and the granted tools in force there, and a turn that Claude Code ends early.
import { config } from '../lib/config.ts';
import { readJson } from '../lib/files.ts';
import { inKit } from '../lib/kit.ts';
import { deniedCommands } from '../lib/denied.ts';
import { fence, oneLine, sanitizeAgentText } from '../lib/text.ts';
import { handBack } from './handback.ts';
import { inRun, type Run } from './run.ts';

export const isAuto = (): boolean => config.IMPLEMENT_PERMISSION_MODE === 'auto';

export interface Settings {
  enabledPlugins?: Record<string, boolean>;
  permissions?: { allow?: string[]; deny?: string[]; denyInsteadOfPrompting?: boolean };
  hooks?: { PreToolUse?: object[]; [event: string]: unknown };
  [more: string]: unknown;
}

// In dontAsk, a tool that no rule allows is refused. In auto mode a classifier decides, so these are
// denied by name: they run commands past the guard, or act outside the worktree.
const NOT_FOR_AGENTS = ['Monitor', 'PowerShell', 'REPL', 'Workflow', 'EnterWorktree', 'CronCreate', 'RemoteTrigger', 'CodeHost',
  'Artifact', 'SendUserFile', 'PushNotification', 'ShareOnboardingGuide'];

/** The settings of an agent in auto mode: more is denied, and the guard also sees every MCP call. */
export function autoSettings(s: Settings): Settings {
  const guard = { matcher: 'mcp__.*', hooks: [{ type: 'command', command: `bash "${inKit('hooks', 'guard.sh')}"` }] };
  return {
    ...s,
    // Nobody answers a prompt. With this, Claude Code also ends a turn after 20 refusals in a row.
    permissions: { ...s.permissions, deny: [...s.permissions?.deny ?? [], ...NOT_FOR_AGENTS], denyInsteadOfPrompting: true },
    hooks: { ...s.hooks, PreToolUse: [...s.hooks?.PreToolUse ?? [], guard] },
  };
}

/** What the guard needs to know in auto mode: the denied commands and the granted MCP tools. */
export function autoEnv(r: Run): Record<string, string> {
  const deny = readJson<Settings>(inRun(r, 'implementer-settings.json'))?.permissions?.deny ?? [];
  return {
    FACTORY_DENIED_COMMANDS: deniedCommands(deny).join('\n'), FACTORY_GRANTED_MCP: r.tools.mcp.join('\n'),
    // An action that could not be checked did not run. That alone does not make the whole turn an error:
    // the runner judges the work.
    CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR: '1',
  };
}

// ---- a turn that ended early -------------------------------------------------------------------
export interface Denial { tool_name?: string; tool_input?: Record<string, unknown>; auto_mode_unchecked?: string }
interface Ended { subtype?: string; is_error?: boolean; result?: string | null; errors?: string[]; permission_denials?: Denial[] }

/** Why auto mode ended this turn before the agent was done; '' when it did not. */
export function endedByAuto(e: Ended): string {
  const denials = e.permission_denials ?? [];
  if (e.is_error || e.subtype === 'error_during_execution') {
    const said = [...e.errors ?? [], e.result ?? ''].find((t) => /actions were refused|no safety verdict/i.test(t));
    if (said) return oneLine(said).slice(0, 300);
    // The words may change: this many refusals are the limit.
    return e.subtype === 'error_during_execution' && denials.length >= 20 ? `${denials.length} actions were refused.` : '';
  }
  // The turn went to its end, but nothing could be checked, so nothing that needs it ran.
  const unchecked = denials.some((d) => d.auto_mode_unchecked === 'no_check_in_session');
  return unchecked && !/^FACTORY_(IMPLEMENT|INVESTIGATE):/m.test(e.result ?? '')
    ? 'The safety check of auto mode does not run in this session, so every action that needs it was refused.' : '';
}

const shown = ({ tool_name: tool = '?', tool_input: input = {} }: Denial): string => {
  const what = input['command'] ?? input['file_path'] ?? '';
  return oneLine(`${tool}${typeof what === 'string' && what ? `: ${what}` : ''}`).slice(0, 200);
};
/** The last refused calls, each once, for a person to read. */
export const refusedCalls = (denials: readonly Denial[]): string[] => [...new Set(denials.map(shown).reverse())].slice(0, 5).reverse();

export function handBackEarly(r: Run, why: string, refused: readonly string[]): never {
  const list = sanitizeAgentText(refused.join('\n')).replaceAll('```', "'''");
  return handBack(r, 'Claude Code\'s auto mode ended the agent\'s turn early, so nothing was judged. The work so far is kept.\n\n'
    + `It said: ${why}\n\n${list && `The last actions it refused:\n\n${fence(list, 'text')}\n\n`}`
    + 'When the work needs such an action, say on the issue how to do without it, or do that part yourself. When it is an ordinary command of this '
    + 'project, allow it in `settings/implementer.json` in the data folder. When the safety check itself failed, try again later. '
    + '`IMPLEMENT_PERMISSION_MODE=dontAsk` in the hub turns auto mode off.', 'auto_mode_stopped');
}
