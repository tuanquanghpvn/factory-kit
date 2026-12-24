// Denied commands in the forms that Claude Code's deny rules do not match.
//
// The rule Bash(curl:*) stops `curl`, not `/usr/bin/curl`, `sh -c 'curl ...'` or `env X=1 curl`. With an
// allowlist none of those runs anyway; in auto mode no allowlist stands behind the rules. This looks at
// the text of a command: a name put together at run time gets past it.

/** The commands of the rules `Bash(COMMAND:*)` and `Bash(COMMAND *)`. */
export const deniedCommands = (rules: readonly string[]): string[] =>
  rules.flatMap((r) => /^Bash\((.+?)(?::\*| \*)?\)$/.exec(r)?.[1] ?? []).filter((c) => !c.includes('*'));

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
const VALUE = `(?:"[^"]*"|'[^']*'|\\S+)`;
// Where a command starts: at the start of a line or after an operator, after a program that runs
// another one (with its options and numbers), after VAR=value, and in the text for a shell's -c.
const START = '(?:^|[;&|({`!]|(?:^|[\\s;&|({`])(?:(?:then|do|else|exec|eval|command|builtin|env|nohup|time|timeout|nice|stdbuf|setsid|xargs)'
  + `(?:\\s+(?:-\\S+|\\d\\S*))*\\s|\\w+=${VALUE}?\\s|(?:\\S*/)?(?:ba|z|da|k)?sh\\s+(?:-\\S+\\s+)*-\\w*c\\s))\\s*["'\\\\]*(?:[^\\s;&|=]*/)?`;
const GIT_OPTIONS = `(?:\\s+(?:(?:-[cC]|--git-dir|--work-tree|--namespace)\\s+${VALUE}|-\\S+))*`;

/** The first of these denied commands that a shell command runs, in any of those forms. */
export function runsDenied(command: string, denied: readonly string[]): string | null {
  const text = command.replace(/\\\n/g, ' ');
  return denied.find((d) => {
    const [program = '', ...words] = d.split(/\s+/);
    const rest = words.map((w) => `\\s+["']?${escaped(w)}["']?`).join('');
    return new RegExp(`${START}${escaped(program)}["']?${program === 'git' ? GIT_OPTIONS : ''}${rest}(?![\\w./-])`, 'm').test(text);
  }) ?? null;
}
