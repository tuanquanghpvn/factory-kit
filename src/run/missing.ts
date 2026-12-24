// What a run did not have when it handed back: information that is written nowhere it could read, or a
// permission. /factory:improve groups it into suggestions of tools to grant; it grants nothing.
import type { Missing } from '../lib/run-json.ts';
import { linesOf, oneLine, replyBlock, sanitizeAgentText } from '../lib/text.ts';
import type { Denial } from './auto.ts';

const AT_MOST = 20;
const clean = (text: string): string => oneLine(sanitizeAgentText(text)).trim().slice(0, 200);

/** What the agent says in its FACTORY_MISSING block. */
export const missingIn = (reply: string): Missing[] => linesOf(replyBlock('MISSING', reply)).flatMap((l): Missing[] => {
  const m = /^\s*[-*]\s+(information|permission):\s*(\S.*)$/i.exec(l);
  const what = clean(m?.[2] ?? '');
  return m && what ? [{ kind: m[1]!.toLowerCase() as Missing['kind'], what, by: 'agent' }] : [];
}).slice(0, AT_MOST);

/** The program and its subcommands, without what they work on: `aws logs tail`. */
function program(command: string): string {
  const words = command.replace(/^\s*cd\s+\S+\s*&&\s*/, '').trim().split(/\s+/);
  while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? '')) words.shift();
  const end = words.findIndex((w, i) => !(i ? /^[a-z][a-z0-9-]*$/ : /^[\w./-]+$/).test(w));
  return words.slice(0, Math.min(end < 0 ? words.length : end, 3)).join(' ');
}
/** The calls that Claude Code refused. Of a command only its program: the rest can hold anything. */
export const refusedAsMissing = (denials: readonly Denial[]): Missing[] => denials.map(({ tool_name: tool = '?', tool_input: input = {} }) => {
  const command = input['command'];
  return { kind: 'permission', what: clean(typeof command === 'string' && program(command) ? `${tool}: ${program(command)}` : tool), by: 'runner' };
});

/** Each once, what the agent said first. */
export function allMissing(said: readonly Missing[], refused: readonly Missing[]): Missing[] {
  const seen = new Set<string>();
  return [...said, ...refused].filter((m) => {
    const key = `${m.kind} ${m.what}`;
    return seen.has(key) ? false : (seen.add(key), true);
  }).slice(0, AT_MOST);
}
