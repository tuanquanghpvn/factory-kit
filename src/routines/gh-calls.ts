// What the command of a routine reads with gh, as far as its text says: only runs that no outsider can have started.
// It does not read a shell script as a shell does. A few shapes of a call are known, and with any other gh, or with
// anything that could change what such a call means, the answer is no.

/** The accepted calls, for people. */
export const ACCEPTED_GH = '`gh run view ID` and `gh run list --event push|schedule|workflow_dispatch` with plain options, where nothing in the command changes the folder, the repository or what a name means';

const EVENT = '(?:push|schedule|workflow_dispatch)';
const LITERAL = '[\\w.,:/@=][\\w.,:/@=-]*';   // never an option
const VALUE = `(?:${LITERAL}|"${LITERAL}(?: ${LITERAL})*")`;
const JQ = '(?:\'[^\']*\'|"[^"$`\\\\]*")';
/** ID: a number, or what a variable holds without all that is no digit. */
const VIEW = ['view[ \\t]+(?:\\d+|"\\d+"|"\\$\\{[a-z_]\\w*//\\[!0-9\\]/\\}")', `--(?:json|job|attempt)[ \\t]+${VALUE}`, '--(?:log|log-failed|exit-status)', `--jq[ \\t]+${JQ}`];
const LIST = ['list', `--event[ \\t]+(?:"\\$\\w+"|${EVENT}|"${EVENT}")`, `--(?:status|limit|workflow|json)[ \\t]+${VALUE}`, `--branch[ \\t]+(?:"\\$BASE_BRANCH"|${VALUE})`,
  `--created[ \\t]+(?:">=(?:\\$\\{SINCE%T\\*\\}|\\$SINCE|[\\d-]+)"|${VALUE})`, `--jq[ \\t]+${JQ}`];
const words = ([first, ...options]: string[]): string => `${first}(?:[ \\t]+(?:${options.join('|')}))*`;
/** Before it: the start of a command, or a loop over events of which it is the first command. After it: the end of it. */
const CALL = new RegExp(`((?:^|\\n|\\$\\()[ \\t]*for[ \\t]+([a-z_]\\w*)[ \\t]+in(?:[ \\t]+${EVENT})+[ \\t]*;[ \\t]*do[ \\t\\n]+|(?:^|[\\n;|&]|\\$\\(|\\b(?:do|then|else)[ \\t\\n])[ \\t\\n]*)`
  + `gh([ \\t]+run[ \\t]+(?:${words(VIEW)}|${words(LIST)})(?:[ \\t]+(?:2> ?/dev/null|< ?/dev/null|2>&1))*)(?=[ \\t]*(?:$|[;|)\\n]|&&))`, 'g');   // without m, whose ends of a line are not those of bash

/** What can change the folder, the repository, the variables or the commands of such a call. */
const CHANGES = [
  /(?![ \t\n])[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u,   // no space to bash, or not visible
  /(?<![\w.-])(?:cd|pushd|popd|source|eval|exec|alias|function|command|builtin|enable|env|xargs|bash|sh|zsh|dash|ksh|declare|typeset|local|readonly|shopt|DEBUG)(?![\w./-])/,
  /GH_|GIT_|GITHUB_|(?<!\w)(?:HOME|PATH|BASH_ENV|XDG_\w+)\+?=|\bgit\b[^\n;|&]*\b(?:remote|config|init)\b/,
  /(?<!\$\{?)\b(?:BASE_BRANCH|SINCE)\b|\{(?:BASE_BRANCH|SINCE):?=/,
  /\w[ \t]*\([ \t]*\)/,   // a function
  // Names that only the run knows, and every variable for all that is called.
  /(?<![\w.-])export(?![\w./-])(?!(?:[ \t]+[A-Za-z_]\w*(?:=(?:[\w.\/:,@%+-]*|"[^"$`\\]*"|'[^']*'))?)+[ \t]*(?:[\n;|&)]|$))/,
  /(?<![\w.-])set(?![\w./-])(?![ \t]+[-+](?:[efux]+|[efux]*o[ \t]+pipefail)[ \t]*(?:[\n;|&)]|$))/,
  /(?:^|[\s;|&()])#/,      // a comment: what looks like the start of a loop may stand in it
  /(?:^|[\s;|&(){`])\.(?![\w/.[])/,   // the command "."
  // A command whose name the text does not say.
  /\$'|(?:^|[\n;|&!)`]|\{[ \t]|\$\(|\b(?:do|then|else|elif|if|while|until|time|coproc)[ \t])[ \t(]*(?:(?:\w+\+?=|\d*[<>&]+[ \t]*)\S*[ \t]+)*["']?[$`]/,
];
const GH = /\bgh\b/i;   // also in capitals, which some file systems do not tell apart

/** Whether COLLECT calls gh not at all, or only in the shapes above. It knows only the text: not what a script does that
 *  is called there, and no name of a command that is put together at run time. */
export function readsOnlyOurRuns(collect: string): boolean {
  const program = new RegExp(`--jq[ \\t]+${JQ}`, 'g');
  const text = collect.replace(/(?<!\\)((?:\\\\)*)\\\n/g, '$1');   // not after an escaped backslash
  // The options stay: when a quote stands elsewhere than it seems, a part of them is a command.
  const rest = text.replace(CALL, (call: string, before: string, looped: string | undefined, options: string) => {
    const events = [...options.replace(program, '').matchAll(/--event[ \t]+"?(\$?)(\w+)/g)];
    const ours = /^[ \t]+run[ \t]+view/.test(options) || (events.length === 1 && (!events[0]![1] || events[0]![2] === looped));
    return ours ? before + options : call;
  });
  const both = [rest, rest.replace(/['"\\]/g, '')];
  return both.every((t) => !GH.test(t)) && (rest === text || both.every((t) => !CHANGES.some((c) => c.test(t))));
}
